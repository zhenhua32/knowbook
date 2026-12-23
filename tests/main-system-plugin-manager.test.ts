import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KnowbookStore } from '../src/main/database/store'
import {
  isSystemPluginRuntimeCompatible,
  SystemPluginManager,
  type CreateSystemPluginServiceRpcMethods,
  type PreparePublishedSystemPluginPackage,
  type SystemPluginDetachedProcessInspector,
  type SystemPluginHostController,
  type SystemPluginHostFactory,
  type SystemPluginRendererActivator,
  type SystemPluginRendererCommitter,
  type SystemPluginRendererDeactivator,
  type SystemPluginServiceController,
  type SystemPluginServiceFactory,
  type SystemPluginServiceRpcServerFactory
} from '../src/main/system-plugin/manager'
import {
  SYSTEM_PLUGIN_SERVICE_RPC_PROTOCOL_VERSION,
  SYSTEM_PLUGIN_SERVICE_RPC_REQUEST
} from '../src/main/system-plugin/service-rpc'
import type { SystemPluginRuntimeStatus } from '../src/main/system-plugin/types'
import { SystemPluginHost } from '../src/main/system-plugin/host'
import { getSystemPluginFailureStages } from '../src/shared/system-plugin-state'
import { formatWindowsLoginCommand } from '../src/main/system-plugin/windows-login-command'
import {
  createFullTrustElectronLoginItemAdapter,
  type FullTrustElectronLoginItemApplication,
  type FullTrustElectronLoginItemQuery,
  type FullTrustElectronLoginItemSettings,
  type FullTrustElectronLoginItemState,
  type FullTrustOsPersistenceAdapter
} from '../src/main/system-plugin/os-persistence'

test('a failed reviewed install script still has a database backup from before its side effects', async () => {
  await withManagerFixture(async ({ source, store, createManager }) => {
    store.saveSetting('fixture.before-install', 'original')
    let backupPath = ''
    const manager = createManager({ preparePublishedPackage: async ({ packageRecord }) => {
      const backup = store.pluginPlatform.listSystemPluginAudit(packageRecord.pluginId)
        .find(entry => entry.action === 'install.safety-backup')
      backupPath = (backup?.details as { backupPath: string }).backupPath
      assert.equal(existsSync(backupPath), true)
      store.saveSetting('fixture.before-install', 'changed-by-failing-install')
      throw new Error('controlled dependency failure after mutation')
    } })
    try {
      await assert.rejects(installForRestart(manager, source), /controlled dependency failure/)
      assert.equal(store.getSettingPublic('fixture.before-install'), 'changed-by-failing-install')
      const backupStore = new KnowbookStore(backupPath)
      try {
        assert.equal(backupStore.getSettingPublic('fixture.before-install'), 'original')
      } finally { backupStore.destroy() }
      const request = store.pluginPlatform.listSystemPluginInstallRequests()[0]
      assert.equal((request.error as { backupPath: string }).backupPath, backupPath)
    } finally { await manager.destroy() }
  })
})

test('native runtime compatibility is bound to platform, architecture and Electron ABI', () => {
  const fingerprint = {
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron ?? null,
    modules: process.versions.modules ?? null
  }
  assert.equal(isSystemPluginRuntimeCompatible(fingerprint), true)
  assert.equal(isSystemPluginRuntimeCompatible({ ...fingerprint, modules: 'incompatible' }), false)
  assert.equal(isSystemPluginRuntimeCompatible({ ...fingerprint, platform: 'other-os' }), false)
  assert.equal(isSystemPluginRuntimeCompatible(null), false)
})

test('a bundled native module is re-probed after the Electron ABI changes without requiring a rebuild plan', async () => {
  await withManagerFixture(async ({ source, store, createManager }) => {
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()
    store.pluginPlatform.updateSystemPluginPackage(installed.packageRecord!.id, {
      runtimeFingerprint: {
        platform: process.platform,
        arch: process.arch,
        electron: process.versions.electron ?? null,
        modules: 'previous-electron-abi',
        nativeModuleProbe: { status: 'passed', moduleCount: 1, modules: ['build/addon.node'] }
      }
    })

    let preparations = 0
    const manager = createManager({
      preparePublishedPackage: async () => {
        preparations += 1
        return {
          runtimeFingerprint: {
            platform: process.platform,
            arch: process.arch,
            electron: process.versions.electron ?? null,
            modules: process.versions.modules ?? null,
            nativeModuleProbe: { status: 'passed', moduleCount: 1, modules: ['build/addon.node'] }
          }
        }
      }
    })
    const [summary] = await manager.startup()
    assert.equal(preparations, 1)
    assert.equal(summary.installation.status, 'active')
    assert.equal(
      (summary.currentPackage?.runtimeFingerprint as Record<string, unknown>).modules,
      process.versions.modules ?? null
    )
    await manager.destroy()
  })
})

test('identical concurrent and repeated installs share one reviewed request until cancelled', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    const manager = createManager()
    const prepare = () => manager.prepareInstallFromDirectory({
      sourceDirectory: source, reason: 'Review this package', requestedBy: 'user'
    })
    const [first, concurrent] = await Promise.all([prepare(), prepare()])
    assert.equal(concurrent.id, first.id)
    assert.equal((await prepare()).id, first.id)
    assert.equal(store.pluginPlatform.listSystemPluginInstallRequests().length, 1)
    await manager.resolveInstallRequest({
      requestId: first.id, pluginId: first.pluginId, decision: 'cancel', actor: 'user', acknowledgeSystemAccess: false
    })
    const next = await prepare()
    assert.notEqual(next.id, first.id)
    writeFileSync(join(source, 'dist', 'main.cjs'), 'module.exports = { activate() {} }')
    const changed = await prepare()
    assert.notEqual(changed.id, next.id)
    assert.notEqual(changed.artifactSha256, next.artifactSha256)
    writeFileSync(join(changed.stagedArtifactPath!, 'dist', 'main.cjs'), '// tampered')
    await assert.rejects(prepare(), /hash changed/)
    assert.equal(activations.count, 0)
    await manager.destroy()
  })
})

test('SystemPluginManager binds confirmation to exact bytes and activates only after restart', async () => {
  await withManagerFixture(async ({ root, source, store, createManager, activations }) => {
    const first = createManager()
    const request = await first.prepareInstallFromDirectory({
      sourceDirectory: source,
      reason: 'User selected a local package.',
      requestedBy: 'user'
    })
    assert.equal(request.status, 'awaiting-confirmation')
    assert.match(request.artifactSha256, /^[a-f0-9]{64}$/)
    assert.equal(activations.count, 0)

    await assert.rejects(first.resolveInstallRequest({
      requestId: request.id,
      pluginId: request.pluginId,
      artifactSha256: '0'.repeat(64),
      acknowledgeSystemAccess: true,
      decision: 'confirm',
      actor: 'user'
    }), /exact reviewed artifact/i)

    const resolution = await first.resolveInstallRequest({
      requestId: request.id,
      pluginId: request.pluginId,
      artifactSha256: request.artifactSha256,
      acknowledgeSystemAccess: true,
      decision: 'confirm',
      actor: 'user'
    })
    assert.equal(resolution.request.status, 'confirmed-restart-required')
    assert.equal(resolution.installation?.status, 'pending-restart')
    assert.equal(resolution.installation?.currentPackageId, null)
    assert.equal(activations.count, 0)
    assert.ok(resolution.packageRecord)
    assert.equal(existsSync(resolution.packageRecord.artifactPath), true)
    await first.destroy()

    const restarted = createManager()
    const summaries = await restarted.startup()
    assert.equal(activations.count, 2)
    assert.equal(summaries[0]?.installation.status, 'active')
    assert.equal(summaries[0]?.installation.currentPackageId, resolution.packageRecord.id)
    assert.equal(summaries[0]?.installation.pendingPackageId, null)
    assert.deepEqual(
      store.pluginPlatform.listSystemPluginRuns(resolution.installation!.id)
        .map((run) => run.component)
        .sort(),
      ['main', 'service']
    )

    const updateSource = join(root, 'source-v2')
    writePlugin(updateSource, '2.0.0')
    const updateRequest = await restarted.prepareInstallFromDirectory({
      sourceDirectory: updateSource,
      reason: 'Install an update.',
      requestedBy: 'user'
    })
    const update = await restarted.resolveInstallRequest({
      requestId: updateRequest.id,
      pluginId: updateRequest.pluginId,
      artifactSha256: updateRequest.artifactSha256,
      acknowledgeSystemAccess: true,
      decision: 'confirm',
      actor: 'user'
    })
    assert.equal(update.installation?.status, 'pending-restart')
    assert.equal(activations.count, 2)
    await restarted.destroy()

    const upgraded = createManager()
    const [upgradedSummary] = await upgraded.startup()
    assert.equal(upgradedSummary.currentPackage?.version, '2.0.0')
    assert.equal(activations.count, 4)
    const rollback = await upgraded.rollback(request.pluginId, resolution.packageRecord.id)
    assert.equal(rollback.pendingPackage?.version, '1.0.0')
    assert.equal(rollback.installation.status, 'pending-restart')
    await upgraded.destroy()

    const rolledBack = createManager()
    const [rolledBackSummary] = await rolledBack.startup()
    assert.equal(rolledBackSummary.currentPackage?.version, '1.0.0')
    assert.equal(activations.count, 6)

    const uninstall = await rolledBack.requestUninstall(request.pluginId)
    assert.equal(uninstall.installation.status, 'uninstall-pending')
    assert.equal(uninstall.installation.enabled, false)
    await rolledBack.destroy()

    const cleanupRestart = createManager()
    assert.deepEqual(await cleanupRestart.startup(), [])
    assert.equal(store.pluginPlatform.getSystemPluginInstallationByPlugin(request.pluginId), null)
    assert.equal(store.pluginPlatform.listSystemPluginPackages(request.pluginId).length, 0)
    assert.equal(existsSync(resolution.packageRecord.artifactPath), false)
    assert.equal(store.pluginPlatform.listSystemPluginAudit(request.pluginId).some(
      (entry) => entry.action === 'installation.uninstalled'
    ), true)
    await cleanupRestart.destroy()
  })
})

