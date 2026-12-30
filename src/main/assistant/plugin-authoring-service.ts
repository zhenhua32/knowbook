import { createHash, randomUUID } from 'node:crypto'
import { buildPluginRecipe, decodeRecipeViews, readEditableRecipe } from './plugin-recipes'
import { buildPluginRevisionPackage, normalizePluginV2Manifest } from '../plugin-platform/revision-package'
import type {
  AssistantApprovalId,
  AssistantPluginTarget,
  AssistantPermissionReview,
  AssistantEvent,
  AssistantSessionId,
  AssistantToolCallId,
  AssistantTurnId
} from '@shared/assistant-session'
import {
  assistantApprovalId
} from '@shared/assistant-session'
import type {
  PluginJsonValue,
  PluginPlatformScope,
  PluginRevisionPackage,
  PluginRevisionPackageInput
} from '@shared/plugin-platform'
import type { SqliteAssistantSessionRepository } from './session-repository'
import {
  PluginActivationCoordinator,
  PluginCapabilityBroker,
  PluginRevisionStore,
  type PluginCapabilityCatalogEntry,
  type PluginDefinitionRecord,
  type PluginLogRecord,
  type PluginRevisionRecord,
  type PluginRunRecord,
  type PluginStaticCheckStatus,
  type SqlitePluginPlatformRepository
} from '../plugin-platform'
import { getPluginPlatformScopeKey } from '../plugin-platform/scope'
import { isDeepStrictEqual } from 'node:util'
import { clonePluginRuntimeJson } from '../plugin-platform/runtime-json'

const DEFAULT_APPROVAL_LIFETIME_MS = 10 * 60 * 1000
const MAX_APPROVAL_LIFETIME_MS = 60 * 60 * 1000

export interface PluginRevisionValidationResult {
  status: PluginStaticCheckStatus
  diagnostics: PluginJsonValue
}

export interface PluginRevisionValidator {
  /** Must inspect/compile only. It must not activate or execute plugin logic. */
  validate: (revision: PluginRevisionPackage) => PluginRevisionValidationResult | Promise<PluginRevisionValidationResult>
}

export interface PluginAuthoringContext {
  sessionId: AssistantSessionId
  turnId: AssistantTurnId
}

export interface PluginApprovalContext extends PluginAuthoringContext {
  toolCallId: AssistantToolCallId
}

export interface DefinePluginRevisionInput extends PluginRevisionPackageInput {
  previousRevisionId?: string | null
}

export interface PluginRevisionDiff {
  previousRevisionId: string | null
  workerChanged: boolean
  viewsChanged: boolean
  permissionsAdded: string[]
  permissionsRemoved: string[]
  standardModulesAdded: string[]
  standardModulesRemoved: string[]
  assetsAdded: string[]
  assetsRemoved: string[]
  assetsChanged: string[]
}

export interface DefinePluginRevisionResult {
  revision: PluginRevisionRecord
  diff: PluginRevisionDiff
  lastGoodRevisionId?: string
  lastGoodRunning?: boolean
}

export interface RequestPluginActivationInput {
  pluginId: string
  revisionId: string
  scope: PluginPlatformScope
  summary: string
  approvalLifetimeMs?: number
  runId?: string
  operation?: 'activate' | 'rollback' | 'install-workspace'
  fromRevisionId?: string
}

export interface PluginActivationApprovalRequest {
  status: 'awaiting-approval'
  requiresConfirmation: boolean
  operation: 'activate' | 'rollback' | 'install-workspace'
  approvalId: AssistantApprovalId
  runId: string
  revisionId: string
  expiresAt: string
  risk: 'low' | 'medium' | 'high'
}

export interface PluginListItem {
  definition: PluginDefinitionRecord
  revisionCount: number
  activeRun: PluginRunRecord | null
}

export interface PluginInspection {
  definition: PluginDefinitionRecord
  revisions: PluginRevisionRecord[]
  runs: PluginRunRecord[]
}

export interface PluginDiagnostics {
  pluginId: string
  runs: PluginRunRecord[]
  logs: PluginLogRecord[]
}

export interface StopPluginInput {
  pluginId: string
  scope: PluginPlatformScope
}

export interface RollbackPluginInput {
  pluginId: string
  targetRevisionId: string
  scope: PluginPlatformScope
  summary: string
  approvalLifetimeMs?: number
  runId?: string
}

export interface InstallPluginWorkspaceInput {
  pluginId: string
  revisionId: string
  scope: Extract<PluginPlatformScope, { kind: 'workspace' }>
  summary: string
  approvalLifetimeMs?: number
  runId?: string
}

export type PluginApprovalDecision = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'

export type ResolvePluginApprovalResult =
  | { status: 'rejected' | 'cancelled' | 'unavailable'; approvalId: AssistantApprovalId }
  | {
      status: 'succeeded'
      approvalId: AssistantApprovalId
      grantSetId: string
      runId: string
      revisionId: string
      epoch: number
    }
  | {
      status: 'failed'
      approvalId: AssistantApprovalId
      grantSetId: string
      runId: string
      revisionId: string
      error: PluginJsonValue
    }

/** Built-in assistant tools for the immutable define/approve/activate loop. */
export class AssistantPluginAuthoringService {
  private readonly now: () => Date
  private readonly assessRevision?: (revision: PluginRevisionPackage, recipe: boolean) => Promise<PluginRevisionValidationResult>

  constructor(
    private readonly sessions: SqliteAssistantSessionRepository,
    private readonly plugins: SqlitePluginPlatformRepository,
    private readonly revisions: PluginRevisionStore,
    private readonly broker: PluginCapabilityBroker,
    private readonly coordinator: PluginActivationCoordinator,
    private readonly validator: PluginRevisionValidator,
    options: { now?: () => Date; assessRevision?: AssistantPluginAuthoringService['assessRevision'] } = {}
  ) {
    this.now = options.now ?? (() => new Date())
    this.assessRevision = options.assessRevision
  }

