import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { AssistantAgentService } from '../src/main/assistant/agent-service'
import type { AssistantModelCompletionInput, AssistantModelToolCall } from '../src/main/assistant/model-adapter'
import { buildPluginRecipe } from '../src/main/assistant/plugin-recipes'
import { KnowbookStore } from '../src/main/database/store'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service'
import { QuickJsWasiPluginRealm } from '../src/main/plugin-platform/quickjs-realm'
import { createSharedPluginPackage } from '../src/main/plugin-platform/shared-plugin-package'
import type { AssistantSessionId } from '../src/shared/assistant-session'
import type { SharedPluginPreview } from '../src/shared/plugin-sharing'

const recipe = { kind: 'writing-overview', name: '写作周报', days: 7 }

function call(name: string, args: unknown): AssistantModelToolCall {
  return { name, arguments: JSON.parse(JSON.stringify(args)) }
}

function edit(copy: SharedPluginPreview, workerSource = copy.workerSource) {
  return call('plugins.define_revision', {
    manifest: { ...copy.manifest, version: '1.2.0' }, workerSource, previousRevisionId: copy.revisionId
  })
}

async function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'kb-plugin-target-'))
  const store = new KnowbookStore(join(root, 'workspace.sqlite'))
  const workspaceId = 'test-workspace'
  const platform = new PluginPlatformV2Service(store, join(root, 'revisions'), {
    workspaceId,
    runtimeFactory: {
      isolation: 'no-node-isolate',
      create: async context => QuickJsWasiPluginRealm.create({
        ...context, callCapability: (_owner, request) => context.callCapability(request)
      })
    }
  })
  const requests: AssistantModelCompletionInput[] = []
  const script: Array<() => AssistantModelToolCall[] | Promise<AssistantModelToolCall[]>> = []
  const createAgent = () => new AssistantAgentService(store.assistantSessions, platform, {
    workspaceId,
    getAiConfig: () => ({ enabled: true, apiKey: 'test', baseUrl: 'https://example.invalid/v1', model: 'scripted' }),
    modelAdapter: {
      capabilities: { streaming: false, nativeToolCalling: true, jsonSchema: true, multimodal: false },
      async complete(input) {
        requests.push(input)
        const next = script.shift()
        return next ? { content: '', toolCalls: await next() } : { content: '完成', toolCalls: [] }
      }
    }
  })
  let agent = createAgent()
  t.after(async () => {
    await agent.destroy()
    await platform.destroy()
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  })
  const content = createSharedPluginPackage(buildPluginRecipe(recipe))
  const install = async () => {
    const preview = await platform.prepareSharedPlugin(content)
    const { requestId, revisionId } = preview
    assert.equal(await platform.resolveSharedPlugin({ requestId, revisionId, decision: 'confirm' }), preview.manifest.id)
    return preview
  }
  const other = await install()
  const copy = await install()
  assert.equal(copy.manifest.name, other.manifest.name)
  assert.notEqual(copy.manifest.id, other.manifest.id)
  const pluginTarget = { pluginId: copy.manifest.id, baseRevisionId: copy.revisionId }
  const repo = store.pluginPlatform
  const owner = (pluginId: string) => platform.kernel.getActiveOwner(pluginId, platform.getWorkspaceScope())
  async function changePeriod(sessionId: AssistantSessionId, item: SharedPluginPreview) {
    const pluginId = item.manifest.id
    script.push(
      () => [call('plugins.define_recipe', { ...recipe, days: 30, pluginId, previousRevisionId: item.revisionId })],
      () => [call('plugins.activate_revision', {
        pluginId, revisionId: repo.getDefinition(pluginId)?.pendingRevisionId, summary: '查看月报'
      })]
    )
    const result = await agent.sendMessage({ sessionId, text: '统计改成 30 天，验证后启用。' })
    assert.equal(result.status, 'completed')
    const revisionId = owner(pluginId)?.revisionId
    assert.ok(revisionId)
    assert.notEqual(revisionId, item.revisionId)
    assert.equal(repo.getRevision(revisionId)?.previousRevisionId, item.revisionId)
    return revisionId
  }
  return {
    agent, requests, script, other, copy, pluginTarget, repo, owner, changePeriod, platform,
    async restartAgent() { await agent.destroy(); agent = createAgent(); return agent }
  }
}