test('SystemPluginManager persists keep-data uninstall, reuses the directory on reinstall and can later delete it', async () => {
  await withManagerFixture(async ({ root, source, store, createManager }) => {
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    const id = installed.packageRecord!.pluginId
    const artifactPath = installed.packageRecord!.artifactPath
    const backupPath = installed.installation!.backupPath!
    const dataPath = join(root, 'data', id)
    await installer.destroy()
    const active = createManager()
    await active.startup()
    writeFileSync(join(dataPath, 'private-state.json'), '{"items":[42]}')
    await assert.rejects(active.requestUninstall(id, 'true' as unknown as boolean), /must be a boolean/)
    assert.equal(active.get(id)?.installation.status, 'active')
    const pending = await active.requestUninstall(id, true)
    assert.equal(pending.installation.preserveDataOnUninstall, true)
    assert.equal(store.pluginPlatform.getSystemPluginInstallationByPlugin(id)?.preserveDataOnUninstall, true)
    await active.destroy()
    const cleanup = createManager()
    assert.deepEqual(await cleanup.startup(), [])
    assert.equal(existsSync(artifactPath), false)
    assert.equal(existsSync(backupPath), true)
    assert.equal(readFileSync(join(dataPath, 'private-state.json'), 'utf8'), '{"items":[42]}')
    assert.equal(store.pluginPlatform.getSystemPluginInstallationByPlugin(id), null)
    assert.equal(store.pluginPlatform.listSystemPluginAudit(id).some((entry) =>
      entry.action === 'installation.uninstalled' && JSON.stringify(entry.details).includes(dataPath.replaceAll('\\', '\\\\'))), true)
    await installForRestart(cleanup, source)
    await cleanup.destroy()
    const reinstalled = createManager()
    await reinstalled.startup()
    assert.equal(reinstalled.get(id)?.installation.status, 'active')
    assert.equal(readFileSync(join(dataPath, 'private-state.json'), 'utf8'), '{"items":[42]}')
    await reinstalled.requestUninstall(id, false)
    await reinstalled.destroy()
    const deleteData = createManager()
    assert.deepEqual(await deleteData.startup(), [])
    assert.equal(existsSync(dataPath), false)
    await deleteData.destroy()
  })
})

test('SystemPluginManager passes the current version only when activating a pending upgrade', async () => {
  await withManagerFixture(async ({ root, source, createManager, activations }) => {
    const hostCalls: Array<{ version: string; fromVersion: string | null }> = []
    const createHost: SystemPluginHostFactory<Record<never, never>> = (options) => {
      hostCalls.push({
        version: options.plugin.version,
        fromVersion: options.fromVersion ?? null
      })
      return fakeHost(activations)
    }

    const installer = createManager({ createHost })
    await installForRestart(installer, source)
    await installer.destroy()

    const firstBoot = createManager({ createHost })
    const [initialSummary] = await firstBoot.startup()
    assert.equal(initialSummary.currentPackage?.version, '1.0.0')
    assert.deepEqual(hostCalls, [{ version: '1.0.0', fromVersion: null }])

    const updateSource = join(root, 'migration-update')
    writePlugin(updateSource, '2.0.0')
    const updateRequest = await firstBoot.prepareInstallFromDirectory({
      sourceDirectory: updateSource,
      reason: 'Upgrade migration fixture.',
      requestedBy: 'user'
    })
    await firstBoot.resolveInstallRequest({
      requestId: updateRequest.id,
      pluginId: updateRequest.pluginId,
      artifactSha256: updateRequest.artifactSha256,
      acknowledgeSystemAccess: true,
      decision: 'confirm',
      actor: 'user'
    })
    await firstBoot.destroy()

    const upgraded = createManager({ createHost })
    const [upgradedSummary] = await upgraded.startup()
    assert.equal(upgradedSummary.currentPackage?.version, '2.0.0')
    assert.deepEqual(hostCalls, [
      { version: '1.0.0', fromVersion: null },
      { version: '2.0.0', fromVersion: '1.0.0' }
    ])
    await upgraded.destroy()
  })
})

test('SystemPluginManager falls back to the current package when pending migration fails', async () => {
  await withManagerFixture(async ({ root, source, store, createManager, activations }) => {
    const installer = createManager()
    await installForRestart(installer, source)
    await installer.destroy()

    const current = createManager()
    await current.startup()
    const updateSource = join(root, 'failing-migration-update')
    writePlugin(updateSource, '2.0.0')
    const updateRequest = await current.prepareInstallFromDirectory({
      sourceDirectory: updateSource,
      reason: 'Fail migration and restore the current package.',
      requestedBy: 'user'
    })
    const update = await current.resolveInstallRequest({
      requestId: updateRequest.id,
      pluginId: updateRequest.pluginId,
      artifactSha256: updateRequest.artifactSha256,
      acknowledgeSystemAccess: true,
      decision: 'confirm',
      actor: 'user'
    })
    await current.destroy()

    const hostCalls: Array<{ version: string; fromVersion: string | null }> = []
    const recovering = createManager({
      createHost: (options) => {
        hostCalls.push({
          version: options.plugin.version,
          fromVersion: options.fromVersion ?? null
        })
        if (!options.fromVersion) return fakeHost(activations)
        let status: SystemPluginRuntimeStatus = 'idle'
        return {
          get status() { return status },
          async activate() {
            status = 'failed'
            throw new Error('pending migration failed api_key=migration-secret')
          },
          async healthCheck() { return { ok: false } },
          async beforeQuit() {},
          async deactivate() { status = 'stopped' }
        }
      }
    })
    const [summary] = await recovering.startup()

    assert.equal(summary.installation.status, 'active')
    assert.equal(summary.currentPackage?.version, '1.0.0')
    assert.equal(summary.pendingPackage, null)
    assert.equal(store.pluginPlatform.getSystemPluginPackage(update.packageRecord!.id)?.status, 'failed')
    assert.deepEqual(hostCalls, [
      { version: '2.0.0', fromVersion: '1.0.0' },
      { version: '1.0.0', fromVersion: null }
    ])
    assert.equal(store.pluginPlatform.listSystemPluginAudit(updateRequest.pluginId).some(
      (entry) => entry.action === 'activation.rollback'
        && JSON.stringify(entry.details).includes('pending migration failed')
    ), true)
    assert.equal(JSON.stringify(summary).includes('migration-secret'), false)
    assert.equal(
      JSON.stringify(store.pluginPlatform.listSystemPluginAudit(updateRequest.pluginId))
        .includes('migration-secret'),
      false
    )
    await recovering.destroy()
  })
})

for (const failurePhase of ['activate', 'commit'] as const) {
test(`SystemPluginManager commits Renderer activation atomically and falls back on ${failurePhase} upgrade failure`, async () => {
  await withManagerFixture(async ({ root, store, createManager }) => {
    const rendererV1 = join(root, 'renderer-v1')
    writeRendererPlugin(rendererV1, '1.0.0')
    const installer = createManager()
    const installed = await installForRestart(installer, rendererV1)
    await installer.destroy()

    const firstActivations: string[] = []
    const firstBoot = createManager({
      activateRenderer: async (input) => {
        firstActivations.push(input.version)
        assert.equal(firstBoot.get(input.pluginId)?.runtime, null)
      },
      commitRenderer: async (pluginId, revisionHash) => {
        const prepared = firstBoot.get(pluginId)!
        assert.equal(prepared.runtime?.status, 'active')
        assert.equal(prepared.runtime?.packageId, installed.packageRecord?.id)
        assert.equal(prepared.currentPackage?.id, installed.packageRecord?.id)
        assert.equal(revisionHash, `sha256:${prepared.currentPackage?.contentHash}`)
        assert.equal(store.pluginPlatform.listActiveSystemPluginCrashMarkers().length, 1)
        const rendererRuns = prepared.recentRuns.filter((run) => run.component === 'renderer')
        assert.equal(rendererRuns.length, 1)
        assert.equal(rendererRuns[0].status, 'starting')
        assert.equal(rendererRuns[0].readyAt, null)
      },
      deactivateRenderer: async () => undefined
    })
    const [firstSummary] = await firstBoot.startup()
    assert.equal(firstSummary.installation.status, 'active')
    assert.equal(firstSummary.currentPackage?.version, '1.0.0')
    assert.deepEqual(firstActivations, ['1.0.0'])
    assert.deepEqual(firstSummary.recentRuns.map((run) => [run.component, run.status]), [['renderer', 'ready']])

    const rendererV2 = join(root, 'renderer-v2')
    writeRendererPlugin(rendererV2, '2.0.0')
    const request = await firstBoot.prepareInstallFromDirectory({
      sourceDirectory: rendererV2,
      reason: 'Renderer upgrade failure fixture.',
      requestedBy: 'user'
    })
    const update = await firstBoot.resolveInstallRequest({
      requestId: request.id,
      pluginId: request.pluginId,
      artifactSha256: request.artifactSha256,
      acknowledgeSystemAccess: true,
      decision: 'confirm',
      actor: 'user'
    })
    await firstBoot.destroy()

    const attemptedVersions: string[] = []
    const deactivations: string[] = []
    const recovering = createManager({
      activateRenderer: async (input) => {
        attemptedVersions.push(input.version)
        assert.match(input.source, new RegExp(`renderer:${input.version.replaceAll('.', '\\.')}`))
        if (failurePhase === 'activate' && input.version === '2.0.0') {
          throw new Error('Renderer upgrade rejected token=renderer-upgrade-secret')
        }
      },
      commitRenderer: async (_pluginId, revisionHash) => {
        const pendingPackage = store.pluginPlatform.getSystemPluginPackage(update.packageRecord!.id)!
        if (failurePhase === 'commit' && revisionHash === `sha256:${pendingPackage.contentHash}`) {
          const inProgress = store.pluginPlatform.getSystemPluginInstallationByPlugin(request.pluginId)!
          assert.equal(inProgress.currentPackageId, pendingPackage.id)
          assert.equal(store.pluginPlatform.listActiveSystemPluginCrashMarkers().length, 1)
          assert.equal(store.pluginPlatform.listSystemPluginAudit(request.pluginId).some(
            (entry) => entry.packageId === pendingPackage.id && entry.action === 'activation.ready'
          ), false)
          throw new Error('Renderer upgrade rejected token=renderer-upgrade-secret')
        }
      },
      deactivateRenderer: async (pluginId) => { deactivations.push(pluginId) }
    })
    const [summary] = await recovering.startup()

    assert.equal(summary.installation.status, 'active')
    assert.equal(summary.installation.enabled, true)
    assert.equal(summary.currentPackage?.id, installed.packageRecord?.id)
    assert.equal(summary.currentPackage?.version, '1.0.0')
    assert.equal(summary.pendingPackage, null)
    assert.deepEqual(attemptedVersions, ['2.0.0', '1.0.0'])
    assert.deepEqual(deactivations, ['system.renderer.fixture'])
    assert.equal(store.pluginPlatform.getSystemPluginPackage(update.packageRecord!.id)?.status, 'failed')
    assert.equal(JSON.stringify(summary).includes('renderer-upgrade-secret'), false)
    const failedRenderer = summary.recentRuns.find((run) => run.packageId === update.packageRecord!.id)!
    assert.equal(failedRenderer.component, 'renderer')
    assert.equal(failedRenderer.status, 'failed')
    assert.equal(failedRenderer.readyAt, null)
    assert.deepEqual(getSystemPluginFailureStages(failedRenderer.error), [failurePhase === 'commit' ? 'renderer-commit' : 'activate'])
    assert.equal(store.pluginPlatform.listSystemPluginAudit(request.pluginId).some(
      (entry) => entry.action === 'activation.rollback'
        && JSON.stringify(entry.details).includes('Renderer upgrade rejected')
    ), true)
    await recovering.destroy()
  })
})
}

