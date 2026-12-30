import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { buildPluginRecipe } from '../src/main/assistant/plugin-recipes'
import { KnowbookStore } from '../src/main/database/store'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service'
import { QuickJsWasiPluginRealm } from '../src/main/plugin-platform/quickjs-realm'
import type { PluginRecipeSettings } from '../src/shared/contracts'

async function setup(t: TestContext, settings: PluginRecipeSettings, custom = false) {
  const root = mkdtempSync(join(tmpdir(), 'kb-recipe-settings-'))
  const store = new KnowbookStore(join(root, 'workspace.sqlite'))
  const repo = store.pluginPlatform
  const notices: string[] = []
  const service = new PluginPlatformV2Service(store, join(root, 'revisions'), {
    workspaceId: 'local', notify: notice => { notices.push(notice.message) },
    runtimeFactory: {
      isolation: 'no-node-isolate',
      create: async context => QuickJsWasiPluginRealm.create({
        ...context, callCapability: (_owner, request) => context.callCapability(request)
      })
    }
  })
  t.after(async () => {
    await service.destroy()
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  })
  const scope = service.getWorkspaceScope()
  const source = buildPluginRecipe({ ...settings })
  if (custom) source.workerSource += '\n// preserve custom code'
  const revision = service.revisions.publish(source)
  const { id: pluginId, name, permissions } = revision.manifest
  const installationId = 'installation'
  const revisionId = revision.revisionId
  const binding = { pluginId, scope, installationId, revisionId }
  repo.createDefinition({ id: pluginId, name, source: 'dynamic', persistenceScope: 'workspace' })
  repo.createRevision({ package: revision, staticCheckStatus: 'passed' })
  repo.ensureInstallation({ id: installationId, pluginId, scope })
  const grantSetId = 'grant'
  repo.createGrantSet({ ...binding, id: grantSetId, grants: permissions, createdAt: new Date().toISOString() })
  await service.coordinator.activate({ ...binding, grantSetId })
  const details = () => service.getWorkspacePluginDetails(pluginId)
  const owner = () => service.kernel.getActiveOwner(pluginId, scope)!
  const update = (next: PluginRecipeSettings) =>
    service.updateWorkspaceRecipe({ pluginId, fromRevisionId: revisionId, settings: next })
  return { owner, store, service, repo, pluginId, revisionId, details, update, notices, grantSetId }
}

const weekly: PluginRecipeSettings = {
  kind: 'writing-overview', name: '周报', days: 7, language: 'zh-CN', buttonLabel: '读周报'
}

test('offline settings preserve the original revision, update real QuickJS output and allow manual rollback', async t => {
  const f = await setup(t, weekly)
  assert.deepEqual(f.details().recipeSettings, weekly)
  const next: PluginRecipeSettings = {
    ...weekly, name: '月报', days: 30, buttonLabel: '读月报', badgeTone: 'success'
  }
  await f.update(next)
  const current = f.owner()
  assert.notEqual(current.revisionId, f.revisionId)
  assert.deepEqual(f.details().recipeSettings, next)
  assert.equal(f.repo.getRevision(current.revisionId)?.previousRevisionId, f.revisionId)
  assert.deepEqual(f.repo.getGrantSet(current.grantSetId)?.grants, f.repo.getGrantSet(f.grantSetId)?.grants)
  const view = JSON.stringify(f.service.listUiContributions('workspace.dashboard'))
  assert.match(view, /"tone":"success"/)
  assert.match(view, /读月报/)
  assert.equal(f.notices.length, 0)
  await f.service.coordinator.invokeHandler(current, 'recipe.run', null)
  assert.match(f.notices[0], /近 30 天/)
  await assert.rejects(f.update(weekly), /刷新/)
  const input = { pluginId: f.pluginId, fromRevisionId: current.revisionId, targetRevisionId: f.revisionId }
  const review = f.service.prepareWorkspaceRollback(input)
  await f.service.resolveWorkspaceRollback({ ...input, requestId: review.requestId, decision: 'confirm' })
  assert.deepEqual(f.details().recipeSettings, weekly)
})

test('note and reading settings update real handlers without writing during preview or validation', async t => {
  const note = await setup(t, { kind: 'note-template', name: 'Note', headings: ['A'], language: 'en-US' })
  const before = note.store.getDocumentCatalog().length
  await note.update({ kind: 'note-template', name: 'Daily', headings: ['Focus', 'Ideas'], language: 'en-US' })
  assert.equal(note.store.getDocumentCatalog().length, before)
  await note.service.coordinator.invokeHandler(note.owner(), 'recipe.run', null)
  const created = note.store.getDocumentCatalog().find(doc => doc.title === 'Daily')!
  assert.deepEqual(note.store.getDocumentDetail(created.id)?.blocks.filter(b => b.type === 'heading-2')
    .map(b => b.content), ['Focus', 'Ideas'])

  const reading = await setup(t, { kind: 'reading-check', name: 'Read', wordsPerMinute: 300, language: 'en-US' })
  const id = reading.store.createDocument(null)
  reading.store.updateDocument(id, { title: 'Demo', summary: '', blocks: [{ type: 'text', content: 'one two three', depth: 0, checked: false }] })
  await reading.update({ kind: 'reading-check', name: 'Time', wordsPerMinute: 1, language: 'en-US' })
  const result = await reading.service.coordinator.invokeHandler(reading.owner(), 'recipe.run', { documentId: id })
  assert.match(JSON.stringify(result), /3 min/)
})

test('configuration cannot replace custom code, change kind, introduce access or reuse a revoked grant', async t => {
  const custom = await setup(t, weekly, true)
  assert.equal(custom.details().recipeSettings, undefined)
  await assert.rejects(custom.update(weekly), /自定义/)
  const f = await setup(t, weekly)
  const original = f.owner()
  await assert.rejects(f.update({ kind: 'note-template', name: 'Note', language: 'zh-CN', headings: ['A'] }), /切换/)
  await assert.rejects(f.update({ ...weekly, days: 366 }), /days/)
  await assert.rejects(f.update({ ...weekly, permissions: [] } as PluginRecipeSettings), /Unexpected/)
  f.repo.revokeGrantSet(f.grantSetId)
  await assert.rejects(f.update(weekly), /授权/)
  assert.equal(f.details().revisions.length, 1)
  assert.deepEqual(f.owner(), original)
})

test('a disable during validation prevents stale settings from restarting a plugin', async t => {
  const f = await setup(t, weekly)
  const saving = f.update({ ...weekly, days: 15 })
  await f.service.setWorkspacePluginEnabled(f.pluginId, false)
  await assert.rejects(saving, /变化/)
  assert.equal(f.details().recipeSettings, undefined)
  assert.equal(f.details().revisions.length, 1)
})
