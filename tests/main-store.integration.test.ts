import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KnowbookStore } from '../src/main/database/store.ts'
import type { DocumentCatalogEntry, DocumentDetail, UpdateDocumentInput } from '../src/shared/contracts.ts'

function withStore(run: (store: KnowbookStore, backupRoot: string) => void): void {
  const tempRoot = mkdtempSync(join(tmpdir(), 'knowbook-store-test-'))
  const databasePath = join(tempRoot, 'knowbook.sqlite')
  const backupRoot = join(tempRoot, 'backup')
  const store = new KnowbookStore(databasePath)

  try {
    run(store, backupRoot)
  } finally {
    store.destroy()
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

function byPath(entries: DocumentCatalogEntry[], path: string): DocumentCatalogEntry {
  const found = entries.find((entry) => entry.path === path)
  assert.ok(found, `expected catalog entry at path: ${path}`)
  return found
}

function byDocumentId(detail: DocumentDetail, blockId: string) {
  const found = detail.blocks.find((block) => block.id === blockId)
  assert.ok(found, `expected block id to exist: ${blockId}`)
  return found
}

test('KnowbookStore seeds baseline data and creates sibling documents with unique titles', () => {
  withStore((store, backupRoot) => {
    const initialCatalog = store.getHomeData(backupRoot).documentCatalog
    const product = byPath(initialCatalog, 'Home/Product')

    const firstId = store.createDocument(product.id)
    const secondId = store.createDocument(product.id)

    const catalog = store.getHomeData(backupRoot).documentCatalog
    const first = catalog.find((entry) => entry.id === firstId)
    const second = catalog.find((entry) => entry.id === secondId)

    assert.equal(first?.path, 'Home/Product/Untitled')
    assert.equal(second?.path, 'Home/Product/Untitled 1')
  })
})

test('sibling numbering fills the first gap with SQLite NOCASE and literal punctuation, respecting parent and current ID', () => {
  withStore(store => {
    const create = (title: string, parentId: string | null = null) => store.createQuickNote({ title, parentId, content: 'Text' })
    const title = 'A%_📝'
    const parent = create(title)
    create('a%_📝 1')
    create('a%_📝 02')
    create('a%_📝 3')
    create('AZZ📝 2')
    assert.equal(store.getDocumentDetail(create(title, parent))?.path, title + '/' + title)
    const second = create(title)
    const detail = store.getDocumentDetail(second)!
    assert.equal(detail.title, title + ' 2')
    store.updateDocument(second, { ...detail, title: 'a%_📝' })
    assert.equal(store.getDocumentDetail(second)?.title, 'a%_📝 2')
    assert.equal(store.getDocumentDetail(create(title))?.title, title + ' 4')
    create('Ä')
    assert.equal(store.getDocumentDetail(create('ä'))?.title, 'ä')
  })
})

test('startup document index excludes database-only catalog fields', () => {
  withStore((store) => {
    const index = store.getDocumentIndex()
    const home = index.find((entry) => entry.path === 'Home')

    assert.ok(home)
    assert.deepEqual(Object.keys(home).sort(), ['id', 'parentId', 'path', 'title', 'updatedAt'])
    assert.equal('summary' in home, false)
    assert.equal('fieldValues' in home, false)
  })
})

test('document catalog pages preserve full catalog ordering and field values', () => {
  withStore((store, backupRoot) => {
    const defaultDatabase = store.getDatabases()[0]
    assert.ok(defaultDatabase)
    const statusColumn = store.createDocumentDatabaseColumn({
      databaseId: defaultDatabase.id,
      name: 'Paged status',
      type: 'text'
    })
    const home = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home')
    store.updateDocumentDatabaseValue({
      documentId: home.id,
      columnId: statusColumn.id,
      value: 'document value'
    })
    store.createDatabaseEntity({
      databaseId: defaultDatabase.id,
      fieldValues: {
        [statusColumn.id]: 'entity value'
      }
    })

    const expected = store.getDocumentCatalog(defaultDatabase.id)
    const actual: DocumentCatalogEntry[] = []
    let offset = 0

    while (true) {
      const page = store.getDocumentCatalogPage({
        databaseId: defaultDatabase.id,
        limit: 2,
        offset
      })
      actual.push(...page.entries)
      if (page.nextOffset === null) {
        assert.equal(page.total, expected.length)
        break
      }
      offset = page.nextOffset
    }

    assert.deepEqual(actual, expected)
  })
})

test('updateDocument prevents path injection and resolves sibling title collisions', () => {
  withStore((store, backupRoot) => {
    const product = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home/Product')
    const firstId = store.createDocument(product.id)
    const secondId = store.createDocument(product.id)
    const blocks = [{ type: 'paragraph' as const, content: 'content', checked: false, depth: 0 }]

    store.updateDocument(firstId, { title: 'Specs', summary: '', blocks })
    store.updateDocument(secondId, { title: 'specs', summary: '', blocks })

    assert.equal(store.getDocumentSnapshot(firstId)?.path, 'Home/Product/Specs')
    assert.equal(store.getDocumentSnapshot(secondId)?.path, 'Home/Product/specs 1')
    assert.throws(
      () => store.updateDocument(secondId, { title: '../../outside', summary: '', blocks }),
      /cannot contain path separators/
    )
  })
})

test('updateDocument preserves explicitly added empty blocks', () => {
  withStore((store, backupRoot) => {
    const product = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home/Product')
    const documentId = store.createDocument(product.id)

    store.updateDocument(documentId, {
      title: 'Draft with empty row',
      summary: '',
      blocks: [
        { id: 'content-block', type: 'paragraph', content: 'First row', checked: false, depth: 0 },
        { id: 'empty-block', type: 'paragraph', content: '', checked: false, depth: 0 }
      ]
    })

    const detail = store.getDocumentDetail(documentId)
    assert.ok(detail)
    assert.deepEqual(
      detail.blocks.map(({ id, type, content }) => ({ id, type, content })),
      [
        { id: 'content-block', type: 'paragraph', content: 'First row' },
        { id: 'empty-block', type: 'paragraph', content: '' }
      ]
    )
  })
})

test('getIncrementalDocumentUpdate matches the full home projection after a content-only save', () => {
  withStore((store, backupRoot) => {
    const initialHome = store.getHomeData(backupRoot)
    const roadmap = byPath(initialHome.documentCatalog, 'Home/Product/Roadmap')
    const status = store.createDocumentDatabaseColumn({
      name: 'Status',
      type: 'select',
      options: ['Draft', 'Done']
    })
    store.updateDocumentDatabaseValue({
      documentId: roadmap.id,
      columnId: status.id,
      value: 'Done'
    })
    store.updateDocument(roadmap.id, {
      title: roadmap.title,
      summary: 'Incrementally refreshed',
      blocks: [{
        type: 'paragraph',
        content: 'One updated block',
        checked: false,
        depth: 0
      }]
    })
    store.recordWorkspaceEvent({
      type: 'document.updated',
      title: 'Document saved',
      description: 'Saved changes.',
      documentId: roadmap.id
    })

    const incremental = store.getIncrementalDocumentUpdate(roadmap.id, backupRoot)
    const fullHome = store.getHomeData(backupRoot)

    assert.deepEqual(
      incremental.catalogEntry,
      fullHome.documentCatalog.find((entry) => entry.id === roadmap.id)
    )
    assert.deepEqual(incremental.summary, fullHome.summary)
    assert.deepEqual(incremental.recentDocuments, fullHome.recentDocuments)
    assert.deepEqual(incremental.recentEvents, fullHome.recentEvents)
    assert.equal(incremental.document.summary, 'Incrementally refreshed')
    assert.equal(incremental.catalogEntry.fieldValues[status.id], 'Done')
  })
})

test('updateDocument leaves persisted timestamps unchanged for an unchanged save', () => {
  withStore((store, backupRoot) => {
    const document = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home/Product/Roadmap')
    const before = store.getDocumentDetail(document.id)
    assert.ok(before)

    store.updateDocument(document.id, {
      title: before.title,
      summary: before.summary,
      blocks: before.blocks
    })

    const after = store.getDocumentDetail(document.id)
    assert.ok(after)
    assert.equal(after.updatedAt, before.updatedAt)
    assert.deepEqual(after.blocks, before.blocks)
  })
})

test('updateDocument rewrites descendant paths and normalizes parentBlockId relationships', () => {
  withStore((store, backupRoot) => {
    const initialCatalog = store.getHomeData(backupRoot).documentCatalog
    const product = byPath(initialCatalog, 'Home/Product')

    const parentId = store.createDocument(product.id)
    const childId = store.createDocument(parentId)

    const input: UpdateDocumentInput = {
      title: 'Specs',
      summary: 'Implementation details',
      blocks: [
        { id: 'root-block', type: 'bulleted-list', content: 'Specs', checked: false, depth: 0 },
        {
          id: 'child-block',
          type: 'bulleted-list',
          content: 'Milestone',
          checked: false,
          depth: 0,
          parentBlockId: 'root-block',
          tags: ['phase-1', 'phase-1', '']
        }
      ]
    }

    const affected = store.updateDocument(parentId, input)
    assert.equal(new Set(affected).has(parentId), true)
    assert.equal(new Set(affected).has(childId), true)

    const parentSnapshot = store.getDocumentSnapshot(parentId)
    const childSnapshot = store.getDocumentSnapshot(childId)
    assert.equal(parentSnapshot?.path, 'Home/Product/Specs')
    assert.equal(childSnapshot?.path, 'Home/Product/Specs/Untitled')

    const parentDetail = store.getDocumentDetail(parentId)
    assert.ok(parentDetail)
    const childBlock = byDocumentId(parentDetail, 'child-block')
    assert.equal(childBlock.depth, 1)
    assert.equal(childBlock.parentBlockId, 'root-block')
    assert.deepEqual(childBlock.tags, ['phase-1'])
  })
})

test('document path rewrites only replace the leading subtree prefix', () => {
  withStore((store, backupRoot) => {
    const rootId = store.createDocument(null)
    const middleId = store.createDocument(rootId)
    const repeatedRootId = store.createDocument(middleId)
    const leafId = store.createDocument(repeatedRootId)
    const targetId = store.createDocument(null)
    const blocks = [{ type: 'paragraph' as const, content: 'content', checked: false, depth: 0 }]

    store.updateDocument(rootId, { title: 'Alpha', summary: '', blocks })
    store.updateDocument(middleId, { title: 'Middle', summary: '', blocks })
    store.updateDocument(repeatedRootId, { title: 'Alpha', summary: '', blocks })
    store.updateDocument(leafId, { title: 'Leaf', summary: '', blocks })
    store.updateDocument(targetId, { title: 'Target', summary: '', blocks })

    store.updateDocument(rootId, { title: 'Renamed', summary: '', blocks })
    assert.equal(store.getDocumentSnapshot(leafId)?.path, 'Renamed/Middle/Alpha/Leaf')

    store.updateDocument(rootId, { title: 'Alpha', summary: '', blocks })
    store.moveDocument(rootId, targetId)
    assert.equal(store.getDocumentSnapshot(leafId)?.path, 'Target/Alpha/Middle/Alpha/Leaf')

    store.moveDocument(rootId, null)
    store.deleteDocument(rootId)
    assert.equal(store.getDocumentSnapshot(leafId)?.path, 'Middle/Alpha/Leaf')
    assert.equal(store.getDocumentSnapshot(middleId)?.parentId, null)
  })
})

test('moveDocument blocks invalid subtree moves and supports moving to root', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const product = byPath(catalog, 'Home/Product')
    const roadmap = byPath(catalog, 'Home/Product/Roadmap')

    assert.throws(() => store.moveDocument(product.id, roadmap.id), /own subtree/)

    const affected = store.moveDocument(roadmap.id, null)
    assert.equal(affected.includes(roadmap.id), true)

    const roadmapSnapshot = store.getDocumentSnapshot(roadmap.id)
    assert.equal(roadmapSnapshot?.path, 'Roadmap')
    assert.equal(roadmapSnapshot?.parentId, null)
  })
})

