import assert from 'node:assert/strict'
import test from 'node:test'
import type { PluginJsonValue } from '../src/shared/plugin-platform'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildPluginRecipe } from '../src/main/assistant/plugin-recipes'
import { KnowbookStore } from '../src/main/database/store'
import { PluginCapabilityBroker, PluginPlatformKernel } from '../src/main/plugin-platform'
import { registerCorePluginCapabilities } from '../src/main/plugin-platform/core-capabilities'
import { QuickJsPluginRevisionValidator } from '../src/main/plugin-platform/quickjs-validator'
import { QuickJsWasiPluginRealm } from '../src/main/plugin-platform/quickjs-realm'
import { buildPluginRevisionPackage } from '../src/main/plugin-platform/revision-package'

test('authoring recipes reject invented fields, excessive ranges, lost edits and incompatible replacements', () => {
  const base = { name: 'Writing', kind: 'writing-overview' }
  const invalidOptions: Record<string, PluginJsonValue>[] = [
    { days: -10 }, { days: 1.5 }, { days: 366 }, { workerSource: 'unsafe' }, { pluginId: 'other' }
  ]
  for (const invalid of invalidOptions) {
    assert.throws(() => buildPluginRecipe({ ...base, ...invalid }))
  }
  assert.throws(() => buildPluginRecipe({ name: 'Notes', kind: 'note-template', headings: [] }))
  const first = buildPluginRevisionPackage(buildPluginRecipe(base)).package
  const edited = { ...base, days: 20, pluginId: first.manifest.id, previousRevisionId: first.revisionId }
  const second = buildPluginRevisionPackage(buildPluginRecipe(edited, first)).package
  assert.equal(second.manifest.id, first.manifest.id)
  assert.equal(second.manifest.version, '1.0.1')
  assert.throws(() => buildPluginRecipe(edited, second), /changed/)
  assert.throws(() => buildPluginRecipe({ ...base, pluginId: first.manifest.id, previousRevisionId: first.revisionId, kind: 'reading-check' }, first))
})

test('all three recipes validate, activate and execute only declared capabilities in real QuickJS', async t => {
  const root = mkdtempSync(join(tmpdir(), 'kb-recipe-'))
  const store = new KnowbookStore(join(root, 'notes.db'))
  const kernel = new PluginPlatformKernel()
  const broker = new PluginCapabilityBroker(kernel)
  const notices: string[] = []
  const unregister = registerCorePluginCapabilities(broker, store, { notify: n => { notices.push(n.message) } })
  t.after(async () => { unregister(); await kernel.destroy(); store.destroy(); rmSync(root, { recursive: true, force: true }) })
  const documentId = store.createDocument(null)
  store.updateDocument(documentId, { title: 'Personal note', summary: '', blocks: [
    { type: 'todo', content: '阅读计划', checked: false, depth: 0 }
  ] })
  store.getUnsafeDatabaseHandle().prepare("UPDATE documents SET created_at = '2000-01-01' WHERE id = ?").run(documentId)
  const other = store.createDocument(null)
  const stats = store.getDocumentActivityCounts(7)
  assert.ok(stats.created > 0 && stats.edited > 0 && stats.missing >= 2)
  const heading = '"; throw new Error("bad"); //'
  const examples: Record<string, PluginJsonValue>[] = [
    { kind: 'writing-overview', name: '周报', days: 7 },
    { kind: 'note-template', name: '复盘', headings: [heading, '行动项'] },
    { kind: 'reading-check', name: '阅读', wordsPerMinute: 2 }
  ]
  for (const example of examples) {
    const pkg = buildPluginRevisionPackage(buildPluginRecipe(example)).package
    const validation = await new QuickJsPluginRevisionValidator().validate(pkg)
    assert.equal(validation.status, 'passed', JSON.stringify(validation.diagnostics))
    const identity = { pluginId: pkg.manifest.id, revisionId: pkg.revisionId, runId: 'run-' + example.kind,
      scope: { kind: 'workspace' as const, workspaceId: 'example' }, grantSetId: 'grant-' + example.kind }
    const calls: string[] = []
    broker.registerGrantSet({ ...identity, id: identity.grantSetId, createdAt: new Date().toISOString(),
      grants: pkg.manifest.permissions.map(({ capability, version }) => ({ capability, version })) })
    const owner = (await kernel.beginActivation(identity).commit()).owner
    const realm = await QuickJsWasiPluginRealm.create({ identity, package: pkg, callCapability: (active, call) => {
      calls.push(call.capability)
      return broker.invoke(active, call)
    } })
    try {
      const snapshot = await realm.activate()
      assert.equal(snapshot.contributions.length, 1)
      assert.equal(calls.length, 0)
      realm.commit(owner)
      const result = await realm.invokeHandler(owner, 'recipe.run', { documentId }, new AbortController().signal)
      if (example.kind === 'writing-overview') {
        assert.deepEqual(calls, ['documents.statistics', 'ui.notify'])
        assert.match(notices[0], new RegExp('全库 ' + stats.total + ' 篇'))
        assert.doesNotMatch(notices[0], /Personal note/)
      } else if (example.kind === 'note-template') {
        const created = store.getDocumentCatalog().find(row => row.title === '复盘')!
        assert.equal(store.getDocumentDetail(created.id)?.blocks[0].content, heading)
        assert.deepEqual(calls, ['documents.create', 'ui.notify'])
      } else {
        assert.deepEqual(calls, ['documents.read'])
        assert.deepEqual(result, { message: '约 2 分钟 · 1 项待办未完成', refreshDocument: false })
      }
      assert.ok(store.getDocumentDetail(other))
    } finally { await realm.dispose() }
  }
})