  inspectCapabilities(): PluginCapabilityCatalogEntry[] {
    return this.broker.listCapabilities()
  }

  listPlugins(context: PluginAuthoringContext): PluginListItem[] {
    const session = this.requireActiveTurn(context)
    return this.plugins.listDefinitions()
      .map((storedDefinition) => {
        const definition = storedDefinition.persistenceScope === 'session-preview'
          ? this.plugins.promoteDefinitionToWorkspace(storedDefinition.id)
          : storedDefinition
        const sessionInstallation = this.plugins.getInstallationForScope(definition.id, {
          kind: 'session', workspaceId: session.workspaceId, sessionId: context.sessionId
        })
        const workspaceInstallation = this.plugins.getInstallationForScope(definition.id, {
          kind: 'workspace', workspaceId: session.workspaceId
        })
        const activeRunId = sessionInstallation?.activeRunId ?? workspaceInstallation?.activeRunId ?? null
        const revisions = this.plugins.listRevisions(definition.id)
        return {
          definition: withInstalledName(definition, revisions, workspaceInstallation?.currentRevisionId),
          revisionCount: revisions.length,
          activeRun: activeRunId ? this.plugins.getRun(activeRunId) : null
        }
      })
  }

  inspectPlugin(context: PluginAuthoringContext, pluginId: string): PluginInspection {
    const session = this.requireActiveTurn(context)
    const definition = this.requireVisibleDefinition(context.sessionId, pluginId)
    const installation = this.plugins.getInstallationForScope(definition.id, {
      kind: 'workspace', workspaceId: session.workspaceId
    })
    const revisions = this.plugins.listRevisions(definition.id)
    return {
      definition: withInstalledName(definition, revisions, installation?.currentRevisionId),
      revisions,
      runs: this.plugins.listPluginRuns(definition.id)
    }
  }

  inspectRevision(
    context: PluginAuthoringContext,
    pluginId: string,
    revisionId: string
  ): PluginRevisionRecord {
    const inspection = this.inspectPlugin(context, pluginId)
    const revision = inspection.revisions.find((candidate) => candidate.id === revisionId)
    if (!revision) {
      throw new Error(`Plugin revision "${revisionId}" does not belong to "${inspection.definition.id}".`)
    }
    return revision
  }

  previewRevision(
    context: PluginAuthoringContext,
    pluginId: string,
    revisionId: string,
    sourceOffset = 0
  ): PluginJsonValue {
    const revision = this.inspectRevision(context, pluginId, revisionId)
    const currentPackage = this.revisions.load(revision.id)
    const previousPackage = revision.previousRevisionId
      ? this.revisions.load(revision.previousRevisionId)
      : null
    return buildRevisionPreview(previousPackage, currentPackage, revision, sourceOffset)
  }

  readDiagnostics(
    context: PluginAuthoringContext,
    pluginId: string,
    limit = 100
  ): PluginDiagnostics {
    this.requireActiveTurn(context)
    const definition = this.requireVisibleDefinition(context.sessionId, pluginId)
    return {
      pluginId: definition.id,
      runs: this.plugins.listPluginRuns(definition.id, limit),
      logs: this.plugins.listPluginLogs(definition.id, limit)
    }
  }

  async stopPlugin(
    context: PluginAuthoringContext,
    input: StopPluginInput
  ): Promise<PluginRunRecord> {
    this.requireActiveTurn(context)
    this.assertCustomizationWrite(context.sessionId, input.pluginId)
    const definition = this.requireVisibleDefinition(context.sessionId, input.pluginId)
    this.assertScopeAccess(context.sessionId, definition, input.scope)
    const installation = this.plugins.getInstallationForScope(definition.id, input.scope)
    const activeRun = installation?.activeRunId ? this.plugins.getRun(installation.activeRunId) : null
    if (!activeRun) {
      throw new Error(`Plugin "${definition.id}" has no active run in the requested scope.`)
    }
    const stopped = await this.coordinator.stop(definition.id, input.scope)
    if (!stopped) {
      throw new Error(`Plugin "${definition.id}" stopped before the request could be committed.`)
    }
    this.plugins.revokeGrantSet(stopped.grantSetId)
    this.broker.revokeGrantSet(stopped.grantSetId)
    if (input.scope.kind === 'workspace' && installation) {
      this.plugins.setInstallationEnabled(installation.id, false)
    }
    this.sessions.append(context.sessionId, {
      type: 'plugin.run.stopped',
      payload: {
        pluginId: stopped.pluginId,
        revisionId: stopped.revisionId,
        runId: stopped.id
      }
    })
    return stopped
  }

  requestRollback(
    context: PluginApprovalContext,
    input: RollbackPluginInput
  ): PluginActivationApprovalRequest {
    this.requireActiveTurn(context)
    this.assertCustomizationWrite(context.sessionId, input.pluginId)
    const definition = this.requireVisibleDefinition(context.sessionId, input.pluginId)
    this.assertScopeAccess(context.sessionId, definition, input.scope)
    const installation = this.plugins.getInstallationForScope(definition.id, input.scope)
    const fromRevisionId = installation?.currentRevisionId ?? null
    if (!fromRevisionId) {
      throw new Error(`Plugin "${definition.id}" has no successful revision to roll back from.`)
    }
    if (fromRevisionId === input.targetRevisionId) {
      throw new Error('Plugin rollback target is already the current revision.')
    }
    if (!this.plugins.wasRevisionActivated(definition.id, input.targetRevisionId)) {
      throw new Error('Plugin rollback target must be a retained revision that activated successfully.')
    }
    return this.requestActivation(context, {
      pluginId: definition.id,
      revisionId: input.targetRevisionId,
      scope: input.scope,
      summary: input.summary,
      approvalLifetimeMs: input.approvalLifetimeMs,
      runId: input.runId,
      operation: 'rollback',
      fromRevisionId
    })
  }

