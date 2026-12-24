'use strict'

const { Worker } = require('node:worker_threads')
const { join } = require('node:path')
const { setImmediate: yieldToHost } = require('node:timers/promises')
const { registerProjects } = require('./projects.cjs')

/** @typedef {import('../../src/shared/system-plugin-sdk').FullTrustPluginContext} Context */
/** @typedef {import('../../src/shared/system-plugin-sdk').SystemPluginServiceRpcJson} Json */
/** @typedef {import('./types').Note} Note */
/** @typedef {import('./types').Command} Command */
/** @typedef {import('./types').Progress} Progress */

/** @param {import('../../src/shared/contracts').DocumentDetail} doc @param {string|null} parentId @returns {Note} */
function extract(doc, parentId) {
  const { id, title, path, updatedAt, summary } = doc
  const chunks = doc.blocks.flatMap((b, i) => {
    if (!b.content.trim() || !/^(text|paragraph|heading-[1-6]|quote|todo|numbered-todo|bulleted-list|numbered-list)$/.test(b.type)) return []
    return [{ id: b.id, position: i + 1, text: b.content.trim(), tags: b.tags ?? [],
      task: (b.type === 'todo' || b.type === 'numbered-todo') && !b.checked }]
  })
  return { id, title, path, updatedAt, summary, chunks, parentId, links: doc.outgoingLinks.map(link => link.id) }
}

/** @param {Context} api */
function registerIndex(api) {
  /** @type {Worker | undefined} */
  let worker
  let disposed = false, serial = 0, generation = 0
  /** @type {Set<string>} */
  const changed = new Set()
  /** @type {Progress} */
  const status = { stage: 'idle', dirty: false, done: 0, total: 0, ms: 0, revision: 0 }
  /** @type {Map<number,{resolve:(value:unknown)=>void; reject:(err:Error)=>void; timer:ReturnType<typeof setTimeout>}>} */
  const pending = new Map()

  function stop() {
    const previous = worker
    worker = undefined
    if (previous) void previous.terminate()
    for (const { timer, reject } of pending.values()) {
      clearTimeout(timer)
      reject(new Error('索引工作线程已停止，请重新构建。'))
    }
    pending.clear()
  }
  function start() {
    const instance = new Worker(join(__dirname, 'indexer.cjs'), { execArgv: [] })
    worker = instance
    function failed() {
      if (worker !== instance) return
      stop()
      status.stage = 'failed'
    }
    instance.on('error', failed)
    instance.once('exit', failed)
    instance.on('message', ({ id, value, error }) => {
      if (worker !== instance) return
      const task = pending.get(id)
      if (!task) return
      pending.delete(id)
      clearTimeout(task.timer)
      if (error) task.reject(new Error(error))
      else task.resolve(value)
    })
    return instance
  }
  /** @param {Command} command @returns {Promise<unknown>} */
  function request(command) {
    if (disposed) throw new Error('插件已停用。')
    const active = worker ?? start()
    const id = ++serial
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('索引处理超时，请重试。'))
      }, command.op === 'query' ? 12000 : 60000)
      pending.set(id, { resolve, reject, timer })
      try { active.postMessage({ id, command }) }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error) }
    })
  }
  async function refresh(full = false) {
    const ticket = ++generation
    status.stage = 'reading'
    status.dirty = false
    status.done = status.total = 0
    const started = Date.now()
    try {
      const catalog = api.documents.list().map(({ id, title, updatedAt, path, parentId }) => ({ id, title, updatedAt, path, parentId }))
      const parents = new Map(catalog.map(item => [item.id, item.parentId]))
      const dirty = full ? [...parents.keys()] : [...changed]
      changed.clear()
      const ids = /** @type {string[]} */ (await request({ op: 'sync', catalog, dirty }))
      status.total = ids.length
      let cursor = 0
      while (cursor < ids.length) {
        if (ticket !== generation) return
        const notes = []
        const until = Date.now() + 8
        do {
          const id = ids[cursor++]
          const note = api.documents.get(id)
          if (note) notes.push(extract(note, parents.get(id) ?? null))
        } while (cursor < ids.length && notes.length < 24 && Date.now() < until)
        await request({ op: 'batch', notes })
        if (ticket !== generation) return
        status.done = cursor
        await yieldToHost()
      }
      if (ticket !== generation) return
      await request({ op: 'build' })
      if (ticket !== generation) return
      status.stage = 'ready'
      status.revision++
      status.ms = Date.now() - started
    } catch {
      if (ticket === generation) { stop(); status.stage = 'failed' }
    }
  }
  api.registerDisposable(api.events.subscribe(event => {
    if (!event.type.startsWith('document.') || status.stage === 'idle') return
    status.dirty = true
    if ('documentId' in event && event.documentId) changed.add(event.documentId)
    if ('affectedDocumentIds' in event) for (const id of event.affectedDocumentIds ?? []) changed.add(id)
  }), 'Atlas document invalidation')
  api.registerDisposable(() => { disposed = true; generation++; stop() }, 'Atlas worker')
  api.renderer.handle('sync', input => {
    if (status.stage !== 'reading') void refresh(input === 'full')
    return { ...status }
  })
  api.renderer.handle('progress', () => ({ ...status }))
  api.renderer.handle('focus', input => {
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.documentId !== 'string'
      || !api.documents.get(input.documentId)) throw new Error('当前文档已失效。')
    changed.add(input.documentId)
    return null
  })
  api.renderer.handle('release', () => {
    generation++
    stop()
    changed.clear()
    status.stage = 'idle'
    status.dirty = false
    return null
  })
  api.renderer.handle('query', async input => {
    if (status.stage !== 'ready') throw new Error('请等待索引完成。')
    if (!input || Array.isArray(input) || typeof input !== 'object') throw new Error('查询无效。')
    const { query, filter, focus, target, page, section } = input
    return /** @type {Json} */ (await request({ op: 'query', query: {
      query: String(query ?? '').slice(0, 180), filter: String(filter ?? ''),
      focus: String(focus ?? ''), target: String(target ?? ''),
      page: Number(page) | 0, section: Number(section) | 0
    } }))
  })
}

/** @type {import('../../src/shared/system-plugin-sdk').SystemPluginLifecycle<Context>} */
module.exports = {
  activate(api) {
    registerIndex(api)
    registerProjects(api)
  }
}
