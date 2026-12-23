import type { AppMessageHandler } from '../notify'
import type { ComponentProps, Dispatch, SetStateAction } from 'react'
import type { DocumentDetail, HomeData } from '@shared/contracts'
import type { UiText } from '../i18n'
import { PluginsSection } from '../sections/PluginsSection'
import { usePluginManagement } from './usePluginManagement'

type PluginsSectionProps = ComponentProps<typeof PluginsSection>

type UsePluginsDomainParams = {
  flushPendingChanges: () => Promise<boolean>
  homeData: HomeData
  onDraftSummaryChange: Dispatch<SetStateAction<string>>
  onHomeDataChange: Dispatch<SetStateAction<HomeData>>
  onMessage: AppMessageHandler
  onSelectedDocumentChange: Dispatch<SetStateAction<DocumentDetail | null>>
  selectedDocument: DocumentDetail | null
  selectedDocumentId: string | null
  ui: UiText
}

export function usePluginsDomain({
  flushPendingChanges,
  homeData,
  onDraftSummaryChange,
  onHomeDataChange,
  onMessage,
  onSelectedDocumentChange,
  selectedDocument,
  selectedDocumentId,
  ui
}: UsePluginsDomainParams) {
  const pluginDashboardCards = homeData.pluginDashboardCards ?? []
  const pluginDocumentActions = homeData.pluginDocumentActions ?? []
  const pluginV2Installations = homeData.pluginV2Installations ?? []
  const systemPluginInstallRequests = homeData.systemPluginInstallRequests ?? []
  const systemPlugins = homeData.systemPlugins ?? []

  const pluginState = usePluginManagement({
    flushPendingChanges,
    selectedDocumentId,
    selectedDocument,
    ui,
    onHomeDataChange,
    onSelectedDocumentChange,
    onDraftSummaryChange,
    onMessage
  })

  const sectionProps: PluginsSectionProps = {
    onRemovePluginV2: (plugin) => {
      void pluginState.removePluginV2(plugin)
    },
    onSetPluginV2Enabled: (plugin, enabled) => {
      void pluginState.setPluginV2Enabled(plugin, enabled)
    },
    pluginBusyId: pluginState.pluginBusyId,
    pluginInventoryBusy: pluginState.pluginInventoryBusy,
    pluginV2Installations,
    systemPluginInstallRequests,
    systemPlugins,
    onInstallSystemPluginFromFolder: onPrepared => {
      void pluginState.installSystemPluginFromFolder(onPrepared, systemPluginInstallRequests.map(request => request.id))
    },
    onSetSystemPluginEnabled: (plugin, enabled) => {
      void pluginState.setSystemPluginEnabled(plugin, enabled)
    },
    onRecoverSystemPlugin: (plugin) => {
      void pluginState.recoverSystemPlugin(plugin)
    },
    onUninstallSystemPlugin: (plugin, preserveData) => pluginState.uninstallSystemPlugin(plugin, preserveData),
    onRollbackSystemPlugin: (plugin, packageId) => {
      void pluginState.rollbackSystemPlugin(plugin, packageId)
    },
    onStartSystemPluginService: (plugin) => {
      void pluginState.startSystemPluginService(plugin)
    },
    onStopSystemPluginService: (plugin) => {
      void pluginState.stopSystemPluginService(plugin)
    },
    onRequestSystemPluginOsPersistence: (plugin) => {
      void pluginState.requestSystemPluginOsPersistence(plugin)
    },
    onResolveSystemPluginOsPersistence: (plugin, decision, acknowledgeSystemStartup) => {
      void pluginState.resolveSystemPluginOsPersistence(
        plugin,
        decision,
        acknowledgeSystemStartup
      )
    },
    onRemoveSystemPluginOsPersistence: (plugin) => {
      void pluginState.removeSystemPluginOsPersistence(plugin)
    },
    onOpenSystemPluginDirectory: (plugin, target) => {
      void pluginState.openSystemPluginDirectory(plugin, target)
    },
    onRestartInSystemPluginSafeMode: () => {
      void pluginState.restartInSystemPluginSafeMode()
    },
    onRecoverPluginV2Installation: (pluginId) => {
      void window.knowbook.recoverPluginV2Installation({ pluginId }).then(async () => {
        const refreshed = await window.knowbook.getPluginHomeData()
        onHomeDataChange((current) => ({ ...current, ...refreshed }))
        onMessage('插件隔离状态已解除；重新激活仍需新的审批。')
      }).catch((error: unknown) => {
        onMessage(error instanceof Error ? error.message : 'Plugin recovery failed.', 'error')
      })
    },
    onResolveSystemPluginInstallRequest: (requestId, pluginId, artifactSha256, decision, acknowledgeSystemAccess) => {
      void window.knowbook.resolveSystemPluginInstallRequest({
        requestId,
        pluginId,
        artifactSha256,
        decision,
        acknowledgeSystemAccess
      }).then(async () => {
        const refreshed = await window.knowbook.getPluginHomeData()
        onHomeDataChange((current) => ({ ...current, ...refreshed }))
        onMessage(decision === 'confirm'
          ? '系统插件已确认，将在应用重启后的系统安装阶段处理；当前进程未加载任何原生代码。'
          : '系统插件安装请求已取消。')
      }).catch((error: unknown) => {
        onMessage(error instanceof Error ? error.message : 'System plugin confirmation failed.', 'error')
      })
    },
    aiEnabled: homeData.aiConfig.enabled,
    hasApiKey: homeData.aiConfig.hasApiKey,
    ui
  }

  return {
    ...pluginState,
    pluginDashboardCards,
    pluginDocumentActions,
    sectionProps
  }
}
