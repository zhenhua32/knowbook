import { randomUUID } from 'node:crypto'
import type { PluginJsonValue, PluginRevisionPackage } from '@shared/plugin-platform'
import { isPluginUiSlot, type PluginViewAction, type PluginViewNode, validatePluginUiContribution } from '@shared/plugin-ui'
import { KnowbookStore } from '../database/store'
import {
  PluginActivationCoordinator, type NoNodePluginRuntimeFactory, type PluginRuntimeContribution
} from './activation-coordinator'
import { PluginCapabilityBroker, type PluginCapabilityAuditRecord } from './capability-broker'
import { registerCorePluginCapabilities } from './core-capabilities'
import { PluginPlatformKernel } from './kernel'

const MAX_AUTOMATIC_ACTIONS = 6
const MAX_AUTOMATIC_MS = 4_000

type TrialAction = {
  contributionId: string
  slot: string
  label: string
  handler: string
  document: boolean
  payload: PluginJsonValue
}

export type TrialSession = {
  contributions: readonly PluginRuntimeContribution[]
  actions: TrialAction[]
  skipped: Set<string>
  invoke: (index: number, control?: { id: string; value: PluginJsonValue }) => Promise<{
    result: PluginJsonValue
    capabilities: string[]
    notifications: string[]
    created: Array<{ title: string; headings: string[] }>
    updated: string[]
    themes: string[]
  }>
}

type ActionResult = Awaited<ReturnType<TrialSession['invoke']>>

function collectActions(
  contributions: readonly PluginRuntimeContribution[], documentId: string, skipped: Set<string>, interactive: boolean
) {
  const actions: TrialAction[] = []
  for (const { descriptor: { slot, id: contributionId }, value } of contributions) {
    if (slot === 'document.action') {
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          typeof value.handlerId !== 'string' || typeof value.label !== 'string' ||
          !value.label.trim() || value.label.length > 500) throw new Error('Invalid document action.')
      actions.push({ contributionId, slot, label: value.label, handler: value.handlerId, document: true, payload: { documentId } })
      continue
    }
    if (!isPluginUiSlot(slot)) { skipped.add('events'); continue }
    const ui = validatePluginUiContribution(slot, value).value
    if (ui.kind === 'iframe') { skipped.add('iframe'); continue }
    const add = (label: string, action: PluginViewAction, control: PluginJsonValue = null) => {
      actions.push({
        contributionId, slot, label, handler: action.handler, document: false,
        payload: { arguments: action.arguments ?? null, control,
          context: slot.startsWith('documents.') ? { documentId } : null }
      })
    }
    const visit = (node: PluginViewNode) => {
      switch (node.type) {
        case 'stack': case 'row': case 'grid': node.children.forEach(visit); break
        case 'scroll': visit(node.child); break
        case 'list': node.items.forEach(visit); break
        case 'button': add(node.label, node.action); break
        case 'checkbox':
          if (node.action) add(node.label, node.action, { id: node.id, value: !node.checked })
          break
        case 'select': {
          const option = node.options.find(option => option.value !== node.value) ?? node.options[0]
          if (node.action && option) add(node.label, node.action, { id: node.id, value: option.value })
          break
        }
        case 'confirmation':
          if (!interactive) { skipped.add('manual-input'); break }
          add(node.confirmLabel ?? 'Confirm', node.confirmAction)
          if (node.cancelAction) add(node.cancelLabel ?? 'Cancel', node.cancelAction)
          break
        case 'text-field': case 'textarea': case 'date':
          if (!interactive) { skipped.add('manual-input'); break }
          if (node.action) add(node.label, node.action, { id: node.id, value: node.value ?? '' })
          break
      }
    }
    visit(ui.view.root)
  }
  return actions
}

/**
 * Each trial gets the same isolated runtime, activation checks, capability parsers
 * and document operations as a normal run. No live store, broker, host hooks or
 * renderer are passed in. The short-lived grants exist only in the memory store.
 */
