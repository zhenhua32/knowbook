import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KnowbookStore } from '../src/main/database/store.ts'
import { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service.ts'
import { compareText } from '../src/main/plugin-platform/revision-comparison.ts'
import type { PluginV2Manifest } from '../src/shared/plugin-platform.ts'

test('workspace plugin details expose current permissions, revision history, and bounded logs', async () => {
  const root = mkdtempSync(join(tmpdir(), 'knowbook-plugin-details-test-'))
  const store = new KnowbookStore(join(root, 'knowbook.sqlite'))
  const service = new PluginPlatformV2Service(store, join(root, 'plugins-v2'), {
    workspaceId: 'workspace-1',
    runtimeFactory: {
      isolation: 'no-node-isolate',
      create: async () => ({
        activate: async () => ({ contributions: [] }),
        commit: () => undefined,
        invokeHandler: async () => null,
        dispose: () => undefined
      })
    }
  })
  const scope = { kind: 'workspace' as const, workspaceId: 'workspace-1' }

  try {
    store.pluginPlatform.createDefinition({
      id: 'detail-plugin',
      name: 'Detail Plugin',
      source: 'dynamic',
      persistenceScope: 'workspace'
    })
    const first = publishRevision(service, store, '1.0.0', [])
    const second = publishRevision(service, store, '2.0.0', [
      { capability: 'ui.notify', version: 1 }
    ], first.revisionId)
    const installation = store.pluginPlatform.ensureInstallation({
      id: 'detail-plugin-installation',
      pluginId: 'detail-plugin',
      scope
    })
    const firstGrant = store.pluginPlatform.createGrantSet({
      id: 'detail-plugin-grant-v1',
      pluginId: 'detail-plugin',
      revisionId: first.revisionId,
      installationId: installation.id,
      scope,
      grants: [],
      createdAt: '2026-09-01T00:00:00.000Z'
    })
    await service.coordinator.activate({
      pluginId: 'detail-plugin',
      revisionId: first.revisionId,
      grantSetId: firstGrant.id,
      installationId: installation.id,
      scope,
      runId: 'detail-plugin-run-v1'
    })
    const secondGrant = store.pluginPlatform.createGrantSet({
      id: 'detail-plugin-grant-v2',
      pluginId: 'detail-plugin',
      revisionId: second.revisionId,
      installationId: installation.id,
      scope,
      grants: [{ capability: 'ui.notify', version: 1 }],
      createdAt: '2026-09-01T00:01:00.000Z'
    })
    const secondActivation = await service.coordinator.activate({
      pluginId: 'detail-plugin',
      revisionId: second.revisionId,
      grantSetId: secondGrant.id,
      installationId: installation.id,
      scope,
      runId: 'detail-plugin-run-v2'
    })
    await secondActivation.previousDrain
    store.pluginPlatform.appendPluginLog({
      id: 'detail-log',
      pluginId: 'detail-plugin',
      revisionId: second.revisionId,
      runId: 'detail-plugin-run-v2',
      level: 'info',
      event: 'detail.test',
      message: 'Plugin details are visible.'
    })

    const details = service.getWorkspacePluginDetails('detail-plugin')
    assert.equal(details.currentRevisionId, second.revisionId)
    assert.equal(details.canCompare, true)
    assert.equal(details.revisions[0].name, 'Renamed Plugin')
    assert.equal(details.revisions[0].changes?.renamed, true)
    assert.equal(details.revisions[0].changes?.addedPermissions, 1)
    const compare = (fromRevisionId: string, toRevisionId: string) =>
      service.compareWorkspaceRevisions({ pluginId: 'detail-plugin', fromRevisionId, toRevisionId })
    const diff = compare(first.revisionId, second.revisionId)
    assert.deepEqual(diff.permissions, { added: ['ui.notify@1'], removed: [], retained: [] })
    assert.match(diff.settings.lines[1].text, /"days": 30/)
    assert.match(diff.worker.lines[0].text, /1\.0\.0/)
    assert.ok(diff.manifest.lines.some(line => line.text.includes('Renamed Plugin')))
    assert.deepEqual(compare(second.revisionId, first.revisionId).permissions.removed, ['ui.notify@1'])
    assert.throws(() => compare(first.revisionId, first.revisionId), /两个不同/)
    assert.throws(() => compare(first.revisionId, 'sha256:' + '0'.repeat(64)), /不存在/)
    assert.deepEqual(details.permissions, [{ capability: 'ui.notify', version: 1 }])
    assert.deepEqual(details.revisions.map((revision) => ({
      version: revision.version,
      current: revision.current,
      activated: revision.activated,
      permissionCount: revision.permissionCount
    })), [
      { version: '2.0.0', current: true, activated: true, permissionCount: 1 },
      { version: '1.0.0', current: false, activated: true, permissionCount: 0 }
    ])
    assert.equal(details.recentLogs[0]?.event, 'detail.test')
    assert.equal(details.recentLogs[0]?.message, 'Plugin details are visible.')
    assert.throws(
      () => service.getWorkspacePluginDetails('not-installed'),
      /not installed/
    )
    const draft = publishRevision(service, store, '3.0.0', [], second.revisionId)
    for (let i = 1; i <= 21; i++) publishRevision(service, store, '3.0.' + i, [], draft.revisionId)
    const history = service.getWorkspacePluginDetails('detail-plugin')
    assert.equal(history.revisions.length, 24)
    assert.equal(history.revisions.find(r => r.id === draft.revisionId)?.changes?.removedPermissions, 1)
    assert.equal(compare(first.revisionId, draft.revisionId).settings.lines.length, 0)

    store.pluginPlatform.createDefinition({
      id: 'foreign-plugin', name: 'Foreign', source: 'dynamic', persistenceScope: 'workspace'
    })
    const foreign = service.revisions.publish({
      manifest: { ...first.manifest, id: 'foreign-plugin' }, workerSource: first.workerSource, assets: {}
    })
    store.pluginPlatform.createRevision({ package: foreign, staticCheckStatus: 'passed' })
    assert.throws(() => compare(first.revisionId, foreign.revisionId), /不属于/)
    assert.throws(() => service.compareWorkspaceRevisions({
      pluginId: 'foreign-plugin', fromRevisionId: foreign.revisionId, toRevisionId: draft.revisionId
    }), /已安装/)
    assert.equal(service.getWorkspacePluginDetails('detail-plugin').currentRevisionId, second.revisionId)
  } finally {
    await service.destroy()
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  }
})

function publishRevision(
  service: PluginPlatformV2Service,
  store: KnowbookStore,
  version: string,
  permissions: PluginV2Manifest['permissions'],
  previousRevisionId?: string
) {
  const package_ = service.revisions.publish({
    manifest: {
      schemaVersion: 2,
      id: 'detail-plugin',
      name: version === '2.0.0' ? 'Renamed Plugin' : 'Detail Plugin',
      version,
      apiVersion: '2',
      permissions,
      standardModules: []
    },
    views: { days: version === '2.0.0' ? 30 : 7 },
    workerSource: 'export const handlers = {}\nexport const version = ' + JSON.stringify(version),
    assets: {}
  })
  store.pluginPlatform.createRevision({
    package: package_,
    previousRevisionId,
    staticCheckStatus: 'passed'
  })
  return package_
}

test('comparison reports changed lines without shifting the suffix and bounds minified and multiline output', () => {
  const prefix = 'unchanged\n'.repeat(2000)
  assert.deepEqual(compareText(prefix + 'tail\n', prefix + 'extra\ntail\n'), {
    truncated: false, lines: [{ kind: 'added', number: 2001, text: 'extra' }]
  })
  const long = '✨🧑'.repeat(20_000)
  const clipped = compareText(long + 'A' + long, long + 'B' + long)
  assert.equal(clipped.truncated, true)
  assert.equal(clipped.lines.length, 2)
  assert.ok(clipped.lines.every(line => line.text.length <= 24_000 && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(line.text)))
  assert.ok(clipped.lines[1].text.includes('B'))
  const large = compareText('a\n'.repeat(3000), 'b\n'.repeat(3000))
  assert.equal(large.truncated, true)
  assert.equal(large.lines.length, 360)
})
