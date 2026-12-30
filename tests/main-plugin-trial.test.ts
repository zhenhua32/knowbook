import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { PluginJsonValue, PluginRevisionPackage } from '../src/shared/plugin-platform'
import { assistantSessionId, assistantTurnId } from '../src/shared/assistant-session'
import { KnowbookStore } from '../src/main/database/store'
import { buildPluginRecipe } from '../src/main/assistant/plugin-recipes'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service'
import { type NoNodePluginRuntimeFactory } from '../src/main/plugin-platform/activation-coordinator'
import { buildPluginRevisionPackage } from '../src/main/plugin-platform/revision-package'
import { QuickJsWasiPluginRealm } from '../src/main/plugin-platform/quickjs-realm'
import { PluginPreviewSessions } from '../src/main/plugin-platform/plugin-preview'
import { assessPluginActions, withPluginTrial } from '../src/main/plugin-platform/plugin-trial'
import { createSharedPluginPackage } from '../src/main/plugin-platform/shared-plugin-package'

const runtimeFactory: NoNodePluginRuntimeFactory = {
  isolation: 'no-node-isolate',
  create: context => QuickJsWasiPluginRealm.create({
    ...context, callCapability: (_owner, call) => context.callCapability(call)
  })
}

const template = (input: Record<string, PluginJsonValue>) =>
  buildPluginRevisionPackage(buildPluginRecipe(input)).package
const writing = template({ kind: 'writing-overview', name: '周报', days: 14 })
const modify = (pkg: PluginRevisionPackage, workerSource: string) =>
  buildPluginRevisionPackage({ ...pkg, workerSource }).package

test('interactive previews keep a private live realm across long sessions without replaying earlier actions', async t => {
  let launches = 0
  const factory: NoNodePluginRuntimeFactory = {
    isolation: 'no-node-isolate',
    create(context) { launches++; return runtimeFactory.create(context) }
  }
  const counting = modify(writing, writing.workerSource
    .replace('export default', 'let count = 0; export default')
    .replace("async 'recipe.run'(input) {", "async 'recipe.run'(input) { return ++count;"))
  const previews = new PluginPreviewSessions()
  t.after(() => previews.clear())
  const { sessionId } = await previews.open(counting, factory, null)
  const action = { slot: 'workspace.dashboard', contributionId: 'card', handler: 'recipe.run' }
  for (let sequence = 0; sequence < 100; sequence++) {
    const step = await previews.run({ sessionId, sequence, action }, () => {})
    assert.equal(step.outcome.result, sequence + 1)
  }
  assert.equal(launches, 1)
  const other = await previews.open(counting, factory, null)
  assert.equal((await previews.run({ sessionId: other.sessionId, sequence: 0, action }, () => {})).outcome.result, 1)
  await previews.close(sessionId)
  const reset = await previews.open(counting, factory, null)
  assert.equal((await previews.run({ sessionId: reset.sessionId, sequence: 0, action }, () => {})).outcome.result, 1)
})

test('identical retry uses the latest trial and preserves the running revision on a later failure', async t => {
  const root = mkdtempSync(join(tmpdir(), 'kb-trial-retry-'))
  const store = new KnowbookStore(join(root, 'store.db'))
  let offline = true
  const service = new PluginPlatformV2Service(store, join(root, 'plugins'), {
    workspaceId: 'test',
    runtimeFactory: {
      isolation: 'no-node-isolate',
      create: async context => {
        if (offline) throw new Error('Trial unavailable')
        return runtimeFactory.create(context)
      }
    }
  })
  t.after(async () => { await service.destroy(); store.destroy(); rmSync(root, { recursive: true, force: true }) })
  const sessionId = assistantSessionId('retry'), turnId = assistantTurnId('retry-turn')
  store.assistantSessions.createSession({ id: sessionId, workspaceId: 'test', title: 'Retry', modelConfig: {} })
  store.assistantSessions.append(sessionId, { type: 'turn.started', payload: { turnId } })
  const attempt = (pkg: PluginRevisionPackage) => service.authoring.defineRevision({ sessionId, turnId }, {
    manifest: pkg.manifest, workerSource: pkg.workerSource, views: pkg.views
  })
  const failed = await attempt(writing)
  assert.equal(failed.revision.staticCheckStatus, 'failed')
  offline = false
  const retry = await attempt(writing)
  assert.equal(retry.revision.id, failed.revision.id)
  assert.equal(retry.revision.staticCheckStatus, 'passed')
  const repo = store.pluginPlatform
  assert.equal(repo.getRevision(retry.revision.id)?.staticCheckStatus, 'passed')
  assert.equal(repo.listRevisions(retry.revision.pluginId).length, 1)
  assert.equal(retry.revision.previousRevisionId, null)
  const { requestId, revisionId } = await service.prepareSharedPlugin(createSharedPluginPackage(writing))
  const pluginId = (await service.resolveSharedPlugin({ requestId, revisionId, decision: 'confirm' }))!
  const before = repo.getRevision(revisionId)
  offline = true
  assert.equal((await attempt(writing)).revision.staticCheckStatus, 'failed')
  assert.equal(repo.getRevision(retry.revision.id)?.staticCheckStatus, 'failed')
  const active = await attempt(service.revisions.load(revisionId))
  assert.equal(active.revision.id, revisionId)
  assert.equal(active.revision.staticCheckStatus, 'failed')
  assert.equal(active.lastGoodRunning, true)
  assert.deepEqual(repo.getRevision(revisionId), before)
  assert.equal(service.kernel.getActiveOwner(pluginId, service.getWorkspaceScope())?.revisionId, revisionId)
})