  requestWorkspaceInstallation(
    context: PluginApprovalContext,
    input: InstallPluginWorkspaceInput
  ): PluginActivationApprovalRequest {
    this.requireActiveTurn(context)
    this.assertCustomizationWrite(context.sessionId, input.pluginId)
    const definition = this.requireVisibleDefinition(context.sessionId, input.pluginId)
    return this.requestActivation(context, {
      pluginId: definition.id,
      revisionId: input.revisionId,
      scope: input.scope,
      summary: input.summary,
      approvalLifetimeMs: input.approvalLifetimeMs,
      runId: input.runId,
      operation: 'install-workspace'
    })
  }

  /** Only expose the host-known enum, never user text or code, in the system prompt. */
  boundRecipeKind(target: AssistantPluginTarget): string | null {
    try {
      const pkg = this.revisions.load(target.baseRevisionId)
      if (pkg.manifest.id !== target.pluginId) return null
      const kind = readEditableRecipe(pkg)?.kind
      return typeof kind === 'string' ? kind : null
    } catch {
      return null
    }
  }

  async defineRecipe(context: PluginAuthoringContext, input: Record<string, PluginJsonValue>) {
    this.requireActiveTurn(context)
    this.assertCustomizationWrite(context.sessionId, input.pluginId)
    let previous: PluginRevisionPackage | undefined
    if (input.pluginId !== undefined) {
      if (typeof input.pluginId !== 'string') throw new Error('Expected pluginId.')
      const definition = this.requireVisibleDefinition(context.sessionId, input.pluginId)
      const id = definition.currentRevisionId ?? definition.pendingRevisionId
      if (!id || input.previousRevisionId !== id || definition.source !== 'dynamic') {
        throw new Error('Inspect the current dynamic plugin and supply its exact previousRevisionId.')
      }
      previous = this.revisions.load(id)
    }
    const recipe = buildPluginRecipe(input, previous)
    // Compare the entire generated package before bumping its patch version.
    // The template builder has already verified ownership, base and editable code.
    if (previous) {
      const manifest = normalizePluginV2Manifest(recipe.manifest)
      const sameVersion = buildPluginRevisionPackage({
        ...recipe, manifest: { ...manifest, version: previous.manifest.version }
      }).package
      const revision = this.plugins.getRevision(previous.revisionId)
      if (revision && revision.staticCheckStatus !== 'failed' && previous.revisionId === sameVersion.revisionId) {
        const numbers = recipeNumbers(previous.views)
        return {
          unchanged: true, revision, pluginId: revision.pluginId, revisionId: revision.id,
          diff: diffRevisionPackages(previous, previous), recipeNumbers: { before: numbers, after: numbers }
        }
      }
    }
    const result = await this.defineRevision(context, {
      ...recipe, previousRevisionId: previous?.revisionId ?? null
    }, true)
    return {
      ...result, pluginId: result.revision.pluginId, revisionId: result.revision.id,
      recipeNumbers: {
        before: previous ? recipeNumbers(previous.views) : null,
        after: recipeNumbers(recipe.views)
      }
    }
  }

  async defineRevision(
    context: PluginAuthoringContext,
    input: DefinePluginRevisionInput,
    recipe = false
  ): Promise<DefinePluginRevisionResult> {
    this.requireActiveTurn(context)
    const manifest = normalizePluginV2Manifest(input.manifest)
    const bound = this.assertCustomizationWrite(context.sessionId, manifest.id)
    if (bound && input.previousRevisionId !== undefined && input.previousRevisionId !== bound.baseRevisionId) {
      throw new Error('定制的基准版本不匹配，请从当前生效版本继续修改。')
    }
    let definition = this.plugins.getDefinition(manifest.id)
    if (definition && definition.source !== 'dynamic') {
      throw new Error(`Assistant cannot replace ${definition.source} plugin "${definition.id}".`)
    }
    const pending = definition?.pendingRevisionId ? this.plugins.getRevision(definition.pendingRevisionId) : null
    const workspaceId = this.sessions.getSession(context.sessionId)!.workspaceId
    const workspaceInstallation = () => this.plugins.getInstallationForScope(manifest.id, { kind: 'workspace', workspaceId })
    const previousRevisionId = bound?.baseRevisionId ?? (input.previousRevisionId === undefined
      ? (pending?.staticCheckStatus === 'failed' ? workspaceInstallation()?.currentRevisionId ?? pending.id : pending?.id)
        ?? definition?.currentRevisionId ?? null
      : input.previousRevisionId)
    if (previousRevisionId && this.plugins.getRevision(previousRevisionId)?.pluginId !== manifest.id) {
      throw new Error('Previous revision does not belong to this plugin.')
    }
    const previousPackage = previousRevisionId ? this.revisions.load(previousRevisionId) : null
    const views = input.views === undefined ? previousPackage?.views : input.views
    // The AI tool edits JS and JSON. Never silently strip imported binary assets or
    // omitted layouts and never copy another plugin's files into a new revision.
    const revisionPackage = this.revisions.publish({
      ...input,
      ...(input.assets === undefined && previousPackage ? { assets: previousPackage.assets } : {}),
      views: decodeRecipeViews(views) ?? views
    })
    if (!definition) {
      definition = this.plugins.createDefinition({
        id: revisionPackage.manifest.id,
        name: revisionPackage.manifest.name,
        source: 'dynamic',
        persistenceScope: 'workspace',
        createdSessionId: context.sessionId
      })
    } else if (definition.persistenceScope === 'session-preview') {
      definition = this.plugins.promoteDefinitionToWorkspace(definition.id)
    }

    const validation = this.assessRevision
      ? await this.assessRevision(revisionPackage, recipe)
      : await this.validator.validate(revisionPackage)
    if (bound) this.assertCustomizationWrite(context.sessionId, manifest.id)
    const revision = this.plugins.createRevision({
      package: revisionPackage,
      refreshDraftValidation: true,
      previousRevisionId,
      staticCheckStatus: validation.status,
      staticCheckDiagnostics: validation.diagnostics,
      generatedBySessionId: context.sessionId
    })

    const installation = workspaceInstallation()
    const firstDraft = validation.status === 'failed' && !installation?.currentRevisionId
    if (firstDraft && !installation) {
      this.plugins.ensureInstallation({
        id: randomUUID(), pluginId: definition.id, scope: { kind: 'workspace', workspaceId }, enabled: false
      })
    }
    this.sessions.append(context.sessionId, {
      type: 'plugin.revision.defined',
      payload: {
        ...(bound && !installation?.currentRevisionId ? { replacesDraft: true } : {}),
        turnId: context.turnId,
        pluginId: definition.id,
        revisionId: revision.id,
        previousRevisionId: revision.previousRevisionId
      }
    })
    const recovery = validation.status === 'failed' && installation?.currentRevisionId ? {
      lastGoodRevisionId: installation.currentRevisionId,
      lastGoodRunning: Boolean(installation.activeRunId)
    } : {}
    this.sessions.append(context.sessionId, {
      type: 'plugin.validation.completed',
      payload: {
        ...(firstDraft ? { firstDraft: true } : {}),
        ...recovery,
        turnId: context.turnId,
        pluginId: definition.id,
        revisionId: revision.id,
        status: validation.status,
        diagnostics: validation.diagnostics
      }
    })
    return {
      ...recovery,
      // An already activated revision keeps its historical checks. Always
      // report this attempt's result to the model and the fast activation path.
      revision: { ...revision, staticCheckStatus: validation.status, staticCheckDiagnostics: validation.diagnostics },
      diff: diffRevisionPackages(previousPackage, revisionPackage)
    }
  }

