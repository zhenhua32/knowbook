import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { KnowbookStore } from '../src/main/database/store'
import { WorkspaceEventBus } from '../src/main/event-bus'
import { inspectSystemPluginArtifact } from '../src/main/system-plugin-artifact'
import { SystemPluginHost } from '../src/main/system-plugin/host'
import { createKnowbookFullTrustServices, type KnowbookFullTrustServiceOptions } from '../src/main/system-plugin/knowbook-services'
import type { SystemPluginServiceRpcJson as Json } from '../src/shared/system-plugin-sdk'
import type { Progress, Snapshot, Workspace } from '../plugins/research-atlas/types'
import { setTimeout as delay } from 'node:timers/promises'

type Handler = (input: Json) => Json | Promise<Json>
async function withExample(id: string, check: (fixture: {
  call: (method: string, input?: Json) => Promise<Json>
  services: ReturnType<typeof createKnowbookFullTrustServices>
  restart: () => Promise<void>
  dataRoot: string
}) => Promise<void>, fetchImplementation?: typeof fetch) {
  const root = mkdtempSync(join(tmpdir(), 'kb-example-'))
  const store = new KnowbookStore(join(root, 'workspace.db'))
  if (fetchImplementation) {
    store.saveSetting('ai.model', 'mock-atlas')
    store.saveSetting('ai.apiKey', 'protected-test-placeholder')
  }
  const dataRoot = join(root, 'data')
  mkdirSync(dataRoot)
  const handlers = new Map<string, Handler>()
  const pluginRoot = resolve('plugins', id)
  let host: SystemPluginHost<ReturnType<typeof createKnowbookFullTrustServices>> | undefined
  try {
    const artifact = await inspectSystemPluginArtifact(pluginRoot)
    assert.equal(artifact.manifest.id, id)
    assert.equal(artifact.manifest.entries.renderer, 'renderer.cjs')
    const start = async () => {
      const instance = new SystemPluginHost({
        plugin: { id, version: artifact.manifest.version, revisionHash: artifact.artifactId },
        pluginRoot, dataRoot, mainEntry: artifact.manifest.entries.main!,
        createServices: bindings => createKnowbookFullTrustServices({
          store, sqlite: store.getUnsafeDatabaseHandle(), workspaceEventBus: new WorkspaceEventBus(),
          electron: {} as KnowbookFullTrustServiceOptions['electron'], getMainWindow: () => null,
          notifyWorkspaceMutation() {}, registerDisposable: bindings.registerDisposable,
          fetchImplementation,
          getAiCredentials: () => {
            if (!fetchImplementation) throw new Error('Unexpected AI access')
            return { enabled: true, baseUrl: 'http://127.0.0.1/v1', model: 'mock-atlas', apiKey: 'local-test-only' }
          },
          paths: { userData: root, appData: root, documents: root, downloads: root, temp: root },
          renderer: { handle(method, handler) {
            handlers.set(method, handler)
            return () => { handlers.delete(method) }
          } }
        })
      })
      await instance.activate()
      return instance
    }
    host = await start()
    const call = async (method: string, input: Json = null) => {
      const handler = handlers.get(method)
      assert.ok(handler, method)
      return handler(input)
    }
    await check({
      call, dataRoot, services: host.context!,
      restart: async () => { await host!.deactivate(); host = await start() }
    })
  } finally {
    await host?.deactivate()
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  }
}

test('daily notes reuse an existing root even on double click, leaving renamed notes intact', async () => {
  await withExample('daily-notes', async ({ call, services }) => {
    const { day } = await call('today') as { day: string }
    await assert.rejects(call('create', { day: '1999-01-01', template: 'plan' }), /日期/)
    await assert.rejects(call('create', { day, template: 'invalid' }), /模板/)
    const create = () => call('create', { day, template: 'plan' }) as Promise<{ id: string; created: boolean }>
    const [first, second] = await Promise.all([create(), create()])
    assert.equal(first.id, second.id)
    assert.equal(Number(first.created) + Number(second.created), 1)
    const doc = services.documents.get(first.id)!
    assert.equal(doc.blocks[1].type, 'todo')
    assert.equal(services.documents.list().filter(d => d.title === doc.title).length, 1)
    await services.documents.update(doc.id, { ...doc, title: 'Archived', summary: 'Already edited' })
    await assert.rejects(call('create', { day, template: 'review', expectedId: first.id }), /刷新/)
    assert.equal(services.documents.get(first.id)?.summary, 'Already edited')
    const review = await call('create', { day, template: 'review' }) as { id: string }
    assert.equal(services.documents.get(review.id)?.blocks.filter(b => b.type === 'heading-2').length, 3)
  })
})

