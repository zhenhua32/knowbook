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

type Handler = (input: Json) => Json | Promise<Json>
async function withExample(id: string, check: (fixture: {
  call: (method: string, input?: Json) => Promise<Json>
  services: ReturnType<typeof createKnowbookFullTrustServices>
  restart: () => Promise<void>
  dataRoot: string
}) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'kb-example-'))
  const store = new KnowbookStore(join(root, 'workspace.db'))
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
          getAiCredentials: () => { throw new Error('Unexpected AI access') },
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
