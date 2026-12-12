import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { KnowbookStore } from '../src/main/database/store'

// Use the same Store entry point as Main. In particular, the legacy reader
// computes a different, much cheaper backup revision.
const documents = 20_000
const untitled = 500
const links = 100
const warmups = 2
const samples = 9
const metrics: Array<{ operation: string; first_ms: string; median_ms: string; p95_ms: string }> = []

function measure<T>(operation: string, run: (iteration: number) => T, verify: (value: T, iteration: number) => void) {
  const times: number[] = []
  for (let i = 0; i < warmups + samples; i++) {
    const start = performance.now()
    const value = run(i)
    times.push(performance.now() - start)
    verify(value, i)
  }
  const sorted = times.slice(warmups).sort((a, b) => a - b)
  metrics.push({ operation, first_ms: times[0].toFixed(4), median_ms: sorted[Math.floor(samples / 2)].toFixed(4),
    p95_ms: sorted[Math.ceil(0.95 * samples) - 1].toFixed(4) })
}

function id(index: number) {
  return 'f32a6c2f-3657-4f2b-950a-' + index.toString(16).padStart(12, '0')
}

function seed(store: KnowbookStore) {
  const db = store.getUnsafeDatabaseHandle()
  const insertDocument = db.prepare(`INSERT INTO documents (id, title, slug, parent_id, path, sort_order, created_at, updated_at)
    VALUES (@id, @title, @id, @parent, @path, @i, @at, @at)`)
  const insertBlock = db.prepare(`INSERT INTO blocks (id, document_id, sort_order, type, content, created_at, updated_at)
    VALUES (?, ?, 0, 'paragraph', ?, ?, ?)`)
  const at = '2026-01-01T00:00:00.000Z'
  // Plain paragraphs only, with all production FTS, statistics and identity
  // triggers active. Links below go through the full document writer.
  store.runInTransaction(() => {
    for (let i = 0; i < documents; i++) {
      const parent = i > 0 && i <= documents / 10 ? id(0) : null
      const suffix = i - (documents - untitled)
      const title = i === 0 ? '文件夹' : suffix < 0 ? '笔记 Note ' + i : suffix ? 'Untitled ' + suffix : 'Untitled'
      insertDocument.run({ id: id(i), title, parent, path: parent ? '文件夹/' + title : title, at, i })
      insertBlock.run(id(documents + i), id(i), '笔记正文 ' + i + (i % 97 === 0 ? ' 主题 needle' : ''), at, at)
    }
  })
  assert.equal(store.getDocumentCount(), documents)
}

function benchmark(store: KnowbookStore) {
  const note = store.getDocumentDetail(id(documents - untitled - 1))!
  for (const query of ['', '笔记', '主题']) {
    measure('suggest ' + (query || '(empty)'), () => store.getDocumentSuggestions(query, note.id), rows => {
      assert.equal(rows.length, query === '主题' ? 0 : 8)
      assert.ok(rows.every(row => row.id !== note.id && row.title.startsWith(query)))
    })
  }
  for (const query of ['笔记', '主题', 'needle']) {
    measure('quick search ' + query, () => store.searchDocuments(query), rows => {
      assert.equal(rows.length, query === '笔记' ? 25 : 20)
      assert.ok(rows.every(row => (row.matchType === 'title' ? row.documentTitle : row.snippet).includes(query)))
    })
  }
  measure('search facets', () => store.getSearchFacets(), facets => assert.deepEqual(facets, { tags: [], blockTypes: ['paragraph'] }))
  for (const query of ['', '笔记', 'needle']) {
    measure('workspace search ' + (query || '(empty)'), i => store.searchWorkspace({ query, page: 1 + i % 3 }), (page, i) => {
      assert.equal(page.total, query === 'needle' ? Math.ceil(documents / 97) : 2 * documents - (query ? untitled + 1 : 0))
      assert.equal(page.page, 1 + i % 3)
      assert.equal(page.items.length, 25)
    })
  }
  let revision: string | undefined
  measure('backup revision, no edits', () => store.getBackupRevision(), result => {
    assert.match(result, /^[a-f0-9]{64}$/)
    revision ??= result
    assert.equal(result, revision)
  })
  const body = Array.from({ length: links }, (_, i) => ({
    ...note.blocks[0], id: id(documents * 2 + i), content: '[[笔记 note ' + (i + 1) + ']]'
  }))
  store.updateDocument(note.id, { ...note, blocks: body })
  assert.notEqual(store.getBackupRevision(), revision)
  measure('check 100 Wiki links', () => store.checkDocumentLinks(note.id, () => null), report => {
    assert.equal(report.checkedCount, links)
    assert.deepEqual(report.issues, [])
  })
  measure('edit note with 100 Wiki links', i => store.updateDocument(note.id, {
    ...note, blocks: [{ ...body[0], content: body[0].content + ' edit ' + i }, ...body.slice(1)]
  }), (_, i) => {
    const saved = store.getDocumentDetail(note.id)!
    assert.equal(saved.blocks[0].content, body[0].content + ' edit ' + i)
    assert.equal(saved.outgoingLinks.length, links)
  })
  measure('create next Untitled', () => store.createDocument(null), (docId, i) => {
    assert.equal(store.getDocumentDetail(docId)?.title, 'Untitled ' + (untitled + i))
  })
  console.log({ documents, untitled, links, warmups, samples, electron: process.versions.electron })
  console.table(metrics)
}

// The Playwright runner needs Electron's native SQLite ABI to seed its own
// empty profile. Never open an existing storage directory in either mode.
const forElectron = process.argv[2] === '--prepare-profile'
const root = forElectron ? process.argv[3] : mkdtempSync(join(tmpdir(), 'knowbook-workspace-benchmark-'))
if (forElectron) mkdirSync(join(root, 'storage'))
const database = forElectron ? join(root, 'storage', 'knowbook.db') : join(root, 'workspace.db')
const store = KnowbookStore.openCanonicalRuntime(database, false)
try {
  seed(store)
  if (forElectron) {
    console.log(JSON.stringify({ documents, untitled, parent: id(0), warmups, samples }))
  } else {
    benchmark(store)
  }
} finally {
  store.destroy()
  if (!forElectron) rmSync(root, { recursive: true, force: true })
}