  requestActivation(
    context: PluginApprovalContext,
    input: RequestPluginActivationInput
  ): PluginActivationApprovalRequest {
    this.requireActiveTurn(context)
    const operation = input.operation ?? 'activate'
    const expectedTool = operation === 'rollback'
      ? 'plugins.rollback'
      : operation === 'install-workspace'
        ? 'plugins.install_workspace'
        : 'plugins.activate_revision'
    const events = listAllEvents(this.sessions, context.sessionId)
    // Only user requests consumed by this turn can opt it into manual review.
    // A queued request must never change the approval policy of an earlier turn.
    const previewInbox = new Set(events.flatMap(event =>
      event.type === 'inbox.message' && event.payload.previewBeforeActivation ? [event.payload.messageId] : []))
    const previewRequired = events.some(event =>
      (event.type === 'user.message' && event.payload.turnId === context.turnId && event.payload.previewBeforeActivation)
      || (event.type === 'inbox.message.consumed' && event.payload.turnId === context.turnId
          && previewInbox.has(event.payload.messageId)))
    const toolCall = events.find((event) => (
      event.type === 'tool.call'
      && event.payload.toolCallId === context.toolCallId
      && event.payload.turnId === context.turnId
    ))
    if (!toolCall || toolCall.type !== 'tool.call' || toolCall.payload.tool !== expectedTool) {
      throw new Error(`Plugin approval requires the exact persisted ${expectedTool} tool call.`)
    }
    assertNoRejectedEquivalentApproval(events, toolCall)
    const toolArguments = toolCall.payload.arguments
    const persistedRevisionId = operation === 'rollback'
      && toolArguments
      && typeof toolArguments === 'object'
      && !Array.isArray(toolArguments)
      ? toolArguments.targetRevisionId
      : toolArguments && typeof toolArguments === 'object' && !Array.isArray(toolArguments)
        ? toolArguments.revisionId
        : undefined
    if (
      !toolArguments
      || typeof toolArguments !== 'object'
      || Array.isArray(toolArguments)
      || toolArguments.pluginId !== input.pluginId
      || persistedRevisionId !== input.revisionId
      || toolArguments.summary !== input.summary
      || !isSameScope(toolArguments.scope, input.scope)
    ) {
      throw new Error('Plugin activation request does not match its persisted tool arguments.')
    }
    let definition = this.plugins.getDefinition(input.pluginId)
    const revision = this.plugins.getRevision(input.revisionId)
    if (!definition || !revision || revision.pluginId !== definition.id) {
      throw new Error('Plugin activation target does not exist.')
    }
    this.assertCustomizationActivation(context.sessionId, revision, operation)
    if (input.scope.kind === 'workspace' && definition.persistenceScope === 'session-preview') {
      definition = this.plugins.promoteDefinitionToWorkspace(definition.id)
    }
    if (operation === 'install-workspace') {
      if (input.scope.kind !== 'workspace') {
        throw new Error('Workspace installation requires workspace scope.')
      }
    } else {
      this.assertScopeAccess(context.sessionId, definition, input.scope)
    }
    if (operation === 'rollback') {
      if (
        !input.fromRevisionId
        || this.plugins.getInstallationForScope(definition.id, input.scope)?.currentRevisionId !== input.fromRevisionId
        || revision.id === input.fromRevisionId
      ) {
        throw new Error('Plugin rollback source no longer matches the current successful revision.')
      }
      if (!this.plugins.wasRevisionActivated(definition.id, revision.id)) {
        throw new Error('Plugin rollback target must be a retained revision that activated successfully.')
      }
    }
    if (revision.staticCheckStatus === 'failed' || failedInTurn(events, context.turnId, revision.id)) {
      throw new Error('Plugin revision failed validation and cannot request activation.')
    }
    const availableCapabilities = new Set(
      this.broker.listCapabilities().map((capability) => `${capability.id}@${capability.version}`)
    )
    const missingCapability = revision.manifest.permissions.find((permission) => (
      !availableCapabilities.has(`${permission.capability}@${permission.version}`)
    ))
    if (missingCapability) {
      throw new Error(
        `Plugin capability "${missingCapability.capability}@${missingCapability.version}" is unavailable.`
      )
    }
    const lifetime = normalizeApprovalLifetime(input.approvalLifetimeMs)
    const expiresAt = new Date(this.now().getTime() + lifetime).toISOString()
    const approvalId = assistantApprovalId(randomUUID())
    const runId = input.runId ?? randomUUID()
    const permissionReview = this.reviewPermissions(revision, input.scope)
    const risk = classifyPermissionRisk(permissionReview.sensitiveAdded)
    const permissions = JSON.parse(JSON.stringify(revision.manifest.permissions)) as PluginJsonValue
    const revisionPreview = buildRevisionPreview(
      revision.previousRevisionId ? this.revisions.load(revision.previousRevisionId) : null,
      this.revisions.load(revision.id),
      revision
    )
    this.sessions.append(context.sessionId, {
      type: 'plugin.run.requested',
      payload: {
        turnId: context.turnId,
        toolCallId: context.toolCallId,
        pluginId: definition.id,
        revisionId: revision.id,
        runId,
        operation,
        ...(operation === 'rollback' ? { fromRevisionId: input.fromRevisionId as string } : {})
      }
    })
    this.sessions.append(context.sessionId, {
      type: 'approval.requested',
      payload: {
        turnId: context.turnId,
        toolCallId: context.toolCallId,
        approvalId,
        pluginId: definition.id,
        revisionId: revision.id,
        scope: input.scope,
        permissions,
        permissionReview,
        ...(previewRequired ? { previewBeforeActivation: true } : {}),
        summary: normalizeSummary(input.summary),
        risk,
        expiresAt,
        revisionPreview
      }
    })
    return {
      status: 'awaiting-approval',
      requiresConfirmation: previewRequired || permissionReview.sensitiveAdded.length > 0,
      operation,
      approvalId,
      runId,
      revisionId: revision.id,
      expiresAt,
      risk
    }
  }