test('SystemPluginManager does not publish Renderer contributions when the ready transaction fails', async () => {
  await withManagerFixture(async ({ root, store, createManager }) => {
    const source = join(root, 'renderer-database-failure')
    writeRendererPlugin(source, '1.0.0')
    const installer = createManager()
    await installForRestart(installer, source)
    await installer.destroy()
    const repository = store.pluginPlatform
    const originalCommit = repository.commitSystemPluginActivationReady
    repository.commitSystemPluginActivationReady = () => {
      throw new Error('Database ready commit rejected')
    }
    let commits = 0
    let deactivations = 0
    const manager = createManager({
      activateRenderer: async () => undefined,
      commitRenderer: async () => { commits += 1 },
      deactivateRenderer: async () => { deactivations += 1 }
    })
    try {
      const [summary] = await manager.startup()
      assert.equal(summary.installation.status, 'safe-mode-disabled')
      assert.equal(summary.currentPackage, null)
      assert.equal(summary.runtime, null)
      assert.equal(commits, 0)
      assert.equal(deactivations, 1)
    } finally {
      repository.commitSystemPluginActivationReady = originalCommit
      await manager.destroy()
    }
  })
})

test('Renderer ready record rolls back with the completion marker if its SQLite transaction fails', async () => {
  await withManagerFixture(async ({ root, store, createManager }) => {
    const source = join(root, 'renderer-atomic-ready')
    writeRendererPlugin(source, '1.0.0')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()
    const repository = store.pluginPlatform
    const appendAudit = repository.appendSystemPluginAudit
    let sawReadyInsideTransaction = false
    repository.appendSystemPluginAudit = function (input) {
      if (input.action === 'activation.ready') {
        const renderer = repository.listSystemPluginRuns(installed.installation!.id)[0]
        sawReadyInsideTransaction = renderer.status === 'ready'
        throw new Error('completion audit rejected')
      }
      return appendAudit.call(this, input)
    }
    const manager = createManager({
      activateRenderer: async () => undefined, commitRenderer: async () => undefined, deactivateRenderer: async () => undefined
    })
    try {
      const [summary] = await manager.startup()
      assert.equal(sawReadyInsideTransaction, true)
      assert.equal(summary.installation.status, 'safe-mode-disabled')
      const renderer = summary.recentRuns[0]
      assert.equal(renderer.component, 'renderer')
      assert.equal(renderer.status, 'failed')
      assert.equal(renderer.readyAt, null)
      assert.equal(repository.listSystemPluginAudit(summary.pluginId).some((audit) => audit.action === 'activation.ready'), false)
    } finally {
      repository.appendSystemPluginAudit = appendAudit
      await manager.destroy()
    }
  })
})

test('SystemPluginManager revokes the prepared runtime before failed Renderer commit cleanup can yield', async () => {
  await withManagerFixture(async ({ root, store, createManager }) => {
    const source = join(root, 'renderer-commit-policy')
    writeRendererPlugin(source, '1.0.0')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    const commitStarted = deferredSignal()
    const releaseCommit = deferredSignal()
    const cleanupStarted = deferredSignal()
    const releaseCleanup = deferredSignal()
    const manager = createManager({
      activateRenderer: async () => undefined,
      commitRenderer: async () => {
        commitStarted.resolve()
        await releaseCommit.promise
        throw new Error('Renderer publication rejected')
      },
      deactivateRenderer: async () => {
        cleanupStarted.resolve()
        await releaseCleanup.promise
      }
    })
    const startup = manager.startup()
    await commitStarted.promise
    const prepared = manager.get('system.renderer.fixture')!
    assert.equal(prepared.runtime?.status, 'active')
    assert.equal(prepared.runtime?.packageId, installed.packageRecord!.id)
    assert.equal(prepared.currentPackage?.id, installed.packageRecord!.id)
    assert.equal(store.pluginPlatform.listActiveSystemPluginCrashMarkers().length, 1)

    releaseCommit.resolve()
    await cleanupStarted.promise
    assert.equal(manager.get('system.renderer.fixture')?.runtime, null)
    assert.equal(store.pluginPlatform.listActiveSystemPluginCrashMarkers().length, 1)
    releaseCleanup.resolve()
    const [failed] = await startup
    assert.equal(failed.installation.status, 'safe-mode-disabled')
    assert.equal(failed.currentPackage, null)
    assert.equal(failed.runtime, null)
    await manager.destroy()
  })
})

test('SystemPluginManager cleans a timed-out Renderer commit and preserves its last-known-good pointer', async () => {
  await withManagerFixture(async ({ root, store, createManager }) => {
    const source = join(root, 'renderer-commit-timeout')
    writeRendererPlugin(source, '1.0.0')
    const installer = createManager()
    await installForRestart(installer, source)
    await installer.destroy()
    let deactivations = 0
    const manager = createManager({
      activateRenderer: async () => undefined,
      commitRenderer: () => new Promise(() => undefined),
      deactivateRenderer: async () => { deactivations += 1 },
      rendererActivationTimeoutMs: 20
    })
    const [summary] = await manager.startup()
    assert.equal(summary.installation.status, 'safe-mode-disabled')
    assert.equal(summary.currentPackage, null)
    assert.equal(summary.runtime, null)
    assert.equal(deactivations, 1)
    assert.deepEqual(store.pluginPlatform.listActiveSystemPluginCrashMarkers(), [])
    assert.equal(store.pluginPlatform.listSystemPluginAudit(summary.pluginId).some(
      (entry) => entry.action === 'activation.ready'
    ), false)
    await manager.destroy()
  })
})

test('SystemPluginManager can activate a service-only package configured for manual start', async () => {
  await withManagerFixture(async ({ source, createManager }) => {
    writeFileSync(join(source, 'plugin.json'), JSON.stringify({
      schemaVersion: 3,
      trust: 'full',
      id: 'system.manager.fixture',
      name: 'Manual service fixture',
      version: '1.0.0',
      publisher: 'KnowBook tests',
      entries: { service: 'dist/service.cjs' },
      background: { mode: 'app-lifetime', autoStart: false },
      fullAccess: true,
      riskDeclarations: ['node']
    }))
    const installer = createManager()
    await installForRestart(installer, source)
    await installer.destroy()
    const manager = createManager()
    const [summary] = await manager.startup()
    assert.equal(summary.installation.status, 'active')
    assert.equal(summary.lastRun?.status, 'stopped')
    const running = await manager.startService(summary.pluginId)
    assert.equal(running.lastRun?.status, 'ready')
    await manager.destroy()
  })
})

test('SystemPluginManager cannot be revived by an activation already in flight when disabled', async () => {
  await withManagerFixture(async ({ root, store, createManager }) => {
    const source = join(root, 'renderer-disable-race')
    writeRendererPlugin(source, '1.0.0')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    const stagingStarted = deferredSignal()
    const releaseStaging = deferredSignal()
    let commits = 0
    let deactivations = 0
    const manager = createManager({
      activateRenderer: async () => {
        stagingStarted.resolve()
        await releaseStaging.promise
      },
      commitRenderer: async () => { commits += 1 },
      deactivateRenderer: async () => { deactivations += 1 }
    })
    const startup = manager.startup()
    await stagingStarted.promise

    const disabling = manager.disable('system.renderer.fixture')
    assert.equal(
      store.pluginPlatform.getSystemPluginInstallationByPlugin('system.renderer.fixture')?.status,
      'disabled'
    )
    releaseStaging.resolve()
    const [, disabled] = await Promise.all([startup, disabling])

    assert.equal(disabled.installation.enabled, false)
    assert.equal(disabled.installation.status, 'disabled')
    assert.equal(disabled.runtime, null)
    assert.equal(commits, 0)
    assert.equal(deactivations, 1)
    assert.equal(store.pluginPlatform.getSystemPluginPackage(installed.packageRecord!.id)?.status, 'ready')
    await manager.destroy()
  })
})

test('SystemPluginManager cleans a Renderer committed concurrently with uninstall', async () => {
  await withManagerFixture(async ({ root, store, createManager }) => {
    const source = join(root, 'renderer-uninstall-race')
    writeRendererPlugin(source, '1.0.0')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    const commitStarted = deferredSignal()
    const releaseCommit = deferredSignal()
    let deactivations = 0
    const manager = createManager({
      activateRenderer: async () => undefined,
      commitRenderer: async () => {
        commitStarted.resolve()
        await releaseCommit.promise
      },
      deactivateRenderer: async () => { deactivations += 1 }
    })
    const startup = manager.startup()
    await commitStarted.promise

    const uninstalling = manager.requestUninstall('system.renderer.fixture')
    assert.equal(
      store.pluginPlatform.getSystemPluginInstallationByPlugin('system.renderer.fixture')?.status,
      'uninstall-pending'
    )
    releaseCommit.resolve()
    const [, uninstall] = await Promise.all([startup, uninstalling])

    assert.equal(uninstall.installation.enabled, false)
    assert.equal(uninstall.installation.status, 'uninstall-pending')
    assert.equal(uninstall.runtime, null)
    assert.equal(deactivations, 1)
    assert.equal(store.pluginPlatform.getSystemPluginPackage(installed.packageRecord!.id)?.status, 'ready')
    await manager.destroy()
  })
})

test('SystemPluginManager waits for and cleans activation before destroy completes', async () => {
  await withManagerFixture(async ({ root, store, createManager }) => {
    const source = join(root, 'renderer-destroy-race')
    writeRendererPlugin(source, '1.0.0')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    const stagingStarted = deferredSignal()
    const releaseStaging = deferredSignal()
    let commits = 0
    let deactivations = 0
    const manager = createManager({
      activateRenderer: async () => {
        stagingStarted.resolve()
        await releaseStaging.promise
      },
      commitRenderer: async () => { commits += 1 },
      deactivateRenderer: async () => { deactivations += 1 }
    })
    const startup = manager.startup()
    await stagingStarted.promise

    const destroying = manager.destroy()
    releaseStaging.resolve()
    const [summaries] = await Promise.all([startup, destroying])
    const summary = summaries[0]

    assert.equal(summary?.installation.enabled, true)
    assert.equal(summary?.installation.status, 'pending-restart')
    assert.equal(summary?.runtime, null)
    assert.equal(commits, 0)
    assert.equal(deactivations, 1)
    assert.equal(store.pluginPlatform.getSystemPluginPackage(installed.packageRecord!.id)?.status, 'ready')
  })
})

