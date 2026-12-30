import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type {
  PluginV2Preview, PluginV2PreviewAction, PluginV2PreviewStep, PreviewPluginV2Input, RunPluginV2PreviewInput
} from '@shared/contracts'
import type { PluginJsonValue, PluginRevisionPackage } from '@shared/plugin-platform'
import { isPluginUiSlot, validatePluginUiContribution } from '@shared/plugin-ui'
import type { NoNodePluginRuntimeFactory } from './activation-coordinator'
import { openPluginTrial, type TrialSession } from './plugin-trial'
import { clonePluginRuntimeJson } from './runtime-json'
import { materializeViewAssets } from './ui-materializer'

type Preview = {
  target: PreviewPluginV2Input
  trial: ReturnType<typeof openPluginTrial>
  sequence: number
  pending?: Promise<PluginV2PreviewStep>
}

function actionIndex(session: TrialSession, step: PluginV2PreviewAction) {
  return session.actions.findIndex(action => {
    if (step?.slot !== action.slot || step.contributionId !== action.contributionId ||
        step.handler !== action.handler) return false
    const payload = action.payload as Record<string, PluginJsonValue>
    const control = payload.control as { id: string; value: string | boolean } | null
    return isDeepStrictEqual(step.arguments ?? null, payload.arguments ?? null) &&
      (control ? step.control?.id === control.id && typeof step.control.value === typeof control.value
        : step.control === undefined)
  })
}

// Each pane owns a separate QuickJS realm, capability broker and in-memory store.
// Only the action being performed crosses IPC. No action log is retained or replayed.
export class PluginPreviewSessions {
  private readonly sessions = new Map<string, Preview>()

  async open(revision: PluginRevisionPackage, factory: NoNodePluginRuntimeFactory,
    currentRevisionId: string | null): Promise<PluginV2Preview> {
    if (this.sessions.size >= 2) throw new Error('Too many concurrent plugin previews.')
    const sessionId = randomUUID()
    const target = { pluginId: revision.manifest.id, revisionId: revision.revisionId }
    const trial = openPluginTrial(revision, factory, true)
    this.sessions.set(sessionId, { target, trial, sequence: 0 })
    try {
      const session = await trial
      if (!this.sessions.has(sessionId)) throw new Error('Plugin preview closed.')
      const views: PluginV2Preview['views'] = []
      const documents = session.actions.filter(action => action.document).map(({ contributionId, handler, label }) =>
        ({ id: contributionId, handler, label }))
      for (const { descriptor: { slot, id }, value } of session.contributions) {
        if (!isPluginUiSlot(slot)) continue
        const ui = validatePluginUiContribution(slot, value).value
        if (ui.kind === 'view') views.push({ slot, id, root: materializeViewAssets(ui.view, revision.assets).root })
      }
      return {
        sessionId, revisionId: target.revisionId, currentRevisionId,
        name: revision.manifest.name, version: revision.manifest.version,
        views, documents, skipped: [...session.skipped]
      }
    } catch (error) {
      await this.close(sessionId)
      throw error
    }
  }

  async run(input: RunPluginV2PreviewInput, validate: (target: PreviewPluginV2Input) => void) {
    const entry = this.sessions.get(input?.sessionId)
    if (!entry || entry.pending || input.sequence !== entry.sequence) {
      throw new Error('Unknown, busy or stale plugin preview.')
    }
    validate(entry.target)
    const step = clonePluginRuntimeJson(input.action, 'Preview action') as unknown as PluginV2PreviewAction
    const { sessionId } = input
    entry.pending = entry.trial.then(async session => {
      if (!this.sessions.has(sessionId)) throw new Error('Plugin preview closed.')
      const index = actionIndex(session, step)
      if (index < 0) throw new Error('Unknown or stale preview action.')
      const outcome = await session.invoke(index, step.control && { id: step.control.id, value: step.control.value })
      return { sequence: ++entry.sequence, skipped: [...session.skipped], outcome }
    })
    try {
      return await entry.pending
    } finally {
      entry.pending = undefined
    }
  }

  async close(sessionId: string) {
    const entry = this.sessions.get(sessionId)
    if (!entry) return
    this.sessions.delete(sessionId)
    // Let an in-flight handler settle before releasing its broker and SQLite handle.
    await entry.pending?.catch(() => {})
    const session = await entry.trial.catch(() => undefined)
    await session?.close()
  }

  async clear() {
    await Promise.allSettled([...this.sessions.keys()].map(id => this.close(id)))
  }
}
