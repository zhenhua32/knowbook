import { isDeepStrictEqual } from 'node:util'
import type {
  ComparePluginV2RevisionsInput,
  PluginV2RevisionComparison,
  PluginV2RevisionSummary,
  PluginV2TextDiff
} from '@shared/contracts'
import type { PluginPlatformScope, PluginV2Manifest } from '@shared/plugin-platform'
import type { PluginRevisionRecord, SqlitePluginPlatformRepository } from './repository'
import type { PluginRevisionStore } from './revision-store'

function permissionChanges(before: PluginV2Manifest, after: PluginV2Manifest) {
  const keys = (manifest: PluginV2Manifest) => new Set(manifest.permissions.map(p => p.capability + '@' + p.version))
  const old = keys(before)
  const next = keys(after)
  return {
    added: [...next].filter(id => !old.has(id)).sort(),
    removed: [...old].filter(id => !next.has(id)).sort(),
    retained: [...old].filter(id => next.has(id)).sort()
  }
}

export function summarizeRevision(
  revision: PluginRevisionRecord,
  previous?: PluginRevisionRecord
): PluginV2RevisionSummary['changes'] {
  if (!previous) return undefined
  const from = previous.manifest
  const to = revision.manifest
  const permissions = permissionChanges(from, to)
  return {
    renamed: from.name !== to.name,
    description: from.description !== to.description,
    modules: !isDeepStrictEqual(from.standardModules, to.standardModules),
    stateSchema: previous.stateSchemaVersion !== revision.stateSchemaVersion,
    addedPermissions: permissions.added.length,
    removedPermissions: permissions.removed.length
  }
}

const MAX_LINES = 180
const MAX_CHARS = 24_000

/** Skip the identical prefix before bounding either side, including for minified workers. */
export function compareText(before: string, after: string): PluginV2TextDiff {
  if (before === after) return { truncated: false, lines: [] }
  let offset = 0, start = 0, line = 1
  while (offset < before.length && before[offset] === after[offset]) {
    if (before[offset++] === '\n') { start = offset; line++ }
  }
  const clipped = offset - start > 512
  if (clipped) {
    start = offset - 80
    if (/[\uDC00-\uDFFF]/.test(before[start])) start--
  }
  let truncated = clipped
  function window(text: string) {
    let end = Math.min(text.length, start + MAX_CHARS)
    if (end < text.length) {
      truncated = true
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
    }
    if (end === start) return []
    const lines = text.slice(start, end).split('\n', MAX_LINES + 1)
    if (end === text.length && lines.length <= MAX_LINES && lines.at(-1) === '' &&
        before.endsWith('\n') && after.endsWith('\n')) lines.pop()
    if (lines.length > MAX_LINES) {
      truncated = true
      lines.length = MAX_LINES
    }
    return lines
  }
  const a = window(before), b = window(after)
  // A bounded longest common subsequence keeps additions from shifting every later line.
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const lines: PluginV2TextDiff['lines'] = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++
      j++
    } else if (j === b.length || (i < a.length && table[i + 1][j] >= table[i][j + 1])) {
      lines.push({ kind: 'removed', number: line + i, text: a[i] })
      i++
    } else {
      lines.push({ kind: 'added', number: line + j, text: b[j] })
      j++
    }
  }
  return { truncated, lines }
}

/** Read only the two immutable packages from this installation's plugin. Never run code. */
export function compareRevisions(
  repository: SqlitePluginPlatformRepository,
  store: PluginRevisionStore,
  scope: Extract<PluginPlatformScope, { kind: 'workspace' }>,
  input: ComparePluginV2RevisionsInput
): PluginV2RevisionComparison {
  const { pluginId, fromRevisionId, toRevisionId } = input
  const definition = repository.getDefinition(pluginId)
  if (definition?.source !== 'dynamic' || definition.id !== pluginId || !repository.getInstallationForScope(pluginId, scope)) {
    throw new Error('请选择当前工作区已安装的动态插件。')
  }
  if (fromRevisionId === toRevisionId) throw new Error('请选择两个不同的版本。')
  for (const id of [fromRevisionId, toRevisionId]) {
    const record = repository.getRevision(id)
    if (!record || record.id !== id || record.pluginId !== pluginId) {
      throw new Error('所选版本不存在或不属于当前插件。')
    }
  }
  const from = store.load(fromRevisionId)
  const to = store.load(toRevisionId)
  if (from.manifest.id !== pluginId || to.manifest.id !== pluginId) throw new Error('插件版本清单不匹配。')
  const paths = new Set([...Object.keys(from.assets), ...Object.keys(to.assets)])
  const pretty = (value: unknown) => JSON.stringify(value, null, 2)
  return {
    pluginId, fromRevisionId, toRevisionId,
    permissions: permissionChanges(from.manifest, to.manifest),
    worker: compareText(from.workerSource, to.workerSource),
    settings: compareText(pretty(from.views), pretty(to.views)),
    manifest: compareText(pretty(from.manifest), pretty(to.manifest)),
    changedAssets: [...paths].filter(path => !isDeepStrictEqual(from.assets[path], to.assets[path])).sort()
  }
}
