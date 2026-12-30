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

export interface PluginWorkflowApi {
  getPluginWorkflows: () => Promise<{ workflows: PluginWorkflow[]; actions: PluginWorkflowAction[] }>
  savePluginWorkflow: (input: SavePluginWorkflowInput) => Promise<PluginWorkflow>
  removePluginWorkflow: (input: PluginWorkflowRef) => Promise<void>
  runPluginWorkflow: (input: RunPluginWorkflowInput) => Promise<PluginWorkflowProgress[]>
  onPluginWorkflowProgress: (listener: (step: PluginWorkflowProgress) => void) => () => void
}