test('SystemPluginManager binds service RPC to the active revision and persists metadata-only audit', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()
    const captured: { options?: Parameters<SystemPluginServiceFactory>[0] } = {}
    const manager = createManager({
      createServiceRpcMethods: () => ({
        'test.echo': (params) => params
      }),
      createServiceSupervisor: (options) => {
        captured.options = options
        return fakeService(activations, options)
      }
    })
    await manager.startup()
    const rpcHost = captured.options?.rpcHost
    assert.ok(rpcHost)
    const response = await rpcHost.dispatch({
      type: SYSTEM_PLUGIN_SERVICE_RPC_REQUEST,
      protocolVersion: SYSTEM_PLUGIN_SERVICE_RPC_PROTOCOL_VERSION,
      pluginId: installed.request.pluginId,
      revisionHash: `sha256:${installed.packageRecord!.contentHash}`,
      requestId: 'manager-rpc',
      method: 'test.echo',
      params: { secret: 'must-not-be-audited' }
    })
    assert.equal(response?.ok, true)

    const audit = store.pluginPlatform.listSystemPluginAudit(installed.request.pluginId)
      .find((entry) => entry.action === 'service.rpc')
    assert.ok(audit)
    assert.equal(audit.outcome, 'success')
    assert.equal(JSON.stringify(audit.details).includes('must-not-be-audited'), false)
    assert.deepEqual(audit.details, {
      protocolVersion: SYSTEM_PLUGIN_SERVICE_RPC_PROTOCOL_VERSION,
      requestId: 'manager-rpc',
      method: 'test.echo',
      outcome: 'success',
      errorCode: null,
      durationMs: (audit.details as { durationMs: number }).durationMs
    })
    await manager.destroy()
  })
})

test('SystemPluginManager preserves and adopts a live detached service across app restarts', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    const request = await installer.prepareInstallFromDirectory({
      sourceDirectory: source,
      reason: 'Detached service fixture.',
      requestedBy: 'user'
    })
    const installed = await installer.resolveInstallRequest({
      requestId: request.id,
      pluginId: request.pluginId,
      artifactSha256: request.artifactSha256,
      acknowledgeSystemAccess: true,
      decision: 'confirm',
      actor: 'user'
    })
    assert.ok(installed.installation)
    await installer.destroy()
    store.pluginPlatform.updateSystemPluginPackage(installed.packageRecord!.id, {
      runtimeFingerprint: {
        platform: process.platform,
        arch: process.arch,
        electron: process.versions.electron ?? null,
        modules: process.versions.modules ?? null,
        nativeModuleProbe: { status: 'passed', moduleCount: 1, modules: ['build/addon.node'] }
      }
    })

    const firstBoot = createManager()
    await firstBoot.startup()
    assert.equal(activations.count, 2)
    const firstRuns = store.pluginPlatform.listSystemPluginRuns(installed.installation.id)
    const detached = firstRuns.find((run) => run.component === 'detached')
    assert.equal(detached?.status, 'ready')
    assert.equal(detached?.pid, process.pid)
    await firstBoot.destroy()
    assert.equal(
      store.pluginPlatform.getSystemPluginRun(detached!.id)?.status,
      'ready'
    )

    const secondBoot = createManager()
    await secondBoot.startup()
    assert.equal(activations.count, 3)
    assert.equal(
      store.pluginPlatform.listSystemPluginRuns(installed.installation.id)
        .filter((run) => run.component === 'detached').length,
      1
    )
    await secondBoot.destroy()
  })
})

test('an ABI change waits for the same-revision detached process to exit before preparing and starts a new run', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    let processState: 'old' | 'stopping' | 'stopped' | 'new' = 'old'
    const stopRequested = deferredSignal()
    const allowExit = deferredSignal()
    const order: string[] = []
    const hostProcess = Object.create(process) as NodeJS.Process
    Object.defineProperty(hostProcess, 'kill', {
      configurable: true,
      value: (_pid: number, signal: NodeJS.Signals) => {
        order.push(signal)
        processState = 'stopping'
        stopRequested.resolve()
        return true
      }
    })
    const inspectDetachedProcess: SystemPluginDetachedProcessInspector = async (pid) => {
      if (pid !== process.pid) return null
      if (processState === 'stopping') {
        await allowExit.promise
        processState = 'stopped'
        order.push('exit-observed')
      }
      if (processState === 'stopped') return null
      return {
        pid,
        executable: process.execPath,
        startToken: processState === 'old' ? 'old-abi-process' : 'new-abi-process'
      }
    }
    const lifecycleOptions = { process: hostProcess, inspectDetachedProcess }
    const firstBoot = createManager(lifecycleOptions)
    await firstBoot.startup()
    const oldRun = store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
      .find((run) => run.component === 'detached')!
    assert.equal(oldRun.status, 'ready')
    await firstBoot.destroy()
    store.pluginPlatform.updateSystemPluginPackage(installed.packageRecord!.id, {
      runtimeFingerprint: {
        platform: process.platform,
        arch: process.arch,
        electron: process.versions.electron ?? null,
        modules: 'previous-electron-abi',
        nativeModuleProbe: { status: 'passed', moduleCount: 1, modules: ['build/addon.node'] }
      }
    })

    let preparations = 0
    const restarted = createManager({
      ...lifecycleOptions,
      preparePublishedPackage: async () => {
        preparations += 1
        assert.equal(processState, 'stopped')
        assert.equal(store.pluginPlatform.getSystemPluginRun(oldRun.id)?.status, 'stopped')
        order.push('prepare')
        processState = 'new'
        return {
          runtimeFingerprint: {
            platform: process.platform,
            arch: process.arch,
            electron: process.versions.electron ?? null,
            modules: process.versions.modules ?? null,
            nativeModuleProbe: { status: 'passed', moduleCount: 1, modules: ['build/addon.node'] }
          }
        }
      }
    })
    const startup = restarted.startup()
    try {
      await Promise.race([
        stopRequested.promise,
        startup.then(() => { throw new Error('ABI preparation did not wait for detached termination.') })
      ])
      assert.equal(preparations, 0)
      assert.equal(store.pluginPlatform.getSystemPluginRun(oldRun.id)?.status, 'stopping')
      allowExit.resolve()
      const [summary] = await startup
      assert.equal(summary.installation.status, 'active')
      assert.equal(preparations, 1)
      assert.deepEqual(order, ['SIGTERM', 'exit-observed', 'prepare'])
      assert.equal(activations.count, 4)
      const detachedRuns = store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
        .filter((run) => run.component === 'detached')
      assert.equal(detachedRuns.length, 2)
      const stopped = detachedRuns.find((run) => run.id === oldRun.id)!
      assert.equal(stopped.status, 'stopped')
      assert.equal(stopped.pid, null)
      assert.equal((stopped.health as { cleanupReason?: string }).cleanupReason, 'runtime-incompatible')
      const started = detachedRuns.find((run) => run.id !== oldRun.id)!
      assert.equal(started.packageId, oldRun.packageId)
      assert.equal(started.status, 'ready')
      assert.equal(
        (started.health as { detachedProcessIdentity?: { startToken?: string } })
          .detachedProcessIdentity?.startToken,
        'new-abi-process'
      )
    } finally {
      allowExit.resolve()
      await startup
      await restarted.destroy()
    }
  })
})

for (const failure of ['identity-changed', 'termination-timeout', 'preparer-missing'] as const) {
  test(`an ABI change cannot replace a detached runtime when ${failure}`, async () => {
    await withManagerFixture(async ({ source, store, createManager, activations }) => {
      writePlugin(source, '1.0.0', 'detached')
      const installer = createManager()
      const installed = await installForRestart(installer, source)
      await installer.destroy()
      const firstBoot = createManager()
      await firstBoot.startup()
      const oldRun = store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
        .find((run) => run.component === 'detached')!
      await firstBoot.destroy()
      store.pluginPlatform.updateSystemPluginPackage(installed.packageRecord!.id, {
        runtimeFingerprint: {
          platform: process.platform,
          arch: process.arch,
          electron: process.versions.electron ?? null,
          modules: 'previous-electron-abi',
          nativeModuleProbe: { status: 'passed', moduleCount: 1, modules: ['build/addon.node'] }
        }
      })

      const killSignals: NodeJS.Signals[] = []
      const hostProcess = Object.create(process) as NodeJS.Process
      Object.defineProperty(hostProcess, 'kill', {
        configurable: true,
        value: (_pid: number, signal: NodeJS.Signals) => {
          killSignals.push(signal)
          return true
        }
      })
      let preparations = 0
      const restarted = createManager({
        process: hostProcess,
        inspectDetachedProcess: async (pid) => ({
          pid,
          executable: process.execPath,
          startToken: failure === 'identity-changed' ? 'reused-pid' : 'fixture-process-start'
        }),
        adoptedServiceStopTimeoutMs: 0,
        adoptedServiceForceKillTimeoutMs: 0,
        ...(failure === 'preparer-missing' ? {} : {
          preparePublishedPackage: async () => {
            preparations += 1
            throw new Error('Preparation must remain blocked.')
          }
        })
      })
      try {
        const [summary] = await restarted.startup()
        assert.equal(summary.installation.status, 'safe-mode-disabled')
        assert.equal(preparations, 0)
        assert.equal(activations.count, 2)
        assert.deepEqual(killSignals, failure === 'termination-timeout' ? ['SIGTERM', 'SIGKILL'] : [])
        assert.equal(store.pluginPlatform.getSystemPluginRun(oldRun.id)?.pid, oldRun.pid)
        assert.equal(
          store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
            .filter((run) => run.component === 'detached').length,
          1
        )
        assert.equal(
          store.pluginPlatform.getSystemPluginPackage(installed.packageRecord!.id)?.status,
          failure === 'preparer-missing' ? 'ready' : 'failed'
        )
        assert.equal(
          (summary.currentPackage?.runtimeFingerprint as { modules?: string }).modules,
          'previous-electron-abi'
        )
        const audits = store.pluginPlatform.listSystemPluginAudit(installed.request.pluginId)
        assert.equal(audits.some((entry) => entry.action === 'runtime.compatibility-rebuilt'), false)
        if (failure === 'preparer-missing') {
          assert.match(JSON.stringify(summary.installation.lastError), /no runtime package preparer/)
          assert.equal(store.pluginPlatform.getSystemPluginRun(oldRun.id)?.status, 'ready')
          assert.equal(audits.some((entry) => entry.action === 'service.detached-cleanup'), false)
        } else {
          assert.equal(audits.some((entry) => (
            entry.action === 'runtime.compatibility-rebuild-failed' && entry.outcome === 'failure'
          )), true)
        }
      } finally {
        await restarted.destroy()
      }
    })
  })
}

