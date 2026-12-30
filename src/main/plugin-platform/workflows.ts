import { createHash, randomUUID } from 'node:crypto'
import type { PluginJsonValue } from '@shared/plugin-platform'
import { validatePluginUiContribution, type PluginViewNode } from '@shared/plugin-ui'
import type {
  PluginWorkflow, PluginWorkflowAction, PluginWorkflowProgress, PluginWorkflowRef,
  PluginWorkflowStep, RunPluginWorkflowInput, SavePluginWorkflowInput
} from '@shared/plugin-workflow'
import type { KnowbookStore } from '../database/store'
import { parseV2DocumentAction, parseV2DocumentActionResult } from './document-actions'
import type { PluginPlatformV2Service } from './platform-service'
import { WorkflowAutomation, type WorkflowAutomationOptions } from './workflow-automation'

type Action = {
  grantSetId: string
  info: PluginWorkflowAction
  invoke: (documentId: string | undefined, previous: PluginJsonValue | undefined) => Promise<PluginJsonValue>
}

function buttons(node: PluginViewNode): Extract<PluginViewNode, { type: 'button' }>[] {
  switch (node.type) {
    case 'button': return [node]
    case 'grid':
    case 'row':
    case 'stack': return node.children.flatMap(buttons)
    case 'list': return node.items.flatMap(buttons)
    case 'scroll': return buttons(node.child)
    default: return []
  }
}

function checkStep(step: PluginWorkflowStep, index: number) {
  if (!step || typeof step.actionId !== 'string' || !/^[a-f0-9]{64}$/.test(step.actionId)
    || !['always', 'success', 'failure', 'hasResult'].includes(step.when)
    || typeof step.passResult !== 'boolean' || !['stop', 'continue'].includes(step.onError)
    || (!index && (step.when !== 'always' || step.passResult))) {
    throw new Error('Invalid workflow step.')
  }
}

function shouldRun(when: PluginWorkflowStep['when'], last: PluginWorkflowProgress | undefined, previous: PluginJsonValue) {
  return when === 'always' || (when === 'success' && last?.state === 'success')
    || (when === 'failure' && last?.state === 'error')
    || (when === 'hasResult' && last?.state === 'success' && previous !== null)
}

function preview(value: PluginJsonValue) {
  if (value === null) return ''
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (text.length <= 500) return text
  const end = /[\uD800-\uDBFF]/.test(text[498]) ? 498 : 499
  return text.slice(0, end) + '…'
}

/** Both modes execute the same declared actions under each plugin's existing grant. */
export class PluginWorkflowService {
  private running = false
  private readonly key: string
  readonly automation: WorkflowAutomation

  constructor(private readonly store: KnowbookStore, private readonly platform: PluginPlatformV2Service,
    options?: WorkflowAutomationOptions) {
    this.key = 'plugins.workflows.v1.' + platform.getWorkspaceScope().workspaceId
    this.automation = new WorkflowAutomation(store, this.key, {
      plan: ref => {
        const workflows = this.read()
        const workflow = workflows[this.index(workflows, ref)]
        const actions = this.actions()
        const items = workflow.steps.map(step => {
          const action = actions.get(step.actionId)
          if (!action) throw new Error('Unavailable workflow action.')
          return action
        })
        return { workflow, actions: items.map(item => item.info), grants: items.map(item => item.grantSetId) }
      },
      busy: () => this.running,
      hasGrant: (pluginId, grantId) =>
        this.platform.kernel.getActiveOwner(pluginId, this.platform.getWorkspaceScope())?.grantSetId === grantId,
      execute: (ref, documentId, valid) => this.execute(ref, documentId, () => {}, valid)
    }, options)
  }

  get() {
    return { workflows: this.read(), actions: [...this.actions().values()].map(action => action.info) }
  }

