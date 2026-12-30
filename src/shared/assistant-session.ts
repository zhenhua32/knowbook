import type { PluginJsonValue, PluginPlatformScope } from './plugin-platform'

declare const assistantIdBrand: unique symbol
type AssistantId<Kind extends string> = string & { readonly [assistantIdBrand]: Kind }

export type AssistantSessionId = AssistantId<'session'>
export type AssistantTurnId = AssistantId<'turn'>
export type AssistantStepId = AssistantId<'step'>
export type AssistantToolCallId = AssistantId<'tool-call'>
export type AssistantApprovalId = AssistantId<'approval'>

export type AssistantSessionStatus = 'active' | 'cancelled' | 'error'
export const ASSISTANT_FAILURES = ['authentication', 'rate-limit', 'network', 'timeout', 'service', 'invalid-response', 'incomplete', 'execution', 'plugin-validation', 'repeated-query'] as const
export type AssistantFailure = typeof ASSISTANT_FAILURES[number]

export type AssistantPluginTarget = { pluginId: string; baseRevisionId: string }

/** Computed by the host from a live grant, never from a model-provided parent revision. */
export type AssistantPermissionReview = {
  currentRevisionId: string | null
  enabled: boolean
  added: string[]
  sensitiveAdded: string[]
  retained: string[]
  removed: string[]
}

export interface AssistantSessionSummary {
  pluginTarget?: AssistantPluginTarget
  id: AssistantSessionId
  workspaceId: string
  title: string
  activeDocumentId: string | null
  modelConfig: PluginJsonValue
  /** Computed for the current settings, never stored in the session. */
  providerChanged?: boolean
  status: AssistantSessionStatus
  activeTurnId: AssistantTurnId | null
  lastSeq: number
  createdAt: string
  updatedAt: string
}

export interface CreateAssistantSessionRequest {
  pluginTarget?: AssistantPluginTarget
  title?: string
  activeDocumentId?: string | null
}

export interface SendAssistantMessageRequest {
  sessionId: AssistantSessionId
  text: string
  previewBeforeActivation?: boolean
  mode?: 'auto' | 'steer-current' | 'next-turn'
}

export interface SendAssistantMessageResult {
  sessionId: AssistantSessionId
  turnId: AssistantTurnId
  status: 'completed' | 'awaiting-approval' | 'cancelled' | 'failed' | 'queued'
}

export interface ResolveAssistantApprovalRequest {
  sessionId: AssistantSessionId
  approvalId: AssistantApprovalId
  decision: 'allowed-once' | 'rejected' | 'cancelled'
}

export interface AssistantSessionChangedEvent {
  sessionId: AssistantSessionId
  lastSeq: number
}

export type AssistantEventSurface = 'conversation' | 'trajectory' | 'audit-only'

export interface AssistantEventPayloadMap {
  'session.created': {
    title: string
    workspaceId: string
    activeDocumentId: string | null
    modelConfig: PluginJsonValue
  }
  'session.title.updated': { title: string }
  'turn.started': { turnId: AssistantTurnId }
  'turn.ended': {
    turnId: AssistantTurnId
    status: 'completed' | 'cancelled' | 'failed' | 'interrupted'
    /** Local diagnostic only. Never store provider error text in conversation history. */
    failure?: AssistantFailure
  }
  'step.started': {
    turnId: AssistantTurnId
    stepId: AssistantStepId
    provider: string
    model: string
    visibleTools: string[]
    policy?: PluginJsonValue
  }
  'step.ended': {
    turnId: AssistantTurnId
    stepId: AssistantStepId
    status: 'completed' | 'cancelled' | 'failed' | 'awaiting-approval'
    usage?: PluginJsonValue
  }
  'user.message': {
    turnId: AssistantTurnId
    text: string
    previewBeforeActivation?: boolean
    attachments?: PluginJsonValue[]
  }
  'inbox.message': {
    messageId: string
    text: string
    previewBeforeActivation?: boolean
    mode: 'steer-current' | 'next-turn'
    targetTurnId?: AssistantTurnId
  }
  'inbox.message.consumed': {
    messageId: string
    turnId: AssistantTurnId
  }
  'assistant.chunk': {
    turnId: AssistantTurnId
    stepId: AssistantStepId
    text: string
  }
  'assistant.message': {
    turnId: AssistantTurnId
    stepId: AssistantStepId
    text: string
  }
  'tool.call': {
    turnId: AssistantTurnId
    stepId: AssistantStepId
    toolCallId: AssistantToolCallId
    tool: string
    version: number
    arguments: PluginJsonValue
    /** Provider-issued reasoning required to replay some compatible tool-call protocols. */
    reasoningContent?: string
  }
  'tool.result': {
    turnId: AssistantTurnId
    stepId: AssistantStepId
    toolCallId: AssistantToolCallId
    status: 'succeeded' | 'failed' | 'cancelled' | 'awaiting-approval'
    result: PluginJsonValue
  }
  'approval.requested': {
    turnId: AssistantTurnId
    toolCallId: AssistantToolCallId
    approvalId: AssistantApprovalId
    pluginId: string
    revisionId: string
    scope: PluginPlatformScope
    permissions: PluginJsonValue
    permissionReview?: AssistantPermissionReview
    previewBeforeActivation?: boolean
    summary: string
    risk: 'low' | 'medium' | 'high'
    expiresAt: string
    revisionPreview?: PluginJsonValue
  }
  'approval.resolved': {
    approvalId: AssistantApprovalId
    decision: 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'
    grantSetId?: string
  }
  'plugin.revision.defined': {
    replacesDraft?: boolean
    turnId: AssistantTurnId
    pluginId: string
    revisionId: string
    previousRevisionId: string | null
  }
  'plugin.validation.completed': {
    firstDraft?: boolean
    turnId: AssistantTurnId
    pluginId: string
    revisionId: string
    lastGoodRevisionId?: string
    lastGoodRunning?: boolean
    status: 'passed' | 'warning' | 'failed'
    diagnostics: PluginJsonValue
  }
  'plugin.run.requested': {
    turnId: AssistantTurnId
    toolCallId: AssistantToolCallId
    pluginId: string
    revisionId: string
    runId: string
    /** Missing on events written before lifecycle-operation tracking was introduced. */
    operation?: 'activate' | 'rollback' | 'install-workspace'
    fromRevisionId?: string
  }
  'plugin.run.started': { pluginId: string; revisionId: string; runId: string }
  'plugin.run.succeeded': { pluginId: string; revisionId: string; runId: string; epoch: number }
  'plugin.run.failed': { pluginId: string; revisionId: string; runId: string; error: PluginJsonValue }
  'plugin.run.stopped': { pluginId: string; revisionId: string; runId: string }
  'plugin.rollback.completed': {
    pluginId: string
    fromRevisionId: string
    toRevisionId: string
    runId: string
  }
  'session.cancelled': { reason: string }
  'session.error': { error: PluginJsonValue }
}

