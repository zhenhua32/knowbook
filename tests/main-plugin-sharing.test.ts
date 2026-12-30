import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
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
import { buildPluginRecipe, readEditableRecipe } from '../src/main/assistant/plugin-recipes'
import { buildPluginRevisionPackage } from '../src/main/plugin-platform/revision-package'
import { mergeSharedPlugin, shareOrigin } from '../src/main/plugin-platform/shared-plugin-merge'
import { signSharedRevision } from '../src/main/plugin-platform/share-identity'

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

test('a normal startup migrates existing signed copy baselines without changing the fixed backup schema', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-share-migrate-'))
  const path = join(root, 'app.sqlite')
  const id = 'shared.origin-test'
  const origin = { sourceKey: 'a'.repeat(64), sourcePluginId: 'writer',
    sourceRevisionId: 'sha256:' + 'b'.repeat(64), baselineJson: '{"title":"host metadata"}' }
  try {
    const initial = new KnowbookStore(path)
    try {
      initial.pluginPlatform.createDefinition({ id, name: 'Copy', source: 'dynamic', persistenceScope: 'workspace' })
    } finally { initial.destroy() }
    const old = new Database(path)
    try {
      assert.equal(old.prepare("SELECT name FROM sqlite_schema WHERE name = 'plugin_share_origins'").get(), undefined)
      old.exec(`CREATE TABLE IF NOT EXISTS plugin_share_origins (
  plugin_id TEXT PRIMARY KEY REFERENCES plugin_definitions(id) ON DELETE CASCADE,
  source_key TEXT NOT NULL,
  source_plugin_id TEXT NOT NULL,
  source_revision_id TEXT NOT NULL,
  baseline_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plugin_share_source ON plugin_share_origins(source_key, source_plugin_id);`)
      old.prepare('INSERT INTO plugin_share_origins VALUES (?, ?, ?, ?, ?)').run(id, origin.sourceKey,
        origin.sourcePluginId, origin.sourceRevisionId, origin.baselineJson)
    } finally { old.close() }
    for (const cleanup of [false, true]) {
      const restored = new KnowbookStore(path)
      try {
        const repo = restored.pluginPlatform
        assert.deepEqual(repo.getShareOrigin(id), origin)
        assert.deepEqual(repo.listSharedCopies(origin.sourceKey, 'writer'), [{ pluginId: id, baseRevisionId: origin.sourceRevisionId }])
        if (cleanup) {
          repo.deleteDefinition(id)
          assert.equal(repo.getShareOrigin(id), null)
        }
      } finally { restored.destroy() }
    }
    const checked = new Database(path, { readonly: true })
    try {
      assert.equal(checked.prepare("SELECT name FROM sqlite_schema WHERE name = 'plugin_share_origins'").get(), undefined)
    } finally { checked.close() }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

function unsignedRecipePair() {
  const recipe = { kind: 'writing-overview', days: 7, language: 'zh-CN', name: '写作统计' } as const
  const previous = buildPluginRevisionPackage(buildPluginRecipe(recipe)).package
  const next = buildPluginRevisionPackage(buildPluginRecipe({
    ...recipe, days: 30, pluginId: previous.manifest.id, previousRevisionId: previous.revisionId
  }, previous)).package
  return { recipe, previous, next }
}

test('unsigned updates have a merge base, never an automatic match, and require fresh association consent', async () => {
  await withWorkspace(async ({ service, store, reopen }) => {
    const { recipe, previous, next } = unsignedRecipePair()
    const first = await service.prepareSharedPlugin(createSharedPluginPackage(previous))
    const pluginId = (await service.resolveSharedPlugin(confirm(first)))!
    const original = store.pluginPlatform.getShareOrigin(pluginId)!
    assert.equal(original.sourceKey, null)
    assert.equal(original.sourceRevisionId, previous.revisionId)
    await service.updateWorkspaceRecipe({
      pluginId, fromRevisionId: first.revisionId,
      settings: { ...recipe, name: first.manifest.name, buttonLabel: '我的统计' }
    })
    const resumed = await reopen()
    await resumed.restoreWorkspaceInstallations()
    assert.equal((await resumed.prepareSharedPlugin(content)).manualUpgrades, undefined, 'IDs must match when recorded')
    const preview = await resumed.prepareSharedPlugin(createSharedPluginPackage(next))
    assert.equal(preview.upgrades, undefined)
    const target = preview.manualUpgrades![0]
    assert.equal(target.pluginId, pluginId)
    assert.equal(target.baseRevisionId, previous.revisionId)
    const upgrade = { pluginId, fromRevisionId: target.fromRevisionId }
    const request = { ...upgrade, requestId: preview.requestId }
    await assert.rejects(resumed.previewSharedPluginUpgrade(request), /不匹配/)
    const firstReview = await resumed.previewSharedPluginUpgrade({ ...request, manual: true })
    assert.ok(firstReview.associationId)
    assert.deepEqual(firstReview.conflicts, [])
    assert.ok(firstReview.retained.includes('recipe/buttonLabel'))
    assert.ok(firstReview.incoming.includes('recipe/days'))
    const latest = await resumed.previewSharedPluginUpgrade({ ...request, manual: true })
    assert.notEqual(firstReview.associationId, latest.associationId)
    const input = { ...confirm(preview), revisionId: latest.candidate!.revisionId }
    await assert.rejects(resumed.resolveSharedPlugin({ ...input, upgrade }), /确认关联/)
    await assert.rejects(resumed.resolveSharedPlugin({
      ...input, upgrade: { ...upgrade, associationId: firstReview.associationId }
    }), /确认关联/)
    assert.deepEqual(store.pluginPlatform.getShareOrigin(pluginId), original)
    await resumed.resolveSharedPlugin({ ...input, upgrade: { ...upgrade, associationId: latest.associationId } })
    assert.equal(store.pluginPlatform.getShareOrigin(pluginId)!.sourceKey, null)
    assert.equal(store.pluginPlatform.getShareOrigin(pluginId)!.sourceRevisionId, next.revisionId)
    const settings = readEditableRecipe(resumed.revisions.load(input.revisionId))!
    assert.equal(settings.days, 30)
    assert.equal(settings.buttonLabel, '我的统计')
  })
})

test('copies without a baseline require a decision for every difference, including missing local or incoming fields', async () => {
  await withWorkspace(async ({ service, store }) => {
    const { recipe, previous, next } = unsignedRecipePair()
    const first = await service.prepareSharedPlugin(createSharedPluginPackage(previous))
    const pluginId = (await service.resolveSharedPlugin(confirm(first)))!
    // Pre-lineage versions did not store a source key, original ID or baseline.
    store.deleteSetting('plugins.shareOrigin.v1.' + pluginId)
    await service.updateWorkspaceRecipe({
      pluginId, fromRevisionId: first.revisionId,
      settings: { ...recipe, name: first.manifest.name, buttonLabel: '本地按钮' }
    })
    const preview = await service.prepareSharedPlugin(createSharedPluginPackage(next))
    const target = preview.manualUpgrades![0]
    assert.equal(target.baseRevisionId, null)
    const upgrade = { pluginId, fromRevisionId: target.fromRevisionId }
    const request = { ...upgrade, requestId: preview.requestId, manual: true }
    const unresolved = await service.previewSharedPluginUpgrade(request)
    assert.deepEqual(unresolved.conflicts.map(item => item.path).sort(), ['recipe/buttonLabel', 'recipe/days'])
    assert.equal(unresolved.associationId, undefined)
    const partial = await service.previewSharedPluginUpgrade({ ...request, choices: { 'recipe/days': 'incoming' } })
    assert.equal(partial.candidate, undefined)
    assert.equal(store.pluginPlatform.getShareOrigin(pluginId), null)
    const chosen = await service.previewSharedPluginUpgrade({
      ...request, choices: { 'recipe/days': 'incoming', 'recipe/buttonLabel': 'local' }
    })
    const input = { ...confirm(preview), upgrade: { ...upgrade, associationId: chosen.associationId } }
    await assert.rejects(service.resolveSharedPlugin(input), /不匹配/)
    assert.equal(await service.resolveSharedPlugin({ ...input, revisionId: chosen.candidate!.revisionId }), pluginId)
    const settings = readEditableRecipe(service.revisions.load(chosen.candidate!.revisionId))!
    assert.equal(settings.days, 30)
    assert.equal(settings.buttonLabel, '本地按钮')
    assert.equal(store.pluginPlatform.getShareOrigin(pluginId)!.sourceRevisionId, next.revisionId)
  })
})

test('linking a first signed release pins the key and blocks unsigned downgrades, key swaps and damaged origin metadata', async () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-unsigned-link-'))
  try {
    const signed = (createdAt: string, version: string) => {
      const revision = buildPluginRevisionPackage({ ...source, manifest: { ...manifest, version } }).package
      return createSharedPluginPackage(revision, signSharedRevision(root, { id: manifest.id, createdAt }, revision.revisionId))
    }
    await withWorkspace(async ({ service, store }) => {
      const first = await service.prepareSharedPlugin(content)
      const pluginId = (await service.resolveSharedPlugin(confirm(first)))!
      const issued = await service.prepareSharedPlugin(signed('source', manifest.version))
      assert.deepEqual(issued.upgrades, [])
      assert.equal(issued.manualUpgrades![0].pluginId, pluginId)
      const upgrade = { pluginId, fromRevisionId: first.revisionId }
      const report = await service.previewSharedPluginUpgrade({ requestId: issued.requestId, ...upgrade, manual: true })
      assert.equal(store.pluginPlatform.getShareOrigin(pluginId)!.sourceKey, null)
      await service.resolveSharedPlugin({
        ...confirm(issued), revisionId: report.candidate!.revisionId, upgrade: { ...upgrade, associationId: report.associationId }
      })
      assert.equal(store.pluginPlatform.getShareOrigin(pluginId)!.sourceKey, issued.sourceKey)
      const valid = await service.prepareSharedPlugin(signed('source', '2.0.0'))
      assert.equal(valid.upgrades![0].pluginId, pluginId)
      const unsigned = JSON.parse(signed('source', '2.0.0'))
      delete unsigned.proof
      for (const file of [JSON.stringify(unsigned), signed('other-key', '2.0.0')]) {
        const preview = await service.prepareSharedPlugin(file)
        assert.equal(preview.upgrades?.length ?? 0, 0)
        assert.equal(preview.manualUpgrades, undefined)
        await assert.rejects(service.previewSharedPluginUpgrade({
          requestId: preview.requestId, pluginId, fromRevisionId: report.candidate!.revisionId, manual: true
        }), /不匹配/)
      }
      store.saveSetting('plugins.shareOrigin.v1.' + pluginId, '{')
      const independent = await service.prepareSharedPlugin(JSON.stringify(unsigned))
      assert.equal(independent.manualUpgrades, undefined)
      assert.notEqual(await service.resolveSharedPlugin(confirm(independent)), pluginId)
      assert.equal(store.pluginPlatform.getDefinition(pluginId)!.currentRevisionId, report.candidate!.revisionId)
    })
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('manual upgrades still require added permission consent and an unchanged current installation', async () => {
  await withWorkspace(async ({ service, store }) => {
    const first = await service.prepareSharedPlugin(content)
    const pluginId = (await service.resolveSharedPlugin(confirm(first)))!
    const permissions = [...manifest.permissions, { capability: 'documents.read', version: 1 }]
    const file = createSharedPluginPackage({ ...source, manifest: { ...manifest, version: '2.0.0', permissions } })
    const preview = await service.prepareSharedPlugin(file)
    const target = { pluginId, fromRevisionId: first.revisionId }
    const report = await service.previewSharedPluginUpgrade({ requestId: preview.requestId, ...target, manual: true })
    assert.deepEqual(report.addedPermissions, ['documents.read@1'])
    const upgrade = { ...target, associationId: report.associationId }
    const input = { ...confirm(preview), revisionId: report.candidate!.revisionId }
    await assert.rejects(service.resolveSharedPlugin({ ...input, upgrade }), /新增.*权限/)
    await service.setWorkspacePluginEnabled(pluginId, false)
    await assert.rejects(service.resolveSharedPlugin({
      ...input, upgrade: { ...upgrade, addedPermissions: report.addedPermissions }
    }), /已变化/)
    assert.equal(store.pluginPlatform.getShareOrigin(pluginId)!.sourceRevisionId, first.originalRevisionId)
    assert.equal(store.pluginPlatform.getDefinition(pluginId)!.currentRevisionId, first.revisionId)
  })
})

test('signed re-export targets only actual copies and merges local button with source period across restart', async () => {
  await withWorkspace(async ({ service, reopen, store }) => {
    const recipe = { kind: 'writing-overview', days: 7, language: 'zh-CN', name: '周报' } as const
    const original = await service.prepareSharedPlugin(createSharedPluginPackage(buildPluginRecipe(recipe)))
    const sourceId = (await service.resolveSharedPlugin(confirm(original)))!
    const oldExport = service.exportSharedPlugin(sourceId).content
    const imported = await service.prepareSharedPlugin(oldExport)
    assert.ok(imported.sourceKey)
    assert.deepEqual(imported.upgrades, [])
    const copyId = (await service.resolveSharedPlugin(confirm(imported)))!
    assert.notEqual(readSharedPluginPackage(service.exportSharedPlugin(copyId).content).sourceKey, imported.sourceKey)
    const resumed = await reopen()
    await resumed.restoreWorkspaceInstallations()
    assert.equal(resumed.exportSharedPlugin(sourceId).content, oldExport)
    await resumed.updateWorkspaceRecipe({
      pluginId: copyId, fromRevisionId: imported.revisionId,
      settings: { ...recipe, name: imported.manifest.name, buttonLabel: '本机统计', badgeTone: 'success' }
    })
    await resumed.updateWorkspaceRecipe({
      pluginId: sourceId, fromRevisionId: original.revisionId,
      settings: { ...recipe, name: original.manifest.name, days: 30 }
    })
    const upstream = resumed.exportSharedPlugin(sourceId)
    const newFile = JSON.parse(upstream.content)
    assert.throws(() => readSharedPluginPackage(JSON.stringify({ ...newFile, proof: JSON.parse(oldExport).proof })), /来源校验/)
    delete newFile.proof
    assert.equal((await resumed.prepareSharedPlugin(JSON.stringify(newFile))).upgrades, undefined)
    const preview = await resumed.prepareSharedPlugin(upstream.content)
    assert.equal(preview.sourceKey, imported.sourceKey)
    assert.deepEqual(preview.upgrades!.map(t => t.pluginId), [copyId])
    const { pluginId, fromRevisionId } = preview.upgrades![0]
    const request = { requestId: preview.requestId, pluginId, fromRevisionId }
    await assert.rejects(resumed.previewSharedPluginUpgrade({ ...request, pluginId: sourceId }), /不匹配/)
    const report = await resumed.previewSharedPluginUpgrade(request)
    assert.ok(report.retained.includes('recipe/buttonLabel'))
    assert.ok(report.incoming.includes('recipe/days'))
    assert.deepEqual(report.conflicts, [])
    assert.equal(store.pluginPlatform.getDefinition(copyId)?.currentRevisionId, fromRevisionId)
    assert.ok(report.candidate?.workerSource.includes('本机统计'))
    const resolution = {
      ...confirm(preview), revisionId: report.candidate!.revisionId, upgrade: { pluginId, fromRevisionId }
    }
    await assert.rejects(resumed.resolveSharedPlugin({ ...resolution, revisionId: preview.revisionId }), /不匹配/)
    assert.equal(await resumed.resolveSharedPlugin(resolution), copyId)
    const merged = readEditableRecipe(resumed.revisions.load(resolution.revisionId))!
    assert.equal(merged.days, 30)
    assert.equal(merged.buttonLabel, '本机统计')
    assert.equal(merged.badgeTone, 'success')
    assert.equal(resumed.exportSharedPlugin(sourceId).revisionId, upstream.revisionId)
    assert.deepEqual((await resumed.prepareSharedPlugin(upstream.content)).upgrades, [])

    // The next source button edit conflicts with the preserved local customization.
    await resumed.updateWorkspaceRecipe({
      pluginId: sourceId, fromRevisionId: upstream.revisionId,
      settings: { ...recipe, name: original.manifest.name, days: 60, buttonLabel: '上游统计' }
    })
    const latest = await resumed.prepareSharedPlugin(resumed.exportSharedPlugin(sourceId).content)
    const retry = { requestId: latest.requestId, pluginId, fromRevisionId: resolution.revisionId }
    const conflict = await resumed.previewSharedPluginUpgrade(retry)
    assert.deepEqual(conflict.conflicts.map(item => item.path), ['recipe/buttonLabel'])
    assert.equal(conflict.candidate, undefined)
    const keep = await resumed.previewSharedPluginUpgrade({ ...retry, choices: { 'recipe/buttonLabel': 'local' } })
    const take = await resumed.previewSharedPluginUpgrade({ ...retry, choices: { 'recipe/buttonLabel': 'incoming' } })
    assert.ok(keep.candidate!.workerSource.includes('本机统计'))
    assert.ok(take.candidate!.workerSource.includes('上游统计'))
    const upgrade = { pluginId, fromRevisionId: resolution.revisionId }
    await assert.rejects(resumed.resolveSharedPlugin({ ...confirm(latest), revisionId: keep.candidate!.revisionId, upgrade }), /不匹配/)
    const separate = await resumed.resolveSharedPlugin(confirm(latest))
    assert.notEqual(separate, copyId)
    assert.equal(resumed.exportSharedPlugin(copyId).revisionId, resolution.revisionId)
  })
})

test('custom merges preserve unrelated edits and require conflict decisions for competing worker changes', () => {
  const build = (input: Partial<PluginRevisionPackageInput> = {}) => buildPluginRevisionPackage({ ...source, ...input }).package
  const initial = build({ views: { nested: { color: 'blue', days: 7 } } })
  const origin = shareOrigin('key', initial, initial)
  const local = build({ views: { nested: { color: 'green', days: 7 } }, workerSource: source.workerSource + '\n// local' })
  const incoming = build({ views: { nested: { color: 'blue', days: 30 } }, assets: { 'new.bin': Uint8Array.of(5) } })
  const { revision } = mergeSharedPlugin(origin, local, incoming)
  assert.equal(revision!.workerSource, local.workerSource)
  assert.deepEqual(JSON.parse(JSON.stringify(revision!.views)), { nested: { color: 'green', days: 30 } })
  assert.deepEqual(Object.keys(revision!.assets), ['new.bin'])
  const both = build({ ...incoming, workerSource: source.workerSource + '\n// upstream' })
  assert.equal(mergeSharedPlugin(origin, local, both).revision, undefined)
  const selected = mergeSharedPlugin(origin, local, both, { 'worker.js': 'incoming' })
  assert.equal(selected.revision!.workerSource, both.workerSource)
})

test('same-source updates require explicit extra access and cannot replace a changed installation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-identity-'))
  try {
    const make = (version: string, extra: boolean) => {
      const permissions = extra ? [...manifest.permissions, { capability: 'documents.read', version: 1 }] : manifest.permissions
      const pkg = buildPluginRevisionPackage({ ...source, manifest: { ...manifest, version, permissions } }).package
      return createSharedPluginPackage(pkg, signSharedRevision(root, { id: manifest.id, createdAt: 'test' }, pkg.revisionId))
    }
    await withWorkspace(async ({ service, store }) => {
      const first = await service.prepareSharedPlugin(make('1.0.0', false))
      const pluginId = (await service.resolveSharedPlugin(confirm(first)))!
      const newer = make('2.0.0', true)
      const lookalike = readSharedPluginPackage(newer).revision
      const untrusted = createSharedPluginPackage(lookalike,
        signSharedRevision(root, { id: manifest.id, createdAt: 'another identity' }, lookalike.revisionId))
      assert.deepEqual((await service.prepareSharedPlugin(untrusted)).upgrades, [])
      const preview = await service.prepareSharedPlugin(newer)
      const upgrade = { pluginId, fromRevisionId: first.revisionId }
      const report = await service.previewSharedPluginUpgrade({ requestId: preview.requestId, ...upgrade })
      assert.deepEqual(report.addedPermissions, ['documents.read@1'])
      const input = { ...confirm(preview), revisionId: report.candidate!.revisionId, upgrade }
      await assert.rejects(service.resolveSharedPlugin(input), /新增/)
      await service.setWorkspacePluginEnabled(pluginId, false)
      await assert.rejects(service.resolveSharedPlugin({
        ...input, upgrade: { ...upgrade, addedPermissions: report.addedPermissions }
      }), /变化/)
      assert.equal(store.pluginPlatform.getShareOrigin(pluginId)!.sourceRevisionId, first.originalRevisionId)
      assert.equal(store.pluginPlatform.getDefinition(pluginId)?.currentRevisionId, first.revisionId)
      await service.setWorkspacePluginEnabled(pluginId, true)
      const retry = await service.prepareSharedPlugin(newer)
      const approved = await service.previewSharedPluginUpgrade({ requestId: retry.requestId, ...upgrade })
      await service.resolveSharedPlugin({
        ...confirm(retry), revisionId: approved.candidate!.revisionId, upgrade: {
          ...upgrade, addedPermissions: approved.addedPermissions
        }
      })
      assert.equal(store.pluginPlatform.getShareOrigin(pluginId)!.sourceRevisionId, retry.originalRevisionId)
      assert.equal(store.pluginPlatform.getDefinition(pluginId)?.currentRevisionId, approved.candidate!.revisionId)
      assert.ok(service.getWorkspacePluginDetails(pluginId).permissions.some(item => item.capability === 'documents.read'))
    })
  } finally { rmSync(root, { recursive: true, force: true }) }
})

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
