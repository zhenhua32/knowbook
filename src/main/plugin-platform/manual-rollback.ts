import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type {
  PluginV2RollbackPreview,
  PreparePluginV2RollbackInput,
  ResolvePluginV2RollbackInput
} from '@shared/contracts'
import type { PluginPlatformScope } from '@shared/plugin-platform'
import type { PluginActivationCoordinator } from './activation-coordinator'
import type { PluginCapabilityBroker } from './capability-broker'
import type { SqlitePluginPlatformRepository } from './repository'
import type { PluginRevisionStore } from './revision-store'

const REVIEW_LIFETIME_MS = 10 * 60 * 1000

/** A single short-lived review, bound to the installation, both revisions and the actual grants. */
export class ManualPluginRollback {
  private pending: { requestId: string; expiresAt: number; state: ReturnType<ManualPluginRollback['inspect']> } | null = null
  private closed = false

  constructor(
    private readonly repository: SqlitePluginPlatformRepository,
    private readonly revisions: PluginRevisionStore,
    private readonly scope: Extract<PluginPlatformScope, { kind: 'workspace' }>,
    private readonly broker: PluginCapabilityBroker,
    private readonly coordinator: PluginActivationCoordinator
  ) {}

  destroy(): void {
    this.closed = true
    this.pending = null
  }

  prepare(input: PreparePluginV2RollbackInput): PluginV2RollbackPreview {
    this.pending = null
    const state = this.inspect(input)
    const requestId = randomUUID()
    this.pending = { requestId, state, expiresAt: Date.now() + REVIEW_LIFETIME_MS }
    return { requestId, ...structuredClone(state.preview) }
  }

  async resolve(input: ResolvePluginV2RollbackInput): Promise<void> {
    const pending = this.pending
    if (!pending || pending.requestId !== input?.requestId) throw new Error('回滚确认已失效，请重新选择版本。')
    this.pending = null
    const { state } = pending
    const { pluginId, fromRevisionId, targetRevisionId } = state.preview
    if (input.decision === 'cancel') return
    if (input.decision !== 'confirm' || input.pluginId !== pluginId || input.fromRevisionId !== fromRevisionId ||
        input.targetRevisionId !== targetRevisionId || pending.expiresAt <= Date.now()) {
      throw new Error('回滚确认已过期或版本不匹配，请重新核对。')
    }
    const rollbackGuard = () => {
      if (!isDeepStrictEqual(state, this.inspect(state.preview))) {
        throw new Error('插件运行状态或权限已变化，请重新核对。')
      }
    }
    rollbackGuard()
    const grantSetId = randomUUID()
    const activation = { installationId: state.installationId, pluginId, revisionId: targetRevisionId, scope: this.scope }
    this.repository.createGrantSet({
      ...activation, id: grantSetId, grants: state.grants, createdAt: new Date().toISOString()
    })
    try {
      await this.coordinator.activate({ ...activation, grantSetId, beforeCommit: rollbackGuard })
    } catch (error) {
      this.repository.revokeGrantSet(grantSetId)
      this.broker.revokeGrantSet(grantSetId)
      throw error
    }
  }

  private inspect({ pluginId, fromRevisionId, targetRevisionId }: PreparePluginV2RollbackInput) {
    const definition = this.repository.getDefinition(pluginId)
    const installation = this.repository.getInstallationForScope(pluginId, this.scope)
    if (this.closed || definition?.source !== 'dynamic' || definition.id !== pluginId ||
        !installation?.enabled || installation.quarantined) {
      throw new Error('只能回滚已启用且未被隔离的动态插件。')
    }
    if (!fromRevisionId || installation.currentRevisionId !== fromRevisionId || targetRevisionId === fromRevisionId) {
      throw new Error('当前版本已变化或与目标版本相同，请重新选择。')
    }
    const from = this.repository.getRevision(fromRevisionId)
    const target = this.repository.getRevision(targetRevisionId)
    if (from?.pluginId !== pluginId || target?.pluginId !== pluginId || target.staticCheckStatus === 'failed' ||
        !this.repository.listActivatedRevisionIds(installation.id).has(targetRevisionId)) {
      throw new Error('只能回滚到本次安装曾成功运行的版本。')
    }
    const { manifest } = this.revisions.load(targetRevisionId)
    if (!isDeepStrictEqual(manifest, target.manifest)) throw new Error('回滚版本与已保存的清单不一致。')
    const catalog = this.broker.listCapabilities()
    const grants = manifest.permissions.map(({ capability, version }) => {
      if (!catalog.some(entry => entry.id === capability && entry.version === version && entry.scopes.includes('workspace'))) {
        throw new Error(`当前工作区不支持权限 ${capability}@${version}。`)
      }
      return { capability, version }
    })
    const existing = installation.currentGrantSetId ? this.repository.getGrantSet(installation.currentGrantSetId) : null
    const current = existing && (!existing.expiresAt || Date.parse(existing.expiresAt) > Date.now()) ? existing.grants : []
    const key = ({ capability, version }: { capability: string; version: number }) => `${capability}@${version}`
    // A newly unrestricted grant deserves the same review as an entirely new capability.
    const retained = new Set(current.filter(grant => grant.constraints === undefined).map(key))
    const next = grants.map(key)
    return {
      installationId: installation.id,
      runId: installation.activeRunId,
      grantSetId: installation.currentGrantSetId,
      updatedAt: installation.updatedAt,
      grants,
      preview: {
        pluginId, fromRevisionId, targetRevisionId,
        fromName: from.manifest.name, fromVersion: from.manifest.version,
        targetName: manifest.name, targetVersion: manifest.version,
        added: next.filter(id => !retained.has(id)),
        removed: current.map(key).filter(id => !next.includes(id)),
        retained: next.filter(id => retained.has(id)),
        stateSchemaChanged: (from.stateSchemaVersion ?? 1) !== (target.stateSchemaVersion ?? 1)
      }
    }
  }
}
