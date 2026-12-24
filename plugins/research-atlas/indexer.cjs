'use strict'

/** @typedef {import('./types').Note} Note */
/** @typedef {import('./types').Edge} Edge */
/** @typedef {import('./types').Query} Query */
/** @typedef {import('./types').Command} Command */
/** @typedef {import('./types').Snapshot} Snapshot */
/** @typedef {{note: Note; frequencies: Map<string,number>; size: number; tasks: number; full: string}} RecordItem */
const { parentPort } = require('node:worker_threads')
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
/** @param {string} text */
const normalize = text => text.normalize('NFKC').toLowerCase()
/** @param {string} text */
function *terms(text) {
  for (const part of segmenter.segment(normalize(text))) if (part.isWordLike) yield part.segment
}

/** @param {Note} note @returns {RecordItem} */
function index(note) {
  const frequencies = new Map()
  let size = 0
  /** @param {string} content @param {number} weight */
  function collect(content, weight) {
    for (const token of terms(content)) {
      frequencies.set(token, (frequencies.get(token) ?? 0) + weight)
      size++
    }
  }
  collect(note.title, 5)
  collect(note.summary, 2)
  const text = note.chunks.map(chunk => chunk.text + ' ' + chunk.tags.join(' ')).join('\n')
  collect(text, 1)
  return { note, frequencies, size, tasks: note.chunks.filter(b => b.task).length,
    full: normalize([note.title, note.path, note.summary, text].join('\n')) }
}