test('redundant v2 identifiers and fixed fields normalize before validation and duplicate activation reuses the live run', async t => {
  const { agent, script, requests, platform, repo, owner } = await setup(t)
  const source = platform.revisions.publish(buildPluginRecipe(recipe))
  const { schemaVersion, apiVersion, worker, ...manifest } = source.manifest
  const pluginId = manifest.id
  const sessionId = agent.createSession().id
  const activate = (scope: unknown) => call('plugins.activate_revision', {
    pluginId, revisionId: source.revisionId, scope, summary: 'enable'
  })
  script.push(
    () => [call('plugins.define_revision', {
      manifest, pluginId, previousRevisionId: 'null', workerSource: source.workerSource, views: source.views
    })],
    () => [activate('workspace')],
    () => [activate({ kind: 'workspace' }), activate(JSON.stringify(platform.getWorkspaceScope()))]
  )
  await agent.sendMessage({ sessionId, text: 'Create and enable' })
  assert.match(requests[0].systemPrompt, /插件中心.*详情.*回滚/)
  assert.equal(owner(pluginId)?.revisionId, source.revisionId)
  assert.equal(repo.listRevisions(pluginId).length, 1)
  const events = agent.listEvents(sessionId)
  assert.equal(events.filter(e => e.type === 'plugin.run.succeeded').length, 1)
  assert.deepEqual(events.flatMap(e => e.type === 'tool.result' ? [e.payload.status] : []),
    ['succeeded', 'succeeded', 'succeeded', 'succeeded'])
  const definition = events.find(e => e.type === 'tool.result')
  assert.deepEqual((definition?.payload.result as { normalizedFields: string[] }).normalizedFields, [
    'pluginId matched manifest.id', 'previousRevisionId converted from string to null',
    'manifest.schemaVersion defaulted', 'manifest.apiVersion defaulted', 'manifest.worker defaulted'
  ])
  const defined = events.find(e => e.type === 'tool.call')
  assert.deepEqual((defined?.payload.arguments as { manifest: unknown }).manifest,
    { schemaVersion, apiVersion, worker, ...manifest })
})

test('mismatched plugin identities and non-workspace scopes never reach activation', async t => {
  const { agent, script, platform, repo } = await setup(t)
  const source = platform.revisions.publish(buildPluginRecipe(recipe))
  const sessionId = agent.createSession().id
  script.push(() => [
    call('plugins.define_revision', { pluginId: 'another', manifest: source.manifest, workerSource: source.workerSource }),
    ...[{ kind: 'workspace', workspaceId: 'other' }, 'session', '{"kind":"workspace","workspaceId":"other"}'].map(scope =>
      call('plugins.activate_revision', { pluginId: source.manifest.id, revisionId: source.revisionId, scope, summary: 'no' }))
  ])
  await agent.sendMessage({ sessionId, text: 'Test' })
  assert.equal(repo.listRevisions(source.manifest.id).length, 0)
  const events = agent.listEvents(sessionId)
  assert.deepEqual(events.flatMap(e => e.type === 'tool.result' ? [e.payload.status] : []),
    ['failed', 'failed', 'failed', 'failed'])
  assert.ok(!events.some(e => e.type === 'plugin.run.requested'))
})

