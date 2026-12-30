import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { PluginGrantSet, PluginPlatformScope, PluginRevisionPackage } from '@shared/plugin-platform'
import type {
  PreviewSharedPluginUpgradeInput, ResolveSharedPluginInput, SharedPluginContent, SharedPluginPreview,
  SharedPluginTarget, SharedPluginUpgradePreview
} from '@shared/plugin-sharing'
import type { PluginRevisionValidationResult, PluginRevisionValidator } from '../assistant/plugin-authoring-service'
import type { KnowbookStore } from '../database/store'
import type { PluginActivationCoordinator } from './activation-coordinator'
import type { PluginCapabilityBroker } from './capability-broker'
import { buildPluginRevisionPackage } from './revision-package'
import type { PluginRevisionStore } from './revision-store'
import { checkSharedRevision, createSharedPluginPackage, readSharedPluginPackage } from './shared-plugin-package'
import { signSharedRevision } from './share-identity'
import { mergeSharedPlugin, shareOrigin } from './shared-plugin-merge'
import { readEditableRecipe } from '../assistant/plugin-recipes'
import type { PluginShareOrigin } from './repository'
import { getPluginPlatformScopeKey } from './scope'

interface TransferDependencies {
  keyRoot: string
  assess: (revision: PluginRevisionPackage) => Promise<PluginRevisionValidationResult>
  store: KnowbookStore
  scope: Extract<PluginPlatformScope, { kind: 'workspace' }>
  revisions: PluginRevisionStore
  broker: PluginCapabilityBroker
  validator: PluginRevisionValidator
  coordinator: PluginActivationCoordinator
}

interface PendingImport {
  origin: PluginShareOrigin
  targets: SharedPluginTarget[]
  upgrade?: PendingUpgrade
  attempt: number
  requestId: string
  revision: PluginRevisionPackage
  validation: PluginRevisionValidationResult
  expiresAt: number
  timeout: NodeJS.Timeout
}

interface PendingUpgrade {
  associationId?: string
  addedPermissions: string[]
  target: SharedPluginTarget
  installationId: string
  grant: PluginGrantSet
  revision: PluginRevisionPackage
  validation: PluginRevisionValidationResult
  beforeCommit: () => void
}

