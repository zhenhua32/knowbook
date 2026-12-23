import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AssistantAgentService } from '../src/main/assistant/agent-service'
import { KnowbookStore } from '../src/main/database/store'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service'
import { clonePluginRuntimeJson } from '../src/main/plugin-platform/runtime-json'

test('document tools report committed writes, retain ordinary details and handle an identical create retry once per turn', async () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-agent-docs-'))
  const store = new KnowbookStore(join(root, 'notes.db'))
  const created: string[] = []
  const updated: string[] = []
  const platform = new PluginPlatformV2Service(store, join(root, 'plugins'), {
    workspaceId: 'workspace-1',
    runtimeFactory: { isolation: 'no-node-isolate', create: async () => { throw new Error('Unexpected plugin run') } },
    onDocumentCreated: doc => { created.push(doc.id) },
    onDocumentUpdated: doc => { updated.push(doc.id); throw new Error('notification failed after commit') }
  })
  const documentId = store.createDocument(null)
  const create = { name: 'documents.create', arguments: { title: '展会日程', summary: '春季', blocks: [{ type: 'paragraph', content: '布展' }] } }
  let step = 0
  const service = new AssistantAgentService(store.assistantSessions, platform, {
    workspaceId: 'workspace-1',
    getAiConfig: () => ({ enabled: true, apiKey: 'fixture', model: 'test', baseUrl: 'https://example.invalid/v1' }),
    modelAdapter: {
      capabilities: { streaming: false, nativeToolCalling: true, jsonSchema: true, multimodal: false },
      complete: async () => {
        switch (++step) {
          case 1: return { content: '', toolCalls: [{ name: 'documents.get', arguments: { documentId } }, create] }
          case 2: return { content: '', toolCalls: [create, { name: 'documents.update', arguments: { documentId, title: '秋季展会' } }] }
          case 4: return { content: '', toolCalls: [create] }
          default: return { content: 'done', toolCalls: [] }
        }
      }
    }
  })
  try {
    const { id: sessionId } = service.createSession()
    assert.equal((await service.sendMessage({ sessionId, text: '新建日程并改名' })).status, 'completed')
    const results = service.listEvents(sessionId).filter(event => event.type === 'tool.result').map(event => event.payload)
    assert.deepEqual(results.map(result => result.status), Array(4).fill('succeeded'))
    assert.ok(JSON.stringify(results[0].result).includes('Start writing here.'))
    assert.equal(created.length, 1)
    assert.equal(store.getDocumentDetail(created[0])?.blocks[0].content, '布展')
    assert.deepEqual(results[1].result, results[2].result)
    assert.equal((results[1].result as { id: string }).id, created[0])
    assert.equal((results[3].result as { title: string }).title, '秋季展会')
    assert.equal((results[3].result as { notificationFailed: boolean }).notificationFailed, true)
    assert.deepEqual(updated, [documentId])
    assert.equal(store.getDocumentDetail(documentId)?.title, '秋季展会')
    assert.equal(store.getDocumentCatalog().filter(doc => doc.title.startsWith('展会日程')).length, 1)
    await service.sendMessage({ sessionId, text: '再创建一份' })
    assert.equal(created.length, 2)
    const before = store.getDocumentCatalog()
    await assert.rejects(platform.createWorkspaceDocument({ parentId: null, title: 'bad/path', summary: '' }))
    assert.deepEqual(store.getDocumentCatalog(), before)
    const long = '大'.repeat(360_000)
    const receipt = await platform.updateWorkspaceDocument({ documentId, blocks: [{ type: 'paragraph', content: long, checked: false, depth: 0 }] })
    assert.ok(JSON.stringify(receipt).length < 1000)
    assert.equal(store.getDocumentDetail(documentId)?.blocks[0].content.length, long.length)
    assert.throws(() => clonePluginRuntimeJson({ value: undefined }, 'other payload'), /plain JSON/)
  } finally {
    await service.destroy()
    await platform.destroy()
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  }
})