test('document database values are validated and pruned when options change', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')

    const statusColumn = store.createDocumentDatabaseColumn({
      name: 'Status',
      type: 'select',
      options: ['Todo', 'Done']
    })

    assert.throws(() => {
      store.updateDocumentDatabaseValue({
        documentId: home.id,
        columnId: statusColumn.id,
        value: 'Invalid'
      })
    }, /not a valid option/)

    store.updateDocumentDatabaseValue({
      documentId: home.id,
      columnId: statusColumn.id,
      value: 'Todo'
    })

    store.updateDocumentDatabaseColumnOptions({
      columnId: statusColumn.id,
      options: ['Done']
    })

    const tagsColumn = store.createDocumentDatabaseColumn({
      name: 'Tags',
      type: 'multi-select',
      options: ['AI', 'UX']
    })

    store.updateDocumentDatabaseValue({
      documentId: home.id,
      columnId: tagsColumn.id,
      value: ['AI', 'UX']
    })

    store.updateDocumentDatabaseColumnOptions({
      columnId: tagsColumn.id,
      options: ['AI']
    })

    const latestHome = store
      .getHomeData(backupRoot)
      .documentCatalog
      .find((entry) => entry.id === home.id)

    assert.ok(latestHome)
    assert.equal(latestHome.fieldValues[statusColumn.id], undefined)
    assert.deepEqual(latestHome.fieldValues[tagsColumn.id], ['AI'])
  })
})