function contentPreview(revision: PluginRevisionPackage, warnings: string[]): SharedPluginContent {
  return {
    revisionId: revision.revisionId,
    manifest: structuredClone(revision.manifest),
    sizeBytes: revision.sizeBytes,
    assetPaths: Object.keys(revision.assets),
    workerSource: revision.workerSource,
    views: structuredClone(revision.views),
    warnings
  }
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
      content: createSharedPluginPackage(revision, signSharedRevision(this.deps.keyRoot, definition, revision.revisionId)),
      revisionId: revision.revisionId
    }
  }

  async prepare(content: string, isZh = true): Promise<SharedPluginPreview> {
    this.clear()
    const generation = this.generation
    const { revision: source, warnings, sourceKey } = readSharedPluginPackage(content)
    // Untrusted shares never supply an installation identity, even when the
    // original ID does not yet exist in this workspace.
    const suffix = isZh ? ' · 副本' : ' · Copy'
    const baseName = source.manifest.name.replace(/ · (?:副本|Copy)$/, '')
    const limit = readEditableRecipe(source) ? 80 : 200
    const name = baseName.slice(0, limit - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix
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
    const origin = shareOrigin(sourceKey ?? null, source, revision)
    const { store, scope } = this.deps
    const repo = store.pluginPlatform
    const eligible = (items: { pluginId: string; baseRevisionId: string | null }[], manual: boolean) => {
      const result: SharedPluginTarget[] = []
      for (const item of items) {
        // An identical signed reissue can establish continuity for an unsigned copy.
        if (item.baseRevisionId === source.revisionId && !(manual && sourceKey)) continue
        const installation = repo.getInstallationForScope(item.pluginId, scope)
        if (!installation?.enabled || !installation.activeRunId || !installation.currentRevisionId ||
            installation.quarantined) continue
        const local = repo.getRevision(installation.currentRevisionId)
        if (local) result.push({
          ...item, fromRevisionId: local.id, name: local.manifest.name, ...(manual && { manual: true as const })
        })
      }
      return result
    }
    const targets = sourceKey ? eligible(repo.listSharedCopies(sourceKey, origin.sourcePluginId), false) : []
    const manualTargets = eligible(repo.listUnverifiedSharedCopies(origin.sourcePluginId), true)
    const requestId = randomUUID()
    const timeout = setTimeout(() => this.clear(), PREVIEW_LIFETIME)
    timeout.unref()
    this.pending = {
      requestId, revision, validation, origin, targets: [...targets, ...manualTargets],
      attempt: 0, expiresAt: Date.now() + PREVIEW_LIFETIME, timeout
    }
    return {
      requestId,
      originalPluginId: source.manifest.id,
      originalRevisionId: source.revisionId,
      ...(sourceKey && { sourceKey, upgrades: structuredClone(targets) }),
      ...(manualTargets.length > 0 && { manualUpgrades: structuredClone(manualTargets) }),
      ...contentPreview(revision, warnings)
    }
  }

  async previewUpgrade(input: PreviewSharedPluginUpgradeInput): Promise<SharedPluginUpgradePreview> {
    const pending = this.pending
    const target = pending?.targets.find(t => t.pluginId === input?.pluginId && t.fromRevisionId === input.fromRevisionId)
    if (!pending || !target || !!target.manual !== (input.manual === true) ||
        input.requestId !== pending.requestId || Date.now() >= pending.expiresAt) {
      throw new Error('升级目标与分享包不匹配，请重新预览。')
    }
    const attempt = ++pending.attempt
    pending.upgrade = undefined
    const { store, scope, revisions } = this.deps
    const repo = store.pluginPlatform
    const { pluginId, fromRevisionId } = target
    const base = repo.getShareOrigin(pluginId)
    const installation = repo.getInstallationForScope(pluginId, scope)
    const definition = repo.getDefinition(pluginId)
    const grant = installation?.currentGrantSetId && repo.getGrantSet(installation.currentGrantSetId)
    const originMatches = base
      ? base.sourceRevisionId === target.baseRevisionId && base.sourcePluginId === pending.origin.sourcePluginId &&
        (target.manual ? base.sourceKey === null : !!base.sourceKey && base.sourceKey === pending.origin.sourceKey)
      : target.manual && target.baseRevisionId === null
    if (!pluginId.startsWith('shared.') || definition?.source !== 'dynamic' || definition.createdSessionId ||
        !originMatches || !installation?.enabled || !installation.activeRunId ||
        installation.quarantined || installation.currentRevisionId !== fromRevisionId ||
        !grant || grant.pluginId !== pluginId || grant.revisionId !== fromRevisionId ||
        (grant.installationId && grant.installationId !== installation.id) ||
        getPluginPlatformScopeKey(grant.scope) !== getPluginPlatformScopeKey(scope)) {
      throw new Error('副本或授权已变化，请重新预览。')
    }
    if (definition.pendingRevisionId || installation.pendingRevisionId) {
      throw new Error('此副本有尚未应用的草稿，请先处理草稿或另存独立副本。')
    }
    const beforeCommit = () => {
      if (!isDeepStrictEqual(installation, repo.getInstallationForScope(pluginId, scope)) ||
          !isDeepStrictEqual(definition, repo.getDefinition(pluginId)) ||
          !isDeepStrictEqual(base, repo.getShareOrigin(pluginId)) ||
          !isDeepStrictEqual(grant, repo.getGrantSet(grant.id)) ||
          (grant.expiresAt && Date.parse(grant.expiresAt) <= Date.now())) {
        throw new Error('副本、来源或授权已变化，请重新预览。')
      }
    }
    const { report, revision } = mergeSharedPlugin(base, revisions.load(fromRevisionId), pending.revision, input.choices)
    if (!revision) return report
    this.checkPermissions(revision)
    // The merged combination has never been vetted as a package.
    const warnings = checkSharedRevision(revision)
    const validation = await this.deps.assess(revision)
    if (this.pending !== pending || attempt !== pending.attempt || Date.now() >= pending.expiresAt) {
      throw new Error('合并预览已失效，请重试。')
    }
    beforeCommit()
    if (validation.status === 'failed') throw new Error('合并后的插件未通过校验，请调整冲突选择或另存独立副本。')
    const trial = Array.isArray(validation.diagnostics) ? validation.diagnostics[0] : null
    if (trial && typeof trial === 'object' && !Array.isArray(trial) && trial.code === 'acceptance-partial') {
      warnings.push('隔离试运行仅覆盖部分动作，请核对未测试的行为。')
    }
    if (validation.status === 'warning') warnings.push(JSON.stringify(validation.diagnostics).slice(0, 500))
    const permission = (item: { capability: string; version: number }) => item.capability + '@' + item.version
    const previous = grant.grants.map(permission)
    const next = revision.manifest.permissions.map(permission)
    report.addedPermissions = next.filter(item => !previous.includes(item))
    report.removedPermissions = previous.filter(item => !next.includes(item))
    report.candidate = contentPreview(revision, warnings)
    if (target.manual) report.associationId = randomUUID()
    pending.upgrade = {
      associationId: report.associationId,
      target, installationId: installation.id, grant, revision, validation, beforeCommit,
      addedPermissions: [...report.addedPermissions]
    }
    return report
  }

  async resolve(input: ResolveSharedPluginInput): Promise<string | null> {
    const pending = this.pending
    const update = input?.upgrade ? pending?.upgrade : undefined
    if (!pending || input?.requestId !== pending.requestId ||
      (input.upgrade ? !update || input.upgrade.pluginId !== update.target.pluginId ||
        input.upgrade.fromRevisionId !== update.target.fromRevisionId || input.revisionId !== update.revision.revisionId
        : input.revisionId !== pending.revision.revisionId) ||
      Date.now() >= pending.expiresAt || (input.decision !== 'confirm' && input.decision !== 'cancel')) {
      throw new Error('分享包预览已过期或与确认的版本不匹配，请重新预览。')
    }
    if (update && input.decision === 'confirm' && update.associationId !== input.upgrade?.associationId) {
      throw new Error('请重新核对并确认关联此副本与分享包。')
    }
    if (update && input.decision === 'confirm' &&
        !isDeepStrictEqual(update.addedPermissions, input.upgrade?.addedPermissions ?? [])) {
      throw new Error('请先核对并同意本次升级新增的全部权限。')
    }
    this.clear()
    if (input.decision === 'cancel') return null
    if (update) return this.installUpgrade(update, pending.origin)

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
      await coordinator.activate({
        pluginId, revisionId: published.revisionId, installationId, scope, grantSetId, shareOrigin: pending.origin
      })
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

  private async installUpgrade(update: PendingUpgrade, origin: PluginShareOrigin): Promise<string> {
    const { store, scope, revisions, broker, coordinator } = this.deps
    const repo = store.pluginPlatform
    const { revision, installationId, grant, validation, beforeCommit } = update
    const { pluginId, fromRevisionId } = update.target
    beforeCommit()
    this.checkPermissions(revision)
    const published = revisions.publish(revision)
    if (published.revisionId !== revision.revisionId) throw new Error('合并版本与预览不一致。')
    const grantSetId = randomUUID()
    const activation = { pluginId, revisionId: published.revisionId, installationId, scope }
    store.runInTransaction(() => {
      repo.createRevision({
        package: published, previousRevisionId: fromRevisionId, preservePending: true,
        staticCheckStatus: validation.status, staticCheckDiagnostics: validation.diagnostics
      })
      repo.createGrantSet({
        ...activation, id: grantSetId, createdAt: new Date().toISOString(), expiresAt: grant.expiresAt,
        grants: revision.manifest.permissions.map(({ capability, version }) =>
          grant.grants.find(item => item.capability === capability && item.version === version) ?? { capability, version })
      })
    })
    try {
      await coordinator.activate({ ...activation, grantSetId, beforeCommit, shareOrigin: origin })
      return pluginId
    } catch (error) {
      broker.revokeGrantSet(grantSetId)
      repo.revokeGrantSet(grantSetId)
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