test('one recipe call edits and activates the exact bound revision without extra model queries', async t => {
  const { agent, requests, script, pluginTarget, other, owner, platform } = await setup(t)
  const sessionId = agent.createSession({ pluginTarget }).id
  script.push(() => [call('plugins.define_recipe', { kind: recipe.kind, days: 30, activate: true })])
  const result = await agent.sendMessage({ sessionId, text: '改成 30 天，直接启用' })
  assert.equal(result.status, 'completed')
  assert.equal(requests.length, 2) // one model decision and one final answer
  assert.match(requests[0].systemPrompt, /Verified recipe: writing-overview/)
  const response = requests[1].messages.find(m => m.role === 'tool' && m.content.includes('recipeNumbers'))
  assert.deepEqual(JSON.parse(response!.content.split('\n')[1]).recipeNumbers, { before: { days: 7 }, after: { days: 30 } })
  const events = agent.listEvents(sessionId)
  const calls = events.filter(e => e.type === 'tool.call')
  assert.deepEqual(calls.map(e => e.payload.tool), ['plugins.define_recipe', 'plugins.activate_revision'])
  assert.equal(calls[0].payload.stepId, calls[1].payload.stepId)
  const revisionId = owner(pluginTarget.pluginId)?.revisionId
  assert.ok(revisionId)
  assert.notEqual(revisionId, pluginTarget.baseRevisionId)
  assert.deepEqual(calls[0].payload.arguments, {
    kind: recipe.kind, days: 30, activate: true,
    pluginId: pluginTarget.pluginId, previousRevisionId: pluginTarget.baseRevisionId
  })
  const activation = calls[1].payload.arguments as Record<string, unknown>
  assert.equal(activation.pluginId, pluginTarget.pluginId)
  assert.equal(activation.revisionId, revisionId)
  assert.deepEqual(activation.scope, platform.getWorkspaceScope())
  assert.equal((platform.revisions.load(revisionId).views as Record<string, unknown>).days, 30)
  assert.equal(owner(other.manifest.id)?.revisionId, other.revisionId)
  assert.equal(events.filter(e => e.type === 'plugin.run.succeeded').length, 1)
})

test('preview mode pauses a low-risk fast edit before activation and can also try the previous revision', async t => {
  const { agent, script, pluginTarget, owner, platform } = await setup(t)
  const sessionId = agent.createSession({ pluginTarget }).id
  script.push(() => [call('plugins.define_recipe', { kind: recipe.kind, days: 30, activate: true })])
  const result = await agent.sendMessage({ sessionId, text: '改成 30 天', previewBeforeActivation: true })
  assert.equal(result.status, 'awaiting-approval')
  const approval = agent.listEvents(sessionId).find(e => e.type === 'approval.requested')
  assert.ok(approval)
  const { pluginId, revisionId, approvalId, permissionReview } = approval.payload
  assert.deepEqual(permissionReview?.sensitiveAdded, [])
  const action = { slot: 'workspace.dashboard', contributionId: 'card', handler: 'recipe.run' }
  const next = await platform.previewWorkspaceRevision({ pluginId, revisionId })
  assert.equal(next.currentRevisionId, pluginTarget.baseRevisionId)
  assert.match((await platform.runPreviewAction({ sessionId: next.sessionId, sequence: 0, action })).outcome.notifications[0], /30/)
  assert.equal(owner(pluginId)?.revisionId, pluginTarget.baseRevisionId)
  assert.equal((await agent.resolveApproval({ sessionId, approvalId, decision: 'allowed-once' })).status, 'completed')
  const old = await platform.previewWorkspaceRevision({ pluginId, revisionId: pluginTarget.baseRevisionId })
  assert.equal(old.currentRevisionId, revisionId)
  assert.match((await platform.runPreviewAction({ sessionId: old.sessionId, sequence: 0, action })).outcome.notifications[0], /7/)
  assert.equal(owner(pluginId)?.revisionId, revisionId)
})

test('fast recipe creation still waits for sensitive permission approval and respects rejection', async t => {
  const { agent, script, requests, owner, platform } = await setup(t)
  const sessionId = agent.createSession().id
  script.push(() => [call('plugins.define_recipe', {
    kind: 'note-template', name: 'Meeting', headings: ['Topics'], activate: true
  })])
  assert.equal((await agent.sendMessage({ sessionId, text: '创建会议模板并启用' })).status, 'awaiting-approval')
  const approval = agent.listEvents(sessionId).find(e => e.type === 'approval.requested')
  assert.ok(approval?.type === 'approval.requested')
  const { pluginId, approvalId, permissionReview, revisionPreview } = approval.payload
  assert.deepEqual(permissionReview?.sensitiveAdded, ['documents.create@1'])
  assert.ok(revisionPreview)
  const preview = await platform.previewWorkspaceRevision({ pluginId, revisionId: approval.payload.revisionId })
  const trial = await platform.runPreviewAction({
    sessionId: preview.sessionId, sequence: 0,
    action: { slot: 'workspace.dashboard', contributionId: 'card', handler: 'recipe.run' }
  })
  assert.deepEqual(trial.outcome?.created, [{ title: 'Meeting', headings: ['Topics'] }])
  assert.equal(owner(pluginId), null)
  assert.equal((await agent.resolveApproval({ sessionId, approvalId, decision: 'rejected' })).status, 'cancelled')
  assert.equal(requests.length, 1)
  assert.equal(owner(pluginId), null)
})