test('automatic trials verify actual recipe effects in a disposable workspace', async () => {
  for (const pkg of [
    writing,
    template({ kind: 'note-template', name: 'Plan', language: 'en-US', headings: ['A', 'B'] }),
    template({ kind: 'reading-check', name: '阅读', wordsPerMinute: 2 })
  ]) {
    const report = await assessPluginActions(pkg, runtimeFactory, true)
    assert.equal(report.code, 'acceptance-passed', JSON.stringify(report))
    assert.equal(report.checked, 1)
  }
  const wrong = modify(writing, writing.workerSource.replace('stats.created', '777'))
  const report = await assessPluginActions(wrong, runtimeFactory, true)
  assert.equal(report.code, 'acceptance-failed')
  assert.match(report.message, /notification/)
})

test('a runtime-only error fails validation without replacing the current run or using live hooks', async t => {
  const root = mkdtempSync(join(tmpdir(), 'kb-acceptance-'))
  const store = new KnowbookStore(join(root, 'store.db'))
  let notices = 0, writes = 0, aiCalls = 0
  const service = new PluginPlatformV2Service(store, join(root, 'plugins'), {
    workspaceId: 'test', runtimeFactory, notify: () => { notices++ },
    onDocumentCreated: () => { writes++ },
    runDocumentSummaryAutomation: () => { aiCalls++; return null }
  })
  t.after(async () => { await service.destroy(); store.destroy(); rmSync(root, { recursive: true, force: true }) })
  const { requestId, revisionId, manifest } = await service.prepareSharedPlugin(createSharedPluginPackage(writing))
  const pluginId = (await service.resolveSharedPlugin({ requestId, revisionId, decision: 'confirm' }))!
  const before = service.kernel.getActiveOwner(pluginId, service.getWorkspaceScope())
  const previousDocs = store.getDocumentCatalog().map(d => d.id)
  const sessionId = assistantSessionId('test-trial'), turnId = assistantTurnId('edit-trial')
  const context = { sessionId, turnId }
  store.assistantSessions.createSession({ id: sessionId, workspaceId: 'test', title: 'Trial', modelConfig: {} })
  store.assistantSessions.append(sessionId, { type: 'turn.started', payload: { turnId } })
  const note = await service.authoring.defineRecipe(context, { kind: 'note-template', name: 'Plan', headings: ['A'] })
  assert.equal(note.revision.staticCheckStatus, 'passed')
  const action = { slot: 'workspace.dashboard', contributionId: 'card', handler: 'recipe.run' }
  const target = { pluginId: note.pluginId, revisionId: note.revision.id }
  const draft = await service.previewWorkspaceRevision(target)
  assert.equal(draft.views[0].root.type, 'stack')
  const run = (sequence: number) => service.runPreviewAction({ sessionId: draft.sessionId, action, sequence })
  const other = await service.previewWorkspaceRevision(target)
  assert.notEqual(other.sessionId, draft.sessionId)
  await assert.rejects(service.previewWorkspaceRevision(target), /concurrent/)
  await assert.rejects(service.previewWorkspaceRevision({ ...target, pluginId }), /unavailable/)
  for (const bad of [{ handler: 'bad' }, { arguments: 42 }, { slot: 'document.action' }, { contributionId: 'x' }]) {
    await assert.rejects(service.runPreviewAction({ sessionId: draft.sessionId, action: { ...action, ...bad }, sequence: 0 }), /stale/)
  }
  const first = run(0)
  await assert.rejects(run(0), /busy/)
  assert.equal((await first).outcome.created[0].title, 'Plan')
  await assert.rejects(run(0), /stale/)
  for (let seq = 1; seq < 24; seq++) {
    const outcome = await run(seq)
    assert.equal(outcome.sequence, seq + 1)
    assert.equal(outcome.outcome.created.length, 1)
    assert.deepEqual(outcome.outcome.created[0].headings, ['A'])
  }
  const independent = await service.runPreviewAction({ sessionId: other.sessionId, sequence: 0, action })
  assert.equal(independent.outcome.created[0].title, 'Plan')
  await service.closePreview(draft.sessionId)
  await assert.rejects(run(24), /stale/)
  await service.closePreview(draft.sessionId)
  const fresh = await service.previewWorkspaceRevision(target)
  const last = service.runPreviewAction({ sessionId: fresh.sessionId, action, sequence: 0 })
  const clearing = service.closeAllPreviews()
  await Promise.allSettled([last])
  await clearing
  await assert.rejects(service.runPreviewAction({ sessionId: other.sessionId, action, sequence: 1 }), /stale/)
  const broken = await service.authoring.defineRevision(context, {
    previousRevisionId: revisionId, manifest: { ...manifest, version: '2.0.0' },
    workerSource: writing.workerSource.replace('const stats =', 'throw new Error("broken button"); const stats =')
  })
  assert.equal(broken.revision.staticCheckStatus, 'failed')
  await assert.rejects(service.previewWorkspaceRevision({ pluginId, revisionId: broken.revision.id }), /failed/)
  assert.match(JSON.stringify(broken.revision.staticCheckDiagnostics), /broken button/)
  assert.equal(broken.lastGoodRevisionId, revisionId)
  assert.equal(broken.lastGoodRunning, true)
  assert.deepEqual(service.kernel.getActiveOwner(pluginId, service.getWorkspaceScope()), before)
  assert.deepEqual(store.getDocumentCatalog().map(d => d.id), previousDocs)
  assert.deepEqual([notices, writes, aiCalls], [0, 0, 0])
  assert.equal(store.pluginPlatform.listPluginRuns(note.pluginId).length, 0)
  assert.equal(store.pluginPlatform.wasRevisionActivated(pluginId, broken.revision.id), false)
  assert.deepEqual(store.assistantSessions.listEvents(sessionId, 0, 100)
    .filter(e => e.type === 'plugin.validation.completed')
    .map(e => JSON.parse(JSON.stringify(e.payload.diagnostics))[0].code),
    ['acceptance-passed', 'acceptance-failed'])
})