  save(input: SavePluginWorkflowInput): PluginWorkflow {
    if (this.running || typeof input?.name !== 'string' || !input.name.trim() || input.name.length > 80
      || !Array.isArray(input.steps) || !input.steps.length || input.steps.length > 12) {
      throw new Error('Invalid workflow or a workflow is running.')
    }
    const workflows = this.read()
    const creating = input.id === undefined && input.version === undefined
    const index = creating ? workflows.length : this.index(workflows, input)
    if (index >= 50) throw new Error('At most 50 workflows are supported.')
    const actions = this.actions()
    const steps = Array.from(input.steps, (step, i) => {
      checkStep(step, i)
      const { actionId, when, passResult, onError } = step
      const action = actions.get(actionId)?.info
      if (!action) throw new Error('Unavailable action. Reselect the plugin version.')
      const label = action.pluginName + ' ' + action.version + ' · ' + action.label
      return { actionId, when, passResult, onError, label }
    })
    const workflow = { id: workflows[index]?.id ?? randomUUID(), version: randomUUID(), name: input.name.trim(), steps }
    if (!creating) this.automation.invalidate(workflow.id)
    workflows[index] = workflow
    this.store.saveSetting(this.key, JSON.stringify(workflows))
    return workflow
  }

  remove(input: PluginWorkflowRef) {
    if (this.running) throw new Error('A workflow is running.')
    const workflows = this.read()
    const index = this.index(workflows, input)
    this.automation.invalidate(workflows[index].id, true)
    workflows.splice(index, 1)
    this.store.saveSetting(this.key, JSON.stringify(workflows))
  }

  async run(input: RunPluginWorkflowInput, update: (step: PluginWorkflowProgress) => void = () => {}) {
    if (this.running || input?.confirmed !== true) throw new Error('Confirm a single workflow before running.')
    const progress = await this.execute(input, input.documentId, update, () => true)
    this.automation.recordResult(input.id, 'manual', progress)
    return progress
  }

  private async execute(input: PluginWorkflowRef, documentId: string | undefined,
    update: (step: PluginWorkflowProgress) => void, valid: () => boolean) {
    if (this.running) throw new Error('A workflow is running.')
    const workflows = this.read()
    const { id, version, steps } = workflows[this.index(workflows, input)]
    const available = this.actions()
    const items = steps.map(step => available.get(step.actionId))
    // Check the entire plan before any effects, then re-resolve immediately before every invocation.
    if (items.some(item => !item)) throw new Error('Unavailable action. Reselect the plugin version.')
    if (items.some(item => item?.info.needsDocument) &&
      (typeof documentId !== 'string' || !this.store.getDocumentSnapshot(documentId))) {
      throw new Error('Select an existing document.')
    }
    this.running = true
    try {
      const result: PluginWorkflowProgress[] = []
      let stopped = false
      let previous: PluginJsonValue = null
      for (const [index, step] of steps.entries()) {
        const current = { id, version, index }
        let entry: PluginWorkflowProgress
        if (stopped || !valid()) {
          stopped = true
          entry = { ...current, state: 'stopped' }
        } else if (!shouldRun(step.when, result.at(-1), previous)) {
          entry = { ...current, state: 'skipped' }
        } else {
          const action = this.actions().get(step.actionId)
          if (!action || (action.info.needsDocument && !this.store.getDocumentSnapshot(documentId!))) {
            entry = { ...current, state: 'unavailable' }
            stopped = true
          } else {
            update({ ...current, state: 'running' })
            try {
              previous = await action.invoke(documentId, step.passResult ? previous : undefined)
              entry = { ...current, state: 'success', preview: preview(previous) }
            } catch (error) {
              stopped = step.onError === 'stop'
              entry = { ...current, state: 'error', preview: error instanceof Error ? preview(error.message) : '' }
            }
          }
        }
        if (entry.state !== 'success') previous = null
        result.push(entry)
        update(entry)
      }
      return result
    } finally {
      this.running = false
    }
  }

