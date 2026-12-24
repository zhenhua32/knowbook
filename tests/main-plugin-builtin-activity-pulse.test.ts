import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KnowbookStore } from '../src/main/database/store'
import { PluginCapabilityBroker, PluginPlatformKernel } from '../src/main/plugin-platform'
import { registerCorePluginCapabilities } from '../src/main/plugin-platform/core-capabilities'
import { ACTIVITY_PULSE_V2_PACKAGE } from '../src/main/plugin-platform/builtin-activity-pulse.ts'
import { QuickJsWasiPluginRealm } from '../src/main/plugin-platform/quickjs-realm.ts'
import { buildPluginRevisionPackage } from '../src/main/plugin-platform/revision-package.ts'
import type { PluginCapabilityCall, PluginJsonValue } from '../src/shared/plugin-platform.ts'

test('activity-pulse v2 activates and performs document/event work through capabilities only', async t => {
  const package_ = buildPluginRevisionPackage(ACTIVITY_PULSE_V2_PACKAGE).package
  const identity = {
    pluginId: package_.manifest.id,
    revisionId: package_.revisionId,
    runId: 'activity-pulse-test-run',
    grantSetId: 'activity-pulse-test-grant',
    scope: { kind: 'workspace' as const, workspaceId: 'workspace-1' }
  }
  const calls: PluginCapabilityCall[] = []
  let counters: PluginJsonValue = { value: { documentTitle: 'Previous version' } }
  const root = mkdtempSync(join(tmpdir(), 'knowbook-pulse-v2-'))
  const store = new KnowbookStore(join(root, 'notes.db'))
  const kernel = new PluginPlatformKernel()
  const broker = new PluginCapabilityBroker(kernel)
  const unregister = registerCorePluginCapabilities(broker, store)
  t.after(async () => {
    unregister()
    await kernel.destroy()
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  })
  const documentId = store.createDocument(null)
  const setContent = (content: string) => store.updateDocument(documentId, {
    title: 'Document', summary: 'Original',
    blocks: ['  ', content].map(value => ({ type: 'text', content: value, depth: 0, checked: false }))
  })
  broker.registerGrantSet({
    id: identity.grantSetId, pluginId: identity.pluginId, revisionId: identity.revisionId,
    scope: identity.scope, createdAt: new Date().toISOString(),
    grants: package_.manifest.permissions.map(({ capability, version }) => ({
      capability, version, constraints: { documentIds: [documentId] }
    }))
  })
  const owner = (await kernel.beginActivation(identity).commit()).owner
  const realm = await QuickJsWasiPluginRealm.create({
    identity,
    package: package_,
    callCapability: async (active, call) => {
      calls.push(call)
      if (call.capability.startsWith('documents.')) return broker.invoke(active, call)
      if (call.capability === 'plugin.storage.read') return counters
      if (call.capability === 'plugin.storage.write') counters = call.input
      return null
    }
  })

  try {
    const snapshot = await realm.activate()
    assert.deepEqual(snapshot.contributions.map((item) => item.descriptor.slot), [
      'workspace.dashboard',
      'document.action',
      'workspace.event'
    ])
    realm.commit(owner)
    const summarize = () => realm.invokeHandler(
      owner,
      'document.summary-from-first-block',
      { documentId },
      new AbortController().signal
    )
    setContent('  First\n  block content  ')
    const actionResult = await summarize()
    assert.deepEqual(actionResult, {
      message: '已从首段更新摘要。',
      refreshDocument: true
    })
    assert.deepEqual(calls.map((call) => call.capability), [
      'documents.read',
      'documents.update'
    ])
    assert.deepEqual((calls[1].input as Record<string, PluginJsonValue>).summary, 'First block content')
    const lead = '汉'.repeat(79)
    for (const last of ['🙂', '👩🏽‍💻', '👨‍👩‍👧‍👦', '🇨🇳', 'e\u0301']) {
      const content = lead + last + '余下内容'
      setContent(content)
      await summarize()
      const saved = store.getDocumentDetail(documentId)!
      assert.equal(saved.summary, lead + last)
      assert.equal(saved.blocks[1].content, content)
    }
    setContent('   ')
    assert.deepEqual(await summarize(), { message: '文档没有非空内容，已保留原摘要。', refreshDocument: false })
    assert.equal(store.getDocumentDetail(documentId)?.summary, 'Original')

    await realm.invokeHandler(owner, 'workspace.remember-activity', {
      event: {
        type: 'document.updated',
        documentId: 'doc-1',
        documentTitle: 'Document',
        createdAt: new Date().toISOString()
      }
    }, new AbortController().signal)
    assert.equal(calls.at(-1)?.capability, 'plugin.storage.write')
    for (const days of [1, 8]) {
      await realm.invokeHandler(owner, 'workspace.remember-activity', {
        event: { type: 'document.created', createdAt: new Date(Date.now() - days * 86400000).toISOString() }
      }, new AbortController().signal)
    }
    assert.doesNotMatch(JSON.stringify(counters), /documentTitle|doc-1/)
    await realm.invokeHandler(owner, 'workspace.show-week', {}, new AbortController().signal)
    assert.equal(calls.at(-1)?.capability, 'ui.notify')
    assert.match(JSON.stringify(calls.at(-1)?.input), /写作 2 天 · 新建 1 篇 · 保存 1 次/)

    assert.ok(!package_.manifest.permissions.some(permission => permission.capability === 'ai.automation.summarize-document'))
  } finally {
    await realm.dispose()
  }
})