test('custom actions enforce declared access, exercise handlers and describe untested behavior', async () => {
  const custom = await assessPluginActions(writing, runtimeFactory, false)
  assert.equal(custom.code, 'acceptance-partial')
  assert.equal(custom.checked, 1)
  const denied = buildPluginRevisionPackage({ ...writing, manifest: { ...writing.manifest, permissions: [] } }).package
  assert.equal((await assessPluginActions(denied, runtimeFactory, false)).code, 'acceptance-failed')
  const malformed = modify(writing, writing.workerSource.replace('"handler":"recipe.run"', '"handler":"missing"'))
  assert.equal((await assessPluginActions(malformed, runtimeFactory, false)).code, 'acceptance-failed')
  const reading = template({ kind: 'reading-check', name: 'Read' })
  const invalid = modify(reading, reading.workerSource.replace('refreshDocument: false', 'refreshDocument: 123'))
  assert.equal((await assessPluginActions(invalid, runtimeFactory, false)).code, 'acceptance-failed')
  await withPluginTrial(writing, runtimeFactory, async session => {
    await assert.rejects(session.invoke(100), /Unknown trial action/)
    const result = await session.invoke(0)
    assert.equal(result.notifications.length, 1)
    assert.deepEqual(result.capabilities, ['documents.statistics', 'ui.notify'])
  })
})