test('a failed recipe validation stops the shortcut before requesting activation', async t => {
  const { agent, platform, script, pluginTarget, owner } = await setup(t)
  const sessionId = agent.createSession({ pluginTarget }).id
  const define = platform.authoring.defineRevision.bind(platform.authoring)
  t.mock.method(platform.authoring, 'defineRevision',
    (...[context, input]: Parameters<typeof define>) => define(context, { ...input, workerSource: 'export default )' }))
  script.push(() => [call('plugins.define_recipe', { kind: recipe.kind, days: 14, activate: true })])
  const result = await agent.sendMessage({ sessionId, text: '改为 14 天并启用' })
  assert.equal(result.status, 'failed')
  const events = agent.listEvents(sessionId)
  assert.ok(events.some(e => e.type === 'plugin.validation.completed' && e.payload.status === 'failed'))
  assert.ok(!events.some(e => e.type === 'plugin.run.requested'))
  assert.equal(owner(pluginTarget.pluginId)?.revisionId, pluginTarget.baseRevisionId)
})

test('the recipe shortcut cannot redirect a bound session', async t => {
  const { agent, script, pluginTarget, other, owner } = await setup(t)
  const sessionId = agent.createSession({ pluginTarget }).id
  script.push(() => [call('plugins.define_recipe', {
    kind: recipe.kind, pluginId: other.manifest.id, previousRevisionId: other.revisionId, days: 14, activate: true
  })])
  await agent.sendMessage({ sessionId, text: '更新当前插件' })
  assert.equal(owner(other.manifest.id)?.revisionId, other.revisionId)
  assert.equal(owner(pluginTarget.pluginId)?.revisionId, pluginTarget.baseRevisionId)
  assert.ok(!agent.listEvents(sessionId).some(e => e.type === 'plugin.run.requested'))
})

test('customization survives replacing the entire draft and restarting the agent, without changing user text', async t => {
  const { agent, requests, pluginTarget, other, restartAgent } = await setup(t)
  assert.throws(() => agent.createSession({ pluginTarget: { ...pluginTarget, baseRevisionId: other.revisionId } }))
  const sessionId = agent.createSession({ pluginTarget }).id
  const resumed = await restartAgent()
  const text = '我正在定制哪个插件？不要修改。'
  await resumed.sendMessage({ sessionId, text })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].messages.find(message => message.role === 'user')?.content, text)
  assert.ok(requests[0].systemPrompt.includes(pluginTarget.pluginId))
  assert.ok(requests[0].systemPrompt.includes(pluginTarget.baseRevisionId))
  assert.ok(!requests[0].systemPrompt.includes(other.manifest.id))
})

test('a customization session cannot mutate a different copy or create a new plugin', async t => {
  const { agent, script, pluginTarget, other, repo, owner, changePeriod } = await setup(t)
  const pluginId = other.manifest.id
  const revisionId = await changePeriod(agent.createSession().id, other)
  const originalOwner = owner(pluginId)
  const sessionId = agent.createSession({ pluginTarget }).id
  const attempts = [
    edit({ ...other, revisionId }),
    call('plugins.define_recipe', { ...recipe, days: 14, pluginId, previousRevisionId: revisionId }),
    call('plugins.define_recipe', recipe),
    call('plugins.activate_revision', { pluginId, revisionId, summary: 'activate' }),
    call('plugins.install_workspace', { pluginId, revisionId, summary: 'install' }),
    call('plugins.rollback', { pluginId, targetRevisionId: other.revisionId, summary: 'rollback' }),
    call('plugins.stop', { pluginId })
  ]
  script.push(() => attempts)
  await agent.sendMessage({ sessionId, text: '只改当前副本。' })
  const events = agent.listEvents(sessionId)
  assert.deepEqual(events.flatMap(e => e.type === 'tool.result' ? [e.payload.status] : []), attempts.map(() => 'failed'))
  assert.ok(!events.some(e => e.type === 'plugin.run.requested' || e.type === 'plugin.revision.defined'))
  assert.equal(repo.listDefinitions().length, 2)
  assert.equal(repo.listRevisions(pluginId).length, 2)
  assert.deepEqual(owner(pluginId), originalOwner)
  assert.equal(owner(pluginTarget.pluginId)?.revisionId, pluginTarget.baseRevisionId)
})