  private reviewPermissions(revision: PluginRevisionRecord, scope: PluginPlatformScope): AssistantPermissionReview {
    const installation = this.plugins.getInstallationForScope(revision.pluginId, scope)
    const grant = installation?.currentGrantSetId ? this.plugins.getGrantSet(installation.currentGrantSetId) : null
    // Revoked, expired and constrained grants never authorize a new unrestricted capability.
    const valid = grant && installation && grant.pluginId === revision.pluginId && grant.revisionId === installation.currentRevisionId
      && (!grant.installationId || grant.installationId === installation.id)
      && getPluginPlatformScopeKey(grant.scope) === getPluginPlatformScopeKey(scope)
      && (!grant.expiresAt || Date.parse(grant.expiresAt) > this.now().getTime())
    const existing = new Set(valid
      ? grant.grants.filter(p => p.constraints === undefined).map(p => `${p.capability}@${p.version}`)
      : [])
    const requested = new Set(revision.manifest.permissions.map(p => `${p.capability}@${p.version}`))
    const added = difference(requested, existing)
    return {
      currentRevisionId: installation?.currentRevisionId ?? null,
      enabled: installation?.enabled ?? false,
      added,
      sensitiveAdded: added.filter(id => id !== 'documents.statistics@1' && id !== 'ui.notify@1'),
      retained: [...requested].filter(id => existing.has(id)).sort(),
      removed: difference(existing, requested)
    }
  }

