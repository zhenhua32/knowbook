import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KnowbookStore } from '../src/main/database/store'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service'
import { QuickJsWasiPluginRealm } from '../src/main/plugin-platform/quickjs-realm'
import { createSharedPluginPackage, readSharedPluginPackage } from '../src/main/plugin-platform/shared-plugin-package'
import { readPluginShare, writePluginShare } from '../src/main/plugin-platform/shared-plugin-file'
import { assistantSessionId, assistantStepId, assistantToolCallId, assistantTurnId } from '../src/shared/assistant-session'
import type { PluginRevisionPackageInput, PluginV2Manifest } from '../src/shared/plugin-platform'
import type { SharedPluginPreview } from '../src/shared/plugin-sharing'

const manifest: PluginV2Manifest = {
  schemaVersion: 2, id: 'demo', name: '阅读摘录', version: '1.0.0', apiVersion: '2', worker: 'worker.js',
  standardModules: [{ id: '@knowbook/std/plugin', version: '1.0.0' }],
  permissions: [{ capability: 'plugin.storage.read', version: 1, reason: '读取本地设置' }]
}
const source: PluginRevisionPackageInput = {
  manifest,
  workerSource: `import { callCapability, definePlugin } from '@knowbook/std/plugin';
    export default definePlugin({
      activate() { return { contributions: [] }; },
      handlers: { read() { return callCapability({ capability: 'plugin.storage.read', version: 1, input: { key: 'value' } }); } }
    });`,
  views: { title: '知识卡片' },
  assets: { 'icon/color.bin': Uint8Array.of(0, 1, 254, 255) }
}

const content = createSharedPluginPackage(source)

test('shared file picker helpers preserve the exact package and reject wrong export types', async () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-local-share-'))
  try {
    const path = join(root, 'test.kbplugin.json')
    await assert.rejects(writePluginShare(join(root, 'not-a-plugin.txt'), content), /kbplugin/)
    await writePluginShare(path, content)
    assert.equal(await readPluginShare(path), content)
    assert.deepEqual(readdirSync(root), ['test.kbplugin.json'])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

async function withWorkspace(run: (fixture: {
  store: KnowbookStore
  service: PluginPlatformV2Service
  created: string[]
  reopen: () => Promise<PluginPlatformV2Service>
  objectIds: () => string[]
}) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'kb-shared-plugin-'))
  const store = new KnowbookStore(join(root, 'workspace.sqlite'))
  const created: string[] = []
  const open = () => new PluginPlatformV2Service(store, join(root, 'revisions'), {
    workspaceId: 'destination',
    runtimeFactory: {
      isolation: 'no-node-isolate',
      create: async context => {
        created.push(context.identity.pluginId)
        return QuickJsWasiPluginRealm.create({
          ...context, callCapability: (_owner, call) => context.callCapability(call)
        })
      }
    }
  })
  let service = open()
  try {
    await run({
      store, service, created, objectIds: () => readdirSync(join(root, 'revisions', 'objects')),
      reopen: async () => { await service.destroy(); service = open(); return service }
    })
  } finally {
    await service.destroy()
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  }
}

function confirm({ requestId, revisionId }: SharedPluginPreview) {
  return { requestId, revisionId, decision: 'confirm' as const }
}

test('local share packages preserve immutable v2 code and assets but reject altered contents and metadata', () => {
  const { revision } = readSharedPluginPackage(content)
  assert.deepEqual(revision.assets['icon/color.bin'], source.assets!['icon/color.bin'])
  assert.equal(createSharedPluginPackage(revision), content)
  for (const extra of [{ grantSetId: 'grant' }, { signature: {} }, { scope: 'app' }, { state: { note: 'private' } }]) {
    assert.throws(() => readSharedPluginPackage(JSON.stringify({ ...JSON.parse(content), ...extra })), /额外字段/)
  }
  const changed = (fields: Record<string, unknown>) => () =>
    readSharedPluginPackage(JSON.stringify({ ...JSON.parse(content), ...fields }))
  assert.throws(changed({ workerSource: 'export default {}' }), /哈希/)
  assert.throws(changed({ manifest: { ...manifest, permissions: [] } }), /哈希/)
  assert.throws(changed({ views: {} }), /哈希/)
  assert.throws(changed({ assets: { 'icon/color.bin': 'AQ==' } }), /哈希/)
  assert.throws(changed({ assets: { 'icon/color.bin': '!!' } }), /Base64/)
  assert.throws(changed({ assets: { '../bad': 'AQ==' } }), /资源路径/)
  assert.throws(changed({ manifest: { ...manifest, schemaVersion: 3 } }), /schemaVersion/)
  assert.throws(() => createSharedPluginPackage({ ...source, assets: { 'program.exe': Uint8Array.of(0) } }), /native-artifact/)
  for (const workerSource of ['import "node:fs"', 'import("missing")', 'import x from "missing"']) {
    assert.throws(() => createSharedPluginPackage({ ...source, workerSource }), /unbundled-import/)
  }
  assert.doesNotThrow(() => createSharedPluginPackage({
    ...source,
    workerSource: `// import "missing"
      /* import("missing") */
      const description = '示例 import "missing"';
      const example = "import('missing')";
      const text = \`import "missing"\`;`
  }))
})