export async function openPluginTrial(
  revision: PluginRevisionPackage, factory: NoNodePluginRuntimeFactory, interactive = false
): Promise<TrialSession & { close: () => Promise<void> }> {
  const store = new KnowbookStore(':memory:', undefined, false)
  const kernel = new PluginPlatformKernel()
  const audit: PluginCapabilityAuditRecord[] = []
  const broker = new PluginCapabilityBroker(kernel, {
    audit: record => { audit.push(record) },
    ...(interactive ? {} : { maxCallsPerMinutePerRun: 24 })
  })
  const notifications: string[] = [], updated: string[] = [], themes: string[] = []
  const created: ActionResult['created'] = []
  const skipped = new Set<string>()
  const unregister = registerCorePluginCapabilities(broker, store, {
    notify: item => { notifications.push(item.message) },
    onDocumentCreated: document => {
      created.push({
        title: document.title,
        headings: document.blocks.filter(block => block.type === 'heading-2').map(block => block.content)
      })
    },
    onDocumentUpdated: document => { updated.push(document.id) },
    setAppearanceTheme: theme => { store.setAppearanceTheme(theme); themes.push(theme) },
    runDocumentSummaryAutomation: () => { skipped.add('ai'); return { summaryGenerated: false } }
  })
  const close = async () => {
    try { await kernel.destroy() } finally { unregister(); store.destroy() }
  }
  try {
    if (interactive) {
      const db = store.getUnsafeDatabaseHandle()
      const pageSize = Number(db.pragma('page_size', { simple: true }))
      // Cap the in-memory sample store, even when an action continually creates notes.
      db.pragma('max_page_count = ' + Math.ceil(64 * 1024 * 1024 / pageSize))
    }
    const documentId = store.createDocument(null)
    store.updateDocument(documentId, { title: 'Sample · ' + documentId, summary: '', blocks: [
      { type: 'paragraph', content: 'alpha beta gamma delta', checked: false, depth: 0 },
      { type: 'todo', content: 'epsilon', checked: false, depth: 0 }
    ] })
    const old = store.createDocument(null)
    store.updateDocument(old, { title: 'Archive · ' + old, summary: 'Sample', blocks: [] })
    store.getUnsafeDatabaseHandle().prepare("UPDATE documents SET created_at = '2000-01-01' WHERE id = ?").run(old)

    const repository = store.pluginPlatform
    const { id: pluginId, name, permissions } = revision.manifest
    const scope = { kind: 'workspace' as const, workspaceId: 'trial-' + randomUUID() }
    const grantSetId = randomUUID(), installationId = randomUUID(), revisionId = revision.revisionId
    repository.createDefinition({ id: pluginId, name, source: 'dynamic', persistenceScope: 'workspace' })
    repository.createRevision({ package: revision, staticCheckStatus: 'passed' })
    repository.ensureInstallation({ id: installationId, pluginId, scope })
    repository.createGrantSet({
      id: grantSetId, installationId, pluginId, revisionId, scope, createdAt: new Date().toISOString(),
      grants: permissions.map(({ capability, version }) => ({ capability, version }))
    })
    let contributions: readonly PluginRuntimeContribution[] = []
    const coordinator = new PluginActivationCoordinator(kernel, broker, repository, {
      load: id => {
        if (id !== revisionId) throw new Error('Trial revision mismatch.')
        return revision
      }
    }, factory, ({ snapshot }) => { contributions = snapshot.contributions })
    const { owner } = await coordinator.activate({ pluginId, installationId, scope, revisionId, grantSetId })
    const actions = collectActions(contributions, documentId, skipped, interactive)
    return {
      contributions, actions, skipped, close,
      invoke: async (index, control) => {
        const action = actions[index]
        if (!Number.isSafeInteger(index) || !action) throw new Error('Unknown trial action.')
        // Keep only the current action's report, never an accumulating user history.
        audit.length = notifications.length = created.length = updated.length = themes.length = 0
        const payload = action.payload as Record<string, PluginJsonValue>
        const result = await coordinator.invokeHandler(owner, action.handler, control ? { ...payload, control } : payload)
        if (action.document && (!result || typeof result !== 'object' || Array.isArray(result) ||
            typeof result.refreshDocument !== 'boolean' || typeof result.message !== 'string' ||
            !result.message.trim() || result.message.length > 2000)) throw new Error('Invalid document action result.')
        const records = audit.slice()
        const failure = records.find(record => record.outcome !== 'succeeded')
        if (failure) throw new Error('Capability ' + failure.capability + ' failed: ' + failure.outcome)
        return {
          result, capabilities: records.map(record => record.capability),
          notifications: notifications.slice(), created: created.slice(), updated: updated.slice(), themes: themes.slice()
        }
      }
    }
  } catch (error) {
    await close()
    throw error
  }
}

