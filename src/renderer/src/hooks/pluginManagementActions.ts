import type { AppMessageHandler } from '../notify'
import { confirmAction } from '../confirmAction'
import type { Dispatch, SetStateAction } from 'react'
import type {
  DocumentDetail,
  HomeData,
  PluginDocumentAction,
  PluginV2InstallationSummary,
  SystemPluginSummary
} from '@shared/contracts'
import type { UiText } from '../i18n'

export type UsePluginManagementParams = {
  flushPendingChanges: () => Promise<boolean>
  selectedDocumentId: string | null
  selectedDocument: DocumentDetail | null
  ui: UiText
  onHomeDataChange: Dispatch<SetStateAction<HomeData>>
  onSelectedDocumentChange: (detail: DocumentDetail | null) => void
  onDraftSummaryChange: (summary: string) => void
  onMessage: AppMessageHandler
}

export type PluginManagementContext = UsePluginManagementParams & {
  setPluginBusyId: (value: string | null) => void
  setPluginActionBusyKey: (value: string | null) => void
  setPluginInventoryBusy: (value: boolean) => void
}

/** Imperative plugin management is loaded only after a user requests an action. */
export function createPluginManagementActions({
  selectedDocumentId, selectedDocument, ui, onHomeDataChange,
  onSelectedDocumentChange, onDraftSummaryChange, onMessage,
  setPluginBusyId, setPluginActionBusyKey, setPluginInventoryBusy
}: PluginManagementContext) {
  const refreshPluginHomeData = async () => {
    const refreshed = await window.knowbook.getPluginHomeData()
    onHomeDataChange((current) => ({ ...current, ...refreshed }))
    return refreshed
  }
  const setPluginV2Enabled = async (plugin: PluginV2InstallationSummary, enabled: boolean) => {
    if (enabled && plugin.reauthorizationPermissions && plugin.currentRevisionId) {
      const zh = ui.language === 'zh-CN'
      const revisionId = plugin.currentRevisionId
      const permissions = plugin.reauthorizationPermissions.join(', ') || (zh ? '无' : 'None')
      await confirmAction({
        title: zh ? `重新授权并启用“${plugin.name}”` : `Reauthorize "${plugin.name}"`,
        description: zh
          ? `之前的授权已撤销。允许此版本使用以下权限吗？ ${permissions}`
          : `Previous access was revoked. Allow these permissions for this revision? ${permissions}`,
        note: revisionId,
        tone: 'warning',
        confirmLabel: zh ? '授权并启用' : 'Allow and enable',
        onConfirm: () => applyPluginV2Enabled(plugin, true, revisionId)
      })
      return
    }
    await applyPluginV2Enabled(plugin, enabled)
  }
  const applyPluginV2Enabled = async (plugin: PluginV2InstallationSummary, enabled: boolean, confirmedRevisionId?: string) => {
    setPluginBusyId(plugin.pluginId)
    try {
      await window.knowbook.setPluginV2Enabled({ pluginId: plugin.pluginId, enabled, ...(confirmedRevisionId ? { confirmedRevisionId } : {}) })
      await refreshPluginHomeData()
      onMessage(ui.language === 'zh-CN'
        ? `插件“${plugin.name}”已${enabled ? '启用' : '停用'}。`
        : `Plugin "${plugin.name}" was ${enabled ? 'enabled' : 'disabled'}.`)
    } catch (error) {
      await refreshPluginHomeData().catch(() => undefined)
      onMessage(error instanceof Error ? error.message : (ui.language === 'zh-CN' ? '插件状态更新失败。' : 'Plugin status update failed.'), 'error')
    } finally {
      setPluginBusyId(null)
    }
  }
  const removePluginV2 = async (plugin: PluginV2InstallationSummary) => {
    await confirmAction({ title: ui.language === 'zh-CN' ? `卸载“${plugin.name}”` : `Uninstall "${plugin.name}"`,
      confirmLabel: ui.language === 'zh-CN' ? '卸载插件' : 'Uninstall plugin',
      description: ui.language === 'zh-CN'
        ? `确定卸载“${plugin.name}”吗？插件代码、历史版本、授权和本地状态都会被移除，此操作无法撤销。`
        : `Uninstall "${plugin.name}"? Its code, revision history, grants, and local state will be removed. This cannot be undone.`,
      onConfirm: async () => {
        setPluginBusyId(plugin.pluginId)
        try {
          await window.knowbook.removePluginV2({ pluginId: plugin.pluginId })
          await refreshPluginHomeData()
          onMessage(ui.language === 'zh-CN' ? `插件“${plugin.name}”已卸载。` : `Plugin "${plugin.name}" was uninstalled.`)
        } finally {
          setPluginBusyId(null)
        }
      }
    })
  }
  const installSystemPluginFromFolder = async (onPrepared?: (id: string) => void, previousIds: string[] = []) => {
    setPluginInventoryBusy(true)
    try {
      const request = await window.knowbook.chooseAndPrepareSystemPluginInstall()
      if (!request) return
      const refreshed = await refreshPluginHomeData()
      if (!refreshed.systemPluginInstallRequests.some(item => item.id === request.id && item.status === 'awaiting-confirmation')) return
      onPrepared?.(request.id)
      const duplicate = previousIds.includes(request.id)
      onMessage(ui.language === 'zh-CN'
        ? duplicate ? `“${request.name}”的相同安装包已在等待确认。` : `已检查“${request.name}”，请核对安装包后确认。`
        : duplicate ? `This package for "${request.name}" is already awaiting confirmation.` : `Review the package for "${request.name}" before confirming.`)
    } catch (error) {
      onMessage(error instanceof Error ? error.message : (ui.language === 'zh-CN' ? '系统插件检查失败。' : 'System plugin inspection failed.'), 'error')
    } finally {
      setPluginInventoryBusy(false)
    }
  }
  const setSystemPluginEnabled = async (plugin: SystemPluginSummary, enabled: boolean) => {
    setPluginBusyId(plugin.pluginId)
    try {
      await window.knowbook.setSystemPluginEnabled({ pluginId: plugin.pluginId, enabled })
      await refreshPluginHomeData()
      onMessage(ui.language === 'zh-CN'
        ? `Full Trust 插件“${plugin.name}”已${enabled ? '标记为重启后启用' : '停用'}。`
        : `Full Trust plugin "${plugin.name}" was ${enabled ? 'scheduled to enable after restart' : 'disabled'}.`)
    } catch (error) {
      onMessage(error instanceof Error ? error.message : 'System plugin status update failed.', 'error')
    } finally {
      setPluginBusyId(null)
    }
  }
  const recoverSystemPlugin = async (plugin: SystemPluginSummary) => {
    setPluginBusyId(plugin.pluginId)
    try {
      await window.knowbook.recoverSystemPlugin({ pluginId: plugin.pluginId })
      await refreshPluginHomeData()
      onMessage(ui.language === 'zh-CN' ? '已解除安全停用；插件将在重启后重新尝试启动。' : 'Safe-mode disable was cleared; startup will be retried after restart.')
    } catch (error) {
      onMessage(error instanceof Error ? error.message : 'System plugin recovery failed.', 'error')
    } finally {
      setPluginBusyId(null)
    }
  }
  const uninstallSystemPlugin = async (plugin: SystemPluginSummary, preserveData: boolean) => {
    setPluginBusyId(plugin.pluginId)
    try {
      await window.knowbook.uninstallSystemPlugin({ pluginId: plugin.pluginId, preserveData })
      await refreshPluginHomeData()
      onMessage(ui.language === 'zh-CN'
        ? `已停用并标记为重启后卸载；${preserveData ? '插件数据将保留供重新安装使用。' : '插件专属数据将一并删除。'}`
        : `Disabled and scheduled for uninstall after restart; plugin data will be ${preserveData ? 'retained for reinstall' : 'deleted'}.`)
    } finally {
      setPluginBusyId(null)
    }
  }
  const rollbackSystemPlugin = async (plugin: SystemPluginSummary, packageId: string) => {
    setPluginBusyId(plugin.pluginId)
    try {
      await window.knowbook.rollbackSystemPlugin({ pluginId: plugin.pluginId, packageId })
      await refreshPluginHomeData()
      onMessage(ui.language === 'zh-CN' ? '已选择回滚版本；重启后验证并激活。' : 'Rollback package selected; it will be verified and activated after restart.')
    } catch (error) {
      onMessage(error instanceof Error ? error.message : 'System plugin rollback failed.', 'error')
    } finally {
      setPluginBusyId(null)
    }
  }
  const restartInSystemPluginSafeMode = async () => {
    const label = ui.language === 'zh-CN' ? '安全模式重启' : 'Restart in safe mode'
    await confirmAction({ title: label, tone: 'warning',
      description: ui.language === 'zh-CN'
        ? '将立即重启，并在本次启动中跳过所有 Full Trust 插件。v2 插件不受影响。未保存的内容可能丢失。'
        : 'Restart now and skip every Full Trust plugin for one boot. v2 plugins are unaffected. Unsaved changes may be lost.',
      onConfirm: () => window.knowbook.restartInSystemPluginSafeMode()
    })
  }
  const startSystemPluginService = async (plugin: SystemPluginSummary) => {
    setPluginBusyId(plugin.pluginId)
    try {
      await window.knowbook.startSystemPluginService({ pluginId: plugin.pluginId })
      await refreshPluginHomeData()
      onMessage(ui.language === 'zh-CN' ? '后台服务已启动。' : 'Background service started.')
    } catch (error) {
      onMessage(error instanceof Error ? error.message : 'System plugin service start failed.', 'error')
    } finally {
      setPluginBusyId(null)
    }
  }
  const stopSystemPluginService = async (plugin: SystemPluginSummary) => {
    setPluginBusyId(plugin.pluginId)
    try {
      await window.knowbook.stopSystemPluginService({ pluginId: plugin.pluginId })
      await refreshPluginHomeData()
      onMessage(ui.language === 'zh-CN' ? '后台服务已停止。' : 'Background service stopped.')
    } catch (error) {
      await refreshPluginHomeData().catch(() => undefined)
      onMessage(error instanceof Error ? error.message : 'System plugin service stop failed.', 'error')
    } finally {
      setPluginBusyId(null)
    }
  }
  const requestSystemPluginOsPersistence = async (plugin: SystemPluginSummary) => {
    setPluginBusyId(plugin.pluginId)
    try {
      await window.knowbook.requestSystemPluginOsPersistence({ pluginId: plugin.pluginId })
      await refreshPluginHomeData()
      onMessage(ui.language === 'zh-CN'
        ? '已生成独立的登录启动确认请求；尚未修改系统启动项。'
        : 'A separate login-startup review was created; no OS startup item has been changed yet.')
    } catch (error) {
      onMessage(error instanceof Error ? error.message : 'OS persistence request failed.', 'error')
    } finally {
      setPluginBusyId(null)
    }
  }
  const resolveSystemPluginOsPersistence = async (
    plugin: SystemPluginSummary,
    decision: 'confirm' | 'cancel',
    acknowledgeSystemStartup: boolean
  ) => {
    const record = plugin.osPersistence
    if (!record) return
    setPluginBusyId(plugin.pluginId)
    try {
      await window.knowbook.resolveSystemPluginOsPersistence({
        recordId: record.id,
        pluginId: plugin.pluginId,
        revisionHash: record.revisionHash,
        decision,
        acknowledgeSystemStartup
      })
      await refreshPluginHomeData()
      onMessage(decision === 'confirm'
        ? (ui.language === 'zh-CN' ? '系统登录启动项已登记并校验。' : 'The OS login-startup item was registered and verified.')
        : (ui.language === 'zh-CN' ? '登录启动请求已取消。' : 'The login-startup request was cancelled.'))
    } catch (error) {
      await refreshPluginHomeData().catch(() => undefined)
      onMessage(error instanceof Error ? error.message : 'OS persistence confirmation failed.', 'error')
    } finally {
      setPluginBusyId(null)
    }
  }
  const removeSystemPluginOsPersistence = async (plugin: SystemPluginSummary) => {
    await confirmAction({ title: ui.language === 'zh-CN' ? '移除登录启动项' : 'Remove login-startup item',
      confirmLabel: ui.language === 'zh-CN' ? '移除启动项' : 'Remove startup item', tone: 'warning',
      description: ui.language === 'zh-CN'
        ? `移除 ${plugin.name} 的宿主管理登录启动项吗？仅会删除与已记录命令精确匹配的启动项。`
        : `Remove the host-managed login-startup item for ${plugin.name}? Only an exact recorded target will be removed.`,
      onConfirm: async () => {
        setPluginBusyId(plugin.pluginId)
        try {
          await window.knowbook.removeSystemPluginOsPersistence({ pluginId: plugin.pluginId })
          await refreshPluginHomeData()
          onMessage(ui.language === 'zh-CN' ? '宿主管理的登录启动项已移除。' : 'The host-managed login-startup item was removed.')
        } catch (error) {
          await refreshPluginHomeData().catch(() => undefined)
          throw error
        } finally {
          setPluginBusyId(null)
        }
      }
    })
  }
  const openSystemPluginDirectory = async (
    plugin: SystemPluginSummary,
    target: 'data' | 'logs'
  ) => {
    try {
      if (target === 'data') {
        await window.knowbook.openSystemPluginDataDirectory({ pluginId: plugin.pluginId })
      } else {
        await window.knowbook.openSystemPluginLogDirectory({ pluginId: plugin.pluginId })
      }
    } catch (error) {
      onMessage(error instanceof Error ? error.message : 'System plugin directory could not be opened.', 'error')
    }
  }
  const runPluginDocumentAction = async (action: PluginDocumentAction) => {
    if (!selectedDocumentId) {
      return
    }

    const actionKey = `${action.pluginId}:${action.id}`
    setPluginActionBusyKey(actionKey)

    try {
      const result = await window.knowbook.runPluginDocumentAction({
        pluginId: action.pluginId,
        actionId: action.id,
        documentId: selectedDocumentId
      })

      const [refreshedHome, refreshedDetail] = await Promise.all([
        result.refreshDocument ? window.knowbook.getHomeData() : window.knowbook.getPluginHomeData(),
        result.refreshDocument ? window.knowbook.getDocumentDetail(selectedDocumentId) : Promise.resolve(selectedDocument)
      ])

      onHomeDataChange((current) => ({ ...current, ...refreshedHome }))
      if (result.refreshDocument) {
        onSelectedDocumentChange(refreshedDetail)
        onDraftSummaryChange(refreshedDetail?.summary ?? '')
      }
      onMessage(result.message)
    } catch (error) {
      const message = error instanceof Error ? error.message : ui.pluginActionFailed
      onMessage(message, 'error')
    } finally {
      setPluginActionBusyKey(null)
    }
  }
  return {
    installSystemPluginFromFolder,
    removePluginV2,
    setPluginV2Enabled,
    setSystemPluginEnabled,
    recoverSystemPlugin,
    uninstallSystemPlugin,
    rollbackSystemPlugin,
    startSystemPluginService,
    stopSystemPluginService,
    requestSystemPluginOsPersistence,
    resolveSystemPluginOsPersistence,
    removeSystemPluginOsPersistence,
    openSystemPluginDirectory,
    restartInSystemPluginSafeMode,
    runPluginDocumentAction
  }
}
