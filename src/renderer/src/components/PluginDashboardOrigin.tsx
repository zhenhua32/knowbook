import type { ReactNode } from 'react'
import type { PluginV2InstallationSummary } from '@shared/contracts'
import type { PluginUiContribution } from '@shared/plugin-ui'
import { shortPluginId, sourceLabel } from '../plugin-identity'
import { WorkspaceIcon } from './WorkspaceIcon'

export type DashboardPluginLinks = {
  installations: readonly PluginV2InstallationSummary[]
  isZh: boolean
  openDetails: (pluginId: string) => void
}

export function PluginDashboardOrigin({ pluginId, owner, dashboard, fallback = null }: {
  pluginId: string
  owner?: PluginUiContribution['owner']
  dashboard?: DashboardPluginLinks
  fallback?: ReactNode
}) {
  const plugin = dashboard?.installations.find(item => item.pluginId === pluginId)
  if (!dashboard || plugin?.source !== 'dynamic' || !plugin.activeRunId || !plugin.currentRevisionId) return fallback
  if (owner && (owner.scope.kind !== 'workspace' || plugin.pluginId !== owner.pluginId
      || plugin.activeRunId !== owner.runId || plugin.currentRevisionId !== owner.revisionId)) return fallback
  const { installations, isZh, openDetails } = dashboard
  return (
    <button className="plugin-dashboard-origin" data-plugin-id={pluginId} type="button"
      title={pluginId} onClick={() => openDetails(pluginId)}>
      <strong>{plugin.name}</strong>
      <span>{sourceLabel(plugin, isZh)}</span>
      <code>#{shortPluginId(pluginId, installations)}</code>
      <span className="plugin-dashboard-manage">{isZh ? '管理插件' : 'Manage plugin'} <WorkspaceIcon name="arrow" size={14} /></span>
    </button>
  )
}