test('preview compiles without activating, binds one exact decision and never writes on cancellation or validation failure', async () => {
  await withWorkspace(async ({ service, store, created, objectIds }) => {
    const first = await service.prepareSharedPlugin(content)
    const next = await service.prepareSharedPlugin(content, false)
    assert.match(first.manifest.name, / · 副本$/)
    assert.match(next.manifest.name, / · Copy$/)
    assert.notEqual(first.manifest.id, next.manifest.id)
    assert.equal(first.originalPluginId, manifest.id)
    assert.notEqual(first.originalRevisionId, first.revisionId)
    assert.deepEqual(first.assetPaths, ['icon/color.bin'])
    assert.deepEqual(first.views, source.views)
    assert.deepEqual(first.manifest.permissions, manifest.permissions)
    await assert.rejects(service.resolveSharedPlugin(confirm(first)), /不匹配/)
    await assert.rejects(service.resolveSharedPlugin({ ...confirm(next), revisionId: first.revisionId }), /不匹配/)
    assert.equal(await service.resolveSharedPlugin({ ...confirm(next), decision: 'cancel' }), null)
    await assert.rejects(service.resolveSharedPlugin(confirm(next)), /不匹配/)
    await assert.rejects(service.prepareSharedPlugin(createSharedPluginPackage({
      ...source, workerSource: 'export const failed = ;'
    })), /编译/)
    await assert.rejects(service.prepareSharedPlugin(createSharedPluginPackage({
      ...source, manifest: { ...manifest, permissions: [{ capability: 'missing.permission', version: 1 }] }
    })), /不支持权限/)
    assert.deepEqual(created, [])
    assert.deepEqual(store.pluginPlatform.listDefinitions(), [])
    assert.deepEqual(objectIds(), [])
  })
})