test('SystemPluginManager reopens adopted detached RPC with the persisted launch nonce', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    const servers: Array<{
      options: Parameters<SystemPluginServiceRpcServerFactory>[0]
      starts: number
      closes: number
    }> = []
    const createServiceRpcServer: SystemPluginServiceRpcServerFactory = (options) => {
      const record = { options, starts: 0, closes: 0 }
      servers.push(record)
      return {
        async start() { record.starts += 1 },
        async close() { record.closes += 1 }
      }
    }
    const supervisorOptions: Parameters<SystemPluginServiceFactory>[0][] = []
    const commonOptions = {
      createServiceRpcMethods: (() => ({
        'test.echo': (params) => params
      })) satisfies CreateSystemPluginServiceRpcMethods,
      createServiceRpcServer
    }
    const firstBoot = createManager({
      ...commonOptions,
      createServiceSupervisor: (options) => {
        supervisorOptions.push(options)
        return fakeService(activations, options)
      }
    })
    await firstBoot.startup()
    assert.equal(servers.length, 1)
    assert.equal(servers[0].starts, 1)
    const firstSupervisorOptions = supervisorOptions[0]
    assert.ok(firstSupervisorOptions)
    const firstToken = firstSupervisorOptions.environment?.KNOWBOOK_SYSTEM_PLUGIN_RPC_TOKEN
    const firstEndpoint = firstSupervisorOptions.environment?.KNOWBOOK_SYSTEM_PLUGIN_RPC_ENDPOINT
    assert.equal(firstToken, servers[0].options.token)
    assert.equal(firstEndpoint, servers[0].options.endpoint)
    const detachedRun = store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
      .find((run) => run.component === 'detached')
    const identity = (
      detachedRun?.health as { detachedProcessIdentity?: { launchNonce?: string } }
    )?.detachedProcessIdentity
    assert.equal(identity?.launchNonce, firstToken)

    await firstBoot.destroy()
    assert.equal(servers[0].closes, 1)
    assert.equal(
      (store.pluginPlatform.getSystemPluginRun(detachedRun!.id)?.health as { rpcConnected?: boolean })
        .rpcConnected,
      false
    )

    const secondBoot = createManager(commonOptions)
    await secondBoot.startup()
    assert.equal(servers.length, 2)
    assert.equal(servers[1].starts, 1)
    assert.equal(servers[1].options.token, firstToken)
    assert.equal(servers[1].options.endpoint, firstEndpoint)
    assert.equal(servers[1].options.revisionHash, servers[0].options.revisionHash)
    servers[1].options.onLifecycle?.({
      type: 'knowbook:service:heartbeat',
      protocolVersion: SYSTEM_PLUGIN_SERVICE_RPC_PROTOCOL_VERSION,
      pluginId: installed.request.pluginId,
      revisionHash: servers[1].options.revisionHash,
      payload: { reconnected: true }
    })
    assert.equal(
      (store.pluginPlatform.getSystemPluginRun(detachedRun!.id)?.health as { rpcConnected?: boolean })
        .rpcConnected,
      true
    )
    assert.equal(activations.count, 3)
    await secondBoot.destroy()
    assert.equal(servers[1].closes, 1)
  })
})

test('manually started detached service captures an adoptable process identity', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached', 'system.manager.fixture', false)
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    const firstBoot = createManager()
    await firstBoot.startup()
    assert.equal(activations.count, 1)
    const started = await firstBoot.startService(installed.request.pluginId)
    assert.equal(activations.count, 2)
    const run = started.recentRuns.find((candidate) => candidate.component === 'detached')
    assert.equal(run?.pid, process.pid)
    assert.match(
      String((run?.health as { detachedProcessIdentity?: { launchNonce?: string } })
        .detachedProcessIdentity?.launchNonce),
      /^[0-9a-f-]{36}$/i
    )
    await firstBoot.destroy()

    const secondBoot = createManager()
    await secondBoot.startup()
    assert.equal(activations.count, 3)
    assert.equal(
      store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
        .filter((candidate) => candidate.component === 'detached').length,
      1
    )
    await secondBoot.destroy()
  })
})

test('one-boot safe mode stops a verified detached service without loading plugin code', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    let alive = true
    const killSignals: NodeJS.Signals[] = []
    const hostProcess = Object.create(process) as NodeJS.Process
    Object.defineProperty(hostProcess, 'kill', {
      configurable: true,
      value: (_pid: number, signal: NodeJS.Signals) => {
        killSignals.push(signal)
        alive = false
        return true
      }
    })
    const lifecycleOptions = {
      process: hostProcess,
      inspectDetachedProcess: async (pid: number) => alive && pid === process.pid
        ? { pid, executable: process.execPath, startToken: 'safe-mode-process-start' }
        : null,
      adoptedServiceStopTimeoutMs: 1,
      adoptedServiceForceKillTimeoutMs: 20
    }
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    const firstBoot = createManager(lifecycleOptions)
    await firstBoot.startup()
    assert.equal(activations.count, 2)
    await firstBoot.destroy()

    const safeBoot = createManager(lifecycleOptions)
    await safeBoot.startup({ safeMode: true })
    assert.deepEqual(killSignals, ['SIGTERM'])
    assert.equal(activations.count, 2)
    const run = store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
      .find((candidate) => candidate.component === 'detached')
    assert.equal(run?.status, 'stopped')
    assert.equal(run?.pid, null)
    assert.equal((run?.health as { cleanupReason?: string }).cleanupReason, 'safe-mode')
    await safeBoot.destroy()
  })
})

test('application uninstall maintenance removes owned startup and detached processes without loading code or deleting data', async () => {
  await withManagerFixture(async ({ root, source, store, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()
    let alive = true
    const signals: NodeJS.Signals[] = []
    const hostProcess = Object.create(process) as NodeJS.Process
    Object.defineProperty(hostProcess, 'kill', { value: (_pid: number, signal: NodeJS.Signals) => {
      signals.push(signal); alive = false; return true
    } })
    const loginItems = new FakeManagerLoginItems()
    const osPersistenceAdapter = createFullTrustElectronLoginItemAdapter({
      platform: 'win32', app: loginItems,
      readWindowsRunValues: async (id) => {
        const item = loginItems.getLoginItemSettings().launchItems?.find((entry) => entry.name === id)
        return { user: item ? formatWindowsLoginCommand({ executable: item.path, args: item.args }) : null, machine: null }
      }
    })
    const options = { osPersistenceAdapter, process: hostProcess,
      inspectDetachedProcess: async (pid: number) => alive ? { pid, executable: process.execPath, startToken: 'uninstall-start' } : null }
    const boot = createManager(options)
    await boot.startup()
    const review = boot.requestOsPersistence(installed.request.pluginId)
    await boot.resolveOsPersistence({ recordId: review.id, pluginId: review.pluginId, revisionHash: review.revisionHash,
      decision: 'confirm', acknowledgeSystemStartup: true, actor: 'user' })
    await assert.rejects(boot.cleanupForApplicationUninstall(), /fresh, inactive/)
    await boot.destroy()
    const count = activations.count
    const dataPath = join(root, 'data', installed.request.pluginId, 'retained.txt')
    writeFileSync(dataPath, 'retained user state')
    const cleanup = createManager({ ...options,
      createHost: () => { throw new Error('Uninstaller loaded plugin host') },
      createServiceSupervisor: () => { throw new Error('Uninstaller loaded service') } })
    await cleanup.cleanupForApplicationUninstall()
    assert.equal(activations.count, count)
    assert.deepEqual(signals, ['SIGTERM'])
    assert.equal(loginItems.getLoginItemSettings().openAtLogin, false)
    assert.equal(existsSync(installed.packageRecord!.artifactPath), true)
    assert.equal(existsSync(dataPath), true)
    const installation = store.pluginPlatform.getSystemPluginInstallation(installed.installation!.id)!
    assert.equal(installation.enabled, false)
    assert.equal(installation.autoStart, false)
    assert.equal(installation.status, 'disabled')
    await cleanup.cleanupForApplicationUninstall()
    assert.deepEqual(signals, ['SIGTERM'])
    await cleanup.destroy()
  })
})

test('application uninstall refuses to terminate a reused detached PID and records failure', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()
    const boot = createManager()
    await boot.startup()
    await boot.destroy()
    const count = activations.count
    const hostProcess = Object.create(process) as NodeJS.Process
    Object.defineProperty(hostProcess, 'kill', { value: () => { throw new Error('Must never kill reused PID') } })
    const cleanup = createManager({ process: hostProcess,
      inspectDetachedProcess: async (pid) => ({ pid, executable: process.execPath, startToken: 'reused-pid' }) })
    await assert.rejects(cleanup.cleanupForApplicationUninstall(), /uninstall cleanup failed/)
    assert.equal(activations.count, count)
    assert.equal(store.pluginPlatform.listSystemPluginAudit(installed.request.pluginId).some(
      (entry) => entry.action === 'application.uninstall-cleanup' && entry.outcome === 'failure'), true)
    assert.equal(store.pluginPlatform.listSystemPluginRuns(installed.installation!.id).find((run) => run.component === 'detached')?.status, 'failed')
    await cleanup.destroy()
  })
})

test('application uninstall fails closed when process identity inspection times out', async () => {
  await withManagerFixture(async ({ source, store, createManager }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()
    const boot = createManager()
    await boot.startup()
    await boot.destroy()
    const signals: unknown[] = []
    const hostProcess = Object.create(process) as NodeJS.Process
    Object.defineProperty(hostProcess, 'kill', { value: (...args: unknown[]) => { signals.push(args); return true } })
    const cleanup = createManager({ process: hostProcess, inspectDetachedProcess: async () => {
      throw Object.assign(new Error('PowerShell identity inspection timed out'), { code: 'ETIMEDOUT', killed: true })
    } })
    await assert.rejects(cleanup.cleanupForApplicationUninstall(), /uninstall cleanup failed/)
    assert.deepEqual(signals, [])
    assert.equal(existsSync(installed.packageRecord!.artifactPath), true)
    const run = store.pluginPlatform.listSystemPluginRuns(installed.installation!.id).find((item) => item.component === 'detached')!
    assert.equal(run.status, 'failed')
    assert.equal(run.pid, process.pid)
    assert.match(JSON.stringify(run.error), /timed out/)
    await cleanup.destroy()
  })
})

