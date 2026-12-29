import { randomUUID } from 'node:crypto'
import type { PluginPlatformScope, PluginRevisionPackage } from '@shared/plugin-platform'
import type { ResolveSharedPluginInput, SharedPluginPreview } from '@shared/plugin-sharing'
import type { PluginRevisionValidationResult, PluginRevisionValidator } from '../assistant/plugin-authoring-service'
import type { KnowbookStore } from '../database/store'
import type { PluginActivationCoordinator } from './activation-coordinator'
import type { PluginCapabilityBroker } from './capability-broker'
import { buildPluginRevisionPackage } from './revision-package'
import type { PluginRevisionStore } from './revision-store'
import { createSharedPluginPackage, readSharedPluginPackage } from './shared-plugin-package'

interface TransferDependencies {
  store: KnowbookStore
  scope: Extract<PluginPlatformScope, { kind: 'workspace' }>
  revisions: PluginRevisionStore
  broker: PluginCapabilityBroker
  validator: PluginRevisionValidator
  coordinator: PluginActivationCoordinator
}

interface PendingImport {
  requestId: string
  revision: PluginRevisionPackage
  validation: PluginRevisionValidationResult
  expiresAt: number
  timeout: NodeJS.Timeout
}

const PREVIEW_LIFETIME = 10 * 60_000

/** One ephemeral review at a time. No path or code comes back from the confirmation UI. */
export class SharedPluginTransfer {
  private pending?: PendingImport
  private generation = 0

  constructor(private readonly deps: TransferDependencies) {}

  clear(): void {
    this.generation++
    if (this.pending) clearTimeout(this.pending.timeout)
    this.pending = undefined
  }

  export(pluginId: string) {
    const { store, scope, revisions } = this.deps
    const definition = store.pluginPlatform.getDefinition(pluginId)
    const installation = store.pluginPlatform.getInstallationForScope(pluginId, scope)
    if (definition?.source !== 'dynamic' || !installation?.currentRevisionId || installation.quarantined) {
      throw new Error('仅支持导出当前工作区已成功激活且未被隔离的动态 v2 插件。')
    }
    const revision = revisions.load(installation.currentRevisionId)
    if (revision.manifest.id !== definition.id) throw new Error('插件版本与当前安装不匹配。')
    return {
      fileName: `knowbook-${revision.manifest.id}.kbplugin.json`,
      content: createSharedPluginPackage(revision),
      revisionId: revision.revisionId
    }
  }

  async prepare(content: string, isZh = true): Promise<SharedPluginPreview> {
    this.clear()
    const generation = this.generation
    const { revision: source, warnings } = readSharedPluginPackage(content)
    // Untrusted shares never supply an installation identity, even when the
    // original ID does not yet exist in this workspace.
    const suffix = isZh ? ' · 副本' : ' · Copy'
    const baseName = source.manifest.name.replace(/ · (?:副本|Copy)$/, '')
    const name = baseName.slice(0, 200 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix
    const revision = buildPluginRevisionPackage({
      ...source, manifest: { ...source.manifest, id: `shared.${randomUUID()}`, name }
    }).package
    this.checkPermissions(revision)
    const validation = await this.deps.validator.validate(revision)
    if (validation.status === 'failed') {
      throw new Error(`分享包无法在隔离运行时编译。 ${JSON.stringify(validation.diagnostics).slice(0, 500)}`)
    }
    if (generation !== this.generation) throw new Error('分享包预览已失效，请重新选择。')
    if (validation.status === 'warning') warnings.push(JSON.stringify(validation.diagnostics).slice(0, 500))
    const requestId = randomUUID()
    const timeout = setTimeout(() => this.clear(), PREVIEW_LIFETIME)
    timeout.unref()
    this.pending = { requestId, revision, validation, expiresAt: Date.now() + PREVIEW_LIFETIME, timeout }
    return {
      requestId,
      originalPluginId: source.manifest.id,
      originalRevisionId: source.revisionId,
      revisionId: revision.revisionId,
      manifest: structuredClone(revision.manifest),
      sizeBytes: revision.sizeBytes,
      assetPaths: Object.keys(revision.assets),
      workerSource: revision.workerSource,
      views: structuredClone(revision.views),
      warnings
    }
  }

  async resolve(input: ResolveSharedPluginInput): Promise<string | null> {
    const pending = this.pending
    if (!pending || input?.requestId !== pending.requestId || input.revisionId !== pending.revision.revisionId ||
      Date.now() >= pending.expiresAt || (input.decision !== 'confirm' && input.decision !== 'cancel')) {
      throw new Error('分享包预览已过期或与确认的版本不匹配，请重新预览。')
    }
    this.clear()
    if (input.decision === 'cancel') return null

    const { store, scope, revisions, broker, coordinator } = this.deps
    const repository = store.pluginPlatform
    const { revision, validation } = pending
    const { id: pluginId, name, permissions } = revision.manifest
    if (repository.getDefinition(pluginId)) throw new Error('本地副本 ID 已被占用，请重新预览。')
    this.checkPermissions(revision)
    const published = revisions.publish(revision)
    if (published.revisionId !== input.revisionId) throw new Error('发布版本与已确认的插件内容不一致。')

    const installationId = randomUUID()
    const grantSetId = randomUUID()
    try {
      store.runInTransaction(() => {
        repository.createDefinition({ id: pluginId, name, source: 'dynamic', persistenceScope: 'workspace' })
        repository.createRevision({
          package: published, staticCheckStatus: validation.status, staticCheckDiagnostics: validation.diagnostics
        })
        repository.ensureInstallation({ id: installationId, pluginId, scope })
        repository.createGrantSet({
          id: grantSetId, pluginId, revisionId: published.revisionId, installationId, scope,
          grants: permissions.map(({ capability, version }) => ({ capability, version })),
          createdAt: new Date().toISOString()
        })
      })
      await coordinator.activate({ pluginId, revisionId: published.revisionId, installationId, scope, grantSetId })
      return pluginId
    } catch (error) {
      broker.revokeGrantSet(grantSetId)
      repository.revokeGrantSet(grantSetId)
      // Do not undo concurrent edits, successful replacements or another installation.
      const installation = repository.getInstallation(installationId)
      if (installation && !installation.currentRevisionId && repository.listRevisions(pluginId).length === 1) {
        repository.deleteDefinition(pluginId)
      }
      if (!repository.getRevision(published.revisionId)) revisions.remove(published.revisionId)
      throw error
    }
  }

  private checkPermissions(revision: PluginRevisionPackage): void {
    const catalog = this.deps.broker.listCapabilities()
    for (const permission of revision.manifest.permissions) {
      if (!catalog.some(entry => entry.id === permission.capability && entry.version === permission.version &&
        entry.scopes.includes('workspace'))) {
        throw new Error(`当前工作区不支持权限 ${permission.capability}@${permission.version}。`)
      }
    }
  }
}
