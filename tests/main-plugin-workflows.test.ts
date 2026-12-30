import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { KnowbookStore } from '../src/main/database/store'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service'
import { PluginWorkflowService } from '../src/main/plugin-platform/workflows'
import type { NoNodePluginRuntimeFactory, PluginRuntimeContribution } from '../src/main/plugin-platform/activation-coordinator'
import type { PluginJsonValue } from '../src/shared/plugin-platform'
import type { PluginWorkflowStep } from '../src/shared/plugin-workflow'

async function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'knowbook-plugin-workflow-'))
  const store = new KnowbookStore(join(root, 'workflow.sqlite'))
  const repo = store.pluginPlatform
  const scope = { kind: 'workspace' as const, workspaceId: 'local' }
  const calls: { pluginId: string; input: PluginJsonValue }[] = []
  let before: (() => Promise<void>) | undefined
  const runtimeFactory: NoNodePluginRuntimeFactory = {
    isolation: 'no-node-isolate',
    create: async ({ identity, callCapability }) => {
      const { pluginId } = identity
      const action: PluginRuntimeContribution = pluginId === 'reader' ? {
        descriptor: { slot: 'document.action', id: 'read' },
        value: { label: 'Read', handlerId: 'read' }
      } : {
        descriptor: { slot: 'workspace.dashboard', id: 'dashboard' },
        value: { kind: 'view', view: { version: 1, root: { type: 'stack', children: [
          { type: 'button', label: 'Apply', action: { handler: 'apply', arguments: { fixed: true } } },
          { type: 'checkbox', id: 'secret', label: 'Skip', action: { handler: 'hidden' } }
        ] } } }
      }
      return {
        activate: async () => ({ contributions: [action] }),
        validateHandlers: ids => { assert.ok(ids.every(id => ['read', 'apply', 'hidden'].includes(id))) },
        commit: () => {},
        dispose: () => {},
        invokeHandler: async (_owner, handler, input) => {
          calls.push({ pluginId, input })
          if (pluginId === 'reader') {
            await before?.()
            return { message: 'read output', refreshDocument: false }
          }
          if (pluginId === 'denied') {
            return callCapability({ capability: 'documents.read', version: 1, input: { documentId: 'absent' } })
          }
          assert.equal(handler, 'apply')
          return { result: 42 }
        }
      }
    }
  }
  const service = new PluginPlatformV2Service(store, join(root, 'revisions'), { workspaceId: scope.workspaceId, runtimeFactory })
  t.after(async () => { await service.destroy(); store.destroy(); rmSync(root, { recursive: true, force: true }) })
  const publish = async (pluginId: string, version: string) => {
    const installationId = pluginId + '-install'
    if (!repo.getDefinition(pluginId)) {
      repo.createDefinition({ id: pluginId, name: pluginId, source: pluginId === 'builtin' ? 'builtin' : 'dynamic',
        persistenceScope: 'workspace' })
      repo.ensureInstallation({ id: installationId, pluginId, scope })
    }
    const pkg = service.revisions.publish({
      manifest: { id: pluginId, schemaVersion: 2, apiVersion: '2', version, name: pluginId, standardModules: [],
        permissions: pluginId === 'reader' ? [{ capability: 'documents.read', version: 1 }] : [] },
      workerSource: 'export const handlers = {}'
    })
    const revision = repo.createRevision({ package: pkg, staticCheckStatus: 'passed' })
    const input = { pluginId, revisionId: revision.id, installationId, scope }
    const grant = repo.createGrantSet({
      ...input, id: 'grant-' + pluginId + '-' + version, grants: revision.requestedPermissions, createdAt: new Date().toISOString()
    })
    const receipt = await service.coordinator.activate({ ...input, grantSetId: grant.id })
    await receipt.previousDrain
  }
  for (const plugin of ['reader', 'sink', 'builtin', 'denied']) await publish(plugin, '1.0.0')
  const flows = new PluginWorkflowService(store, service)
  const actions = flows.get().actions
  const step = (pluginId: string, options: Partial<PluginWorkflowStep> = {}): PluginWorkflowStep => ({
    actionId: actions.find(a => a.pluginId === pluginId)!.id, when: 'always', onError: 'stop', passResult: false, ...options
  })
  const documentId = store.createDocument(null)
  return { store, service, flows, step, documentId, calls, publish, actions, beforeRead: (fn: () => Promise<void>) => { before = fn } }
}