  private index(workflows: PluginWorkflow[], input: Partial<PluginWorkflowRef>) {
    const index = workflows.findIndex(w => w.id === input?.id && w.version === input?.version)
    if (index < 0) throw new Error('Workflow changed or was removed. Reload before continuing.')
    return index
  }

  private read(): PluginWorkflow[] {
    const workflows: PluginWorkflow[] = JSON.parse(this.store.getSettingPublic(this.key) ?? '[]')
    if (!Array.isArray(workflows) || workflows.length > 50) throw new Error('Invalid workflow list.')
    for (const w of workflows) {
      if (typeof w?.id !== 'string' || !w.id || typeof w.version !== 'string' || !w.version ||
          typeof w.name !== 'string' || !Array.isArray(w.steps) || !w.steps.length || w.steps.length > 12 ||
          w.steps.some(step => typeof step?.label !== 'string')) {
        throw new Error('Invalid workflow.')
      }
      w.steps.forEach(checkStep)
    }
    return workflows
  }

  private actions() {
    const scope = this.platform.getWorkspaceScope()
    const repo = this.store.pluginPlatform
    const actions = new Map<string, Action>()
    for (const slot of ['workspace.dashboard', 'navigation.primary', 'settings.sections', 'document.action'] as const) {
      for (const item of this.platform.listContributions(slot, scope)) {
        const { owner } = item
        const { pluginId, revisionId, grantSetId } = owner
        const installation = repo.getInstallationForScope(pluginId, scope)
        if (!installation?.enabled || installation.quarantined || installation.currentRevisionId !== revisionId
          || installation.activeRunId !== owner.runId || installation.currentGrantSetId !== grantSetId
          || repo.getDefinition(pluginId)?.source !== 'dynamic' || !this.platform.kernel.isCurrent(owner)) continue
        const revision = repo.getRevision(revisionId)
        const grant = repo.getGrantSet(grantSetId)
        if (revision?.pluginId !== pluginId || grant?.pluginId !== pluginId || grant.revisionId !== revisionId
          || grant.scope.kind !== 'workspace' || grant.scope.workspaceId !== scope.workspaceId
          || (grant.installationId && grant.installationId !== installation.id)
          || (grant.expiresAt && Date.parse(grant.expiresAt) <= Date.now())) continue
        const permissions = grant.grants.map(p => p.capability + '@' + p.version)
        const { name: pluginName, version } = revision.manifest
        const add = (label: string, declaration: unknown, invoke: Action['invoke']) => {
          // Pin the action's complete declaration, including fixed arguments, without retaining those arguments.
          const id = createHash('sha256').update(JSON.stringify([
            installation.id, installation.createdAt, pluginId, revisionId, slot, item.id, label, declaration, grant.grants
          ])).digest('hex')
          const info = { id, pluginId, pluginName, revisionId, version, label, permissions, needsDocument: slot === 'document.action' }
          actions.set(id, { info, invoke, grantSetId })
        }
        try {
          if (slot === 'document.action') {
            const action = parseV2DocumentAction(item.value as Record<string, unknown>)
            add(action.label, action, async (documentId, previous) => parseV2DocumentActionResult(
              await this.platform.invokeHandler(owner, action.handlerId, {
                documentId: documentId!, ...(previous === undefined ? {} : { previousResult: previous })
              })
            ))
          } else {
            const { value } = validatePluginUiContribution(slot, item.value)
            if (value.kind !== 'view') continue
            for (const button of buttons(value.view.root)) {
              add(button.label, button.action, async (_documentId, previous) => (await this.platform.runUiAction({
                owner, slot, contributionId: item.id, ...button.action,
                ...(previous === undefined ? {} : { control: { id: 'workflow.previous', value: previous } })
              })).result)
            }
          }
        } catch {
          // Invalid contributions and non-button controls cannot be invoked by a workflow.
        }
      }
    }
    return actions
  }
}
