import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { PluginRecipeSettings, UpdatePluginV2RecipeInput } from '@shared/contracts'
import type { PluginPlatformScope } from '@shared/plugin-platform'
import type { PluginRevisionValidator } from '../assistant/plugin-authoring-service'
import { buildPluginRecipe, readEditableRecipe } from '../assistant/plugin-recipes'
import type { PluginActivationCoordinator } from './activation-coordinator'
import type { PluginCapabilityBroker } from './capability-broker'
import type { SqlitePluginPlatformRepository } from './repository'
import { buildPluginRevisionPackage } from './revision-package'
import type { PluginRevisionStore } from './revision-store'
import { clonePluginRuntimeJson } from './runtime-json'
import { getPluginPlatformScopeKey } from './scope'

type RecipeDependencies = PluginRevisionValidator & {
  repository: SqlitePluginPlatformRepository
  revisions: PluginRevisionStore
  scope: Extract<PluginPlatformScope, { kind: 'workspace' }>
  coordinator: PluginActivationCoordinator
  broker: PluginCapabilityBroker
  assertUsable: () => void
}

export function editableSettings(revisions: PluginRevisionStore, revisionId: string): PluginRecipeSettings | null {
  try {
    // The template reader verifies the complete worker, manifest, assets and normalized views.
    return readEditableRecipe(revisions.load(revisionId)) as PluginRecipeSettings | null
  } catch {
    // A missing revision must not hide diagnostics and rollback controls.
    return null
  }
}

/** Only host-built template settings can be saved here. All access comes from the active grant. */
export async function updateRecipe(input: UpdatePluginV2RecipeInput, deps: RecipeDependencies): Promise<void> {
  const { repository, revisions, scope, coordinator, broker } = deps
  const { pluginId, fromRevisionId } = input
  const definition = repository.getDefinition(pluginId)
  const installation = repository.getInstallationForScope(pluginId, scope)
  if (!installation?.enabled || !installation.activeRunId || installation.quarantined ||
      definition?.source !== 'dynamic' || definition.id !== pluginId) {
    throw new Error('只能配置当前正在运行的动态插件。')
  }
  if (!fromRevisionId || installation.currentRevisionId !== fromRevisionId) {
    throw new Error('插件已更新，请刷新配置后重试。')
  }
  const grant = installation.currentGrantSetId && repository.getGrantSet(installation.currentGrantSetId)
  if (!grant || grant.pluginId !== pluginId || grant.revisionId !== fromRevisionId ||
      (grant.installationId && grant.installationId !== installation.id) ||
      getPluginPlatformScopeKey(grant.scope) !== getPluginPlatformScopeKey(scope)) {
    throw new Error('当前授权已失效，请重新启用插件。')
  }
  const previous = revisions.load(fromRevisionId)
  const original = readEditableRecipe(previous)
  const changes = clonePluginRuntimeJson(input.settings, 'Plugin recipe settings')
  if (!original || !changes || typeof changes !== 'object' || Array.isArray(changes) ||
      changes.kind !== original.kind || 'pluginId' in changes || 'previousRevisionId' in changes) {
    throw new Error('只可修改当前模板的配置，不能切换插件或覆盖自定义代码。')
  }
  const built = buildPluginRecipe({ ...changes, pluginId, previousRevisionId: fromRevisionId }, previous)
  const candidate = buildPluginRevisionPackage(built).package
  const grants = candidate.manifest.permissions.map(({ capability, version }) => {
    const match = grant.grants.find(entry => entry.capability === capability && entry.version === version)
    if (!match) throw new Error('修改配置不能新增权限。')
    return match
  })
  const beforeCommit = () => {
    deps.assertUsable()
    if (!isDeepStrictEqual(installation, repository.getInstallationForScope(pluginId, scope)) ||
        !isDeepStrictEqual(grant, repository.getGrantSet(grant.id)) ||
        (grant.expiresAt && Date.parse(grant.expiresAt) <= Date.now())) {
      throw new Error('插件版本、运行状态或授权已变化，请刷新后重试。')
    }
  }
  const validation = await deps.validate(candidate)
  if (validation.status === 'failed') throw new Error('配置未通过插件校验，当前版本保持不变。')
  beforeCommit()
  const published = revisions.publish(built)
  repository.createRevision({
    package: published, previousRevisionId: fromRevisionId, preservePending: true,
    staticCheckStatus: validation.status, staticCheckDiagnostics: validation.diagnostics
  })
  const grantSetId = randomUUID()
  const activation = { pluginId, scope, installationId: installation.id, revisionId: published.revisionId }
  repository.createGrantSet({
    ...activation, id: grantSetId, grants, createdAt: new Date().toISOString(), expiresAt: grant.expiresAt
  })
  try {
    await coordinator.activate({ ...activation, grantSetId, beforeCommit })
  } catch (error) {
    repository.revokeGrantSet(grantSetId)
    broker.revokeGrantSet(grantSetId)
    throw error
  }
}