export type AssistantEventType = keyof AssistantEventPayloadMap

export type AssistantEvent<Type extends AssistantEventType = AssistantEventType> = {
  [EventType in Type]: {
    id: string
    sessionId: AssistantSessionId
    seq: number
    type: EventType
    surface: AssistantEventSurface
    payload: AssistantEventPayloadMap[EventType]
    createdAt: string
  }
}[Type]

export type AppendAssistantEventInput<Type extends AssistantEventType> = {
  type: Type
  payload: AssistantEventPayloadMap[Type]
}

export const ASSISTANT_EVENT_SURFACES: Readonly<Record<AssistantEventType, AssistantEventSurface>> = {
  'session.created': 'audit-only',
  'session.title.updated': 'audit-only',
  'turn.started': 'trajectory',
  'turn.ended': 'trajectory',
  'step.started': 'audit-only',
  'step.ended': 'audit-only',
  'user.message': 'conversation',
  'inbox.message': 'trajectory',
  'inbox.message.consumed': 'audit-only',
  'assistant.chunk': 'conversation',
  'assistant.message': 'conversation',
  'tool.call': 'trajectory',
  'tool.result': 'trajectory',
  'approval.requested': 'trajectory',
  'approval.resolved': 'trajectory',
  'plugin.revision.defined': 'trajectory',
  'plugin.validation.completed': 'trajectory',
  'plugin.run.requested': 'trajectory',
  'plugin.run.started': 'trajectory',
  'plugin.run.succeeded': 'trajectory',
  'plugin.run.failed': 'trajectory',
  'plugin.run.stopped': 'trajectory',
  'plugin.rollback.completed': 'trajectory',
  'session.cancelled': 'audit-only',
  'session.error': 'audit-only'
}

/** Older writers stored provider diagnostics as assistant replies. Never replay those replies. */
export function withoutLegacyAssistantErrors(events: readonly AssistantEvent[]): readonly AssistantEvent[] {
  const failed = new Set(events.flatMap(event =>
    event.type === 'step.ended' && event.payload.status === 'failed' ? [event.payload.stepId] : []))
  if (!failed.size) return events
  return events.filter(event => event.type !== 'assistant.message'
    || !failed.has(event.payload.stepId) || !event.payload.text.startsWith('执行失败：'))
}

export function assistantSessionId(value: string): AssistantSessionId {
  return value as AssistantSessionId
}

export function assistantTurnId(value: string): AssistantTurnId {
  return value as AssistantTurnId
}

export function assistantStepId(value: string): AssistantStepId {
  return value as AssistantStepId
}

export function assistantToolCallId(value: string): AssistantToolCallId {
  return value as AssistantToolCallId
}

export function assistantApprovalId(value: string): AssistantApprovalId {
  return value as AssistantApprovalId
}
