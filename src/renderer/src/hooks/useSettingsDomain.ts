import type { AppMessageHandler } from '../notify'
import type { ComponentProps } from 'react'
import type { AiDomainState } from '../types/appDomains'
import { DashboardSettingsSection } from '../sections/DashboardSettingsSection'
import { useSettingsState } from './useSettingsState'

type DashboardSettingsSectionProps = ComponentProps<typeof DashboardSettingsSection>

export type UseSettingsDomainParams = Pick<DashboardSettingsSectionProps,
  'aiEndpoint' | 'isSettingsPage' | 'isZh' | 'loading' | 'onBackupNow' | 'onOpenDocument' | 'onOpenPlugins'
  | 'onRestoreBackup' | 'onUiLanguageChange' | 'recentDocuments' | 'summary' | 'ui' | 'uiLanguage'> & {
  ai: AiDomainState
  onMessage: AppMessageHandler
}

export function useSettingsDomain({ ai, onMessage, ...page }: UseSettingsDomainParams) {
  const settingsState = useSettingsState({
    isSettingsPageActive: page.isSettingsPage,
    ui: page.ui,
    onMessage
  })

  const sectionProps: DashboardSettingsSectionProps = {
    ...page,
    aiApiKeyDraft: ai.aiApiKeyDraft,
    aiAutoSummaryOnSaveDraft: ai.aiAutoSummaryOnSaveDraft,
    aiBaseUrlDraft: ai.aiBaseUrlDraft,
    aiEnabledDraft: ai.aiEnabledDraft,
    aiRelatedNotesEnabledDraft: ai.aiRelatedNotesEnabledDraft,
    aiModelDraft: ai.aiModelDraft,
    aiTimeoutSecondsDraft: ai.aiTimeoutSecondsDraft,
    aiSaving: ai.aiSaving,
    aiClearingApiKey: ai.aiClearingApiKey,
    aiSaveError: ai.aiSaveError,
    aiSettingsDirty: ai.aiSettingsDirty,
    onResetAiSettingsDraft: ai.resetAiSettingsDraft,
    onAiApiKeyChange: ai.setAiApiKeyDraft,
    onClearAiApiKey: ai.clearAiApiKey,
    onAiAutoSummaryOnSaveChange: ai.setAiAutoSummaryOnSaveDraft,
    onAiBaseUrlChange: ai.setAiBaseUrlDraft,
    onAiEnabledChange: ai.setAiEnabledDraft,
    onAiRelatedNotesEnabledChange: ai.setAiRelatedNotesEnabledDraft,
    onAiModelChange: ai.setAiModelDraft,
    onAiTimeoutSecondsChange: ai.setAiTimeoutSecondsDraft,
    onSaveAiConfig: ai.saveAiConfig,
    appUpdateRefreshing: settingsState.appUpdateRefreshing,
    appUpdateState: settingsState.appUpdateState,
    appUpdateLoading: settingsState.appUpdateLoading,
    appUpdateLoadError: settingsState.appUpdateLoadError,
    appUpdateCheckError: settingsState.appUpdateCheckError,
    appUpdateCanCheck: settingsState.appUpdateCanCheck,
    onCheckForAppUpdates: settingsState.checkForAppUpdates,
    onReloadAppUpdateState: settingsState.reloadAppUpdateState,
    onInstallAppUpdate: () => {
      void settingsState.installAppUpdate()
    },
    onCopyWebClipBridgeEndpoint: settingsState.copyWebClipBridgeEndpoint,
    onCopyWebClipBridgeToken: settingsState.copyWebClipBridgeToken,
    onRegenerateWebClipBridgeToken: () => settingsState.saveWebClipBridgeSettings(true),
    onSaveWebClipBridgeSettings: () => settingsState.saveWebClipBridgeSettings(false),
    onReloadWebClipBridgeStatus: settingsState.reloadWebClipBridgeStatus,
    webClipBridgeEnabledDraft: settingsState.webClipBridgeEnabledDraft,
    webClipBridgePortDraft: settingsState.webClipBridgePortDraft,
    webClipBridgePortError: settingsState.webClipBridgePortError,
    webClipBridgeSaving: settingsState.webClipBridgeSaving,
    webClipBridgeRegenerating: settingsState.webClipBridgeRegenerating,
    webClipBridgeCopying: settingsState.webClipBridgeCopying,
    webClipBridgeActionError: settingsState.webClipBridgeActionError,
    webClipBridgeLoading: settingsState.webClipBridgeLoading,
    webClipBridgeLoadError: settingsState.webClipBridgeLoadError,
    webClipBridgeStatus: settingsState.webClipBridgeStatus,
    onWebClipBridgeEnabledChange: settingsState.setWebClipBridgeEnabledDraft,
    onWebClipBridgePortChange: settingsState.setWebClipBridgePortDraft
  }

  return {
    ...settingsState,
    sectionProps
  }
}