const block = (type: string, content: string) => ({ type, content, depth: 0, checked: false })
test('note checkup reports positions, ignores code and never rewrites the source', async () => {
  await withExample('note-checkup', async ({ call, services }) => {
    const repeated = 'A whole repeated paragraph'
    const doc = await services.documents.create({ title: 'Check', summary: '', blocks: [
      block('heading-1', 'Start'), block('heading-3', 'Jump'), block('text', repeated),
      block('code', repeated), block('text', repeated), { ...block('todo', 'done'), checked: true },
      block('paragraph', 'a'.repeat(41) + '👩🏽‍💻' + ' word'.repeat(3000))
    ] })
    const report = await call('inspect', { documentId: doc.id }) as {
      issues: { position: number; excerpt: string }[]; skipped: number; done: number; wordCount: number
    }
    assert.deepEqual(report.issues.map(item => item.position), [0, 2, 5, 7])
    assert.equal(report.done, 1)
    assert.equal(report.skipped, 1)
    assert.equal(report.issues[3].excerpt, 'a'.repeat(41) + '👩🏽‍💻…')
    assert.ok(report.wordCount > 3000)
    assert.deepEqual(services.documents.get(doc.id), doc)
    await assert.rejects(call('inspect', { documentId: 'missing' }), /不存在/)
  })
})

test('review cards persist only IDs and dates, prevent stale ratings and skip deleted notes', async () => {
  await withExample('review-cards', async ({ call, services, dataRoot, restart }) => {
    const doc = await services.documents.create({ title: 'Capital', summary: 'Paris', blocks: [block('text', 'France')] })
    const input = { documentId: doc.id }
    const date = await call('add', input)
    await call('add', input)
    await restart()
    assert.equal(await call('membership', doc.id), date)
    const queue = () => call('queue') as Promise<{ due: number; count: number; next: string | null }>
    assert.equal((await queue()).due, 1)
    assert.equal(await call('answer', input), 'Paris')
    await assert.rejects(call('rate', { ...input, date, days: 4 }), /请选择/)
    await call('rate', { ...input, date, days: 3 })
    await assert.rejects(call('rate', { ...input, date, days: 7 }), /变化/)
    const next = await queue()
    assert.ok(next.next! > String(date))
    assert.equal(next.due, 0)
    assert.doesNotMatch(readFileSync(join(dataRoot, 'reviews.json'), 'utf8'), /Paris|France|Capital/)
    await call('remove', input)
    assert.equal((await queue()).count, 0)
    await call('add', input)
    const excerpt = '文'.repeat(599) + '👨‍👩‍👧‍👦'
    await services.documents.update(doc.id, { ...doc, summary: '', blocks: [block('text', excerpt + '尾部')] })
    assert.equal(await call('answer', input), excerpt + '…')
    await services.documents.delete(doc.id)
    assert.equal((await queue()).count, 0)
  })
})

