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
  const broken = await service.authoring.defineRevision(context, {
    previousRevisionId: revisionId, manifest: { ...manifest, version: '2.0.0' },
    workerSource: writing.workerSource.replace('const stats =', 'throw new Error("broken button"); const stats =')
  })
  assert.equal(broken.revision.staticCheckStatus, 'failed')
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