test('activating a new revision stops the verified detached service from the old revision', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    let processState: 'old' | 'transition' | 'new' = 'old'
    const killSignals: NodeJS.Signals[] = []
    const hostProcess = Object.create(process) as NodeJS.Process
    Object.defineProperty(hostProcess, 'kill', {
      configurable: true,
      value: (_pid: number, signal: NodeJS.Signals) => {
        killSignals.push(signal)
        processState = 'transition'
        return true
      }
    })
    const inspectDetachedProcess: SystemPluginDetachedProcessInspector = async (pid) => {
      if (pid !== process.pid) return null
      if (processState === 'transition') {
        processState = 'new'
        return null
      }
      return {
        pid,
        executable: process.execPath,
        startToken: processState === 'old' ? 'old-revision-start' : 'new-revision-start'
      }
    }
    const lifecycleOptions = {
      process: hostProcess,
      inspectDetachedProcess,
      adoptedServiceStopTimeoutMs: 1,
      adoptedServiceForceKillTimeoutMs: 20
    }
    const installer = createManager()
    const firstInstall = await installForRestart(installer, source)
    await installer.destroy()
    const firstBoot = createManager(lifecycleOptions)
    await firstBoot.startup()
    await firstBoot.destroy()

    writePlugin(source, '2.0.0', 'detached')
    const updater = createManager()
    const update = await installForRestart(updater, source)
    await updater.destroy()
    assert.notEqual(update.packageRecord?.id, firstInstall.packageRecord?.id)

    const upgradedBoot = createManager(lifecycleOptions)
    const [summary] = await upgradedBoot.startup()
    assert.equal(summary.currentPackage?.version, '2.0.0')
    assert.deepEqual(killSignals, ['SIGTERM'])
    const detachedRuns = store.pluginPlatform.listSystemPluginRuns(firstInstall.installation!.id)
      .filter((run) => run.component === 'detached')
    const oldRun = detachedRuns.find((run) => run.packageId === firstInstall.packageRecord!.id)
    const newRun = detachedRuns.find((run) => run.packageId === update.packageRecord!.id)
    assert.equal(oldRun?.status, 'stopped')
    assert.equal((oldRun?.health as { cleanupReason?: string }).cleanupReason, 'superseded')
    assert.equal(newRun?.status, 'ready')
    assert.equal(
      (newRun?.health as { detachedProcessIdentity?: { startToken?: string } })
        .detachedProcessIdentity?.startToken,
      'new-revision-start'
    )
    assert.equal(activations.count, 4)
    await upgradedBoot.destroy()
  })
})

test('SystemPluginManager requires a separate exact confirmation for OS startup and removes it on uninstall', async () => {
  await withManagerFixture(async ({ source, createManager }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    const request = await installer.prepareInstallFromDirectory({
      sourceDirectory: source,
      reason: 'OS persistence fixture.',
      requestedBy: 'user'
    })
    await installer.resolveInstallRequest({
      requestId: request.id,
      pluginId: request.pluginId,
      artifactSha256: request.artifactSha256,
      acknowledgeSystemAccess: true,
      decision: 'confirm',
      actor: 'user'
    })
    await installer.destroy()

    const loginItems = new FakeManagerLoginItems()
    const adapter = createFullTrustElectronLoginItemAdapter({
      platform: 'win32',
      app: loginItems,
      readWindowsRunValues: async (serviceId) => {
        const item = loginItems.getLoginItemSettings().launchItems?.find((entry) => entry.name === serviceId)
        return { user: item ? [`"${item.path}"`, ...item.args].join(' ') : null, machine: null }
      }
    })
    const manager = createManager({
      osPersistenceAdapter: adapter,
      osPersistenceCommand: (pluginId) => ({
        executable: 'C:\\Program Files\\KnowBook\\KnowBook.exe',
        args: [`--knowbook-system-plugin-os-startup=${pluginId}`]
      })
    })
    await manager.startup()
    const persistence = manager.requestOsPersistence(request.pluginId)
    assert.equal(persistence.status, 'awaiting-confirmation')
    assert.equal(loginItems.calls.length, 0)
    await assert.rejects(manager.resolveOsPersistence({
      recordId: persistence.id,
      pluginId: request.pluginId,
      revisionHash: `sha256:${'0'.repeat(64)}`,
      decision: 'confirm',
      acknowledgeSystemStartup: true,
      actor: 'user'
    }), /reviewed revision/)

    const registered = await manager.resolveOsPersistence({
      recordId: persistence.id,
      pluginId: request.pluginId,
      revisionHash: persistence.revisionHash,
      decision: 'confirm',
      acknowledgeSystemStartup: true,
      actor: 'user'
    })
    assert.equal(registered.status, 'registered')
    assert.equal(loginItems.calls.length, 1)
    assert.equal(manager.get(request.pluginId)?.osPersistence?.status, 'registered')

    const uninstall = await manager.requestUninstall(request.pluginId)
    assert.equal(uninstall.installation.status, 'uninstall-pending')
    assert.equal(uninstall.osPersistence?.status, 'removed')
    assert.equal(loginItems.calls.length, 2)
    await manager.destroy()

    const cleanup = createManager({
      osPersistenceAdapter: adapter,
      osPersistenceCommand: (pluginId) => ({
        executable: 'C:\\Program Files\\KnowBook\\KnowBook.exe',
        args: [`--knowbook-system-plugin-os-startup=${pluginId}`]
      })
    })
    assert.deepEqual(await cleanup.startup(), [])
    await cleanup.destroy()
  })
})

test('macOS main-app login persistence has exactly one Full Trust plugin owner', async () => {
  await withManagerFixture(async ({ root, source, createManager }) => {
    const secondSource = join(root, 'source-second')
    writePlugin(source, '1.0.0', 'detached', 'system.manager.first')
    writePlugin(secondSource, '1.0.0', 'detached', 'system.manager.second')
    const installer = createManager()
    const first = await installForRestart(installer, source)
    const second = await installForRestart(installer, secondSource)
    await installer.destroy()

    const loginItems = new FakeManagerLoginItems()
    const manager = createManager({
      osPersistenceAdapter: createFullTrustElectronLoginItemAdapter({
        platform: 'darwin',
        app: loginItems
      }),
      osPersistenceCommand: (pluginId) => ({
        executable: '/Applications/KnowBook.app/Contents/MacOS/KnowBook',
        args: [`--knowbook-system-plugin-os-startup=${pluginId}`]
      })
    })
    await manager.startup()
    const firstReview = manager.requestOsPersistence(first.request.pluginId)
    await manager.resolveOsPersistence({
      recordId: firstReview.id,
      pluginId: first.request.pluginId,
      revisionHash: firstReview.revisionHash,
      decision: 'confirm',
      acknowledgeSystemStartup: true,
      actor: 'user'
    })

    assert.throws(
      () => manager.requestOsPersistence(second.request.pluginId),
      /already owned by Full Trust plugin "system\.manager\.first"/
    )
    assert.equal(loginItems.calls.length, 1)
    assert.equal(manager.get(first.request.pluginId)?.osPersistence?.status, 'registered')
    assert.equal(manager.get(second.request.pluginId)?.osPersistence, null)
    await manager.destroy()
  })
})

test('detached adoption rejects a reused PID with a different process start token', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    const firstBoot = createManager()
    await firstBoot.startup()
    await firstBoot.destroy()
    assert.equal(activations.count, 2)

    const secondBoot = createManager({
      inspectDetachedProcess: async (pid) => pid === process.pid
        ? { pid, executable: process.execPath, startToken: 'replacement-process-start' }
        : null
    })
    await secondBoot.startup()
    assert.equal(activations.count, 4)
    const detachedRuns = store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
      .filter((run) => run.component === 'detached')
    assert.equal(detachedRuns.length, 2)
    assert.equal(detachedRuns.some((run) => (
      run.status === 'failed' && JSON.stringify(run.error).includes('identity could not be verified')
    )), true)
    assert.equal(detachedRuns.some((run) => run.status === 'ready'), true)
    await secondBoot.destroy()
  })
})