test('atlas worker ranks passages, resolves paths and invalidates the index on edit and removal', async () => {
  await withExample('research-atlas', async ({ call, services }) => {
    const parent = await services.documents.create({ title: 'Atlas parent' })
    const left = await services.documents.create({ title: 'One', parentId: parent.id, blocks: [
      { ...block('todo', '下周整理天文观测笔记'), tags: ['星图'] }
    ] })
    const right = await services.documents.create({ title: 'Two', blocks: [block('text', '[[Atlas parent]]')] })
    const sync = async () => {
      await call('sync')
      for (let i = 0; i < 400; i++) {
        const state = await call('progress') as Progress
        if (state.stage === 'ready') return state
        assert.notEqual(state.stage, 'failed')
        await delay(25)
      }
      throw new Error('Atlas index did not finish')
    }
    const search = (query: string, filter = '') => call('query', { query, filter, focus: left.id, target: right.id }) as Promise<Snapshot>
    // Fixture credentials throw. Even a saved key must not block offline reads.
    services.settings.set('ai.apiKey', 'locked-placeholder')
    assert.equal((await call('workspace') as Workspace).evidence.length, 0)
    await sync()
    const first = await search('天文观测')
    assert.equal(first.hits[0].id, left.id)
    assert.equal(first.passages[0].task, true)
    assert.deepEqual(first.route.map(n => n.id), [left.id, parent.id, right.id])
    assert.equal((await search('#星图')).count, 1)
    assert.equal((await sync()).done, 0)
    await services.documents.update(left.id, { ...left, blocks: [block('text', '已完成')] })
    assert.equal((await call('progress') as Progress).dirty, true)
    assert.ok((await sync()).done >= 1)
    assert.equal((await search('天文观测')).count, 0)
    await services.documents.delete(right.id)
    await sync()
    assert.deepEqual((await search('')).route, [])
    await call('release')
    assert.equal((await call('progress') as Progress).stage, 'idle')
  })
})

test('atlas projects persist references only, revalidate edits and keep AI opt-in and cancellable', async () => {
  let request = ''
  let mode = 'invalid'
  const mock: typeof fetch = async (_url, init) => {
    request = String(init?.body)
    if (mode === 'wait') return new Promise<Response>((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
    })
    const content = JSON.stringify({ items: [{ text: '有出处的结论', refs: [mode === 'invalid' ? 3 : 1] }] })
    return Response.json({ choices: [{ message: { content } }] })
  }
  await withExample('research-atlas', async ({ call, services, restart, dataRoot }) => {
    const doc = await services.documents.create({ title: '引用来源', blocks: [block('text', '摘录正文'), block('text', '未选择的秘密')] })
    const read = () => call('workspace') as Promise<Workspace>
    const ref = { doc: doc.id, block: doc.blocks[0].id }
    const edit = async (action: string) => call('edit', { ...ref, text: '摘录正文', action, key: (await read()).key }) as Promise<Workspace>
    const pinned = await edit('add')
    assert.equal(pinned.evidence.length, 1)
    assert.doesNotMatch(readFileSync(join(dataRoot, 'projects.json'), 'utf8'), /引用来源|摘录正文|未选择/)
    assert.equal(request, '')
    await restart()
    assert.equal((await read()).key, pinned.key)
    const waitForAI = async () => {
      for (let i = 0; i < 100; i++) {
        const state = await read()
        if (state.job?.status !== 'running') return state.job
        await delay(10)
      }
      throw new Error('AI operation timed out')
    }
    await edit('analyze')
    assert.equal((await waitForAI())?.status, 'failed')
    assert.match(request, /摘录正文/)
    assert.doesNotMatch(request, /引用来源|未选择的秘密|local-test-only/)
    mode = 'wait'
    await edit('analyze')
    await call('cancel')
    assert.equal((await read()).job?.status, 'cancelled')
    mode = 'valid'
    await edit('analyze')
    assert.equal((await waitForAI())?.status, 'done')
    const report = await call('publish', pinned.key) as { id: string }
    const saved = services.documents.get(report.id)!
    assert.ok(saved.blocks.some(b => b.content.includes('有出处的结论')))
    assert.ok(saved.outgoingLinks.some(link => link.id === doc.id))
    assert.equal(services.documents.get(doc.id)?.blocks[0].content, '摘录正文')
    await services.documents.update(doc.id, { ...doc, blocks: [{ ...doc.blocks[0], content: '新版正文' }] })
    const changed = await read()
    assert.equal(changed.job, null)
    assert.equal(changed.evidence[0].status, 'changed')
    await assert.rejects(call('publish', pinned.key), /变更/)
    await assert.rejects(call('publish', changed.key), /证据|摘录/)
    assert.equal((await edit('accept')).evidence[0].status, 'ok')
    await services.documents.delete(doc.id)
    const missing = await read()
    assert.equal(missing.evidence[0].status, 'missing')
    await assert.rejects(call('publish', missing.key), /证据|摘录/)
  }, mock)
})