  async resolveActivationApproval(
    sessionId: AssistantSessionId,
    approvalId: AssistantApprovalId,
    decision: PluginApprovalDecision
  ): Promise<ResolvePluginApprovalResult> {
    const events = listAllEvents(this.sessions, sessionId)
    const request = findApprovalRequest(events, approvalId)
    if (!request) {
      throw new Error(`Plugin approval "${approvalId}" does not exist.`)
    }
    if (events.some((event) => (
      event.type === 'approval.resolved' && event.payload.approvalId === approvalId
    ))) {
      throw new Error(`Plugin approval "${approvalId}" was already resolved.`)
    }
    const runRequest = [...events].reverse().find((event) => (
      event.type === 'plugin.run.requested'
      && event.payload.toolCallId === request.payload.toolCallId
      && event.payload.revisionId === request.payload.revisionId
    ))
    if (!runRequest || runRequest.type !== 'plugin.run.requested') {
      throw new Error('Plugin approval is missing its exact run request.')
    }

    const { permissionReview, scope } = request.payload
    const revision = decision === 'allowed-once' ? this.plugins.getRevision(request.payload.revisionId) : null
    if (decision !== 'allowed-once' || Date.parse(request.payload.expiresAt) <= this.now().getTime()
      || !revision || revision.pluginId !== request.payload.pluginId
      || revision.staticCheckStatus === 'failed' || failedInTurn(events, request.payload.turnId, revision.id)
      || (permissionReview && !isDeepStrictEqual(permissionReview, this.reviewPermissions(revision, scope)))) {
      const finalDecision = decision === 'allowed-once' ? 'unavailable' : decision
      this.sessions.append(sessionId, {
        type: 'approval.resolved',
        payload: { approvalId, decision: finalDecision }
      })
      return { status: finalDecision, approvalId }
    }

    const requestedPermissions = JSON.stringify(request.payload.permissions)
    if (requestedPermissions !== JSON.stringify(revision.manifest.permissions)) {
      throw new Error('Approved permission snapshot no longer matches the immutable revision.')
    }

    const operation = runRequest.payload.operation ?? 'activate'
    this.assertCustomizationActivation(sessionId, revision, operation)
    if (request.payload.scope.kind === 'workspace') {
      this.plugins.promoteDefinitionToWorkspace(revision.pluginId)
    }
    const installation = this.plugins.ensureInstallation({
      id: randomUUID(),
      pluginId: revision.pluginId,
      scope: request.payload.scope
    })
    const grantSetId = randomUUID()
    this.plugins.createGrantSet({
      id: grantSetId,
      pluginId: revision.pluginId,
      revisionId: revision.id,
      installationId: installation.id,
      scope: request.payload.scope,
      grants: revision.manifest.permissions.map((permission) => ({
        capability: permission.capability,
        version: permission.version
      })),
      createdAt: this.now().toISOString()
    })
    try {
      this.sessions.append(sessionId, {
        type: 'approval.resolved',
        payload: { approvalId, decision: 'allowed-once', grantSetId }
      })
    } catch (error) {
      this.plugins.revokeGrantSet(grantSetId)
      throw error
    }

    this.sessions.append(sessionId, {
      type: 'plugin.run.started',
      payload: {
        pluginId: revision.pluginId,
        revisionId: revision.id,
        runId: runRequest.payload.runId
      }
    })
    const rollbackFromRevisionId = operation === 'rollback'
      ? runRequest.payload.fromRevisionId
      : undefined
    if (operation === 'rollback' && !rollbackFromRevisionId) {
      this.plugins.revokeGrantSet(grantSetId)
      this.broker.revokeGrantSet(grantSetId)
      throw new Error('Plugin rollback run is missing its source revision identity.')
    }
    let receipt: Awaited<ReturnType<PluginActivationCoordinator['activate']>>
    try {
      receipt = await this.coordinator.activate({
        pluginId: revision.pluginId,
        revisionId: revision.id,
        grantSetId,
        installationId: installation.id,
        scope: request.payload.scope,
        runId: runRequest.payload.runId
      })
    } catch (error) {
      this.plugins.revokeGrantSet(grantSetId)
      this.broker.revokeGrantSet(grantSetId)
      const serialized = serializeError(error)
      this.sessions.append(sessionId, {
        type: 'plugin.run.failed',
        payload: {
          pluginId: revision.pluginId,
          revisionId: revision.id,
          runId: runRequest.payload.runId,
          error: serialized
        }
      })
      return {
        status: 'failed',
        approvalId,
        grantSetId,
        runId: runRequest.payload.runId,
        revisionId: revision.id,
        error: serialized
      }
    }

    if (request.payload.scope.kind === 'workspace' && !installation.enabled) {
      this.plugins.setInstallationEnabled(installation.id, true)
    }
    // A workspace run replaces every historical session-preview run for this
    // plugin. Cleanup is deliberately best-effort and happens only after the
    // workspace activation committed, so a stale preview can never turn a
    // successful activation into a reported failure.
    const stoppedPreviews: PluginRunRecord[] = []
    if (request.payload.scope.kind === 'workspace') {
      const workspaceId = request.payload.scope.workspaceId
      const previewScopes = this.plugins.listPluginRuns(revision.pluginId)
        .filter((run) => (
          run.status === 'active'
          && run.scope.kind === 'session'
          && run.scope.workspaceId === workspaceId
        ))
        .map((run) => run.scope)
      for (const scope of previewScopes) {
        const stopped = await this.coordinator.stop(revision.pluginId, scope).catch(() => null)
        if (!stopped) continue
        this.plugins.revokeGrantSet(stopped.grantSetId)
        this.broker.revokeGrantSet(stopped.grantSetId)
        stoppedPreviews.push(stopped)
      }
    }

    // The kernel commit is authoritative. Audit projection failures after this point
    // must never revoke a successfully activated run or its grant.
    try {
      for (const stoppedPreview of stoppedPreviews) {
        this.sessions.append(sessionId, {
          type: 'plugin.run.stopped',
          payload: {
            pluginId: stoppedPreview.pluginId,
            revisionId: stoppedPreview.revisionId,
            runId: stoppedPreview.id
          }
        })
      }
      this.sessions.append(sessionId, {
        type: 'plugin.run.succeeded',
        payload: {
          pluginId: revision.pluginId,
          revisionId: revision.id,
          runId: runRequest.payload.runId,
          epoch: receipt.owner.epoch
        }
      })
      if (operation === 'rollback') {
        this.sessions.append(sessionId, {
          type: 'plugin.rollback.completed',
          payload: {
            pluginId: revision.pluginId,
            fromRevisionId: rollbackFromRevisionId as string,
            toRevisionId: revision.id,
            runId: runRequest.payload.runId
          }
        })
      }
    } catch {
      // A later session read can reconcile this committed kernel run.
    }
    return {
      status: 'succeeded',
      approvalId,
      grantSetId,
      runId: runRequest.payload.runId,
      revisionId: revision.id,
      epoch: receipt.owner.epoch
    }
  }

  validateCustomizationTarget(workspaceId: string, target: AssistantPluginTarget): AssistantPluginTarget {
    if (!target || typeof target.pluginId !== 'string' || typeof target.baseRevisionId !== 'string') {
      throw new Error('请选择要定制的插件和基准版本。')
    }
    const { pluginId, baseRevisionId } = target
    const definition = this.plugins.getDefinition(pluginId)
    const installation = this.plugins.getInstallationForScope(pluginId, { kind: 'workspace', workspaceId })
    if (!installation || definition?.source !== 'dynamic' || definition.id !== pluginId ||
        (installation.currentRevisionId ?? definition.pendingRevisionId) !== baseRevisionId) {
      throw new Error('定制目标已变更，请在插件中心选择最新版本并新建对话。')
    }
    return { pluginId, baseRevisionId }
  }

