import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { KnowbookStore } from '../src/main/database/store'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service'
import type { NoNodePluginRuntimeFactory } from '../src/main/plugin-platform/activation-coordinator'

async function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'knowbook-manual-rollback-'))
  const store = new KnowbookStore(join(root, 'workspace.sqlite'))
  const repo = store.pluginPlatform
  const pluginId = 'writing'
  const installationId = 'writing-install'
  const scope = { kind: 'workspace' as const, workspaceId: 'home' }
  let beforeActivate: (() => Promise<void>) | undefined
  const runtimeFactory: NoNodePluginRuntimeFactory = {
    isolation: 'no-node-isolate',
    create: async ({ identity }) => ({
      activate: async () => { await beforeActivate?.(); return { contributions: [] } },
      commit: () => {},
      invokeHandler: async () => identity.revisionId,
      dispose: () => {}
    })
  }
  const open = () => new PluginPlatformV2Service(store, join(root, 'revisions'), { workspaceId: scope.workspaceId, runtimeFactory })
  let service = open()
  t.after(async () => { await service.destroy(); store.destroy(); rmSync(root, { recursive: true, force: true }) })
  repo.createDefinition({ id: pluginId, name: 'Notes', source: 'dynamic', persistenceScope: 'workspace' })
  repo.ensureInstallation({ id: installationId, pluginId, scope })
  const publish = (name: string, capabilities: string[]) => {
    const revision = service.revisions.publish({
      manifest: {
        id: pluginId, schemaVersion: 2, apiVersion: '2', version: '1.0.0', name,
        permissions: capabilities.map(capability => ({ capability, version: 1 })), standardModules: []
      },
      workerSource: 'export const handlers = {}'
    })
    return repo.createRevision({ package: revision, staticCheckStatus: 'passed' })
  }
  const first = publish('Weekly', ['documents.read', 'ui.notify'])
  const second = publish('Monthly', ['documents.statistics', 'ui.notify'])
  for (const revision of [first, second]) {
    const input = { pluginId, revisionId: revision.id, installationId, scope }
    const grant = repo.createGrantSet({
      ...input, id: 'grant-' + revision.manifest.name,
      grants: revision.requestedPermissions, createdAt: new Date().toISOString()
    })
    const receipt = await service.coordinator.activate({ ...input, grantSetId: grant.id })
    await receipt.previousDrain
  }
  const input = { pluginId, fromRevisionId: second.id, targetRevisionId: first.id }
  const prepare = () => service.prepareWorkspaceRollback(input)
  const confirm = (requestId: string) => service.resolveWorkspaceRollback({ ...input, requestId, decision: 'confirm' })
  const current = () => repo.getInstallation(installationId)!
  return {
    service, repo, scope, input, prepare, confirm, publish, current,
    setBeforeActivate: (hook: () => Promise<void>) => { beforeActivate = hook },
    restart: async () => {
      await service.destroy()
      service = open()
      return service.restoreWorkspaceInstallations()
    }
  }
}

test('manual rollback previews exact permission changes and persists the reviewed revision with fresh grants', async t => {
  const { service, repo, input, prepare, confirm, current, publish, restart } = await setup(t)
  // Failed or abandoned edits should not hide a usable revision beyond the recent history window.
  for (let n = 0; n < 21; n++) publish('draft-' + n, [])
  const history = service.getWorkspacePluginDetails(input.pluginId).revisions
  assert.ok(history.some(r => r.current && r.id === input.fromRevisionId))
  assert.ok(history.some(r => r.activated && r.id === input.targetRevisionId))
  const owner = current().activeRunId
  const cancel = prepare()
  await service.resolveWorkspaceRollback({ ...input, requestId: cancel.requestId, decision: 'cancel' })
  await assert.rejects(confirm(cancel.requestId), /失效/)
  assert.equal(current().activeRunId, owner)
  const preview = prepare()
  assert.equal(preview.targetName, 'Weekly')
  assert.deepEqual(preview.added, ['documents.read@1'])
  assert.deepEqual(preview.removed, ['documents.statistics@1'])
  assert.deepEqual(preview.retained, ['ui.notify@1'])
  preview.added.push('documents.update@1')
  await confirm(preview.requestId)
  await assert.rejects(confirm(preview.requestId), /失效/)
  const rolled = current()
  assert.equal(rolled.currentRevisionId, input.targetRevisionId)
  assert.notEqual(rolled.activeRunId, owner)
  assert.notEqual(rolled.currentGrantSetId, 'grant-Weekly')
  assert.deepEqual(repo.getGrantSet(rolled.currentGrantSetId!)?.grants, [
    { capability: 'documents.read', version: 1 }, { capability: 'ui.notify', version: 1 }
  ])
  assert.deepEqual((await restart()).restoredInstallationIds, [rolled.id])
  assert.equal(current().currentRevisionId, input.targetRevisionId)
  assert.notEqual(current().activeRunId, rolled.activeRunId)
})

