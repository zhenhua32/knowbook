import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { KnowbookStore } from '../src/main/database/store'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service'
import { PluginWorkflowService } from '../src/main/plugin-platform/workflows'
import type { NoNodePluginRuntimeFactory, PluginRuntimeContribution } from '../src/main/plugin-platform/activation-coordinator'
import type { PluginJsonValue } from '../src/shared/plugin-platform'
import type { PluginWorkflow, PluginWorkflowStep, WorkflowTrigger } from '../src/shared/plugin-workflow'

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
  return { root, store, service, flows, step, documentId, calls, publish, actions, runtimeFactory,
    beforeRead: (fn: () => Promise<void>) => { before = fn } }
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

const settled = () => new Promise<void>(resolve => setImmediate(resolve))

async function automated(t: TestContext) {
  const fixture = await setup(t)
  const { store, service, root, documentId } = fixture
  let now = Date.now()
  const open = () => {
    const flows = new PluginWorkflowService(store, service, {
      approvalPath: join(root, 'host', 'reviews.json'), now: () => now
    })
    flows.automation.start()
    t.after(() => flows.automation.stop())
    return flows
  }
  const flows = open()
  const auto = flows.automation
  const approve = (workflow: PluginWorkflow, trigger: WorkflowTrigger) => {
    const { requestId } = auto.prepare({ ...workflow, trigger })
    auto.resolve({ requestId, decision: 'confirm' })
  }
  const event = { type: 'document.updated' as const, createdAt: new Date().toISOString(), documentId,
    documentTitle: 'Test', path: '/Test', affectedDocumentIds: [documentId], pathChanged: false }
  return { ...fixture, flows, auto, advance: (ms: number) => { now += ms }, approve, event, open }
}

test('automatic workflows require a fresh one-use review, filter event scope, and revoke on edit', async t => {
  const { flows, auto, event, advance, approve, step, calls, store } = await automated(t)
  const workflow = flows.save({ name: 'Saved note', steps: [step('reader'), step('sink', { passResult: true })] })
  const trigger = { type: 'document.updated' as const, documentId: event.documentId }
  const preview = auto.prepare({ ...workflow, trigger })
  assert.deepEqual(preview.actions[0].permissions, ['documents.read@1'])
  assert.ok(preview.documentTitle)
  auto.resolve({ requestId: preview.requestId, decision: 'cancel' })
  assert.throws(() => auto.resolve({ requestId: preview.requestId, decision: 'confirm' }))
  const expired = auto.prepare({ ...workflow, trigger })
  advance(121_000)
  assert.throws(() => auto.resolve({ requestId: expired.requestId, decision: 'confirm' }), /expired/)
  auto.handleEvent(event)
  await settled()
  assert.equal(calls.length, 0)
  approve(workflow, trigger)
  auto.handleEvent({ ...event, documentId: store.createDocument(null) })
  auto.handleEvent({ ...event, originPluginId: 'reader' })
  await settled()
  assert.equal(calls.length, 0)
  auto.handleEvent(event)
  auto.handleEvent(event)
  await settled()
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].input, { documentId: event.documentId })
  assert.equal(auto.status(workflow).history[0].status, 'success')
  assert.doesNotMatch(JSON.stringify(auto.status(workflow).history), /read output|result|Test/)
  const updated = flows.save({ ...workflow, name: 'Changed' })
  assert.equal(auto.status(updated).enabled, false)
  auto.handleEvent(event)
  await settled()
  assert.equal(calls.length, 2)
  await flows.run({ ...updated, confirmed: true, documentId: event.documentId })
  assert.equal(auto.status(updated).history[0].source, 'manual')
})

test('safe mode exposes a paused approval without running it and revocation survives a locked approval file', async t => {
  const { flows, root, service, auto, open, approve, step, calls, store, event } = await automated(t)
  const workflow = flows.save({ name: 'Paused', steps: [step('reader')] })
  approve(workflow, { type: 'document.updated' })
  auto.stop()
  const path = join(root, 'host', 'reviews.json')
  const paused = new PluginWorkflowService(store, service, { approvalPath: path }).automation
  paused.start(true)
  assert.equal(paused.status(workflow).enabled, true)
  assert.equal(paused.status(workflow).paused, true)
  paused.handleEvent(event)
  await settled()
  assert.equal(calls.length, 0)
  renameSync(path, path + '.saved')
  mkdirSync(path)
  paused.revoke(workflow)
  assert.equal(paused.status(workflow).enabled, false)
  paused.stop()
  rmSync(path, { recursive: true })
  renameSync(path + '.saved', path)
  assert.equal(open().automation.status(workflow).enabled, false)
})