  private assertCustomizationWrite(sessionId: AssistantSessionId, pluginId: unknown) {
    const session = this.sessions.getSession(sessionId)
    const target = session?.pluginTarget
    if (!target || !session) return
    if (target.pluginId !== pluginId) throw new Error('本次定制只能修改已选插件，不能新建或操作其他插件。')
    return this.validateCustomizationTarget(session.workspaceId, target)
  }

  private assertCustomizationActivation(sessionId: AssistantSessionId, revision: PluginRevisionRecord, operation: string) {
    const session = this.sessions.getSession(sessionId)
    const target = session?.pluginTarget
    if (!target || !session) return
    if (target.pluginId !== revision.pluginId) throw new Error('本次定制只能启用已选插件的版本。')
    const successor = revision.previousRevisionId === target.baseRevisionId && revision.generatedBySessionId === sessionId
    if (operation !== 'rollback' && revision.id !== target.baseRevisionId && !successor) {
      throw new Error('只能启用当前基准版本或本次定制基于它生成的版本。')
    }
    // For a never-activated installation the saved draft itself is the only
    // pointer. Defining its direct successor replaces that pointer immediately.
    const installation = this.plugins.getInstallationForScope(target.pluginId, { kind: 'workspace', workspaceId: session.workspaceId })
    this.validateCustomizationTarget(session.workspaceId, successor && !installation?.currentRevisionId
      ? { pluginId: target.pluginId, baseRevisionId: revision.id } : target)
  }

  private requireActiveTurn(context: PluginAuthoringContext) {
    const session = this.sessions.getSession(context.sessionId)
    if (!session || session.status !== 'active' || session.activeTurnId !== context.turnId) {
      throw new Error('Plugin authoring tool requires the matching active assistant turn.')
    }
    return session
  }

  private requireVisibleDefinition(
    _sessionId: AssistantSessionId,
    pluginId: string
  ): PluginDefinitionRecord {
    const definition = this.plugins.getDefinition(pluginId)
    if (!definition) throw new Error(`Plugin definition "${pluginId}" does not exist.`)
    return definition.persistenceScope === 'session-preview'
      ? this.plugins.promoteDefinitionToWorkspace(definition.id)
      : definition
  }

  private assertScopeAccess(
    _sessionId: AssistantSessionId,
    definition: PluginDefinitionRecord,
    _scope: PluginPlatformScope
  ): void {
    // Dynamic plugins are workspace assets. The parameters remain here to keep
    // the lifecycle API stable for callers compiled against the old model.
    void definition
  }
}

// A pending draft, including a failed rename, does not change the installed name.
function withInstalledName(
  definition: PluginDefinitionRecord,
  revisions: PluginRevisionRecord[],
  revisionId: string | null | undefined
): PluginDefinitionRecord {
  const current = revisions.find(revision => revision.id === revisionId)
  return current ? { ...definition, name: current.manifest.name } : definition
}

// Fast edits do not send the old source or arbitrary user text back to the model.
// Report the effective numeric settings of the exact verified base and its replacement.
function recipeNumbers(raw: unknown) {
  const views = decodeRecipeViews(raw) ?? raw
  if (views && typeof views === 'object' && !Array.isArray(views)) {
    if ('days' in views && typeof views.days === 'number') return { days: views.days }
    if ('wordsPerMinute' in views && typeof views.wordsPerMinute === 'number') {
      return { wordsPerMinute: views.wordsPerMinute }
    }
  }
  return null
}

function diffRevisionPackages(
  previous: PluginRevisionPackage | null,
  next: PluginRevisionPackage
): PluginRevisionDiff {
  const previousPermissions = new Set(
    previous?.manifest.permissions.map((entry) => `${entry.capability}@${entry.version}`) ?? []
  )
  const nextPermissions = new Set(
    next.manifest.permissions.map((entry) => `${entry.capability}@${entry.version}`)
  )
  const previousModules = new Set(
    previous?.manifest.standardModules.map((entry) => `${entry.id}@${entry.version}`) ?? []
  )
  const nextModules = new Set(
    next.manifest.standardModules.map((entry) => `${entry.id}@${entry.version}`)
  )
  const previousAssets = previous?.assets ?? {}
  const nextAssets = next.assets
  const previousPaths = new Set(Object.keys(previousAssets))
  const nextPaths = new Set(Object.keys(nextAssets))

  return {
    previousRevisionId: previous?.revisionId ?? null,
    workerChanged: previous?.workerSource !== next.workerSource,
    viewsChanged: JSON.stringify(previous?.views ?? null) !== JSON.stringify(next.views),
    permissionsAdded: difference(nextPermissions, previousPermissions),
    permissionsRemoved: difference(previousPermissions, nextPermissions),
    standardModulesAdded: difference(nextModules, previousModules),
    standardModulesRemoved: difference(previousModules, nextModules),
    assetsAdded: difference(nextPaths, previousPaths),
    assetsRemoved: difference(previousPaths, nextPaths),
    assetsChanged: [...nextPaths]
      .filter((path) => previousPaths.has(path) && hashBytes(nextAssets[path]) !== hashBytes(previousAssets[path]))
      .sort()
  }
}

function buildRevisionPreview(
  previous: PluginRevisionPackage | null,
  next: PluginRevisionPackage,
  revision: PluginRevisionRecord,
  sourceOffset = 0
): PluginJsonValue {
  return clonePluginRuntimeJson({
    pluginId: revision.pluginId,
    revisionId: revision.id,
    validation: {
      status: revision.staticCheckStatus,
      diagnostics: revision.staticCheckDiagnostics
    },
    manifest: next.manifest,
    diff: diffRevisionPackages(previous, next),
    code: {
      previous: sourcePreview(previous?.workerSource ?? ''),
      next: sourcePreview(next.workerSource, sourceOffset)
    },
    assetPaths: Object.keys(next.assets),
    views: {
      previous: previous?.views ?? null,
      next: next.views
    }
  }, 'Plugin revision preview')
}