function createIndex() {
  /** @type {Map<string, RecordItem>} */
  let library = new Map()
  /** @type {Map<string, RecordItem>} */
  let staging = new Map()
  /** @type {Map<string, Map<string, Edge>>} */
  const graph = new Map()
  /** @type {Map<string, number>} */
  const counts = new Map(), tags = new Map()
  let average = 1
  let stats = { total: 0, links: 0, isolated: 0, tasks: 0, blocks: 0, groups: 0 }

  /** @param {Edge} edge */
  function connect(edge) {
    const { source, target } = edge
    if (source === target || !library.has(target)) return
    if (graph.get(source)?.get(target)?.kind === 'link') return
    graph.get(source)?.set(target, edge)
    graph.get(target)?.set(source, edge)
  }
  function build() {
    library = staging
    staging = new Map()
    graph.clear()
    tags.clear()
    counts.clear()
    let length = 0, tasks = 0, blocks = 0, links = 0, isolated = 0, groups = 0
    for (const id of library.keys()) graph.set(id, new Map())
    for (const { note, size, frequencies, tasks: open } of library.values()) {
      length += size
      tasks += open
      blocks += note.chunks.length
      for (const token of frequencies.keys()) counts.set(token, (counts.get(token) ?? 0) + 1)
      for (const tag of new Set(note.chunks.flatMap(c => c.tags))) tags.set(tag, (tags.get(tag) ?? 0) + 1)
      if (note.parentId) connect({ source: note.id, target: note.parentId, kind: 'parent' })
      for (const target of new Set(note.links)) {
        if (note.id !== target && library.has(target)) links++
        connect({ source: note.id, target, kind: 'link' })
      }
    }
    const visited = new Set()
    for (const [id, neighbors] of graph) {
      if (!neighbors.size) isolated++
      if (visited.has(id)) continue
      groups++
      const queue = [id]
      visited.add(id)
      for (const x of queue) for (const y of graph.get(x)?.keys() ?? []) {
        if (!visited.has(y)) { visited.add(y); queue.push(y) }
      }
    }
    average = Math.max(1, length / Math.max(library.size, 1))
    stats = { total: library.size, links, tasks, blocks, isolated, groups }
  }

  /** @param {string} from @param {string} to */
  function route(from, to) {
    if (!graph.has(from) || !graph.has(to)) return []
    const queue = [from]
    const previous = new Map([[from, '']])
    for (const id of queue) {
      if (id === to) {
        const path = []
        for (let x = id; x; x = previous.get(x) ?? '') path.push(x)
        return path.reverse()
      }
      for (const other of graph.get(id)?.keys() ?? []) {
        if (!previous.has(other)) { previous.set(other, id); queue.push(other) }
      }
    }
    return []
  }

  /** @param {Query} q @returns {Snapshot} */
  function query(q) {
    const phrase = normalize(q.query.trim())
    const tag = phrase.startsWith('#') ? phrase.slice(1) : ''
    const tokens = new Set(terms(phrase))
    /** @type {{doc: RecordItem; score: number}[]} */
    const ranked = []
    for (const [id, doc] of library) {
      if (q.filter === 'isolated' && graph.get(id)?.size) continue
      if (q.filter === 'tasks' && !doc.tasks) continue
      if (q.filter === 'near' && !graph.get(q.focus)?.has(id)) continue
      if (tag && !doc.note.chunks.some(c => c.tags.some(t => normalize(t) === tag))) continue
      let score = phrase && doc.full.includes(phrase) ? 4 : 0
      if (phrase && normalize(doc.note.title).includes(phrase)) score += 8
      // BM25 with title and summary boosts, plus an exact phrase bonus.
      for (const word of tokens) {
        const tf = doc.frequencies.get(word)
        if (!tf) continue
        const df = counts.get(word) ?? 0
        score += Math.log(1 + (library.size - df + 0.5) / (df + 0.5)) *
          (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * doc.size / average))
      }
      if (phrase && !tag && !score) continue
      ranked.push({ doc, score })
    }
    ranked.sort((a, b) => b.score - a.score || b.doc.note.updatedAt.localeCompare(a.doc.note.updatedAt)
      || a.doc.note.id.localeCompare(b.doc.note.id))
    /** @param {number} count @param {number} size @param {number} page */
    const paginate = (count, size, page) => {
      const pages = Math.max(1, Math.ceil(count / size))
      return { pages, page: Math.min(pages - 1, Math.max(0, page)) }
    }
    const { page, pages } = paginate(ranked.length, 16, q.page)
    /** @param {import('./types').Chunk} chunk */
    function priority(chunk) {
      if (q.filter === 'tasks' && chunk.task) return 4
      if (!phrase) return 0
      if (tag) return chunk.tags.some(t => normalize(t) === tag) ? 3 : 0
      const text = normalize(chunk.text)
      if (text.includes(phrase)) return 2
      for (const word of tokens) if (text.includes(word)) return 1
      return 0
    }
    /** @param {RecordItem} item */
    function result({ note, tasks }) {
      const { id, title, path, parentId, updatedAt } = note
      const hit = note.chunks.find(c => priority(c) >= 2) ?? note.chunks.find(c => priority(c) > 0)
      const snippet = Array.from((hit?.text || note.summary || note.chunks[0]?.text || '').slice(0, 300)).slice(0, 90).join('')
      return { id, title, path, parentId, updatedAt, snippet, tasks, degree: graph.get(id)?.size ?? 0 }
    }
    const hits = ranked.slice(page * 16, page * 16 + 16).map(r => result(r.doc))
    const current = library.get(q.focus || hits[0]?.id)
    const selected = current ? result(current) : null
    const chunks = (current?.note.chunks ?? []).map(chunk => ({ chunk, score: priority(chunk) }))
      .sort((a,b) => b.score - a.score || a.chunk.position - b.chunk.position)
    const { page: section, pages: sections } = paginate(chunks.length, 10, q.section)
    const passages = chunks.slice(section * 10, section * 10 + 10).map(c => ({ ...c.chunk, text: preview(c.chunk.text) }))
    const focus = selected?.id ?? ''
    const path = route(focus, q.target)
    /** @param {string} id */
    const node = id => ({ id, title: library.get(id)?.note.title ?? '' })
    // A bounded neighborhood keeps very large workspaces navigable.
    const ids = new Set([focus, ...path.slice(0, 18)].filter(Boolean))
    for (const id of ids) {
      for (const neighbor of graph.get(id)?.keys() ?? []) {
        if (ids.size >= 19) break
        ids.add(neighbor)
      }
    }
    const edges = new Set()
    for (const id of ids) for (const [other, edge] of graph.get(id) ?? []) if (ids.has(other)) edges.add(edge)
    return { stats, hits, count: ranked.length, pages, page, selected, passages, section, sections, nodes: [...ids].map(node),
      edges: [...edges], route: path.slice(0, 200).map(node),
      tags: [...tags].sort((a,b) => b[1] - a[1]).slice(0, 12).map(([name]) => name) }
  }

  /** @param {Command} command */
  return function execute(command) {
    switch (command.op) {
      case 'sync': {
        staging = new Map()
        const dirty = new Set(command.dirty)
        const missing = []
        for (const row of command.catalog) {
          const old = library.get(row.id)
          if (old && !dirty.has(row.id) && old.note.updatedAt === row.updatedAt && old.note.path === row.path
            && old.note.title === row.title && old.note.parentId === row.parentId) staging.set(row.id, old)
          else missing.push(row.id)
        }
        return missing
      }
      case 'batch':
        for (const note of command.notes) staging.set(note.id, index(note))
        return command.notes.length
      case 'build': build(); return stats.total
      case 'query': return query(command.query)
    }
  }
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
/** @param {string} text */
function preview(text) {
  let n = 0
  for (const { index } of graphemes.segment(text)) if (n++ === 420) return text.slice(0, index) + '…'
  return text
}

if (parentPort) {
  const port = parentPort
  const execute = createIndex()
  port.on('message', ({ id, command }) => {
    try { port.postMessage({ id, value: execute(command) }) }
    catch { port.postMessage({ id, error: '无法处理索引请求，请重新构建。' }) }
  })
}
module.exports = { createIndex, preview }
