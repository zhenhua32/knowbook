import type { PluginJsonValue, PluginV2Manifest } from './plugin-platform'

/** A local, unsigned source copy, distinct from signed marketplace packages. */
export const SHARED_PLUGIN_FORMAT = 'knowbook-shared-plugin-v2'
export const MAX_SHARED_PLUGIN_BYTES = 40 * 1024 * 1024

export interface SharedPluginPreview {
  requestId: string
  originalPluginId: string
  originalRevisionId: string
  revisionId: string
  manifest: PluginV2Manifest
  sizeBytes: number
  assetPaths: string[]
  workerSource: string
  views: PluginJsonValue
  warnings: string[]
}

export interface ResolveSharedPluginInput {
  requestId: string
  revisionId: string
  decision: 'confirm' | 'cancel'
}