test('repeated identical recipe writes in one turn and another turn keep a single live instance and revision', async t => {
  const { agent, script, pluginTarget, repo, owner, requests } = await setup(t)
  const id = pluginTarget.pluginId
  const sessionId = agent.createSession({ pluginTarget }).id
  const edit = () => [call('plugins.define_recipe', { kind: recipe.kind, buttonLabel: '上游统计', activate: true })]
  const count = repo.listRevisions(id).length
  script.push(edit, edit)
  assert.equal((await agent.sendMessage({ sessionId, text: '改按钮' })).status, 'completed')
  assert.equal(repo.listRevisions(id).length, count + 1)
  const active = owner(id)
  assert.ok(active)
  script.push(edit)
  assert.equal((await agent.sendMessage({ sessionId, text: '同样改动' })).status, 'completed')
  assert.deepEqual(owner(id), active)
  assert.equal(repo.listRevisions(id).length, count + 1)
  assert.equal(agent.listEvents(sessionId).filter(e => e.type === 'plugin.run.succeeded').length, 1)
  assert.ok(requests.at(-1)!.messages.some(m => m.role === 'tool' && m.content.includes('"alreadyActive":true')))
  script.push(() => [call('plugins.define_recipe', { kind: recipe.kind, days: 14, activate: true })])
  assert.equal((await agent.sendMessage({ sessionId, text: '更新统计周期' })).status, 'completed')
  assert.notEqual(owner(id)?.revisionId, active.revisionId)
  assert.equal(repo.listRevisions(id).length, count + 2)
})

test('a second fast edit reports the actual non-default base, without a model inspection call', async t => {
  const { agent, requests, script, owner, pluginTarget } = await setup(t)
  const sessionId = agent.createSession({ pluginTarget }).id
  for (const days of [14, 30]) {
    script.push(() => [call('plugins.define_recipe', { kind: recipe.kind, days, activate: true })])
    assert.equal((await agent.sendMessage({ sessionId, text: '改为 ' + days + ' 天' })).status, 'completed')
  }
  assert.equal(requests.length, 4)
  assert.notEqual(owner(pluginTarget.pluginId)?.revisionId, pluginTarget.baseRevisionId)
  const messages = requests.at(-1)!.messages.filter(m => m.role === 'tool' && m.content.includes('recipeNumbers'))
  assert.deepEqual(JSON.parse(messages.at(-1)!.content.split('\n')[1]).recipeNumbers, { before: { days: 14 }, after: { days: 30 } })
})

test('a failed draft leaves the base intact and successful activation advances it for the next message', async t => {
  const { agent, script, requests, pluginTarget, copy, repo, changePeriod } = await setup(t)
  const sessionId = agent.createSession({ pluginTarget }).id
  script.push(() => [edit(copy, 'export default )')])
  await agent.sendMessage({ sessionId, text: '修改统计' })
  assert.ok(repo.listRevisions(pluginTarget.pluginId).some(r => r.staticCheckStatus === 'failed'))
  const next = requests.length
  const activated = await changePeriod(sessionId, copy)
  assert.ok(requests[next].systemPrompt.includes(pluginTarget.baseRevisionId))
  await agent.sendMessage({ sessionId, text: '现在统计多少天？' })
  assert.ok(requests.at(-1)!.systemPrompt.includes(activated))
})

