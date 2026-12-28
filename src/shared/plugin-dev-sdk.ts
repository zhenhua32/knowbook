/** Authoring helpers. Run these in the project generator, never import them inside QuickJS. */
import type { PluginV2Manifest } from './plugin-platform'
import type { PluginUiSlot, PluginViewContributionValue, PluginViewNode, PluginViewTone } from './plugin-ui'

export type { PluginV2Manifest, PluginRevisionPackageInput } from './plugin-platform'
export type { PluginUiSlot, PluginViewNode, PluginViewSpec } from './plugin-ui'
export type { FullTrustRendererPluginInitializer, FullTrustPluginContext } from './system-plugin-sdk'

export interface PluginViewEntry {
  descriptor: { slot: PluginUiSlot; id: string; order?: number }
  value: PluginViewContributionValue
}

export interface PluginViewLayout {
  contributions: PluginViewEntry[]
}

export interface DeclarativePluginContext {
  manifest: PluginV2Manifest
  views: PluginViewLayout
}

/** Constructors produce serializable ViewSpec v1 values, not React components or executable source. */
export const ui = {
  text(text: string, tone: PluginViewTone = 'default'): PluginViewNode {
    return { type: 'text', text, tone }
  },
  badge(label: string, tone: PluginViewTone = 'info'): PluginViewNode {
    return { type: 'badge', label, tone }
  },
  button(label: string, handler: string): PluginViewNode {
    return { type: 'button', variant: 'primary', label, action: { handler } }
  },
  stack(...children: PluginViewNode[]): PluginViewNode {
    return { type: 'stack', gap: 10, children }
  },
  row(...children: PluginViewNode[]): PluginViewNode {
    return { type: 'row', gap: 8, children }
  },
  slot(slot: PluginUiSlot, id: string, root: PluginViewNode): PluginViewEntry {
    return { descriptor: { slot, id }, value: { kind: 'view', view: { version: 1, root } } }
  },
  layout(...contributions: PluginViewEntry[]): PluginViewLayout {
    return { contributions }
  }
}
