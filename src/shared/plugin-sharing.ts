import type { PluginJsonValue, PluginV2Manifest } from './plugin-platform'

/** Local source sharing is independent from publisher trust and marketplace signatures. */
export const SHARED_PLUGIN_FORMAT = 'knowbook-shared-plugin-v2'
export const MAX_SHARED_PLUGIN_BYTES = 40 * 1024 * 1024

export interface SharedPluginContent {
  revisionId: string
  manifest: PluginV2Manifest
  sizeBytes: number
  assetPaths: string[]
  workerSource: string
  views: PluginJsonValue
  warnings: string[]
}

export interface SharedPluginPreview extends SharedPluginContent {
  requestId: string
  originalPluginId: string
  originalRevisionId: string
  /** A matching key proves continuity only, never publisher trust. */
  sourceKey?: string
  upgrades?: SharedPluginTarget[]
}

export interface SharedPluginTarget {
  pluginId: string
  name: string
  fromRevisionId: string
  baseRevisionId: string
}

export interface PreviewSharedPluginUpgradeInput {
  requestId: string
  pluginId: string
  fromRevisionId: string
  choices?: Record<string, 'local' | 'incoming'>
}

export interface SharedPluginUpgradePreview {
  retained: string[]
  incoming: string[]
  conflicts: Array<{ path: string; base: string; local: string; incoming: string }>
  addedPermissions: string[]
  removedPermissions: string[]
  workerConflict?: { local: string; incoming: string }
  candidate?: SharedPluginContent
}

export interface ResolveSharedPluginInput {
  requestId: string
  revisionId: string
  decision: 'confirm' | 'cancel'
  upgrade?: { pluginId: string; fromRevisionId: string; addedPermissions?: string[] }
}