test('a failed first draft is visible but disabled and can be repaired in a new bound session', async t => {
  const { agent, script, platform, repo, owner } = await setup(t)
  const source = platform.revisions.publish(buildPluginRecipe(recipe))
  const pluginId = source.manifest.id
  script.push(() => [call('plugins.define_revision', { manifest: source.manifest, workerSource: 'export default )' })])
  const initial = agent.createSession().id
  assert.equal((await agent.sendMessage({ sessionId: initial, text: 'Create' })).status, 'failed')
  const draft = platform.listWorkspacePluginSummaries().find(p => p.pluginId === pluginId)
  assert.ok(draft?.failedDraft)
  assert.equal(draft.enabled, false)
  assert.equal(draft.activeRunId, null)
  assert.equal(draft.currentRevisionId, null)
  assert.match(draft.failedDraft.message, /SyntaxError/)
  await assert.rejects(platform.setWorkspacePluginEnabled(pluginId, true))
  const baseRevisionId = draft.failedDraft.revisionId
  assert.equal(platform.getWorkspacePluginDetails(pluginId).pendingRevisionId, baseRevisionId)
  const sessionId = agent.createSession({ pluginTarget: { pluginId, baseRevisionId } }).id
  script.push(
    () => [call('plugins.define_revision', { manifest: source.manifest, workerSource: source.workerSource })],
    () => [call('plugins.activate_revision', { pluginId, revisionId: repo.getDefinition(pluginId)?.pendingRevisionId, summary: 'repair' })]
  )
  await agent.sendMessage({ sessionId, text: 'Repair' })
  const repaired = platform.listWorkspacePluginSummaries().find(p => p.pluginId === pluginId)
  assert.ok(repaired?.enabled && owner(pluginId))
  assert.equal(repaired.failedDraft, undefined)
  assert.equal(repo.getRevision(repaired.currentRevisionId!)?.previousRevisionId, baseRevisionId)
})

test('a never-activated installation can activate its own replacement draft', async t => {
  const { agent, script, platform, repo, owner } = await setup(t)
  const draft = platform.revisions.publish(buildPluginRecipe(recipe))
  const pluginId = draft.manifest.id
  repo.createDefinition({ id: pluginId, name: 'Draft', source: 'dynamic', persistenceScope: 'workspace' })
  repo.createRevision({ package: draft, staticCheckStatus: 'passed', staticCheckDiagnostics: [] })
  repo.ensureInstallation({ id: 'empty-installation', pluginId, scope: platform.getWorkspaceScope() })
  const sessionId = agent.createSession({ pluginTarget: { pluginId, baseRevisionId: draft.revisionId } }).id
  script.push(
    () => [call('plugins.define_recipe', { ...recipe, days: 14, pluginId, previousRevisionId: draft.revisionId })],
    () => [call('plugins.activate_revision', { pluginId, revisionId: repo.getDefinition(pluginId)?.pendingRevisionId, summary: '启用修改' })]
  )
  await agent.sendMessage({ sessionId, text: '修改并启用' })
  const revisionId = owner(pluginId)?.revisionId
  assert.ok(revisionId && revisionId !== draft.revisionId)
  assert.equal(agent.getSession(sessionId)?.pluginTarget?.baseRevisionId, revisionId)
})

test('a second session activating a revision during model inference prevents stale writes', async t => {
  const { agent, script, pluginTarget, copy, repo, owner, changePeriod } = await setup(t)
  const sessionId = agent.createSession({ pluginTarget }).id
  const another = agent.createSession({ pluginTarget }).id
  let activated: string | undefined
  script.push(async () => {
    activated = await changePeriod(another, copy)
    return [edit(copy), call('plugins.stop', { pluginId: pluginTarget.pluginId })]
  })
  await agent.sendMessage({ sessionId, text: '修改副本。' })
  assert.ok(activated)
  assert.equal(owner(pluginTarget.pluginId)?.revisionId, activated)
  assert.equal(repo.listRevisions(pluginTarget.pluginId).length, 2)
  assert.ok(!agent.listEvents(sessionId).some(e => e.type === 'plugin.revision.defined' || e.type === 'plugin.run.stopped'))
})
