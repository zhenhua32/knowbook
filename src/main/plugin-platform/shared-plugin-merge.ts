import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import semver from 'semver'
import type { PluginJsonValue, PluginRevisionPackage } from '@shared/plugin-platform'
import type { PreviewSharedPluginUpgradeInput, SharedPluginUpgradePreview } from '@shared/plugin-sharing'
import { buildPluginRecipe, readEditableRecipe } from '../assistant/plugin-recipes'
import { buildPluginRevisionPackage } from './revision-package'
import type { PluginShareOrigin } from './repository'

type Fields = Record<string, PluginJsonValue>
type Base = {
  manifest: Fields
  views: PluginJsonValue
  worker: string
  assets: Record<string, string>
  recipe: Fields | null
}

function digest(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex')
}

function snapshot(revision: PluginRevisionPackage): Base {
  const { version, id, ...manifest } = revision.manifest
  // Only digests of opaque files are needed. Never duplicate binary payloads or private runtime state in SQLite.
  return JSON.parse(JSON.stringify({
    manifest, views: revision.views, worker: digest(revision.workerSource),
    assets: Object.fromEntries(Object.entries(revision.assets).map(([path, bytes]) => [path, digest(bytes)])),
    recipe: readEditableRecipe(revision)
  })) as Base
}

export function shareOrigin(sourceKey: string | null, source: PluginRevisionPackage, copy: PluginRevisionPackage): PluginShareOrigin {
  return {
    sourceKey, sourcePluginId: source.manifest.id, sourceRevisionId: source.revisionId,
    baselineJson: JSON.stringify(snapshot(copy))
  }
}

type Value = PluginJsonValue | undefined
function record(value: Value): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function summarize(value: Value) {
  if (value === undefined) return '—'
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > 300 ? text.slice(0, 300) + '…' : text
}

export function mergeSharedPlugin(
  origin: PluginShareOrigin | null, local: PluginRevisionPackage, incoming: PluginRevisionPackage,
  choices: PreviewSharedPluginUpgradeInput['choices'] = {}
): { report: SharedPluginUpgradePreview; revision?: PluginRevisionPackage } {
  const base: Base | null = origin ? JSON.parse(origin.baselineJson) : null
  if (origin && !base) throw new Error('无法读取上次导入的配置，请改为安装独立副本。')
  const ours = snapshot(local)
  const theirs = snapshot(incoming)
  const report: SharedPluginUpgradePreview = {
    retained: [], incoming: [], conflicts: [], addedPermissions: [], removedPermissions: []
  }
  let unresolved = false
  function merge(path: string, previous: Value, current: Value, next: Value): Value {
    if (isDeepStrictEqual(current, next)) return current
    // Objects are merged per key. Arrays (especially permission lists), worker.js and
    // each individual asset stay atomic so ambiguous changes require a decision.
    if ((!base || record(previous)) && record(current) && record(next)) {
      const old = record(previous) ? previous : {}
      const result: Fields = Object.create(null)
      for (const key of new Set([...Object.keys(old), ...Object.keys(current), ...Object.keys(next)])) {
        const field = (obj: Fields) => Object.hasOwn(obj, key) ? obj[key] : undefined
        const child = merge(path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'),
          field(old), field(current), field(next))
        if (child !== undefined) result[key] = child
      }
      return result
    }
    if (report.retained.length + report.incoming.length + report.conflicts.length >= 512) {
      throw new Error('本次变更过多，请改为导入独立副本。')
    }
    // Without a recorded common base even additions/deletions must be explicitly selected.
    if (base && isDeepStrictEqual(current, previous)) {
      report.incoming.push(path)
      return next
    }
    if (base && isDeepStrictEqual(next, previous)) {
      report.retained.push(path)
      return current
    }
    report.conflicts.push({ path, base: summarize(previous), local: summarize(current), incoming: summarize(next) })
    const choice = Object.hasOwn(choices, path) ? choices[path] : undefined
    if (choice !== 'local' && choice !== 'incoming') unresolved = true
    return choice === 'incoming' ? next : current
  }

  const id = local.manifest.id
  const version = semver.gt(incoming.manifest.version, local.manifest.version)
    ? incoming.manifest.version : semver.inc(local.manifest.version, 'patch')!
  if (ours.recipe && theirs.recipe && ours.recipe.kind === theirs.recipe.kind &&
      (!base || base.recipe?.kind === ours.recipe.kind)) {
    const settings = merge('recipe', base?.recipe, ours.recipe, theirs.recipe) as Fields
    if (unresolved) return { report }
    // Regenerate only if all three complete packages match a host-owned template.
    const rebuilt = buildPluginRecipe(settings)
    const revision = buildPluginRevisionPackage({
      ...rebuilt, manifest: { ...(rebuilt.manifest as object), id, version }
    }).package
    return { report, revision }
  }

  const manifest = merge('manifest', base?.manifest, ours.manifest, theirs.manifest) as Fields
  const worker = merge('worker.js', base?.worker, ours.worker, theirs.worker)
  if (report.conflicts.some(item => item.path === 'worker.js')) {
    report.workerConflict = { local: local.workerSource, incoming: incoming.workerSource }
  }
  const views = merge('views', base?.views, ours.views, theirs.views)
  const files = merge('assets', base?.assets, ours.assets, theirs.assets) as Fields
  if (unresolved) return { report }
  const revision = buildPluginRevisionPackage({
    manifest: { ...manifest, id, version },
    workerSource: worker === ours.worker ? local.workerSource : incoming.workerSource,
    views,
    assets: Object.fromEntries(Object.entries(files).map(([path, hash]) => [
      path, hash === ours.assets[path] ? local.assets[path] : incoming.assets[path]
    ]))
  }).package
  return { report, revision }
}