test('rollback rejects an unactivated draft, mismatched confirmation, stale review, disabled and quarantined installations', async t => {
  const { service, repo, input, prepare, confirm, current, publish } = await setup(t)
  const draft = publish('Draft', [])
  assert.throws(() => service.prepareWorkspaceRollback({ ...input, targetRevisionId: draft.id }), /成功运行/)
  assert.throws(() => service.prepareWorkspaceRollback({ ...input, fromRevisionId: draft.id }), /版本/)
  const changed = prepare()
  await assert.rejects(service.resolveWorkspaceRollback({
    ...input, requestId: changed.requestId, targetRevisionId: draft.id, decision: 'confirm'
  }), /不匹配/)
  await service.setWorkspacePluginEnabled(input.pluginId, false)
  assert.throws(prepare, /启用/)
  await service.setWorkspacePluginEnabled(input.pluginId, true)
  const stale = prepare()
  await service.setWorkspacePluginEnabled(input.pluginId, false)
  await service.setWorkspacePluginEnabled(input.pluginId, true)
  await assert.rejects(confirm(stale.requestId), /变化/)
  const quarantined = prepare()
  repo.recordInstallationViolation(current().id, 'quarantine', 1)
  await assert.rejects(confirm(quarantined.requestId), /隔离/)
  assert.equal(current().currentRevisionId, input.fromRevisionId)
})

test('rollback review cannot be used after its deadline', async t => {
  const { prepare, confirm, current } = await setup(t)
  const owner = current().activeRunId
  const preview = prepare()
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 11 * 60_000)
  await assert.rejects(confirm(preview.requestId), /过期/)
  assert.equal(current().activeRunId, owner)
})

test('failed rollback preserves the running plugin, its pending draft and original grant', async t => {
  const { service, repo, scope, input, prepare, confirm, publish, current, setBeforeActivate } = await setup(t)
  const pending = publish('Uncommitted', [])
  const before = current()
  setBeforeActivate(async () => { throw new Error('startup failed') })
  await assert.rejects(confirm(prepare().requestId), /startup failed/)
  const failed = repo.listPluginRuns(input.pluginId).find(run => run.status === 'failed')!
  assert.equal(repo.getGrantSet(failed.grantSetId), null)
  assert.deepEqual(current(), before)
  assert.equal(repo.getDefinition(input.pluginId)?.pendingRevisionId, pending.id)
  const owner = service.kernel.getActiveOwner(input.pluginId, scope)!
  assert.equal(await service.invokeHandler(owner, 'check', null), input.fromRevisionId)
})

test('a user disabling the plugin during staging prevents rollback from restarting it', async t => {
  const { service, scope, input, prepare, confirm, current, setBeforeActivate } = await setup(t)
  setBeforeActivate(async () => { await service.setWorkspacePluginEnabled(input.pluginId, false) })
  await assert.rejects(confirm(prepare().requestId), /启用/)
  assert.equal(current().currentRevisionId, input.fromRevisionId)
  assert.equal(current().enabled, false)
  assert.equal(service.kernel.getActiveOwner(input.pluginId, scope), null)
})