test('timer restores reviewed scope locally, skips missed ticks and rejects restored or edited settings', async t => {
  const { flows, auto, open, advance, approve, step, calls, store, documentId } = await automated(t)
  const workflow = flows.save({ name: 'Runs', steps: [step('reader')] })
  const trigger = { type: 'interval' as const, minutes: 1, documentId }
  assert.throws(() => approve(workflow, { type: 'interval', minutes: 1 }))
  assert.throws(() => approve(workflow, { ...trigger, minutes: 0 }))
  approve(workflow, trigger)
  const key = 'plugins.workflows.v1.local.approval.' + workflow.id
  const original = store.getSettingPublic(key)!
  auto.stop()
  const resumed = open().automation
  assert.equal(resumed.status(workflow).enabled, true)
  advance(59_999)
  resumed.tick()
  await settled()
  assert.equal(calls.length, 0)
  advance(120_001)
  resumed.tick()
  await settled()
  assert.equal(calls.length, 1)
  resumed.revoke(workflow)
  resumed.stop()
  store.saveSetting(key, original)
  const restored = open().automation
  assert.equal(restored.status(workflow).enabled, false)
  const review = restored.prepare({ ...workflow, trigger })
  restored.resolve({ requestId: review.requestId, decision: 'confirm' })
  store.saveSetting(key, original.replace('"minutes":1', '"minutes":2'))
  assert.equal(restored.status(workflow).enabled, false)
  assert.equal(restored.status(workflow).history[0].status, 'invalidated')
})

test('workflow authorization checks the whole plan, active revision, grant and revocation between steps', async t => {
  const { auto, approve, event, calls, flows, step, publish, store, beforeRead } = await automated(t)
  const trigger = { type: 'document.created' as const }
  const created = { ...event, type: 'document.created' as const, parentId: null }
  const workflow = flows.save({ name: 'New note', steps: [step('reader'), step('sink')] })
  approve(workflow, trigger)
  beforeRead(async () => {
    auto.handleEvent({ ...created, originPluginId: 'reader' })
    auto.revoke(workflow)
  })
  auto.handleEvent(created)
  await settled()
  assert.equal(calls.length, 1)
  assert.equal(auto.status(workflow).history[0].status, 'interrupted')
  approve(workflow, trigger)
  await publish('sink', '2.0.0')
  auto.handleEvent(created)
  await settled()
  assert.equal(calls.length, 1)
  assert.equal(auto.status(workflow).enabled, false)
  const next = flows.save({ ...workflow, steps: [step('reader')] })
  approve(next, trigger)
  store.pluginPlatform.revokeGrantSet('grant-reader-1.0.0')
  auto.handleEvent(created)
  await settled()
  assert.equal(calls.length, 1)
  assert.equal(auto.status(next).enabled, false)
})

test('workflow records bounded failure locations without storing outputs and rejects a modified plan', async t => {
  const { auto, approve, event, calls, flows, step, store } = await automated(t)
  const workflow = flows.save({ name: 'Read', steps: [step('denied')] })
  approve(workflow, { type: 'document.updated' })
  auto.handleEvent(event)
  await settled()
  const result = auto.status(workflow).history[0]
  assert.equal(result.status, 'failed')
  assert.equal(result.reason, 'permission')
  assert.equal(result.step, 1)
  assert.doesNotMatch(JSON.stringify(result), /granted|documents\.read/)
  store.saveSetting('plugins.workflows.v1.local', JSON.stringify([{ ...workflow, steps: [{ ...workflow.steps[0], onError: 'continue' }] }]))
  auto.handleEvent(event)
  await settled()
  assert.equal(calls.length, 1)
  assert.equal(auto.status(workflow).enabled, false)
})

test('fresh plugin runs can resume an exact approval, recovery mode clears the local review', async t => {
  const { root, store, service, flows, auto, approve, step, runtimeFactory, calls, event } = await automated(t)
  const workflow = flows.save({ name: 'Restart', steps: [step('reader')] })
  approve(workflow, { type: 'document.updated' })
  auto.stop()
  await service.destroy()
  const next = new PluginPlatformV2Service(store, join(root, 'revisions'), { workspaceId: 'local', runtimeFactory })
  try {
    await next.restoreWorkspaceInstallations()
    const resumed = new PluginWorkflowService(store, next, { approvalPath: join(root, 'host', 'reviews.json') }).automation
    resumed.start()
    assert.equal(resumed.status(workflow).enabled, true)
    resumed.handleEvent(event)
    await settled()
    assert.equal(calls.length, 1)
    resumed.stop(true)
    resumed.start()
    assert.equal(resumed.status(workflow).enabled, false)
    resumed.stop()
  } finally { await next.destroy() }
})