export async function withPluginTrial<T>(
  revision: PluginRevisionPackage, factory: NoNodePluginRuntimeFactory,
  test: (session: TrialSession) => Promise<T>
): Promise<T> {
  const trial = await openPluginTrial(revision, factory)
  try { return await test(trial) } finally { await trial.close() }
}

function verifyRecipe(revision: PluginRevisionPackage, result: ActionResult): string {
  const settings = revision.views
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Invalid recipe settings.')
  const notification = result.notifications[0] ?? ''
  switch (settings.recipe) {
    case 'writing-overview': {
      const numbers = notification.match(/\d+/g)?.map(Number)
      if (!result.capabilities.includes('documents.statistics') ||
          JSON.stringify(numbers) !== JSON.stringify([settings.days, 1, 1, 2, 1])) {
        throw new Error('Expected activity notification for one new note, one edited note and one missing summary.')
      }
      return 'writing-overview'
    }
    case 'note-template':
      if (result.created.length !== 1 || result.created[0].title !== settings.name ||
          JSON.stringify(result.created[0].headings) !== JSON.stringify(settings.headings) ||
          !notification.includes(String(settings.name))) {
        throw new Error('Expected one new template note with the specified title, headings and notification.')
      }
      return 'note-template'
    case 'reading-check': {
      const message = result.result && typeof result.result === 'object' && !Array.isArray(result.result)
        ? result.result.message : null
      const numbers = typeof message === 'string' ? message.match(/\d+/g)?.map(Number) : null
      if (!result.capabilities.includes('documents.read') ||
          JSON.stringify(numbers) !== JSON.stringify([Math.ceil(5 / Number(settings.wordsPerMinute)), 1])) {
        throw new Error('Expected reading time for five words and one open task.')
      }
      return 'reading-check'
    }
    default: throw new Error('Unknown recipe.')
  }
}

export async function assessPluginActions(
  revision: PluginRevisionPackage, factory: NoNodePluginRuntimeFactory, recipe: boolean
) {
  let checked = 0
  try {
    return await withPluginTrial(revision, factory, async session => {
      const { actions, skipped } = session
      if (recipe && actions.length !== 1) throw new Error('Expected a single recipe action.')
      if (!recipe) skipped.add('custom-intent')
      const deadline = Date.now() + MAX_AUTOMATIC_MS
      let verified = ''
      for (const [index, action] of actions.entries()) {
        if (index >= MAX_AUTOMATIC_ACTIONS || Date.now() > deadline) { skipped.add('limit'); break }
        try {
          const result = await session.invoke(index)
          if (recipe) verified = verifyRecipe(revision, result)
          checked++
        } catch (error) {
          throw new Error(action.handler + ': ' + (error instanceof Error ? error.message : 'Trial action failed.'))
        }
      }
      return {
        code: skipped.size ? 'acceptance-partial' : 'acceptance-passed',
        checked, total: actions.length, verified, skipped: [...skipped],
        message: skipped.size ? 'Trial only checked supported actions. Verify remaining behavior manually.' : 'Recipe result verified using sample notes.'
      }
    })
  } catch (error) {
    return {
      code: 'acceptance-failed', checked,
      message: (error instanceof Error ? error.message : 'Isolated plugin trial failed.').slice(0, 500)
    }
  }
}
