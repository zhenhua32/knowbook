import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { AssistantAgentService } from '../src/main/assistant/agent-service'
import type { AssistantModelToolCall } from '../src/main/assistant/model-adapter'
import { KnowbookStore } from '../src/main/database/store'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service'
import type { AssistantSessionId } from '../src/shared/assistant-session'

const pluginId = 'permission-test'

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'kb-plugin-approval-'))
  const store = new KnowbookStore(join(root, 'workspace.sqlite'))
  const workspaceId = 'permissions'
  const platform = new PluginPlatformV2Service(store, join(root, 'revisions'), {
    workspaceId,
    runtimeFactory: {
      isolation: 'no-node-isolate',
      create: async () => ({
        activate: async () => ({ contributions: [] }),
        commit: () => undefined, invokeHandler: async () => null, dispose: () => undefined
      })
    }
  })
  const repo = store.pluginPlatform
  repo.createDefinition({ id: pluginId, name: 'Test', source: 'dynamic', persistenceScope: 'workspace' })
  const owner = () => platform.kernel.getActiveOwner(pluginId, platform.getWorkspaceScope())
  const script: AssistantModelToolCall[] = []
  let completions = 0
  const agent = new AssistantAgentService(store.assistantSessions, platform, {
    workspaceId,
    getAiConfig: () => ({ enabled: true, apiKey: 'test', baseUrl: 'https://example.invalid/v1', model: 'fixture' }),
    modelAdapter: {
      capabilities: { streaming: false, nativeToolCalling: true, jsonSchema: true, multimodal: false },
      complete: async () => {
        completions++
        const call = script.shift()
        return call ? { content: '', toolCalls: [call] } : { content: 'done', toolCalls: [] }
      }
    }
  })
  t.after(async () => {
    await agent.destroy()
    await platform.destroy()
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  })
  const session = agent.createSession().id
  function revision(version: string, permissions: string[], previousRevisionId?: string) {
    const pkg = platform.revisions.publish({
      manifest: {
        schemaVersion: 2, apiVersion: '2', id: pluginId, version, name: 'Test',
        permissions: permissions.map(capability => ({ capability, version: 1 })), standardModules: []
      },
      workerSource: 'export default {}'
    })
    return repo.createRevision({ package: pkg, previousRevisionId, staticCheckStatus: 'passed' }).id
  }
  async function activate(revisionId: string, tool = 'plugins.activate_revision', sessionId = session) {
    script.push({ name: tool, arguments: {
      pluginId, summary: 'Only changes a label',
      [tool === 'plugins.rollback' ? 'targetRevisionId' : 'revisionId']: revisionId
    } })
    return (await agent.sendMessage({ sessionId, text: 'Activate' })).status
  }
  function latestRequest(sessionId: AssistantSessionId = session) {
    const event = agent.listEvents(sessionId).filter(e => e.type === 'approval.requested').at(-1)
    assert.ok(event?.type === 'approval.requested')
    return event.payload
  }
  return { session, agent, platform, repo, owner, revision, activate, latestRequest, completions: () => completions }
}

test('first sensitive install waits for consent and a rejection cannot trigger an automatic retry', async t => {
  const f = setup(t)
  const revision = f.revision('1.0.0', ['documents.create', 'ui.notify'])
  assert.equal(await f.activate(revision, 'plugins.install_workspace'), 'awaiting-approval')
  const request = f.latestRequest()
  assert.deepEqual(request.permissionReview?.sensitiveAdded, ['documents.create@1'])
  assert.deepEqual(f.repo.listPluginRuns(pluginId), [])
  assert.equal(f.repo.getDefinition(pluginId)?.currentRevisionId, null)
  const approval = { sessionId: f.session, approvalId: request.approvalId }
  const result = await f.agent.resolveApproval({ ...approval, decision: 'rejected' })
  assert.equal(result.status, 'cancelled')
  assert.equal(f.completions(), 1)
  assert.equal(f.agent.getSession(f.session)?.activeTurnId, null)
  assert.deepEqual(f.repo.listPluginRuns(pluginId), [])
  await assert.rejects(f.agent.resolveApproval({ ...approval, decision: 'allowed-once' }))

  assert.equal(await f.activate(revision), 'awaiting-approval')
  await f.agent.cancelTurn(f.session)
  assert.deepEqual(f.repo.listPluginRuns(pluginId), [])
  assert.equal(await f.activate(revision), 'awaiting-approval')
  const allowed = { sessionId: f.session, approvalId: f.latestRequest().approvalId, decision: 'allowed-once' as const }
  assert.equal((await f.agent.resolveApproval(allowed)).status, 'completed')
  assert.equal(f.owner()?.revisionId, revision)
  await assert.rejects(f.agent.resolveApproval(allowed))
})

test('grant diff ignores draft parent, preserves current run, and gates rollback and revoked grants', async t => {
  const f = setup(t)
  const safe = f.revision('1.0.0', ['documents.statistics', 'ui.notify'])
  assert.equal(await f.activate(safe), 'completed')
  const original = f.owner()
  const requested = ['documents.statistics', 'documents.update']
  const draft = f.revision('1.1.0', requested, safe)
  const edit = f.revision('1.2.0', requested, draft)
  assert.equal(await f.activate(edit), 'awaiting-approval')
  assert.deepEqual(f.latestRequest().permissionReview, {
    currentRevisionId: safe, enabled: true, added: ['documents.update@1'], sensitiveAdded: ['documents.update@1'],
    retained: ['documents.statistics@1'], removed: ['ui.notify@1']
  })
  assert.deepEqual(f.owner(), original)
  const allow = () => f.agent.resolveApproval({ sessionId: f.session, approvalId: f.latestRequest().approvalId, decision: 'allowed-once' })
  await allow()
  assert.equal(f.owner()?.revisionId, edit)
  const same = f.revision('1.3.0', requested, edit)
  assert.equal(await f.activate(same), 'completed')
  assert.equal(await f.activate(safe, 'plugins.rollback'), 'completed')
  assert.equal(await f.activate(same, 'plugins.rollback'), 'awaiting-approval')
  assert.equal(f.owner()?.revisionId, safe)
  await allow()
  assert.equal(f.owner()?.revisionId, same)
  const grant = f.owner()!.grantSetId
  await f.platform.setWorkspacePluginEnabled(pluginId, false)
  f.repo.revokeGrantSet(grant)
  assert.equal(await f.activate(same), 'awaiting-approval')
  assert.deepEqual(f.latestRequest().permissionReview?.sensitiveAdded, ['documents.update@1'])
  await f.agent.cancelTurn(f.session)
})

test('another session replacing the live revision makes a pending permission request unavailable', async t => {
  const f = setup(t)
  const safe = f.revision('1.0.0', ['documents.statistics'])
  const read = f.revision('1.1.0', ['documents.read'], safe)
  const replacement = f.revision('1.2.0', ['documents.statistics'], safe)
  assert.equal(await f.activate(safe), 'completed')
  assert.equal(await f.activate(read), 'awaiting-approval')
  const approvalId = f.latestRequest().approvalId
  assert.equal(await f.activate(replacement, 'plugins.activate_revision', f.agent.createSession().id), 'completed')
  assert.equal((await f.agent.resolveApproval({ sessionId: f.session, approvalId, decision: 'allowed-once' })).status, 'cancelled')
  assert.equal(f.owner()?.revisionId, replacement)
  assert.ok(f.agent.listEvents(f.session).some(event => event.type === 'approval.resolved'
    && event.payload.approvalId === approvalId && event.payload.decision === 'unavailable'))
  assert.equal(f.repo.wasRevisionActivated(pluginId, read), false)
})
