import { createHash } from 'node:crypto'
import type { PluginJsonValue } from '@shared/plugin-platform'
import { canonicalJson } from '../plugin-platform/revision-package'

const PLUGIN_QUERIES = new Set([
  'knowbook.inspect_capabilities',
  'knowbook.inspect_ui_slots',
  'plugins.inspect_capabilities',
  'plugins.inspect_standard_modules',
  'plugins.list',
  'plugins.inspect',
  'plugins.validate_revision',
  'plugins.preview_revision',
  'plugins.read_diagnostics'
])

const MAX_REPEATED_STEPS = 3

function queryKey(tool: string, args: PluginJsonValue): string {
  // Match the host's ID normalization and default page/diagnostic arguments.
  if (!args || typeof args !== 'object' || Array.isArray(args)) return canonicalJson([tool, args])
  const normalized = { ...args }
  for (const field of ['pluginId', 'revisionId']) {
    const id = normalized[field]
    if (typeof id === 'string') normalized[field] = id.trim()
  }
  if (tool === 'plugins.preview_revision') normalized.sourceOffset ??= 0
  if (tool === 'plugins.read_diagnostics') normalized.limit ??= 100
  return canonicalJson([tool, normalized])
}

/** One agent run only. Always perform reads so an external change is observable. */
export class PluginQueryGuard {
  private readonly fingerprints = new Map<string, string>()
  private repeatedSteps = 0
  private stepHasRepeat = false
  private stepHasProgress = false

  record(
    tool: string,
    args: PluginJsonValue,
    result: { status: 'succeeded' | 'failed' | 'awaiting-approval'; value: PluginJsonValue }
  ): PluginJsonValue {
    if (tool === 'plugins.define_recipe' && result.status === 'succeeded' && result.value &&
        typeof result.value === 'object' && !Array.isArray(result.value) && result.value.alreadyActive === true) {
      this.stepHasRepeat = true
      return result.value
    }
    if (!PLUGIN_QUERIES.has(tool) || result.status === 'awaiting-approval') {
      // Writes (even a failed activation) can change revision or runtime state.
      this.fingerprints.clear()
      this.stepHasProgress = true
      return result.value
    }
    const key = queryKey(tool, args)
    // Keep only digests, not another copy of potentially large previews and logs.
    const fingerprint = createHash('sha256').update(canonicalJson([result.status, result.value])).digest('hex')
    if (this.fingerprints.get(key) !== fingerprint) {
      this.fingerprints.set(key, fingerprint)
      this.stepHasProgress = true
      return result.value
    }
    this.stepHasRepeat = true
    if (result.status === 'failed') return result.value
    return {
      unchanged: true,
      message: 'Identical query and result in this turn. Use the earlier result to proceed or ask for clarification.'
    }
  }

  /** Evaluate a whole model response, including any later write in the same batch. */
  finishStep(): boolean {
    this.repeatedSteps = this.stepHasRepeat && !this.stepHasProgress ? this.repeatedSteps + 1 : 0
    this.stepHasRepeat = false
    this.stepHasProgress = false
    return this.repeatedSteps >= MAX_REPEATED_STEPS
  }
}