function sourcePreview(source: string, offset = 0): PluginJsonValue {
  const maximum = 20_000
  let end = Math.min(source.length, offset + maximum)
  if (end < source.length && /[\uD800-\uDBFF]/.test(source[end - 1])) end--
  return {
    sha256: createHash('sha256').update(source).digest('hex'),
    characters: source.length,
    offset,
    nextOffset: end < source.length ? end : null,
    excerpt: source.slice(offset, end)
  }
}

function difference(left: ReadonlySet<string>, right: ReadonlySet<string>): string[] {
  return [...left].filter((value) => !right.has(value)).sort()
}

function hashBytes(value: Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function classifyPermissionRisk(sensitiveAdded: readonly string[]): 'low' | 'medium' | 'high' {
  if (sensitiveAdded.some((capability) => (
    capability.startsWith('network.')
    || capability.startsWith('external.')
    || capability.startsWith('ai.')
    || capability.includes('.delete@')
  ))) {
    return 'high'
  }
  return sensitiveAdded.length ? 'medium' : 'low'
}

function normalizeApprovalLifetime(value: number | undefined): number {
  const normalized = value ?? DEFAULT_APPROVAL_LIFETIME_MS
  if (!Number.isSafeInteger(normalized) || normalized < 1_000 || normalized > MAX_APPROVAL_LIFETIME_MS) {
    throw new Error(`Plugin approval lifetime must be from 1000 to ${MAX_APPROVAL_LIFETIME_MS} ms.`)
  }
  return normalized
}

function normalizeSummary(value: unknown): string {
  const summary = typeof value === 'string' ? value.trim() : ''
  if (!summary || summary.length > 2_000) {
    throw new Error('Plugin approval summary is required and must not exceed 2000 characters.')
  }
  return summary
}

function findApprovalRequest(
  events: readonly AssistantEvent[],
  approvalId: AssistantApprovalId
): Extract<AssistantEvent, { type: 'approval.requested' }> | null {
  const event = [...events].reverse().find((candidate) => (
    candidate.type === 'approval.requested' && candidate.payload.approvalId === approvalId
  ))
  return event?.type === 'approval.requested' ? event : null
}

function assertNoRejectedEquivalentApproval(
  events: readonly AssistantEvent[],
  currentToolCall: Extract<AssistantEvent, { type: 'tool.call' }>
): void {
  const currentFingerprint = pluginApprovalTargetFingerprint(currentToolCall)
  if (!currentFingerprint) return
  const rejectedApprovalIds = new Set(events.flatMap((event) => (
    event.type === 'approval.resolved' && event.payload.decision === 'rejected'
      ? [event.payload.approvalId]
      : []
  )))
  const rejectedToolCallIds = new Set(events.flatMap((event) => (
    event.type === 'approval.requested'
      && event.payload.turnId === currentToolCall.payload.turnId
      && rejectedApprovalIds.has(event.payload.approvalId)
      ? [event.payload.toolCallId]
      : []
  )))
  const equivalentRejectedCall = events.some((event) => (
    event.type === 'tool.call'
    && event.payload.turnId === currentToolCall.payload.turnId
    && rejectedToolCallIds.has(event.payload.toolCallId)
    && pluginApprovalTargetFingerprint(event) === currentFingerprint
  ))
  if (equivalentRejectedCall) {
    throw new Error(
      'An equivalent plugin operation was already rejected in this turn; a new user turn is required to reconsider it.'
    )
  }
}

function pluginApprovalTargetFingerprint(
  event: Extract<AssistantEvent, { type: 'tool.call' }>
): string | null {
  if (![
    'plugins.activate_revision',
    'plugins.rollback',
    'plugins.install_workspace'
  ].includes(event.payload.tool)) return null
  const input = event.payload.arguments
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const pluginId = input.pluginId
  const revisionId = event.payload.tool === 'plugins.rollback'
    ? input.targetRevisionId
    : input.revisionId
  if (typeof pluginId !== 'string' || typeof revisionId !== 'string') return null
  try {
    return [
      event.payload.tool,
      String(event.payload.version),
      pluginId,
      revisionId,
      getPluginPlatformScopeKey(input.scope as PluginPlatformScope)
    ].join('\0')
  } catch {
    return null
  }
}

function failedInTurn(events: readonly AssistantEvent[], turnId: AssistantTurnId, revisionId: string): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.type === 'plugin.validation.completed' && event.payload.turnId === turnId &&
        event.payload.revisionId === revisionId) return event.payload.status === 'failed'
  }
  return false
}

function listAllEvents(
  sessions: SqliteAssistantSessionRepository,
  sessionId: AssistantSessionId
): AssistantEvent[] {
  const events: AssistantEvent[] = []
  let cursor = 0
  while (true) {
    const page = sessions.listEvents(sessionId, cursor, 1_000)
    events.push(...page)
    if (page.length < 1_000) {
      return events
    }
    cursor = page.at(-1)?.seq ?? cursor
  }
}

function serializeError(error: unknown): PluginJsonValue {
  const normalized = error instanceof Error
    ? error
    : new Error(typeof error === 'string' ? error : 'Unknown plugin activation failure.')
  return {
    name: normalized.name,
    message: normalized.message.slice(0, 2_000)
  }
}

function isSameScope(value: PluginJsonValue | undefined, scope: PluginPlatformScope): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  try {
    return getPluginPlatformScopeKey(value as unknown as PluginPlatformScope)
      === getPluginPlatformScopeKey(scope)
  } catch {
    return false
  }
}