test('stopping an adopted detached service verifies identity and escalates to a confirmed force kill', async () => {
  await withManagerFixture(async ({ source, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    await installForRestart(installer, source)
    await installer.destroy()

    const firstBoot = createManager()
    await firstBoot.startup()
    await firstBoot.destroy()
    assert.equal(activations.count, 2)

    let alive = true
    const killSignals: NodeJS.Signals[] = []
    const hostProcess = Object.create(process) as NodeJS.Process
    Object.defineProperty(hostProcess, 'kill', {
      configurable: true,
      value: (_pid: number, signal: NodeJS.Signals) => {
        killSignals.push(signal)
        if (signal === 'SIGKILL') alive = false
        return true
      }
    })
    const manager = createManager({
      process: hostProcess,
      inspectDetachedProcess: async (pid) => alive && pid === process.pid
        ? { pid, executable: process.execPath, startToken: 'fixture-process-start' }
        : null,
      adoptedServiceStopTimeoutMs: 1,
      adoptedServiceForceKillTimeoutMs: 20
    })
    await manager.startup()
    assert.equal(activations.count, 3)
    const stopped = await manager.stopService('system.manager.fixture')
    assert.deepEqual(killSignals, ['SIGTERM', 'SIGKILL'])
    const stoppedService = stopped.recentRuns.find((run) => run.component === 'detached')
    assert.equal(stoppedService?.status, 'stopped')
    assert.equal(stoppedService?.pid, null)
    await manager.destroy()
  })
})

test('an adopted detached service can be stopped and started again in the same host session', async () => {
  await withManagerFixture(async ({ source, createManager, activations }) => {
    writePlugin(source, '1.0.0', 'detached')
    const installer = createManager()
    await installForRestart(installer, source)
    await installer.destroy()
    const firstBoot = createManager()
    await firstBoot.startup()
    await firstBoot.destroy()

    let processState: 'adopted' | 'transition' | 'restarted' = 'adopted'
    const hostProcess = Object.create(process) as NodeJS.Process
    Object.defineProperty(hostProcess, 'kill', {
      configurable: true,
      value: () => {
        processState = 'transition'
        return true
      }
    })
    const manager = createManager({
      process: hostProcess,
      inspectDetachedProcess: async (pid) => {
        if (pid !== process.pid) return null
        if (processState === 'transition') {
          processState = 'restarted'
          return null
        }
        return {
          pid,
          executable: process.execPath,
          startToken: processState === 'adopted'
            ? 'fixture-process-start'
            : 'restarted-process-start'
        }
      },
      adoptedServiceStopTimeoutMs: 1,
      adoptedServiceForceKillTimeoutMs: 20
    })
    await manager.startup()
    assert.equal(activations.count, 3)
    await manager.stopService('system.manager.fixture')
    const restarted = await manager.startService('system.manager.fixture')
    assert.equal(activations.count, 4)
    const run = restarted.recentRuns.find((candidate) => candidate.component === 'detached')
    assert.equal(run?.status, 'ready')
    assert.equal(
      (run?.health as { detachedProcessIdentity?: { startToken?: string } })
        .detachedProcessIdentity?.startToken,
      'restarted-process-start'
    )
    await manager.destroy()
  })
})

test('auto-start service spawn failure cannot mark a Full Trust installation active', async () => {
  await withManagerFixture(async ({ source, store, createManager }) => {
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()

    const manager = createManager({
      createServiceSupervisor: (options) => failedService(options)
    })
    const [summary] = await manager.startup()
    assert.equal(summary.installation.status, 'safe-mode-disabled')
    assert.equal(summary.installation.enabled, false)
    assert.equal(summary.installation.safeModeDisabled, true)
    assert.match(JSON.stringify(summary.installation.lastError), /failed synchronously/)
    assert.equal(summary.runtime, null)
    assert.equal(store.pluginPlatform.getSystemPluginPackage(installed.packageRecord!.id)?.status, 'failed')
    assert.equal(
      store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
        .some((run) => run.component === 'service' && run.status === 'failed'),
      true
    )
    await manager.destroy()
  })
})

test('startup retries after a rejected startup operation instead of caching the rejection', async () => {
  await withManagerFixture(async ({ createManager }) => {
    const manager = createManager()
    const privateManager = manager as unknown as {
      runStartup(safeMode: boolean): Promise<ReturnType<typeof manager.list>>
    }
    let attempts = 0
    privateManager.runStartup = async () => {
      attempts += 1
      if (attempts === 1) throw new Error('transient startup failure')
      return []
    }

    await assert.rejects(manager.startup(), /transient startup failure/)
    assert.deepEqual(await manager.startup(), [])
    assert.equal(attempts, 2)
    await manager.destroy()
  })
})

test('startup removes staging left behind by a previously resolved install request', async () => {
  await withManagerFixture(async ({ source, store, createManager }) => {
    const manager = createManager()
    const request = await manager.prepareInstallFromDirectory({
      sourceDirectory: source,
      reason: 'Leave resolved staging for recovery.',
      requestedBy: 'user'
    })
    const stagingPath = request.stagedArtifactPath!
    assert.equal(existsSync(stagingPath), true)
    store.pluginPlatform.resolveSystemPluginInstallRequest({
      requestId: request.id,
      pluginId: request.pluginId,
      artifactSha256: request.artifactSha256,
      acknowledgeSystemAccess: false,
      decision: 'cancel'
    })
    await manager.destroy()

    const restarted = createManager()
    assert.deepEqual(await restarted.startup(), [])
    assert.equal(existsSync(stagingPath), false)
    assert.equal(store.pluginPlatform.getSystemPluginInstallRequest(request.id)?.stagedArtifactPath, null)
    assert.equal(store.pluginPlatform.listSystemPluginAudit(request.pluginId).some(
      (entry) => entry.action === 'install.staging-recovered' && entry.outcome === 'success'
    ), true)
    await restarted.destroy()
  })
})

test('SystemPluginManager safe-disables an installation with an armed crash marker', async () => {
  await withManagerFixture(async ({ source, store, createManager, activations }) => {
    const installer = createManager()
    const request = await installer.prepareInstallFromDirectory({
      sourceDirectory: source,
      reason: 'Crash recovery fixture.',
      requestedBy: 'user'
    })
    const installed = await installer.resolveInstallRequest({
      requestId: request.id,
      pluginId: request.pluginId,
      artifactSha256: request.artifactSha256,
      acknowledgeSystemAccess: true,
      decision: 'confirm',
      actor: 'user'
    })
    assert.ok(installed.installation && installed.packageRecord)
    const run = store.pluginPlatform.createSystemPluginRun({
      installationId: installed.installation.id,
      packageId: installed.packageRecord.id,
      component: 'main',
      pid: 123
    })
    store.pluginPlatform.createSystemPluginCrashMarker({
      installationId: installed.installation.id,
      packageId: installed.packageRecord.id,
      runId: run.id,
      phase: 'activation.main'
    })
    await installer.destroy()

    const restarted = createManager()
    const [summary] = await restarted.startup()
    assert.equal(activations.count, 0)
    assert.equal(summary.installation.status, 'safe-mode-disabled')
    assert.equal(summary.installation.enabled, false)
    assert.equal(summary.installation.safeModeDisabled, true)
    assert.match(JSON.stringify(summary.installation.lastError), /exited before/i)
    await restarted.destroy()
  })
})

async function installForRestart(
  manager: SystemPluginManager<Record<never, never>>,
  sourceDirectory: string
) {
  const request = await manager.prepareInstallFromDirectory({
    sourceDirectory,
    reason: 'Install manager hardening fixture.',
    requestedBy: 'user'
  })
  const resolution = await manager.resolveInstallRequest({
    requestId: request.id,
    pluginId: request.pluginId,
    artifactSha256: request.artifactSha256,
    acknowledgeSystemAccess: true,
    decision: 'confirm',
    actor: 'user'
  })
  return resolution
}

function failedService(
  options: Parameters<SystemPluginServiceFactory>[0]
): SystemPluginServiceController {
  let snapshot: SystemPluginServiceController['snapshot'] = {
    pluginId: options.package.manifest.id,
    version: options.package.manifest.version,
    revisionHash: options.package.revisionHash,
    mode: options.package.manifest.background!.mode,
    status: 'idle',
    pid: null,
    ready: false,
    restartCount: 0,
    startedAt: null,
    readyAt: null,
    lastHeartbeatAt: null,
    lastExit: null
  }
  const fail = () => {
    snapshot = { ...snapshot, status: 'failed' }
    return snapshot
  }
  return {
    get snapshot() {
      return snapshot
    },
    start: fail,
    startIfConfigured: fail,
    async stop() {
      snapshot = { ...snapshot, status: 'stopped' }
      return snapshot
    }
  }
}

async function withManagerFixture(run: (input: {
  root: string
  source: string
  store: KnowbookStore
  activations: { count: number }
    createManager: (options?: {
    osPersistenceAdapter?: FullTrustOsPersistenceAdapter
    osPersistenceCommand?: (pluginId: string) => { executable: string; args: string[] }
    inspectDetachedProcess?: SystemPluginDetachedProcessInspector
    createHost?: SystemPluginHostFactory<Record<never, never>>
    activateRenderer?: SystemPluginRendererActivator
    commitRenderer?: SystemPluginRendererCommitter
    deactivateRenderer?: SystemPluginRendererDeactivator
    getRendererProcessId?: () => number | null
    rendererActivationTimeoutMs?: number
    rendererDeactivationTimeoutMs?: number
    createServiceSupervisor?: SystemPluginServiceFactory
    createServiceRpcMethods?: CreateSystemPluginServiceRpcMethods
    createServiceRpcServer?: SystemPluginServiceRpcServerFactory
    adoptedServiceStopTimeoutMs?: number
    adoptedServiceForceKillTimeoutMs?: number
    preparePublishedPackage?: PreparePublishedSystemPluginPackage
    process?: NodeJS.Process
  }) => SystemPluginManager<Record<never, never>>
}) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'knowbook-system-manager-'))
  const source = join(root, 'source')
  const store = new KnowbookStore(join(root, 'knowbook.db'))
  const activations = { count: 0 }
  writePlugin(source)
  try {
    await run({
      root,
      source,
      store,
      activations,
      createManager: (options = {}) => new SystemPluginManager({
        repository: store.pluginPlatform,
        stagingRoot: join(root, 'staging'),
        artifactRoot: join(root, 'artifacts'),
        runtimeRoot: join(root, 'runtime'),
        dataRoot: join(root, 'data'),
        logRoot: join(root, 'logs'),
        backupRoot: join(root, 'backups'),
        backupDatabase: (destination) => store.backupDatabase(destination),
        services: {},
        createHost: () => fakeHost(activations),
        createServiceSupervisor: (serviceOptions) => fakeService(activations, serviceOptions),
        inspectDetachedProcess: async (pid) => pid === process.pid
          ? { pid, executable: process.execPath, startToken: 'fixture-process-start' }
          : null,
        ...options
      })
    })
  } finally {
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  }
}

