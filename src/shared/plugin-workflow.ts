/** Workflows pin installed, declared actions. Handler names, arguments and grants stay in main. */
export interface PluginWorkflowAction {
  id: string
  pluginId: string
  pluginName: string
  version: string
  revisionId: string
  label: string
  permissions: string[]
  needsDocument: boolean
}

export interface PluginWorkflowStep {
  actionId: string
  when: 'always' | 'success' | 'failure' | 'hasResult'
  passResult: boolean
  onError: 'stop' | 'continue'
}

export interface PluginWorkflowRef {
  id: string
  version: string
}

export interface PluginWorkflow extends PluginWorkflowRef {
  name: string
  steps: (PluginWorkflowStep & { label: string })[]
}

export interface SavePluginWorkflowInput extends Partial<PluginWorkflowRef> {
  name: string
  steps: PluginWorkflowStep[]
}

export interface RunPluginWorkflowInput extends PluginWorkflowRef {
  confirmed: true
  documentId?: string
}

export interface PluginWorkflowProgress extends PluginWorkflowRef {
  index: number
  state: 'running' | 'success' | 'error' | 'skipped' | 'stopped' | 'unavailable'
  preview?: string
}

export type WorkflowTrigger =
  | { type: 'document.created' }
  | { type: 'document.updated'; documentId?: string }
  | { type: 'interval'; minutes: number; documentId?: string }

export interface WorkflowTriggerInput extends PluginWorkflowRef {
  trigger: WorkflowTrigger
}

export interface WorkflowAuthorizationReview extends WorkflowTriggerInput {
  requestId: string
  documentTitle?: string
  actions: PluginWorkflowAction[]
  steps: PluginWorkflowStep[]
}

export interface WorkflowRunRecord {
  time: number
  source: 'manual' | WorkflowTrigger['type']
  status: 'success' | 'failed' | 'unavailable' | 'busy' | 'revoked' | 'invalidated' | 'interrupted'
  step?: number
  reason?: 'permission' | 'timeout'
}

export interface WorkflowAutomationStatus {
  enabled: boolean
  paused: boolean
  trigger?: WorkflowTrigger
  nextRunAt?: number
  documentTitle?: string
  history: WorkflowRunRecord[]
}

export interface PluginWorkflowApi {
  getWorkflowAutomation: (input: PluginWorkflowRef) => Promise<WorkflowAutomationStatus>
  onWorkflowAutomationChanged: (listener: (id: string) => void) => () => void
  prepareWorkflowAuthorization: (input: WorkflowTriggerInput) => Promise<WorkflowAuthorizationReview>
  resolveWorkflowAuthorization: (input: { requestId: string; decision: 'confirm' | 'cancel' }) => Promise<void>
  revokeWorkflowAuthorization: (input: PluginWorkflowRef) => Promise<void>
  getPluginWorkflows: () => Promise<{ workflows: PluginWorkflow[]; actions: PluginWorkflowAction[] }>
  savePluginWorkflow: (input: SavePluginWorkflowInput) => Promise<PluginWorkflow>
  removePluginWorkflow: (input: PluginWorkflowRef) => Promise<void>
  runPluginWorkflow: (input: RunPluginWorkflowInput) => Promise<PluginWorkflowProgress[]>
  onPluginWorkflowProgress: (listener: (step: PluginWorkflowProgress) => void) => () => void
}