test('workflow pins only declared dynamic actions, persists multiple plans and passes results only by choice', async t => {
  const { store, service, flows, step, calls, actions, documentId } = await setup(t)
  assert.deepEqual(actions.map(a => a.pluginId).sort(), ['denied', 'reader', 'sink'])
  const first = flows.save({ name: 'Read and apply', steps: [step('reader'), step('sink', { when: 'hasResult', passResult: true })] })
  const second = flows.save({ name: 'Single', steps: [step('sink')] })
  assert.deepEqual(new PluginWorkflowService(store, service).get().workflows, [first, second])
  const run = { ...first, confirmed: true as const, documentId }
  await assert.rejects(flows.run({ ...run, documentId: undefined }), /document/)
  await assert.rejects(flows.run({ ...run, confirmed: false as never }), /Confirm/)
  assert.equal(calls.length, 0)
  const updates: string[] = []
  const result = await flows.run(run, progress => updates.push(progress.state))
  assert.deepEqual(updates, ['running', 'success', 'running', 'success'])
  assert.deepEqual(result.map(r => r.state), ['success', 'success'])
  assert.deepEqual(calls, [
    { pluginId: 'reader', input: { documentId } },
    { pluginId: 'sink', input: { arguments: { fixed: true }, control: {
      id: 'workflow.previous', value: { message: 'read output', refreshDocument: false }
    }, context: null } }
  ])
  const updated = flows.save({ ...first, steps: [step('sink'), step('reader', { passResult: true }), step('sink')] })
  await assert.rejects(flows.run(run), /changed/)
  assert.throws(() => flows.remove(first), /changed/)
  await flows.run({ ...updated, confirmed: true, documentId })
  assert.deepEqual(calls[3].input, { documentId, previousResult: { result: 42 } })
  assert.deepEqual(calls[4].input, { arguments: { fixed: true }, control: null, context: null })
  assert.equal(JSON.stringify(flows.get().workflows).includes('read output'), false)
  flows.remove(updated)
  assert.deepEqual(flows.get().workflows, [second])
})

test('workflow never shares a grant, supports stop/continue and validates requests in main', async t => {
  const { flows, step, calls } = await setup(t)
  assert.throws(() => flows.save({ name: 'Empty', steps: [] }))
  assert.throws(() => flows.save({ name: 'Huge', steps: Array(13).fill(step('sink')) }))
  assert.throws(() => flows.save({ name: 'Hidden', steps: [step('sink', { actionId: '0'.repeat(64) })] }))
  assert.throws(() => flows.save({ name: 'Invalid', steps: [step('reader', { passResult: true })] }))
  const denied = flows.save({ name: 'Stop', steps: [step('denied'), step('sink')] })
  const failure = await flows.run({ ...denied, confirmed: true })
  assert.deepEqual(failure.map(s => s.state), ['error', 'stopped'])
  assert.match(failure[0].preview!, /was not granted/)
  const fallback = flows.save({ name: 'Continue', steps: [
    step('denied', { onError: 'continue' }), step('sink', { when: 'failure', passResult: true }), step('sink', { when: 'failure' })
  ] })
  assert.deepEqual((await flows.run({ ...fallback, confirmed: true })).map(s => s.state), ['error', 'success', 'skipped'])
  assert.deepEqual(calls[2].input, { arguments: { fixed: true }, control: { id: 'workflow.previous', value: null }, context: null })
})

test('workflow preflights the whole plan and stops on mid-run changes even with continue enabled', async t => {
  const { flows, step, documentId, calls, publish, service, beforeRead } = await setup(t)
  const workflow = flows.save({ name: 'Pinned', steps: [step('reader'), step('sink', { onError: 'continue' }), step('reader')] })
  const run = { ...workflow, confirmed: true as const, documentId }
  beforeRead(async () => {
    await assert.rejects(flows.run(run), /single workflow/)
    assert.throws(() => flows.remove(workflow), /running/)
    await publish('sink', '2.0.0')
  })
  assert.deepEqual((await flows.run(run)).map(s => s.state), ['success', 'unavailable', 'stopped'])
  await assert.rejects(flows.run(run), /Unavailable/)
  assert.equal(calls.length, 1)
  const updated = flows.save({ ...workflow, steps: [step('reader'), step('sink', {
    actionId: flows.get().actions.find(a => a.pluginId === 'sink')!.id
  })] })
  await service.setWorkspacePluginEnabled('sink', false)
  await assert.rejects(flows.run({ ...updated, confirmed: true, documentId }), /Unavailable/)
  assert.equal(calls.length, 1)
  await service.removeWorkspacePlugin('sink')
  assert.equal(flows.get().actions.find(a => a.pluginId === 'sink'), undefined)
})