test('document database columns and standalone entities stay isolated per database', () => {
  withStore((store, backupRoot) => {
    const initialHome = store.getHomeData(backupRoot)
    const defaultCatalogCount = initialHome.documentCatalog.length
    const defaultDatabaseColumnsBefore = initialHome.databaseColumns

    const projectsDatabase = store.createDatabase({
      name: 'Projects',
      description: 'Project tracking'
    })

    const defaultColumn = store.createDocumentDatabaseColumn({ name: 'Status', type: 'text' })
    const projectsColumn = store.createDocumentDatabaseColumn({
      databaseId: projectsDatabase.id,
      name: 'Owner',
      type: 'text'
    })

    const projectEntity = store.createDatabaseEntity({
      databaseId: projectsDatabase.id,
      fieldValues: { [projectsColumn.id]: 'Alice' }
    })

    const refreshedHome = store.getHomeData(backupRoot)
    const projectColumns = store.getDocumentDatabaseColumns(projectsDatabase.id)
    const projectCatalog = store.getDocumentCatalog(projectsDatabase.id)
    const projectCatalogEntity = projectCatalog.find((entry) => entry.id === projectEntity.id)

    assert.equal(refreshedHome.databaseColumns.some((column) => column.id === defaultColumn.id), true)
    assert.equal(refreshedHome.databaseColumns.some((column) => column.id === projectsColumn.id), false)
    assert.equal(projectColumns.some((column) => column.id === projectsColumn.id), true)
    assert.equal(projectColumns.some((column) => column.id === defaultColumn.id), false)
    assert.equal(refreshedHome.documentCatalog.length, defaultCatalogCount)
    assert.equal(refreshedHome.databaseColumns.length, defaultDatabaseColumnsBefore.length + 1)
    assert.equal(projectEntity.documentId, null)
    assert.equal(projectEntity.fieldValues[projectsColumn.id], 'Alice')
    assert.equal(projectCatalogEntity?.fieldValues[projectsColumn.id], 'Alice')
    assert.equal(store.getDatabaseEntities(projectsDatabase.id)[0]?.fieldValues[projectsColumn.id], 'Alice')
  })
})

