import { isDeepStrictEqual } from 'node:util'
import type { PluginV2Preview, PluginV2PreviewAction } from '@shared/contracts'
import type { PluginJsonValue, PluginRevisionPackage } from '@shared/plugin-platform'
import { isPluginUiSlot, validatePluginUiContribution } from '@shared/plugin-ui'
import type { NoNodePluginRuntimeFactory } from './activation-coordinator'
import { withPluginTrial } from './plugin-trial'
import { clonePluginRuntimeJson } from './runtime-json'
import { materializeViewAssets } from './ui-materializer'

const MAX_PREVIEW_STEPS = 6

// Replay a short interaction in a fresh workspace. No live renderer handles,
// pending grants, private state or long-running realms survive the IPC call.
export async function previewPluginRevision(
  revision: PluginRevisionPackage, factory: NoNodePluginRuntimeFactory,
  currentRevisionId: string | null, steps: PluginV2PreviewAction[] = []
): Promise<PluginV2Preview> {
  if (!Array.isArray(steps) || steps.length > MAX_PREVIEW_STEPS) throw new Error('Plugin preview limit reached.')
  clonePluginRuntimeJson(steps, 'Preview actions')
  return withPluginTrial(revision, factory, async session => {
    const views: PluginV2Preview['views'] = []
    const documents = session.actions.filter(action => action.document).map(({ contributionId, handler, label }) =>
      ({ id: contributionId, handler, label }))
    for (const { descriptor: { slot, id }, value } of session.contributions) {
      if (!isPluginUiSlot(slot)) continue
      const ui = validatePluginUiContribution(slot, value).value
      if (ui.kind === 'view') views.push({ slot, id, root: materializeViewAssets(ui.view, revision.assets).root })
    }
    let outcome: PluginV2Preview['outcome']
    const deadline = Date.now() + 6000
    for (const step of steps) {
      if (Date.now() > deadline) throw new Error('Plugin preview took too long. Reset to try again.')
      const index = session.actions.findIndex(action => {
        if (step?.slot !== action.slot || step.contributionId !== action.contributionId ||
            step.handler !== action.handler) return false
        const payload = action.payload as Record<string, PluginJsonValue>
        const control = payload.control as { id: string; value: string | boolean } | null
        return isDeepStrictEqual(step.arguments ?? null, payload.arguments ?? null) &&
          (control ? step.control?.id === control.id && typeof step.control.value === typeof control.value
            : step.control === undefined)
      })
      if (index === -1) throw new Error('Unknown or stale preview action.')
      outcome = await session.invoke(index, step.control && { id: step.control.id, value: step.control.value })
    }
    return {
      revisionId: revision.revisionId, currentRevisionId,
      name: revision.manifest.name, version: revision.manifest.version,
      views, documents, skipped: [...session.skipped], remaining: MAX_PREVIEW_STEPS - steps.length,
      ...(outcome ? { outcome } : {})
    }
  }, true)
}
