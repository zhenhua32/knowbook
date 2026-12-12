import assert from 'node:assert/strict'
import { register } from 'node:module'
import { performance } from 'node:perf_hooks'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { adaptCatalogRecords } from '../src/renderer/src/features/database/model/databaseAdapters'
import { applyDatabaseView } from '../src/renderer/src/features/database/model/databaseFilters'
import { DATABASE_SYSTEM_FIELD_IDS } from '../src/shared/database-workspace'
import type { DatabaseEntity, DocumentCatalogEntry, DocumentDatabase } from '../src/shared/contracts'

// Isolate React rendering and record preparation from IPC, layout and paint.
register(`data:text/javascript,${encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  }
`)}`, import.meta.url)
const { DatabaseWorkspace } = await import('../src/renderer/src/features/database/DatabaseWorkspace')

const at = '2026-01-01T00:00:00.000Z'
const documents: DocumentCatalogEntry[] = Array.from({ length: 10_000 }, (_, i) => ({
  id: 'doc-' + i, title: '笔记 ' + i, path: '目录/笔记 ' + i, summary: '', parentId: null, parentTitle: null,
  updatedAt: at, blockCount: 1, linkCount: 0, childCount: 0, fieldValues: {}
}))

function measure(kind: DocumentDatabase['kind']) {
  const database = { id: 'db', name: '资料库', kind, description: '', createdAt: at, updatedAt: at }
  const custom = kind === 'custom'
  const entities: DatabaseEntity[] = Array.from({ length: custom ? 2_000 : 10_000 }, (_, i) => ({
    id: 'record-' + i, title: '记录 ' + i, databaseId: database.id, createdAt: at, updatedAt: at, fieldValues: {},
    documentId: custom && i % 2 === 0 ? documents[documents.length - i - 1].id : null
  }))
  // The paged catalog also contains placeholder rows for detached entities.
  const catalogDocuments = custom ? documents : [...documents, ...entities.map(entity => ({
    ...documents[0], id: entity.id, title: database.name, path: database.name, blockCount: 0
  }))]
  const props = {
    currentDatabaseId: database.id, activeViewId: '', databases: [database], savedViews: [], locale: 'zh-CN',
    catalogColumns: [], catalogDocuments, entities, selectedColumns: [], selectedRecordIds: [],
    onActiveViewIdChange() {}, onCurrentDatabaseIdChange() {}, onSelectedRecordIdsChange() {},
    onOpenDocument() {}, onMessage() {}, async onRefresh() {}
  }
  const times: number[] = []
  let options = 0
  for (let i = 0; i < 7; i++) {
    const start = performance.now()
    const html = renderToStaticMarkup(createElement(DatabaseWorkspace, props))
    times.push(performance.now() - start)
    assert.equal(html.match(/data-dbw-record-id=/g)?.length, 27)
    assert.ok(html.includes(custom ? '目录/笔记 9999' : '笔记 0'))
    options = html.match(/<option\b/g)?.length ?? 0
  }
  const sorted = times.slice(2).sort((a, b) => a - b)
  return { kind, documents: documents.length, entities: entities.length, options, first_ms: times[0].toFixed(2),
    median_ms: sorted[2].toFixed(2), p95_ms: sorted[4].toFixed(2) }
}

function measureSort() {
  const records = adaptCatalogRecords('db', documents.map((_, i) => documents[(i * 7919) % documents.length]))
  const times: number[] = []
  for (let i = 0; i < 7; i++) {
    const start = performance.now()
    const sorted = applyDatabaseView(records, [], '', { operator: 'and', rules: [] },
      [{ fieldId: DATABASE_SYSTEM_FIELD_IDS.title, direction: 'asc' }])
    times.push(performance.now() - start)
    assert.ok(sorted.every((record, index) => record.id === documents[index].id))
  }
  const sorted = times.slice(2).sort((a, b) => a - b)
  return { kind: 'title sort', documents: documents.length, first_ms: times[0].toFixed(2),
    median_ms: sorted[2].toFixed(2), p95_ms: sorted[4].toFixed(2) }
}

console.table([measure('custom'), measure('document-catalog'), measureSort()])