test('store installs indexes used by the home data projection', () => {
  withStore((store) => {
    const database = (store as unknown as {
      db: {
        prepare: (sql: string) => {
          all: (...params: unknown[]) => Array<{ name: string }>
        }
      }
    }).db
    const indexes = new Set(
      database.prepare(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'index'
          AND name IN (
            'idx_documents_updated_at',
            'idx_database_entities_database_updated',
            'idx_document_database_columns_database_sort',
            'idx_document_database_values_column_id'
          )
      `).all().map((row) => row.name)
    )

    assert.deepEqual(indexes, new Set([
      'idx_documents_updated_at',
      'idx_database_entities_database_updated',
      'idx_document_database_columns_database_sort',
      'idx_document_database_values_column_id'
    ]))
  })
})

test('document statistics stay synchronized through document, block, and link mutations', () => {
  withStore((store, backupRoot) => {
    const initialHome = store.getHomeData(backupRoot)
    const product = byPath(initialHome.documentCatalog, 'Home/Product')
    const roadmap = byPath(initialHome.documentCatalog, 'Home/Product/Roadmap')
    const initialProductChildren = product.childCount

    const childId = store.createDocument(product.id)
    let catalog = store.getHomeData(backupRoot).documentCatalog
    assert.equal(catalog.find((entry) => entry.id === product.id)?.childCount, initialProductChildren + 1)
    assert.equal(catalog.find((entry) => entry.id === childId)?.blockCount, 2)

    store.updateDocument(childId, {
      title: 'Statistics child',
      summary: '',
      blocks: [
        { id: 'statistics-link', type: 'paragraph', content: `[[${roadmap.path}]]`, checked: false, depth: 0 },
        { id: 'statistics-extra', type: 'paragraph', content: 'extra', checked: false, depth: 0 },
        { id: 'statistics-third', type: 'paragraph', content: 'third', checked: false, depth: 0 }
      ]
    })
    catalog = store.getHomeData(backupRoot).documentCatalog
    assert.equal(catalog.find((entry) => entry.id === childId)?.blockCount, 3)
    assert.equal(catalog.find((entry) => entry.id === childId)?.linkCount, 1)

    store.updateDocument(childId, {
      title: 'Statistics child',
      summary: '',
      blocks: [{ id: 'statistics-link', type: 'paragraph', content: 'link removed', checked: false, depth: 0 }]
    })
    store.moveDocument(childId, null)
    catalog = store.getHomeData(backupRoot).documentCatalog
    assert.equal(catalog.find((entry) => entry.id === childId)?.blockCount, 1)
    assert.equal(catalog.find((entry) => entry.id === childId)?.linkCount, 0)
    assert.equal(catalog.find((entry) => entry.id === product.id)?.childCount, initialProductChildren)

    store.deleteDocument(childId)
    assert.equal(store.getHomeData(backupRoot).documentCatalog.some((entry) => entry.id === childId), false)
  })
})

test('database entity writes are atomic when a field is invalid', () => {
  withStore((store) => {
    const database = store.createDatabase({ name: 'Atomic entities' })
    const column = store.createDocumentDatabaseColumn({
      databaseId: database.id,
      name: 'Owner',
      type: 'text'
    })
    const entity = store.createDatabaseEntity({
      databaseId: database.id,
      fieldValues: { [column.id]: 'Before' }
    })

    assert.throws(() => {
      store.createDatabaseEntity({
        databaseId: database.id,
        fieldValues: { [column.id]: 'Valid', missing: 'Invalid' }
      })
    }, /Database column not found/)
    assert.equal(store.getDatabaseEntities(database.id).length, 1)

    assert.throws(() => {
      store.updateDatabaseEntity({
        entityId: entity.id,
        fieldValues: { [column.id]: 'After', missing: 'Invalid' }
      })
    }, /Database column not found/)
    assert.equal(store.getDatabaseEntities(database.id)[0]?.fieldValues[column.id], 'Before')
  })
})

test('bulk database entity updates and deletes roll back as a unit', () => {
  withStore((store) => {
    const database = store.createDatabase({ name: 'Atomic bulk entities' })
    const column = store.createDocumentDatabaseColumn({
      databaseId: database.id,
      name: 'Owner',
      type: 'text'
    })
    const first = store.createDatabaseEntity({
      databaseId: database.id,
      fieldValues: { [column.id]: 'Alice' }
    })
    const second = store.createDatabaseEntity({
      databaseId: database.id,
      fieldValues: { [column.id]: 'Bob' }
    })

    assert.throws(() => {
      store.updateDatabaseEntities({
        updates: [
          { entityId: first.id, fieldValues: { [column.id]: 'Changed' } },
          { entityId: 'missing-entity', fieldValues: { [column.id]: 'Invalid' } }
        ]
      })
    }, /Database record not found/)
    assert.equal(
      store.getDatabaseEntities(database.id).find((entity) => entity.id === first.id)?.fieldValues[column.id],
      'Alice'
    )

    assert.throws(() => {
      store.deleteDatabaseEntities({
        entityIds: [first.id, 'missing-entity']
      })
    }, /Database record not found/)
    assert.deepEqual(
      new Set(store.getDatabaseEntities(database.id).map((entity) => entity.id)),
      new Set([first.id, second.id])
    )

    store.updateDatabaseEntities({
      updates: [
        { entityId: first.id, fieldValues: { [column.id]: 'Carol' } },
        { entityId: second.id, fieldValues: { [column.id]: 'Dave' } }
      ]
    })
    assert.deepEqual(
      new Set(store.getDatabaseEntities(database.id).map((entity) => entity.fieldValues[column.id])),
      new Set(['Carol', 'Dave'])
    )

    store.deleteDatabaseEntities({ entityIds: [first.id, second.id] })
    assert.deepEqual(store.getDatabaseEntities(database.id), [])
  })
})

test('standalone database saved views persist and update list controls', () => {
  withStore((store) => {
    const projectsDatabase = store.createDatabase({
      name: 'Projects',
      description: 'Project tracking'
    })

    const createdView = store.createDatabaseSavedView({
      databaseId: projectsDatabase.id,
      name: 'Beta table',
      filterQuery: 'beta',
      filterScope: '__document__',
      sortMode: 'created-asc',
      viewMode: 'table'
    })

    assert.equal(store.getDatabaseSavedViews(projectsDatabase.id).length, 1)
    assert.equal(createdView.filterQuery, 'beta')
    assert.equal(createdView.filterScope, '__document__')
    assert.equal(createdView.sortMode, 'created-asc')
    assert.equal(createdView.viewMode, 'table')
    assert.equal(createdView.config.layout, 'table')
    assert.equal(createdView.sortOrder, 0)

    assert.throws(() => {
      store.createDatabaseSavedView({
        databaseId: projectsDatabase.id,
        name: 'beta table'
      })
    }, /already exists/)

    const updatedView = store.updateDatabaseSavedView({
      viewId: createdView.id,
      filterQuery: 'alpha',
      filterScope: '',
      sortMode: 'updated-desc',
      viewMode: 'cards'
    })

    assert.equal(updatedView.name, 'Beta table')
    assert.equal(updatedView.filterQuery, 'alpha')
    assert.equal(updatedView.filterScope, '')
    assert.equal(updatedView.sortMode, 'updated-desc')
    assert.equal(updatedView.viewMode, 'cards')

    const secondView = store.createDatabaseSavedView({
      databaseId: projectsDatabase.id,
      name: 'Second view',
      viewMode: 'board'
    })
    assert.equal(secondView.sortOrder, 1)
    const reorderedViews = store.reorderDatabaseSavedViews({
      databaseId: projectsDatabase.id,
      viewIds: [secondView.id, createdView.id]
    })
    assert.deepEqual(reorderedViews.map((view) => view.id), [secondView.id, createdView.id])
    assert.deepEqual(reorderedViews.map((view) => view.sortOrder), [0, 1])
    assert.throws(() => {
      store.reorderDatabaseSavedViews({ databaseId: projectsDatabase.id, viewIds: [createdView.id] })
    }, /every view/)

    store.deleteDatabaseSavedView(createdView.id)
    store.deleteDatabaseSavedView(secondView.id)
    assert.deepEqual(store.getDatabaseSavedViews(projectsDatabase.id), [])
  })
})

test('deleteDatabase removes standalone database data but refuses the default database', () => {
  withStore((store) => {
    const defaultDatabase = store.getDatabases().find((database) => database.name === 'Default')
    assert.ok(defaultDatabase)

    const projectsDatabase = store.createDatabase({
      name: 'Projects',
      description: 'Project tracking'
    })
    const ownerColumn = store.createDocumentDatabaseColumn({
      databaseId: projectsDatabase.id,
      name: 'Owner',
      type: 'text'
    })

    store.createDatabaseSavedView({
      databaseId: projectsDatabase.id,
      name: 'Active projects'
    })
    store.createDatabaseEntity({
      databaseId: projectsDatabase.id,
      fieldValues: {
        [ownerColumn.id]: 'Alice'
      }
    })

    store.deleteDatabase(projectsDatabase.id)

    assert.equal(store.getDatabases().some((database) => database.id === projectsDatabase.id), false)
    assert.equal(store.getDatabaseEntities(projectsDatabase.id).length, 0)
    assert.throws(() => {
      store.getDatabaseSavedViews(projectsDatabase.id)
    }, /Database not found/)
    assert.throws(() => {
      store.deleteDatabase(defaultDatabase.id)
    }, /cannot be deleted/)
  })
})

test('links are re-synced after target title change', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')
    const product = byPath(catalog, 'Home/Product')
    const roadmap = byPath(catalog, 'Home/Product/Roadmap')
    const unrelatedSourceId = store.createDocument(home.id)

    store.updateDocument(unrelatedSourceId, {
      title: 'Unrelated Source',
      summary: '',
      blocks: [
        { type: 'paragraph', content: 'Keep this unrelated link: [[Home]]', checked: false, depth: 0 }
      ]
    })

    const productBefore = store.getDocumentDetail(product.id)
    const unrelatedBefore = store.getDocumentDetail(unrelatedSourceId)
    assert.ok(productBefore)
    assert.ok(unrelatedBefore)
    assert.equal(productBefore.outgoingLinks.some((item) => item.id === roadmap.id), true)
    assert.equal(unrelatedBefore.outgoingLinks.some((item) => item.id === home.id), true)

    const database = (store as unknown as { db: { exec: (sql: string) => void } }).db
    database.exec(`
      CREATE TRIGGER reject_unrelated_link_delete
      BEFORE DELETE ON links
      WHEN OLD.source_document_id = '${unrelatedSourceId}'
      BEGIN
        SELECT RAISE(ABORT, 'unrelated link deleted');
      END;
    `)

    store.updateDocument(roadmap.id, {
      title: 'Execution Plan',
      summary: 'Renamed roadmap',
      blocks: [
        { type: 'heading-1', content: 'Execution Plan', checked: false, depth: 0 }
      ]
    })

    const productAfter = store.getDocumentDetail(product.id)
    const unrelatedAfter = store.getDocumentDetail(unrelatedSourceId)
    assert.ok(productAfter)
    assert.ok(unrelatedAfter)
    assert.equal(productAfter.outgoingLinks.some((item) => item.id === roadmap.id && item.path === 'Home/Product/Execution Plan'), true)
    assert.ok(productAfter.blocks.some((block) => block.content.includes('[[Home/Product/Execution Plan]]')))
    assert.ok(store.getDocumentDetail(roadmap.id)!.backlinks.some((item) => item.id === product.id))
    assert.equal(unrelatedAfter.outgoingLinks.some((item) => item.id === home.id), true)
  })
})

test('createDocument does not rebuild existing unrelated links', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')
    const product = byPath(catalog, 'Home/Product')
    const roadmap = byPath(catalog, 'Home/Product/Roadmap')
    const productBefore = store.getDocumentDetail(product.id)
    assert.ok(productBefore)
    assert.equal(productBefore.outgoingLinks.some((item) => item.id === roadmap.id), true)

    const database = (store as unknown as { db: { exec: (sql: string) => void } }).db
    database.exec(`
      CREATE TRIGGER reject_existing_link_delete
      BEFORE DELETE ON links
      BEGIN
        SELECT RAISE(ABORT, 'existing link deleted');
      END;
    `)

    const createdId = store.createDocument(home.id)
    assert.ok(store.getDocumentSnapshot(createdId))

    const productAfter = store.getDocumentDetail(product.id)
    assert.ok(productAfter)
    assert.equal(productAfter.outgoingLinks.some((item) => item.id === roadmap.id), true)
  })
})

test('moveDocument rebuilds path references without touching unrelated sources', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')
    const roadmap = byPath(catalog, 'Home/Product/Roadmap')
    const pathSourceId = store.createDocument(home.id)
    const unrelatedSourceId = store.createDocument(home.id)

    store.updateDocument(pathSourceId, {
      title: 'Path Source',
      summary: '',
      blocks: [
        {
          type: 'paragraph',
          content: 'Path link: [[Home/Product/Roadmap]]. Title link: [[Roadmap]].',
          checked: false,
          depth: 0
        }
      ]
    })
    store.updateDocument(unrelatedSourceId, {
      title: 'Move Unrelated Source',
      summary: '',
      blocks: [
        { type: 'paragraph', content: 'Keep this unrelated link: [[Home]]', checked: false, depth: 0 }
      ]
    })

    const database = (store as unknown as { db: { exec: (sql: string) => void } }).db
    database.exec(`
      CREATE TRIGGER reject_move_unrelated_link_delete
      BEFORE DELETE ON links
      WHEN OLD.source_document_id = '${unrelatedSourceId}'
      BEGIN
        SELECT RAISE(ABORT, 'unrelated link deleted');
      END;
    `)

    store.moveDocument(roadmap.id, null)

    const pathSource = store.getDocumentDetail(pathSourceId)
    const unrelatedSource = store.getDocumentDetail(unrelatedSourceId)
    assert.ok(pathSource)
    assert.ok(unrelatedSource)
    assert.deepEqual(
      pathSource.outgoingLinks.filter((item) => item.id === roadmap.id).map((item) => item.label),
      ['Roadmap']
    )
    assert.equal(unrelatedSource.outgoingLinks.some((item) => item.id === home.id), true)
  })
})

test('content-only document updates rebuild links only for the edited source document', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')
    const product = byPath(catalog, 'Home/Product')
    const roadmap = byPath(catalog, 'Home/Product/Roadmap')
    const otherSourceId = store.createDocument(home.id)

    store.updateDocument(otherSourceId, {
      title: 'Other Source',
      summary: '',
      blocks: [
        { type: 'paragraph', content: 'Keep this unrelated link: [[Roadmap]]', checked: false, depth: 0 }
      ]
    })

    const database = (store as unknown as { db: { exec: (sql: string) => void } }).db
    database.exec(`
      CREATE TRIGGER reject_unrelated_link_delete
      BEFORE DELETE ON links
      WHEN OLD.source_document_id <> '${product.id}'
      BEGIN
        SELECT RAISE(ABORT, 'unrelated link deleted');
      END;
    `)

    store.updateDocument(product.id, {
      title: product.title,
      summary: 'Content-only update',
      blocks: [
        { type: 'paragraph', content: 'The edited source now links to [[Home]].', checked: false, depth: 0 }
      ]
    })

    const updatedProduct = store.getDocumentDetail(product.id)
    const otherSource = store.getDocumentDetail(otherSourceId)
    assert.ok(updatedProduct)
    assert.ok(otherSource)
    assert.equal(updatedProduct.outgoingLinks.some((item) => item.id === home.id), true)
    assert.equal(updatedProduct.outgoingLinks.some((item) => item.id === roadmap.id), false)
    assert.equal(otherSource.outgoingLinks.some((item) => item.id === roadmap.id), true)
  })
})

test('document suggestions and global search return expected ranked matches', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')

    const draftId = store.createDocument(home.id)
    store.updateDocument(draftId, {
      title: 'Alpha Note',
      summary: 'Contains keyword zeta',
      blocks: [
        { type: 'paragraph', content: 'zeta appears in block body', checked: false, depth: 0 }
      ]
    })

    const suggestions = store.getDocumentSuggestions('Alpha')
    assert.equal(suggestions.some((item) => item.id === draftId), true)

    const excludedSuggestions = store.getDocumentSuggestions('Alpha', draftId)
    assert.equal(excludedSuggestions.some((item) => item.id === draftId), false)

    const searchResults = store.searchDocuments('zeta')
    assert.equal(searchResults.length > 0, true)
    assert.equal(searchResults.some((item) => item.documentId === draftId && item.matchType === 'title'), true)
    assert.equal(searchResults.some((item) => item.documentId === draftId && item.matchType === 'block'), true)

    const detail = store.getDocumentDetail(draftId)
    assert.ok(detail)
    store.updateDocument(draftId, {
      title: detail.title,
      summary: 'Contains keyword omega',
      blocks: detail.blocks.map((block) => ({
        ...block,
        content: block.content.replaceAll('zeta', 'omega')
      }))
    })
    assert.equal(store.searchDocuments('zeta').some((item) => item.documentId === draftId), false)
    assert.equal(store.searchDocuments('omega').some((item) => item.documentId === draftId), true)
    assert.equal(
      store.getSemanticSearchCandidates({ query: 'omega' }).some((item) => item.documentId === draftId),
      true
    )
  })
})

test('updateDocument only writes blocks whose persisted fields changed', () => {
  withStore((store, backupRoot) => {
    const home = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home')
    const detail = store.getDocumentDetail(home.id)
    assert.ok(detail)
    assert.equal(detail.blocks.length > 1, true)

    const database = (store as unknown as { db: { exec: (sql: string) => void; prepare: (sql: string) => { get: () => unknown } } }).db
    database.exec(`
      CREATE TABLE block_update_audit (block_id TEXT NOT NULL);
      CREATE TRIGGER audit_block_update AFTER UPDATE ON blocks BEGIN
        INSERT INTO block_update_audit(block_id) VALUES (new.id);
      END;
    `)

    store.updateDocument(home.id, {
      title: detail.title,
      summary: detail.summary,
      blocks: detail.blocks.map((block, index) => ({
        ...block,
        content: index === 0 ? `${block.content} changed` : block.content
      }))
    })

    const updateCount = database.prepare('SELECT COUNT(*) AS count FROM block_update_audit').get() as { count: number }
    assert.equal(updateCount.count, 1)
  })
})

test('buildAiPrompt includes document context and optional related notes', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')

    const prompt = store.buildAiPrompt(
      {
        documentId: home.id,
        prompt: 'Summarize key points'
      },
      [
        {
          title: 'Reference',
          path: 'Home/Reference',
          summary: 'Reference summary',
          content: 'Reference content body'
        }
      ]
    )

    assert.equal(prompt.includes('Document title: Home'), true)
    assert.equal(prompt.includes('Related workspace context:'), true)
    assert.equal(prompt.includes('Context 1: Reference'), true)
    assert.equal(prompt.includes('User request: Summarize key points'), true)
    assert.equal(prompt.endsWith('User request: Summarize key points'), true)
    const { systemPrompt } = store.prepareAiQuestion({ documentId: home.id, prompt: 'Summarize key points' })
    assert.match(systemPrompt, /默认用简洁中文回答/)
    assert.match(systemPrompt, /用户要求的语言和格式/)
  })
})

test('database field serialization handles text/date/checkbox nullability and validation', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')

    const textColumn = store.createDocumentDatabaseColumn({ name: 'Notes', type: 'text' })
    const dateColumn = store.createDocumentDatabaseColumn({ name: 'Due', type: 'date' })
    const checkboxColumn = store.createDocumentDatabaseColumn({ name: 'Done', type: 'checkbox' })

    store.updateDocumentDatabaseValue({ documentId: home.id, columnId: textColumn.id, value: '  ' })
    store.updateDocumentDatabaseValue({ documentId: home.id, columnId: checkboxColumn.id, value: false })
    store.updateDocumentDatabaseValue({ documentId: home.id, columnId: dateColumn.id, value: '2026-05-02' })

    assert.throws(() => {
      store.updateDocumentDatabaseValue({ documentId: home.id, columnId: dateColumn.id, value: '05/02/2026' })
    }, /YYYY-MM-DD/)

    const updatedHome = store.getHomeData(backupRoot).documentCatalog.find((entry) => entry.id === home.id)
    assert.ok(updatedHome)
    assert.equal(updatedHome.fieldValues[textColumn.id], undefined)
    assert.equal(updatedHome.fieldValues[checkboxColumn.id], false)
    assert.equal(updatedHome.fieldValues[dateColumn.id], '2026-05-02')
  })
})

test('ai config persists defaults, api key, and auto-summary flag', () => {
  withStore((store) => {
    store.updateAiConfig({
      enabled: false,
      baseUrl: 'https://example.ai/v1',
      model: 'gpt-4.1-mini',
      autoSummaryOnSave: true,
      relatedNotesEnabled: true,
      apiKey: 'secret-key'
    })

    const config = store.getAiConfigPublic()
    assert.equal(config.enabled, false)
    assert.equal(config.baseUrl, 'https://example.ai/v1')
    assert.equal(config.autoSummaryOnSave, true)
    assert.equal(config.hasApiKey, true)

    store.updateAiConfig({
      enabled: false,
      baseUrl: 'https://example.ai/v1',
      model: 'gpt-4.1-mini',
      autoSummaryOnSave: true,
      relatedNotesEnabled: false,
      clearApiKey: true
    })
    assert.equal(store.getAiConfigPublic().hasApiKey, false)
  })
})

test('AI timeout defaults to 300 seconds, persists in seconds and tolerates older settings writers', () => {
  withStore((store, backupRoot) => {
    const config = { enabled: true, baseUrl: 'https://local.invalid/v1', model: 'local',
      autoSummaryOnSave: false, relatedNotesEnabled: true }
    assert.equal(store.getAiConfigPublic().timeoutSeconds, 300)
    store.updateAiConfig({ ...config, timeoutSeconds: 1, apiKey: 'test-key' })
    assert.equal(store.getHomeData(backupRoot).aiConfig.timeoutSeconds, 1)
    store.updateAiConfig({ ...config, timeoutSeconds: 86_400 })
    assert.equal(store.getSettingPublic('ai.timeoutSeconds'), '86400')
    store.updateAiConfig({ ...config, clearApiKey: true })
    assert.equal(store.getAiConfigPublic().timeoutSeconds, 86_400)
    for (const timeoutSeconds of [0, -1, 0.5, 86_401, Infinity, NaN, '10', null]) {
      assert.throws(() => store.updateAiConfig({ ...config, enabled: false, timeoutSeconds: timeoutSeconds as number }), /timeout/)
    }
    assert.deepEqual(store.getAiConfigPublic(), { ...config, hasApiKey: false, timeoutSeconds: 86_400 })
    for (const value of ['', '0', '-15', '1e3', '123s', '999999']) {
      store.saveSetting('ai.timeoutSeconds', value)
      assert.equal(store.getAiConfigPublic().timeoutSeconds, 300)
    }
  })
})

test('AI settings never replace invalid destinations or blank models with defaults, even with a saved key', () => {
  withStore(store => {
    const config = { enabled: true, model: 'local', baseUrl: 'http://localhost:11434/v1',
      autoSummaryOnSave: false, relatedNotesEnabled: true }
    store.updateAiConfig({ ...config, apiKey: 'old-key' })
    const saved = store.getAiConfigPublic()
    for (const patch of [{ model: '  ' }, { baseUrl: '   ' }, { baseUrl: 'foo' },
      { baseUrl: 'http://localhost:11434/v1?tenant=x' }, { baseUrl: 'https://a.invalid/v1#id' },
      { baseUrl: 'https://example.invalid' }]) {
      assert.throws(() => store.updateAiConfig({ ...config, ...patch, enabled: false }), /Base URL|model|API Key/i)
      assert.deepEqual(store.getAiConfigPublic(), saved)
      assert.equal(store.getAiApiKey(), 'old-key')
    }
    store.updateAiConfig({ ...config, model: ' next ', baseUrl: config.baseUrl + '/chat/completions/' })
    assert.equal(store.getAiConfigPublic().model, 'next')
    assert.equal(store.getAiApiKey(), 'old-key')
    store.saveSetting('ai.baseUrl', 'old invalid config')
    store.updateAiConfig({ ...config, clearApiKey: true })
    assert.equal(store.getAiConfigPublic().hasApiKey, false)
    assert.equal(store.getAiConfigPublic().baseUrl, 'old invalid config')
  })
})

test('AI config updates roll back as a unit when API key persistence fails', () => {
  withStore((store) => {
    store.updateAiConfig({
      enabled: false,
      baseUrl: 'https://old.example.test/v1',
      model: 'old-model',
      timeoutSeconds: 600,
      autoSummaryOnSave: false,
      relatedNotesEnabled: false
    })

    const database = (store as unknown as { db: { exec: (sql: string) => void } }).db
    database.exec(`
      CREATE TRIGGER reject_ai_api_key_insert
      BEFORE INSERT ON app_settings
      WHEN NEW.key = 'ai.apiKey'
      BEGIN
        SELECT RAISE(ABORT, 'API key persistence failed');
      END;
    `)

    assert.throws(() => {
      store.updateAiConfig({
        enabled: true,
        baseUrl: 'https://new.example.test/v1',
        model: 'new-model',
        timeoutSeconds: 1,
        autoSummaryOnSave: true,
        relatedNotesEnabled: true,
        apiKey: 'protected-secret'
      })
    }, /API key persistence failed/)

    assert.deepEqual(store.getAiConfigPublic(), {
      enabled: false,
      baseUrl: 'https://old.example.test/v1',
      model: 'old-model',
      timeoutSeconds: 600,
      autoSummaryOnSave: false,
      relatedNotesEnabled: false,
      hasApiKey: false
    })
  })
})

test('semantic search candidates support exclusion', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')

    const candidates = store.getSemanticSearchCandidates({ excludeDocumentId: home.id })
    assert.equal(candidates.some((item) => item.documentId === home.id), false)
    assert.equal(candidates.length > 0, true)
  })
})

test('workspace event stream keeps recent items and preserves latest order', () => {
  withStore((store, backupRoot) => {
    for (let i = 0; i < 50; i += 1) {
      const second = String(i).padStart(2, '0')
      store.recordWorkspaceEvent({
        type: 'plugin.loaded',
        title: ` event ${i} `,
        description: ` description ${i} `,
        createdAt: `2026-05-02T00:00:${second}.000Z`
      })
    }

    const recentEvents = store.getHomeData(backupRoot).recentEvents
    assert.equal(recentEvents.length, 8)
    assert.equal(recentEvents[0]?.title, 'event 49')
    assert.equal(recentEvents[0]?.description, 'description 49')
    assert.equal(recentEvents[7]?.title, 'event 42')
  })
})

test('deleteDocument reparents descendants and rewrites paths', () => {
  withStore((store, backupRoot) => {
    const catalog = store.getHomeData(backupRoot).documentCatalog
    const home = byPath(catalog, 'Home')
    const roadmap = byPath(catalog, 'Home/Product/Roadmap')

    const parentId = store.createDocument(home.id)
    const childId = store.createDocument(parentId)
    const pathSourceId = store.createDocument(home.id)
    const unrelatedSourceId = store.createDocument(home.id)

    store.updateDocument(parentId, {
      title: 'ToDelete',
      summary: '',
      blocks: [{ type: 'paragraph', content: 'p', checked: false, depth: 0 }]
    })
    store.updateDocument(childId, {
      title: 'Leaf',
      summary: '',
      blocks: [{ type: 'paragraph', content: 'c', checked: false, depth: 0 }]
    })
    store.updateDocument(pathSourceId, {
      title: 'Delete Path Source',
      summary: '',
      blocks: [
        {
          type: 'paragraph',
          content: 'Old path: [[Home/ToDelete/Leaf]]. New path: [[Home/Leaf]].',
          checked: false,
          depth: 0
        }
      ]
    })
    store.updateDocument(unrelatedSourceId, {
      title: 'Delete Unrelated Source',
      summary: '',
      blocks: [
        { type: 'paragraph', content: 'Keep this unrelated link: [[Roadmap]]', checked: false, depth: 0 }
      ]
    })

    const pathSourceBefore = store.getDocumentDetail(pathSourceId)
    assert.ok(pathSourceBefore)
    assert.deepEqual(
      pathSourceBefore.outgoingLinks.filter((item) => item.id === childId).map((item) => item.label),
      ['Home/ToDelete/Leaf']
    )

    const database = (store as unknown as { db: { exec: (sql: string) => void } }).db
    database.exec(`
      CREATE TRIGGER reject_delete_unrelated_link_delete
      BEFORE DELETE ON links
      WHEN OLD.source_document_id = '${unrelatedSourceId}'
      BEGIN
        SELECT RAISE(ABORT, 'unrelated link deleted');
      END;
    `)

    const affected = store.deleteDocument(parentId)
    assert.equal(affected.includes(childId), true)

    const child = store.getDocumentSnapshot(childId)
    assert.ok(child)
    assert.equal(child.parentId, home.id)
    assert.equal(child.path, 'Home/Leaf')

    const pathSourceAfter = store.getDocumentDetail(pathSourceId)
    const unrelatedSourceAfter = store.getDocumentDetail(unrelatedSourceId)
    assert.ok(pathSourceAfter)
    assert.ok(unrelatedSourceAfter)
    assert.deepEqual(
      pathSourceAfter.outgoingLinks.filter((item) => item.id === childId).map((item) => item.label),
      ['Home/Leaf']
    )
    assert.equal(unrelatedSourceAfter.outgoingLinks.some((item) => item.id === roadmap.id), true)
  })
})

test('updateDocumentBlockTags and updateDocumentBlockHighlights persist to document detail', () => {
  withStore((store, backupRoot) => {
    const home = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home')
    const detail = store.getDocumentDetail(home.id)
    assert.ok(detail)

    const target = detail.blocks.find((block) => block.type === 'paragraph')
    assert.ok(target)

    store.updateDocumentBlockTags(home.id, [{ blockId: target.id, tags: ['a', 'a', 'b'] }])
    store.updateDocumentBlockHighlights(home.id, [{ blockId: target.id, highlight: 'yellow' }])

    const updated = store.getDocumentDetail(home.id)
    assert.ok(updated)
    const updatedBlock = updated.blocks.find((block) => block.id === target.id)
    assert.ok(updatedBlock)
    assert.deepEqual(updatedBlock.tags, ['a', 'b'])
    assert.equal(updatedBlock.highlight, 'yellow')
  })
})

test('updateDocument persists manual block highlight from document input', () => {
  withStore((store, backupRoot) => {
    const home = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home')
    const detail = store.getDocumentDetail(home.id)
    assert.ok(detail)

    const blocks = detail.blocks.map((block, index) =>
      index === 0
        ? { ...block, highlight: 'blue' }
        : block
    )

    store.updateDocument(home.id, {
      title: detail.title,
      summary: detail.summary,
      blocks
    })

    const updated = store.getDocumentDetail(home.id)
    assert.ok(updated)
    assert.equal(updated.blocks[0]?.highlight, 'blue')
  })
})

test('store throws expected errors for missing entities', () => {
  withStore((store) => {
    assert.throws(() => store.createDocument('missing-parent'), /Parent document not found/)
    assert.throws(() => store.deleteDocument('missing-id'), /Document not found/)
    assert.throws(() => store.moveDocument('missing-id', null), /Document not found/)
    assert.throws(() => store.updateDocumentSummary('missing-id', 'summary'), /Document not found/)
    assert.throws(() => store.buildAiPrompt({ documentId: 'missing-id', prompt: 'x' }), /Document not found/)
  })
})

test('public snapshots, summaries, and settings round-trip through the store', () => {
  withStore((store, backupRoot) => {
    const home = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home')

    assert.equal(store.getDocumentSnapshotByPath('Home')?.id, home.id)
    assert.equal(store.getAllDocumentSnapshots().some((snapshot) => snapshot.id === home.id), true)

    store.updateDocumentSummary(home.id, '  concise summary  ')
    assert.equal(store.getDocumentDetail(home.id)?.summary, 'concise summary')

    store.saveSetting('test.setting', 'first')
    store.saveSetting('test.setting', 'second')
    assert.equal(store.getSettingPublic('test.setting'), 'second')
    store.deleteSetting('test.setting')
    assert.equal(store.getSettingPublic('test.setting'), null)
  })
})

test('database metadata, columns, lookups, and entity lifecycle cover successful mutations', () => {
  withStore((store, backupRoot) => {
    const home = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home')
    const standalone = store.createDatabase({ name: '  Projects  ', description: ' initial ' })
    store.updateDatabaseMetadata({
      databaseId: standalone.id,
      name: ' Work ',
      description: ' Active projects '
    })

    const updatedDatabase = store.getDatabases().find((database) => database.id === standalone.id)
    assert.equal(updatedDatabase?.name, 'Work')
    assert.equal(updatedDatabase?.description, 'Active projects')

    const first = store.createDocumentDatabaseColumn({ name: 'First', type: 'text' })
    const second = store.createDocumentDatabaseColumn({ name: 'Second', type: 'select', options: ['Open', 'Done'] })
    store.renameDocumentDatabaseColumn({ columnId: second.id, name: ' Status ' })
    store.moveDocumentDatabaseColumn({ columnId: second.id, direction: 'left' })

    const reordered = store.getDocumentDatabaseColumns()
    assert.equal(reordered.find((column) => column.id === second.id)?.name, 'Status')
    assert.equal(reordered.findIndex((column) => column.id === second.id) < reordered.findIndex((column) => column.id === first.id), true)

    store.updateDocumentDatabaseValue({ documentId: home.id, columnId: second.id, value: 'Open' })
    assert.deepEqual(store.findDocumentIdsByDatabaseValue(second.id, 'Open'), [home.id])
    assert.deepEqual(store.findDocumentIdsByDatabaseValue(second.id, null), [])

    const owner = store.createDocumentDatabaseColumn({
      databaseId: standalone.id,
      name: 'Owner',
      type: 'text'
    })
    const entity = store.createDatabaseEntity({
      databaseId: standalone.id,
      fieldValues: { [owner.id]: 'Alice' }
    })
    store.updateDatabaseEntity({
      entityId: entity.id,
      fieldValues: { [owner.id]: ' Bob ' }
    })

    const updatedEntity = store.getDatabaseEntities(standalone.id)[0]
    assert.equal(updatedEntity?.fieldValues[owner.id], 'Bob')

    store.deleteDatabaseEntity(entity.id)
    assert.deepEqual(store.getDatabaseEntities(standalone.id), [])

    store.deleteDocumentDatabaseColumn(first.id)
    assert.equal(store.getDocumentDatabaseColumns().some((column) => column.id === first.id), false)
  })
})

test('block AI edit prompts validate selection and enforce table-only output rules', () => {
  withStore((store) => {
    for (const selectedBlocks of [[{ type: 'database-view', content: '{"private":"payload"}', checked: false, depth: 0 }],
      [{ type: 'toggle', content: 'Owner', checked: false, depth: 0 }, { type: ' database-view ', content: '{"private":"payload"}', checked: false, depth: 1 }]]) {
      assert.throws(() => store.buildDocumentBlockAiEditPrompt({ documentId: 'doc', documentTitle: 'Title', documentPath: 'Title',
        documentSummary: '', selectedBlocks, mode: 'rewrite' }, 'Rewrite'), /Database views cannot be edited as text by AI/)
    }
    assert.throws(() => store.buildDocumentBlockAiEditPrompt({
      documentId: 'doc',
      documentTitle: 'Title',
      documentPath: 'Title',
      documentSummary: '',
      selectedBlocks: [{ type: 'paragraph', content: '  ', checked: false, depth: 0 }],
      mode: 'rewrite'
    }, 'Rewrite'), /Selected blocks not found/)

    const prompt = store.buildDocumentBlockAiEditPrompt({
      documentId: 'doc',
      documentTitle: 'Title',
      documentPath: 'Home/Title',
      documentSummary: 'Summary',
      selectedBlocks: [
        { type: ' paragraph ', content: 'Alpha', checked: false, depth: 0 },
        { type: 'divider', content: '', checked: false, depth: 0 }
      ],
      mode: 'table'
    }, 'Convert to a table')

    assert.equal(prompt.includes('Selected block count: 2'), true)
    assert.equal(prompt.includes('Return exactly one Markdown table as plain text.'), true)
    assert.equal(prompt.includes('Do not wrap the table in code fences.'), true)
  })
})

test('global search and suggestions treat LIKE wildcards as literal characters', () => {
  withStore((store, backupRoot) => {
    const home = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home')

    const percentId = store.createDocument(home.id)
    store.updateDocument(percentId, {
      title: '100% Done',
      summary: '',
      blocks: [{ type: 'paragraph', content: 'percent doc', checked: false, depth: 0 }]
    })

    const underscoreId = store.createDocument(home.id)
    store.updateDocument(underscoreId, {
      title: 'snake_case_title',
      summary: '',
      blocks: [{ type: 'paragraph', content: 'underscore doc', checked: false, depth: 0 }]
    })

    const plainId = store.createDocument(home.id)
    store.updateDocument(plainId, {
      title: 'Totally Different',
      summary: '',
      blocks: [{ type: 'paragraph', content: 'plain doc', checked: false, depth: 0 }]
    })

    const percentMatches = store.searchDocuments('100%')
    assert.equal(percentMatches.length > 0, true)
    for (const match of percentMatches) {
      assert.equal(
        match.documentTitle.includes('100%') || match.snippet.includes('100%'),
        true,
        `search for "100%" must only match literal percent content, got: ${match.documentTitle}`
      )
    }

    assert.equal(
      store.searchDocuments('snake_case').some((match) => match.documentId === underscoreId),
      true,
      'literal underscore query must match the literal title'
    )
    assert.equal(
      store.searchDocuments('snakeXcase').length,
      0,
      'underscore must not act as a single-character wildcard'
    )

    const suggestions = store.getDocumentSuggestions('snake_case')
    assert.equal(suggestions.some((suggestion) => suggestion.id === underscoreId), true)
    assert.equal(
      store.getDocumentSuggestions('snakeXcase').some((suggestion) => suggestion.id === underscoreId),
      false
    )

    const semanticMatches = store.getSemanticSearchCandidates({ query: '100%' })
    assert.equal(
      semanticMatches.some((candidate) => candidate.documentId === percentId),
      true,
      'semantic candidate lookup must match literal percent'
    )
  })
})

test('document database value writes reject type mismatches instead of silently clearing', () => {
  withStore((store, backupRoot) => {
    const roadmap = byPath(store.getHomeData(backupRoot).documentCatalog, 'Home/Product/Roadmap')

    const getRoadmapFieldValues = () => store
      .getHomeData(backupRoot)
      .documentCatalog
      .find((entry) => entry.id === roadmap.id)
      ?.fieldValues ?? {}

    const textColumn = store.createDocumentDatabaseColumn({ name: 'Owner', type: 'text' })
    const checkboxColumn = store.createDocumentDatabaseColumn({ name: 'Done', type: 'checkbox' })
    const selectColumn = store.createDocumentDatabaseColumn({
      name: 'Status',
      type: 'select',
      options: ['Todo', 'Doing']
    })
    const dateColumn = store.createDocumentDatabaseColumn({ name: 'Due', type: 'date' })
    const multiColumn = store.createDocumentDatabaseColumn({
      name: 'Tags',
      type: 'multi-select',
      options: ['AI', 'Infra']
    })

    store.updateDocumentDatabaseValue({ documentId: roadmap.id, columnId: textColumn.id, value: 'Alice' })
    assert.equal(
      getRoadmapFieldValues()[textColumn.id],
      'Alice',
      'sanity: text value persists'
    )

    assert.throws(
      () => store.updateDocumentDatabaseValue({ documentId: roadmap.id, columnId: textColumn.id, value: 42 as unknown as string }),
      /must be a string/
    )
    assert.equal(
      getRoadmapFieldValues()[textColumn.id],
      'Alice',
      'a rejected write must not destroy the stored value'
    )

    assert.throws(
      () => store.updateDocumentDatabaseValue({ documentId: roadmap.id, columnId: checkboxColumn.id, value: 'yes' as unknown as boolean }),
      /must be a boolean/
    )
    assert.throws(
      () => store.updateDocumentDatabaseValue({ documentId: roadmap.id, columnId: selectColumn.id, value: 7 as unknown as string }),
      /must be a string/
    )
    assert.throws(
      () => store.updateDocumentDatabaseValue({ documentId: roadmap.id, columnId: dateColumn.id, value: 20260101 as unknown as string }),
      /must be a date string/
    )
    assert.throws(
      () => store.updateDocumentDatabaseValue({ documentId: roadmap.id, columnId: multiColumn.id, value: 'AI' as unknown as string[] }),
      /must be a list/
    )

    store.updateDocumentDatabaseValue({ documentId: roadmap.id, columnId: textColumn.id, value: null })
    assert.equal(
      getRoadmapFieldValues()[textColumn.id] ?? null,
      null,
      'explicit null still clears the value'
    )

    store.updateDocumentDatabaseValue({ documentId: roadmap.id, columnId: checkboxColumn.id, value: true })
    assert.equal(getRoadmapFieldValues()[checkboxColumn.id], true)
  })
})