function deferredSignal(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void
  const promise = new Promise<void>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function fakeHost(activations: { count: number }): SystemPluginHostController {
  let status: SystemPluginRuntimeStatus = 'idle'
  return {
    get status() {
      return status
    },
    async activate() {
      activations.count += 1
      status = 'active'
      return {
        entryPath: 'dist/main.cjs',
        format: 'cjs',
        health: { ok: true }
      }
    },
    async healthCheck() {
      return { ok: true }
    },
    async beforeQuit() {},
    async deactivate() {
      status = 'stopped'
    }
  }
}

function fakeService(
  activations: { count: number },
  options: Parameters<SystemPluginServiceFactory>[0]
): SystemPluginServiceController {
  let snapshot: SystemPluginServiceController['snapshot'] = {
    pluginId: options.package.manifest.id,
    version: options.package.manifest.version,
    revisionHash: options.package.revisionHash,
    mode: options.package.manifest.background!.mode,
    status: 'idle',
    pid: null,
    ready: false,
    restartCount: 0,
    startedAt: null,
    readyAt: null,
    lastHeartbeatAt: null,
    lastExit: null
  }
  return {
    get snapshot() {
      return snapshot
    },
    start() {
      activations.count += 1
      const readyAt = new Date().toISOString()
      snapshot = {
        ...snapshot,
        status: 'running',
        pid: snapshot.mode === 'detached' ? process.pid : null,
        ready: true,
        startedAt: readyAt,
        readyAt,
        lastHeartbeatAt: readyAt
      }
      return snapshot
    },
    startIfConfigured() {
      return options.package.manifest.background!.autoStart
        ? this.start()
        : snapshot
    },
    async stop() {
      snapshot = { ...snapshot, status: 'stopped', pid: null }
      return snapshot
    }
  }
}

test('safe startup retires old host runs without touching live PIDs or losing failure and revision diagnostics', async () => {
  await withManagerFixture(async ({ source, store, createManager }) => {
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()
    const logPath = 'C:\\diagnostics\\retained-main.log'
    const runs = (['main', 'renderer', 'main'] as const).map((component, index) => {
      const run = store.pluginPlatform.createSystemPluginRun({
        installationId: installed.installation!.id, packageId: installed.packageRecord!.id,
        component, pid: process.pid, logPath
      })
      return store.pluginPlatform.updateSystemPluginRun(run.id, index === 2
        ? { status: 'failed', error: { stage: 'activate', message: 'retained failure' } }
        : { status: 'ready' })
    })
    const manager = createManager({ createHost: () => { throw new Error('Safe mode must not load a plugin') } })
    await manager.startup({ safeMode: true })
    for (const [index, previous] of runs.entries()) {
      const current = store.pluginPlatform.getSystemPluginRun(previous.id)!
      assert.equal(current.status, index === 2 ? 'failed' : 'stopped')
      assert.equal(current.pid, null)
      assert.equal(current.packageId, previous.packageId)
      assert.equal(current.logPath, logPath)
      assert.equal(current.readyAt, previous.readyAt)
      assert.deepEqual(current.error, previous.error)
    }
    assert.doesNotThrow(() => process.kill(process.pid, 0))
    const detached = store.pluginPlatform.createSystemPluginRun({
      installationId: installed.installation!.id, packageId: installed.packageRecord!.id,
      component: 'detached', pid: process.pid
    })
    store.pluginPlatform.updateSystemPluginRun(detached.id, { status: 'ready' })
    assert.equal(store.pluginPlatform.retireSystemPluginHostRuns(installed.installation!.id), 0)
    assert.equal(store.pluginPlatform.getSystemPluginRun(detached.id)?.status, 'ready')
    assert.equal(store.pluginPlatform.getSystemPluginRun(detached.id)?.pid, process.pid)
    await manager.destroy()
  })
})

test('Main and Renderer keep distinct revision runs through atomic publication, reload and stop', async () => {
  await withManagerFixture(async ({ root, store, createManager }) => {
    const source = join(root, 'both-components')
    writeRendererPlugin(source, '1.0.0')
    const manifest = JSON.parse(readFileSync(join(source, 'plugin.json'), 'utf8'))
    manifest.entries.main = 'dist/main.cjs'
    writeFileSync(join(source, 'plugin.json'), JSON.stringify(manifest))
    writeFileSync(join(source, 'dist/main.cjs'), 'module.exports = { activate() {} }')
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()
    let rendererPid = 12345
    const manager = createManager({
      getRendererProcessId: () => rendererPid,
      activateRenderer: async () => undefined,
      commitRenderer: async (id, revision) => {
        const summary = manager.get(id)!
        assert.equal(summary.recentRuns.length, 2)
        assert.equal(summary.recentRuns.find((run) => run.component === 'main')?.status, 'ready')
        const renderer = summary.recentRuns.find((run) => run.component === 'renderer')!
        assert.equal(renderer.status, 'starting')
        assert.equal(renderer.readyAt, null)
        manager.rendererReady(id, revision)
        assert.equal(store.pluginPlatform.getSystemPluginRun(renderer.id)?.status, 'starting')
      },
      deactivateRenderer: async () => undefined
    })
    const [summary] = await manager.startup()
    const renderer = summary.recentRuns.find((run) => run.component === 'renderer')!
    assert.ok(summary.recentRuns.every((run) => run.status === 'ready' && run.packageId === installed.packageRecord!.id))
    assert.equal(renderer.pid, 12345)
    assert.equal(summary.recentRuns.find((run) => run.component === 'main')?.pid, process.pid)
    for (let index = 0; index < 30; index += 1) {
      const historical = store.pluginPlatform.createSystemPluginRun({
        installationId: installed.installation!.id, packageId: installed.packageRecord!.id, component: 'service'
      })
      store.pluginPlatform.updateSystemPluginRun(historical.id, { status: 'stopped' })
    }
    assert.ok(manager.get(summary.pluginId)!.recentRuns.some((run) => run.id === renderer.id))
    assert.ok(manager.get(summary.pluginId)!.recentRuns.some((run) => run.component === 'main' && run.status === 'ready'))
    manager.rendererUnavailable(new Error('crashed token=private-renderer-token'))
    assert.equal(store.pluginPlatform.getSystemPluginRun(renderer.id)?.status, 'failed')
    assert.deepEqual(getSystemPluginFailureStages(store.pluginPlatform.getSystemPluginRun(renderer.id)?.error), ['renderer-disconnected'])
    assert.equal(manager.get(summary.pluginId)?.recentRuns.find((run) => run.component === 'main')?.status, 'ready')
    assert.doesNotMatch(JSON.stringify(manager.get(summary.pluginId)), /private-renderer-token/)
    manager.rendererReady(summary.pluginId, 'sha256:old-revision')
    assert.equal(store.pluginPlatform.getSystemPluginRun(renderer.id)?.status, 'failed')
    manager.rendererUnavailable()
    rendererPid = 54321
    manager.rendererReady(summary.pluginId, `sha256:${summary.currentPackage!.contentHash}`)
    assert.equal(store.pluginPlatform.getSystemPluginRun(renderer.id)?.pid, rendererPid)
    assert.equal(store.pluginPlatform.getSystemPluginRun(renderer.id)?.status, 'ready')
    await manager.disable(summary.pluginId)
    assert.ok(manager.get(summary.pluginId)!.recentRuns.every((run) => run.status === 'stopped'))
    manager.rendererReady(summary.pluginId, `sha256:${summary.currentPackage!.contentHash}`)
    assert.equal(store.pluginPlatform.getSystemPluginRun(renderer.id)?.status, 'stopped')
    await manager.destroy()
  })
})

for (const stage of ['load', 'context', 'activate', 'health-check', 'migrate'] as const) {
test(`real Main ${stage} exception persists its stage with bounded redacted diagnostics`, async () => {
  await withManagerFixture(async ({ root, source, store, createManager }) => {
    const createHost: SystemPluginHostFactory<Record<never, never>> = (options) => new SystemPluginHost({
      ...options, ...(stage === 'context' ? { services: undefined, createServices: () => { throw new Error('boom token=private-stage-token') } } : {})
    })
    const installer = createManager({ createHost })
    if (stage === 'migrate') {
      await installForRestart(installer, source)
      await installer.destroy()
      const first = createManager({ createHost })
      await first.startup()
      await first.destroy()
      writePlugin(source, '2.0.0')
    }
    const failure = "throw new Error('boom token=private-stage-token ' + 'x'.repeat(20000))"
    const code = stage === 'load' ? failure
      : `module.exports = { activate() { ${stage === 'activate' ? failure : ''} }, ${stage === 'health-check' ? 'healthCheck' : 'migrate'}() { ${failure} } }`
    writeFileSync(join(source, 'dist/main.cjs'), code)
    const installing = stage === 'migrate' ? createManager({ createHost }) : installer
    const installed = await installForRestart(installing, source)
    await installing.destroy()
    const manager = createManager({ createHost })
    await manager.startup()
    const failed = store.pluginPlatform.getSystemPluginPackage(installed.packageRecord!.id)!
    assert.equal(failed.status, 'failed')
    assert.deepEqual(getSystemPluginFailureStages(failed.error), [stage])
    assert.match(JSON.stringify(failed.error), /boom/)
    assert.doesNotMatch(JSON.stringify(failed.error), /private-stage-token/)
    assert.ok(JSON.stringify(failed.error).length < 22_000)
    if (stage !== 'context') {
      assert.match((failed.error as { stack: string }).stack, /dist[\\/]main\.cjs/)
    }
    const run = store.pluginPlatform.listSystemPluginRuns(installed.installation!.id)
      .find((candidate) => candidate.packageId === failed.id && candidate.component === 'main')!
    assert.deepEqual(getSystemPluginFailureStages(run.error), [stage])
    assert.ok(store.pluginPlatform.listSystemPluginAudit(installed.request.pluginId).some((audit) => (
      audit.action === 'activation.failed' && getSystemPluginFailureStages(audit.details).includes(stage)
    )))
    await manager.destroy()
  })
})
}

for (const action of ['disable', 'quit'] as const) {
test(`combined Main and Renderer ${action} preserves ordinary cleanup stages`, async () => {
  await withManagerFixture(async ({ root, createManager }) => {
    const source = join(root, 'cleanup-stages')
    writeRendererPlugin(source, '1.0.0')
    const manifest = JSON.parse(readFileSync(join(source, 'plugin.json'), 'utf8'))
    manifest.entries.main = 'dist/main.cjs'
    writeFileSync(join(source, 'plugin.json'), JSON.stringify(manifest))
    writeFileSync(join(source, 'dist/main.cjs'), `module.exports = {
      activate(context) { context.registerDisposable(() => { throw new Error('dispose token=private-cleanup-token') }) },
      beforeQuit() { throw new Error('beforeQuit failed') },
      deactivate() { throw new Error('deactivate password=private-password') }
    }`)
    const installer = createManager()
    const installed = await installForRestart(installer, source)
    await installer.destroy()
    const manager = createManager({
      createHost: (options) => new SystemPluginHost(options),
      activateRenderer: async () => undefined, commitRenderer: async () => undefined, deactivateRenderer: async () => undefined
    })
    await manager.startup()
    await assert.rejects(action === 'disable' ? manager.disable(installed.request.pluginId) : manager.destroy(), /failed/)
    const summary = manager.get(installed.request.pluginId)!
    assert.deepEqual(getSystemPluginFailureStages(summary.installation.lastError).sort(),
      action === 'quit' ? ['before-quit', 'deactivate', 'dispose'] : ['deactivate', 'dispose'])
    assert.equal(summary.recentRuns.find((run) => run.component === 'renderer')?.status, 'stopped')
    const main = summary.recentRuns.find((run) => run.component === 'main')!
    assert.equal(main.status, 'failed')
    assert.deepEqual(getSystemPluginFailureStages(main.error).sort(), ['deactivate', 'dispose'])
    assert.doesNotMatch(JSON.stringify(summary), /private-cleanup-token|private-password/)
    if (action === 'disable') await manager.destroy()
  })
})
}

function writePlugin(
  root: string,
  version = '1.0.0',
  backgroundMode: 'app-lifetime' | 'detached' = 'app-lifetime',
  pluginId = 'system.manager.fixture',
  autoStart = true
): void {
  mkdirSync(join(root, 'dist'), { recursive: true })
  writeFileSync(join(root, 'plugin.json'), JSON.stringify({
    schemaVersion: 3,
    trust: 'full',
    id: pluginId,
    name: 'Manager fixture',
    version,
    publisher: 'KnowBook tests',
    entries: { main: 'dist/main.cjs', service: 'dist/service.cjs' },
    background: { mode: backgroundMode, autoStart },
    fullAccess: true,
    riskDeclarations: ['filesystem', 'node', 'database', 'os-persistence']
  }, null, 2))
  writeFileSync(join(root, 'dist', 'main.cjs'), `module.exports = { activate() { return ${JSON.stringify(version)} } }\n`)
  writeFileSync(join(root, 'dist', 'service.cjs'), `module.exports = { activate() { return ${JSON.stringify(version)} } }\n`)
}

function writeRendererPlugin(root: string, version: string): void {
  mkdirSync(join(root, 'dist'), { recursive: true })
  writeFileSync(join(root, 'plugin.json'), JSON.stringify({
    schemaVersion: 3,
    trust: 'full',
    id: 'system.renderer.fixture',
    name: 'Renderer manager fixture',
    version,
    publisher: 'KnowBook tests',
    entries: { renderer: 'dist/renderer.cjs' },
    fullAccess: true,
    riskDeclarations: ['renderer']
  }, null, 2))
  writeFileSync(
    join(root, 'dist', 'renderer.cjs'),
    `module.exports = () => ${JSON.stringify(`renderer:${version}`)}\n`
  )
}

class FakeManagerLoginItems implements FullTrustElectronLoginItemApplication {
  readonly calls: FullTrustElectronLoginItemSettings[] = []
  private current: FullTrustElectronLoginItemSettings | null = null

  setLoginItemSettings(settings: FullTrustElectronLoginItemSettings): void {
    this.calls.push({
      ...settings,
      ...(settings.args ? { args: [...settings.args] } : {})
    })
    this.current = settings.openAtLogin ? settings : null
  }

  getLoginItemSettings(
    _options?: FullTrustElectronLoginItemQuery
  ): FullTrustElectronLoginItemState {
    const current = this.current
    return {
      openAtLogin: current !== null,
      executableWillLaunchAtLogin: current !== null,
      launchItems: current
        ? [{
            name: current.name ?? '',
            path: (current.path ?? '').replace(/^"(.*)"$/, '$1'),
            args: [...(current.args ?? [])],
            scope: 'user',
            enabled: current.enabled !== false
          }]
        : []
    }
  }
}