test('local copies keep independent grants and storage, survive restart and accept subsequent assistant revisions', async () => {
  await withWorkspace(async ({ store, service, created, reopen }) => {
    const repo = store.pluginPlatform
    const scope = service.getWorkspaceScope()
    repo.createDefinition({ id: manifest.id, name: manifest.name, source: 'builtin', persistenceScope: 'workspace' })
    assert.throws(() => service.exportSharedPlugin(manifest.id), /动态 v2/)
    const sourcePreview = await service.prepareSharedPlugin(content)
    const pluginId = sourcePreview.manifest.id
    sourcePreview.manifest.permissions.push({ capability: 'documents.update', version: 1 })
    assert.equal(await service.resolveSharedPlugin(confirm(sourcePreview)), pluginId)
    await assert.rejects(service.resolveSharedPlugin(confirm(sourcePreview)), /不匹配/)
    assert.equal(repo.getDefinition(manifest.id)?.source, 'builtin')
    assert.deepEqual(created, [pluginId])
    const owner = service.kernel.getActiveOwner(pluginId, scope)!
    const grant = repo.getGrantSet(owner.grantSetId)!
    assert.deepEqual(grant.grants, [{ capability: 'plugin.storage.read', version: 1 }])
    repo.writePluginState(pluginId, scope, 'value', 'private-user-data')
    repo.appendPluginLog({ id: 'log', pluginId, level: 'info', event: 'test', message: 'private-user-log' })
    const exported = service.exportSharedPlugin(pluginId)
    assert.equal(exported.revisionId, owner.revisionId)
    assert.ok(exported.fileName.endsWith('.kbplugin.json'))
    assert.doesNotMatch(exported.content, /private-user-|destination/)
    assert.ok(!exported.content.includes(owner.grantSetId))
    const copy = await service.prepareSharedPlugin(exported.content)
    assert.equal(copy.originalRevisionId, owner.revisionId)
    const id = (await service.resolveSharedPlugin(confirm(copy)))!
    assert.notEqual(pluginId, id)
    const copyOwner = service.kernel.getActiveOwner(id, scope)!
    assert.notEqual(copyOwner.grantSetId, owner.grantSetId)
    assert.equal(await service.invokeHandler(copyOwner, 'read', null), null)
    assert.equal(repo.readPluginState(pluginId, scope, 'value')?.value, 'private-user-data')
    const resumed = await reopen()
    const restored = await resumed.restoreWorkspaceInstallations()
    assert.equal(restored.restoredInstallationIds.length, 2)
    assert.equal(resumed.kernel.getActiveOwner(id, scope)?.revisionId, copy.revisionId)

    const sessionId = assistantSessionId('copy-editor'), turnId = assistantTurnId('edit')
    store.assistantSessions.createSession({ id: sessionId, workspaceId: scope.workspaceId, title: 'Edit', modelConfig: { model: 'test' } })
    store.assistantSessions.append(sessionId, { type: 'turn.started', payload: { turnId } })
    const context = { sessionId, turnId }
    assert.throws(() => resumed.authoring.previewRevision(context, id, owner.revisionId), /does not belong/)
    assert.doesNotMatch(JSON.stringify(resumed.authoring.previewRevision(context, id, copy.revisionId)), /private-user-/)
    await assert.rejects(resumed.authoring.defineRevision(context, {
      manifest: copy.manifest, workerSource: source.workerSource, previousRevisionId: owner.revisionId
    }), /does not belong/)
    const assertInstalledName = (name: string) => {
      const inventory = resumed.listWorkspacePluginSummaries()
      assert.equal(inventory.find(item => item.pluginId === id)?.name, name)
      assert.equal(inventory.find(item => item.pluginId === pluginId)?.name, sourcePreview.manifest.name)
      assert.equal(resumed.authoring.inspectPlugin(context, id).definition.name, name)
      assert.equal(resumed.authoring.listPlugins(context).find(item => item.definition.id === id)?.definition.name, name)
      assert.equal(readSharedPluginPackage(resumed.exportSharedPlugin(id).content).revision.manifest.name, name)
    }
    const update = await resumed.authoring.defineRevision(context, {
      workerSource: source.workerSource, manifest: { ...copy.manifest, name: '月度写作回顾', version: '1.1.0' }
    })
    assertInstalledName(copy.manifest.name)
    const edited = resumed.revisions.load(update.revision.id)
    assert.deepEqual(edited.assets['icon/color.bin'], source.assets!['icon/color.bin'])
    assert.deepEqual(edited.views, resumed.revisions.load(copy.revisionId).views)
    assert.equal(update.revision.pluginId, id)
    assert.equal(update.revision.previousRevisionId, copy.revisionId)
    assert.equal(resumed.exportSharedPlugin(id).revisionId, copy.revisionId)
    assert.equal(repo.getDefinition(pluginId)?.currentRevisionId, owner.revisionId)

    // A pending edit cannot be exported. An activated edit or its own approved rollback can.
    for (const rollback of [false, true]) {
      const tool = rollback ? 'plugins.rollback' : 'plugins.activate_revision'
      const toolCallId = assistantToolCallId(tool)
      const args = { pluginId: id, scope, summary: 'Update local copy' }
      const targetRevisionId = rollback ? copy.revisionId : update.revision.id
      store.assistantSessions.append(sessionId, {
        type: 'tool.call', payload: {
          turnId, stepId: assistantStepId(tool), toolCallId, tool, version: 1,
          arguments: { ...args, [rollback ? 'targetRevisionId' : 'revisionId']: targetRevisionId }
        }
      })
      const approvalContext = { ...context, toolCallId }
      const request = rollback
        ? resumed.authoring.requestRollback(approvalContext, { ...args, targetRevisionId })
        : resumed.authoring.requestActivation(approvalContext, { ...args, revisionId: targetRevisionId })
      const result = await resumed.authoring.resolveActivationApproval(sessionId, request.approvalId, 'allowed-once')
      assert.equal(result.status, 'succeeded')
      assert.equal(resumed.exportSharedPlugin(id).revisionId, targetRevisionId)
      assertInstalledName(rollback ? copy.manifest.name : '月度写作回顾')
      assert.equal(resumed.exportSharedPlugin(pluginId).revisionId, owner.revisionId)
      if (!rollback) {
        const bad = await resumed.authoring.defineRevision(context, {
          workerSource: 'export default )', manifest: { ...edited.manifest, name: '无效草稿' }
        })
        assert.equal(bad.revision.staticCheckStatus, 'failed')
        assertInstalledName('月度写作回顾')
        await resumed.authoring.stopPlugin(context, { pluginId: id, scope })
        const stopped = resumed.listWorkspacePluginSummaries().find(item => item.pluginId === id)
        assert.equal(stopped?.enabled, false)
        assert.equal(stopped?.name, '月度写作回顾')
        assert.deepEqual(stopped?.reauthorizationPermissions, ['plugin.storage.read@1'])
        await resumed.setWorkspacePluginEnabled(id, true, targetRevisionId)
        assertInstalledName('月度写作回顾')
      }
    }
    repo.recordInstallationViolation(repo.getInstallationForScope(id, scope)!.id, 'quarantined', 1)
    assert.throws(() => resumed.exportSharedPlugin(id), /隔离/)
  })
})

test('an activation failure or a new identity collision cannot replace another plugin or leave a runnable grant', async () => {
  await withWorkspace(async ({ service, store, objectIds }) => {
    const repo = store.pluginPlatform
    const conflict = await service.prepareSharedPlugin(content)
    const id = conflict.manifest.id
    repo.createDefinition({ id, name: 'existing', source: 'dynamic', persistenceScope: 'workspace' })
    await assert.rejects(service.resolveSharedPlugin(confirm(conflict)), /占用/)
    assert.equal(repo.getDefinition(id)?.name, 'existing')
    const broken = await service.prepareSharedPlugin(createSharedPluginPackage({
      ...source, workerSource: 'export function activate() { throw new Error("failed"); }'
    }))
    await assert.rejects(service.resolveSharedPlugin(confirm(broken)), /failed/)
    assert.equal(repo.getDefinition(broken.manifest.id), null)
    assert.deepEqual(repo.listWorkspaceInstallations(service.getWorkspaceScope().workspaceId), [])
    assert.deepEqual(objectIds(), [])
  })
})
