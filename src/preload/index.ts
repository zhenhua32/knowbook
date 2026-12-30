import { createEditorCloseDelivery } from './editor-close-delivery'
import { EDITOR_RECOVERY_CHANNELS } from '../shared/editor-recovery-channels'
import { EDITOR_CLOSE_REQUEST_CHANNEL, EDITOR_CLOSE_CANCELLED_CHANNEL, EDITOR_CLOSE_ACKNOWLEDGE_CHANNEL, EDITOR_CLOSE_READY_CHANNEL,
  EDITOR_RELOAD_REQUEST_CHANNEL,
  type EditorCloseRequest, type EditorCloseCancelled } from '../shared/editor-close'
import electron from 'electron'
import type { WorkspaceSearchOccurrence, WorkspaceSearchOccurrenceResult } from '../shared/workspace-search-occurrence'
import type { SyncedCanonicalBlockNavigationResult } from '../shared/synced-canonical-block-address'
import type { SyncedBlocksChangedEvent } from '../shared/synced-blocks'
import type { OpenSyncedEditingSessionInput, OpenSyncedEditingSessionResult, SyncedEditingMethod, SyncedEditingRequest, SyncedEditingResult } from '../shared/synced-editing-session'
import type { ResolveSyncedHeadingAnchorInput, ResolveSyncedInlineInstanceInput, SyncedHeadingAnchorResult, SyncedInlineInstanceResult } from '../shared/workspace-search-occurrence'
import type { ResolveSyncedStoredBlockLinkInput, SyncedStoredBlockLinkResult } from '../shared/workspace-search-occurrence'
import { BACKUP_HEALTH_CHANNEL, GET_BACKUP_HEALTH_CHANNEL, type BackupHealth } from '../shared/backup-health'
import type {
  AiConfig,
  AppUpdateState,
  AskAiInput,
  AskAiResult,
  BackupResult,
  BackupRestoreResult,
  BlockReferenceResult,
  ClipWebPageInput,
  ClipWebPageResult,
  CreateDatabaseSavedViewInput,
  CreateDocumentDatabaseColumnInput,
  CreateDocumentResult,
  CreateDocumentFromTemplateInput,
  CreateQuickNoteInput,
  DocumentTemplate,
  SaveDocumentTemplateInput,
  DatabaseSavedView,
  DatabaseSavedViewFormResult,
  DocumentDatabase,
  DocumentCatalogEntry,
  DocumentCatalogPage,
  DocumentCatalogPageInput,
  DocumentCatalogPageIpcPayload,
  DocumentCatalogTuple,
  DocumentDatabaseColumn,
  DocumentDetail,
  DocumentLinkCheck,
  DocumentSuggestion,
  CreateDatabaseInput,
  CreateDatabaseEntityInput,
  UpdateDatabaseEntityInput,
  UpdateDatabaseEntitiesInput,
  DeleteDatabaseEntityInput,
  DeleteDatabaseEntitiesInput,
  DatabaseEntity,
  DatabaseEmbedSnapshot,
  ElectronApi,
  ComparePluginV2RevisionsInput,
  PluginV2RevisionComparison,
  GetPluginV2DetailsInput,
  UpdatePluginV2RecipeInput,
  GlobalSearchResult,
  WorkspaceSearchInput,
  WorkspaceSearchPage,
  WorkspaceSearchFacets,
  SavedWorkspaceSearch,
  SaveWorkspaceSearchInput,
  HomeData,
  HomeDataIpcPayload,
  InvokeSystemPluginMainInput,
  PluginHomeData,
  PluginV2Details,
  PreviewPluginV2Input,
  RunPluginV2PreviewInput,
  PluginV2PreviewStep,
  PluginV2Preview,
  PluginV2RollbackPreview,
  PreparePluginV2RollbackInput,
  ResolvePluginV2RollbackInput,
  PluginUiPreparationRequest,
  PluginUiPreparationResult,
  PluginUiRuntimeFailure,
  MarketplacePluginInstallResult,
  MarketplacePluginPackage,
  MoveDocumentDatabaseColumnInput,
  PreviewDocumentBlockAiEditInput,
  PreviewDocumentBlockAiEditResult,
  RenameDocumentDatabaseColumnInput,
  RecoverPluginV2InstallationInput,
  ResolveSystemPluginInstallRequestInput,
  ResolveSystemPluginOsPersistenceInput,
  ReorderDatabaseSavedViewsInput,
  RunPluginDocumentActionInput,
  RunPluginDocumentActionResult,
  RunPluginUiActionInput,
  RunPluginUiActionResult,
  RunDocumentAiAutomationsResult,
  SearchSemanticNotesInput,
  SemanticSearchResult,
  SetPluginV2EnabledInput,
  SetSystemPluginEnabledInput,
  RollbackSystemPluginInput,
  RemovePluginV2Input,
  SystemPluginInstallRequest,
  SystemPluginInstallRequestInput,
  SystemPluginMutationInput,
  UninstallSystemPluginInput,
  SystemPluginOsPersistenceRecord,
  SystemPluginSummary,
  SystemPluginFramePolicyInput,
  RemoveSystemPluginFramePolicyInput,
  UpdateWebClipBridgeSettingsInput,
  UpdateDatabaseSavedViewInput,
  UpdateDatabaseMetadataInput,
  UpdateDocumentDatabaseColumnOptionsInput,
  UpdateAiConfigInput,
  UpdateDocumentDatabaseValueInput,
  UpdateDocumentInput,
  UpdateDocumentResult,
  WebClipBridgeStatus,
  WebClipExtensionExportResult
} from '@shared/contracts'
import type {
  AssistantEvent,
  AssistantSessionChangedEvent,
  AssistantSessionId,
  AssistantSessionSummary,
  CreateAssistantSessionRequest,
  ResolveAssistantApprovalRequest,
  SendAssistantMessageRequest,
  SendAssistantMessageResult
} from '@shared/assistant-session'
import { decodeDocumentCatalogEntry, decodeDocumentIndexEntry } from '@shared/document-catalog-payload'
import { buildDocumentTreeFromCatalog } from '@shared/document-tree'

const { contextBridge, ipcRenderer } = electron
const WORKSPACE_MUTATED_CHANNEL = 'knowbook:workspace-mutated'
const PLUGINS_MUTATED_CHANNEL = 'knowbook:plugins-mutated'
const PLUGIN_UI_PREPARE_CHANNEL = 'knowbook:plugin-ui-prepare'
const ASSISTANT_SESSION_CHANGED_CHANNEL = 'knowbook:assistant-session-changed'

const pluginUiPreparationListeners = new Set<(request: PluginUiPreparationRequest) => void>()
const queuedPluginUiPreparations: PluginUiPreparationRequest[] = []

ipcRenderer.on(PLUGIN_UI_PREPARE_CHANNEL, (_event, request: PluginUiPreparationRequest) => {
  if (pluginUiPreparationListeners.size === 0) {
    queuedPluginUiPreparations.push(request)
    if (queuedPluginUiPreparations.length > 16) queuedPluginUiPreparations.shift()
    return
  }
  for (const listener of pluginUiPreparationListeners) listener(request)
})

// Install before the App imports its first lazy chunk. The ready signal also
// asks Main to event-replay a nonce sent before preload could listen at all.
const editorCloseDelivery = createEditorCloseDelivery()
ipcRenderer.on(EDITOR_CLOSE_REQUEST_CHANNEL, (_event, request: EditorCloseRequest) => editorCloseDelivery.request(request))
ipcRenderer.on(EDITOR_CLOSE_CANCELLED_CHANNEL, (_event, request: EditorCloseCancelled) => editorCloseDelivery.cancel(request))
void ipcRenderer.invoke(EDITOR_CLOSE_READY_CHANNEL).catch(error => console.error('Editor close listener readiness failed.', error))

const api: ElectronApi = {
  getPluginWorkflows: () => ipcRenderer.invoke('knowbook:get-plugin-workflows'),
  getWorkflowAutomation: input => ipcRenderer.invoke('knowbook:get-workflow-automation', input),
  onWorkflowAutomationChanged: listener => {
    const handler = (_event: Electron.IpcRendererEvent, id: string) => listener(id)
    ipcRenderer.on('knowbook:workflow-automation-changed', handler)
    return () => { ipcRenderer.removeListener('knowbook:workflow-automation-changed', handler) }
  },
  prepareWorkflowAuthorization: input => ipcRenderer.invoke('knowbook:prepare-workflow-authorization', input),
  resolveWorkflowAuthorization: input => ipcRenderer.invoke('knowbook:resolve-workflow-authorization', input),
  revokeWorkflowAuthorization: input => ipcRenderer.invoke('knowbook:revoke-workflow-authorization', input),
  savePluginWorkflow: input => ipcRenderer.invoke('knowbook:save-plugin-workflow', input),
  removePluginWorkflow: input => ipcRenderer.invoke('knowbook:remove-plugin-workflow', input),
  runPluginWorkflow: input => ipcRenderer.invoke('knowbook:run-plugin-workflow', input),
  onPluginWorkflowProgress: listener => {
    const handler = (_event: Electron.IpcRendererEvent, step: Parameters<typeof listener>[0]) => listener(step)
    ipcRenderer.on('knowbook:plugin-workflow-progress', handler)
    return () => { ipcRenderer.removeListener('knowbook:plugin-workflow-progress', handler) }
  },
  onEditorCloseRequest: listener => editorCloseDelivery.onRequest(listener),
  openEditorRecoveryDraft: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.open, input),
  writeEditorRecoveryDrafts: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.write, input),
  listEditorRecoveryDrafts: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.list, input),
  readEditorRecoveryDraft: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.read, input),
  listLegacyEditorRecoveryDrafts: afterRecordId => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.listLegacy, afterRecordId),
  readLegacyEditorRecoveryDraft: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.readLegacy, input),
  decideEditorRecoveryDraft: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.decide, input),
  retireCleanEditorRecoveryDraft: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.retire, input),
  prepareEditorRecoveryGroup: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.prepareGroup, input),
  prepareEditorRecoveryGroupFloor: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.prepareGroupFloor, input),
  prepareEditorRecoveryCrossMove: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.prepareGroupCrossMove, input),
  applyEditorRecoveryCrossMove: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.applyCrossMove, input),
  completeEditorRecoveryGroup: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.completeGroup, input),
  parkEditorRecoveryDraft: input => ipcRenderer.invoke(EDITOR_RECOVERY_CHANNELS.park, input),
  onEditorCloseCancelled: listener => editorCloseDelivery.onCancelled(listener),
  acknowledgeEditorClose: (input) => ipcRenderer.invoke(EDITOR_CLOSE_ACKNOWLEDGE_CHANNEL, input) as Promise<boolean>,
  requestEditorReload: () => ipcRenderer.invoke(EDITOR_RELOAD_REQUEST_CHANNEL) as Promise<boolean>,
  getWebDavSyncStatus: () => ipcRenderer.invoke('knowbook:get-webdav-sync-status'),
  saveWebDavSyncConfig: (input) => ipcRenderer.invoke('knowbook:save-webdav-sync-config', input),
  testWebDavConnection: () => ipcRenderer.invoke('knowbook:test-webdav-connection'),
  syncWebDavNow: () => ipcRenderer.invoke('knowbook:sync-webdav-now'),
  cancelWebDavSync: () => ipcRenderer.invoke('knowbook:cancel-webdav-sync'),
  previewWebDavProtocol5Conflicts: () => ipcRenderer.invoke('knowbook:preview-webdav-protocol5-conflicts'),
  rejoinWebDavAfterRestore: () => ipcRenderer.invoke('knowbook:rejoin-webdav-after-restore'),
  resolveWebDavProtocol5Conflict: (input) => ipcRenderer.invoke('knowbook:resolve-webdav-protocol5-conflict', input),
  previewWebDavProtocol5Deletions: () => ipcRenderer.invoke('knowbook:preview-webdav-protocol5-deletions'),
  resolveWebDavProtocol5Deletion: (input) => ipcRenderer.invoke('knowbook:resolve-webdav-protocol5-deletion', input),
  getHomeData: async () => {
    const data = await ipcRenderer.invoke('knowbook:get-home-data') as HomeDataIpcPayload
    const documentCatalog = data.documentCatalog.map(decodeDocumentIndexEntry)
    return {
      ...data,
      documentCatalog,
      documentTree: buildDocumentTreeFromCatalog(documentCatalog)
    } satisfies HomeData
  },
  getPluginHomeData: () => ipcRenderer.invoke('knowbook:get-plugin-home-data') as Promise<PluginHomeData>,
  onWorkspaceMutated: (listener) => {
    const wrapped = () => listener()
    ipcRenderer.on(WORKSPACE_MUTATED_CHANNEL, wrapped)
    return () => {
      ipcRenderer.removeListener(WORKSPACE_MUTATED_CHANNEL, wrapped)
    }
  },
  onSyncedBlocksChanged: (listener) => {
    const wrapped=(_event:Electron.IpcRendererEvent,value:SyncedBlocksChangedEvent)=>listener(value)
    ipcRenderer.on('knowbook:synced-blocks-changed',wrapped)
    return()=>ipcRenderer.removeListener('knowbook:synced-blocks-changed',wrapped)
  },
  onPluginsMutated: (listener) => {
    const wrapped = () => listener()
    ipcRenderer.on(PLUGINS_MUTATED_CHANNEL, wrapped)
    return () => {
      ipcRenderer.removeListener(PLUGINS_MUTATED_CHANNEL, wrapped)
    }
  },
  onPluginNotification: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, notification: import('../shared/app-notification').PluginNotification) => listener(notification)
    ipcRenderer.on('knowbook:plugin-notification', wrapped)
    return () => { ipcRenderer.removeListener('knowbook:plugin-notification', wrapped) }
  },
  onPluginUiPreparation: (listener) => {
    pluginUiPreparationListeners.add(listener)
    for (const request of queuedPluginUiPreparations.splice(0)) listener(request)
    return () => {
      pluginUiPreparationListeners.delete(listener)
    }
  },
  reportPluginUiPreparation: (result: PluginUiPreparationResult) => ipcRenderer.invoke('knowbook:report-plugin-ui-preparation', result) as Promise<void>,
  reportPluginUiRuntimeFailure: (failure: PluginUiRuntimeFailure) => ipcRenderer.invoke('knowbook:report-plugin-ui-runtime-failure', failure) as Promise<void>,
  getAppUpdateState: () => ipcRenderer.invoke('knowbook:get-app-update-state') as Promise<AppUpdateState>,
  checkForAppUpdates: () => ipcRenderer.invoke('knowbook:check-for-app-updates') as Promise<AppUpdateState>,
  installAppUpdate: () => ipcRenderer.invoke('knowbook:install-app-update') as Promise<void>,
  getDocumentDetail: (documentId: string) => ipcRenderer.invoke('knowbook:get-document-detail', documentId) as Promise<DocumentDetail | null>,
  getDocumentRenameAdmission: input => ipcRenderer.invoke('knowbook:get-document-rename-admission', input) as ReturnType<ElectronApi['getDocumentRenameAdmission']>,
  checkDocumentLinks: (documentId: string) => ipcRenderer.invoke('knowbook:check-document-links', documentId) as Promise<DocumentLinkCheck>,
  clipWebPage: (input: ClipWebPageInput) => ipcRenderer.invoke('knowbook:clip-web-page', input) as Promise<ClipWebPageResult>,
  getWebClipBridgeStatus: () => ipcRenderer.invoke('knowbook:get-web-clip-bridge-status') as Promise<WebClipBridgeStatus>,
  updateWebClipBridgeSettings: (input: UpdateWebClipBridgeSettingsInput) => ipcRenderer.invoke('knowbook:update-web-clip-bridge-settings', input) as Promise<WebClipBridgeStatus>,
  exportWebClipExtension: () => ipcRenderer.invoke('knowbook:export-web-clip-extension') as Promise<WebClipExtensionExportResult | null>,
  openWebClipExtensionDirectory: () => ipcRenderer.invoke('knowbook:open-web-clip-extension-directory') as Promise<void>,
  getDocumentSuggestions: (query: string, excludeDocumentId?: string | null) => ipcRenderer.invoke('knowbook:get-document-suggestions', query, excludeDocumentId ?? null) as Promise<DocumentSuggestion[]>,
  getBlockReference: (documentPath: string, blockId: string) => ipcRenderer.invoke('knowbook:get-block-reference', documentPath, blockId) as Promise<BlockReferenceResult | null>,
  createDocument: (parentId: string | null) => ipcRenderer.invoke('knowbook:create-document', parentId) as Promise<CreateDocumentResult>,
  listDocumentTemplates: (language?: 'zh-CN' | 'en-US') => ipcRenderer.invoke('knowbook:list-document-templates', language) as Promise<DocumentTemplate[]>,
  saveDocumentTemplate: (input: SaveDocumentTemplateInput) => ipcRenderer.invoke('knowbook:save-document-template', input) as Promise<DocumentTemplate>,
  deleteDocumentTemplate: (id: string) => ipcRenderer.invoke('knowbook:delete-document-template', id) as Promise<void>,
  createDocumentFromTemplate: (input: CreateDocumentFromTemplateInput) => ipcRenderer.invoke('knowbook:create-document-from-template', input) as Promise<CreateDocumentResult>,
  createQuickNote: (input: CreateQuickNoteInput) => ipcRenderer.invoke('knowbook:create-quick-note', input) as Promise<CreateDocumentResult>,
  getDocumentCatalog: async (databaseId?: string | null) => {
    const tuples = await ipcRenderer.invoke('knowbook:get-document-catalog', databaseId ?? null) as DocumentCatalogTuple[]
    return tuples.map(decodeDocumentCatalogEntry)
  },
  getDocumentCatalogPage: async (input: DocumentCatalogPageInput) => {
    const page = await ipcRenderer.invoke('knowbook:get-document-catalog-page', input) as DocumentCatalogPageIpcPayload
    return {
      ...page,
      entries: page.entries.map(decodeDocumentCatalogEntry)
    } satisfies DocumentCatalogPage
  },
  getDocumentDatabaseColumns: (databaseId?: string | null) => ipcRenderer.invoke('knowbook:get-document-database-columns', databaseId ?? null) as Promise<DocumentDatabaseColumn[]>,
  createDocumentDatabaseColumn: (input: CreateDocumentDatabaseColumnInput) => ipcRenderer.invoke('knowbook:create-document-database-column', input) as Promise<DocumentDatabaseColumn>,
  renameDocumentDatabaseColumn: (input: RenameDocumentDatabaseColumnInput) => ipcRenderer.invoke('knowbook:rename-document-database-column', input) as Promise<void>,
  moveDocumentDatabaseColumn: (input: MoveDocumentDatabaseColumnInput) => ipcRenderer.invoke('knowbook:move-document-database-column', input) as Promise<void>,
  updateDocumentDatabaseColumnOptions: (input: UpdateDocumentDatabaseColumnOptionsInput) => ipcRenderer.invoke('knowbook:update-document-database-column-options', input) as Promise<void>,
  deleteDocumentDatabaseColumn: (columnId: string) => ipcRenderer.invoke('knowbook:delete-document-database-column', columnId) as Promise<void>,
  updateDocumentDatabaseValue: (input: UpdateDocumentDatabaseValueInput) => ipcRenderer.invoke('knowbook:update-document-database-value', input) as Promise<void>,
  updateDocument: (documentId: string, input: UpdateDocumentInput) => ipcRenderer.invoke('knowbook:update-document', documentId, input) as Promise<UpdateDocumentResult>,
  deleteDocument: (documentId: string) => ipcRenderer.invoke('knowbook:delete-document', documentId) as Promise<void>,
  listTrashedDocuments: () => ipcRenderer.invoke('knowbook:list-trashed-documents'),
  getTrashedDocument: (documentId: string) => ipcRenderer.invoke('knowbook:get-trashed-document', documentId),
  restoreTrashedDocument: (documentId: string) => ipcRenderer.invoke('knowbook:restore-trashed-document', documentId),
  purgeTrashedDocument: (documentId: string) => ipcRenderer.invoke('knowbook:purge-trashed-document', documentId),
  listDocumentHistory: (documentId: string) => ipcRenderer.invoke('knowbook:list-document-history', documentId),
  getDocumentHistory: (documentId: string, versionId: string) => ipcRenderer.invoke('knowbook:get-document-history', documentId, versionId),
  restoreDocumentHistory: (documentId: string, versionId: string, expectedUpdatedAt: string) => ipcRenderer.invoke('knowbook:restore-document-history', documentId, versionId, expectedUpdatedAt),
  listBackupVersions: () => ipcRenderer.invoke('knowbook:list-backup-versions'),
  restoreBackupVersion: (versionId: string) => ipcRenderer.invoke('knowbook:restore-backup-version', versionId),
  moveDocument: (documentId: string, newParentId: string | null) => ipcRenderer.invoke('knowbook:move-document', documentId, newParentId) as Promise<void>,
  getDocumentBlockMoveHistory: (documentId) => ipcRenderer.invoke('knowbook:document-block-move-history', documentId),
  readControlledDocumentBlockMoveDependencies: (input) => ipcRenderer.invoke('knowbook:read-controlled-document-block-move-dependencies', input),
  moveDocumentBlocks: (input) => ipcRenderer.invoke('knowbook:move-document-blocks', input),
  undoDocumentBlockMove: (input) => ipcRenderer.invoke('knowbook:undo-document-block-move', input),
  redoDocumentBlockMove: (input) => ipcRenderer.invoke('knowbook:redo-document-block-move', input),
  updateAiConfig: (input: UpdateAiConfigInput) => ipcRenderer.invoke('knowbook:update-ai-config', input) as Promise<AiConfig>,
  listAssistantSessions: () => ipcRenderer.invoke('knowbook:list-assistant-sessions') as Promise<AssistantSessionSummary[]>,
  createAssistantSession: (input: CreateAssistantSessionRequest = {}) => ipcRenderer.invoke('knowbook:create-assistant-session', input) as Promise<AssistantSessionSummary>,
  getAssistantSessionEvents: (sessionId: AssistantSessionId, afterSeq = 0, limit = 500) => ipcRenderer.invoke('knowbook:get-assistant-session-events', sessionId, afterSeq, limit) as Promise<AssistantEvent[]>,
  sendAssistantMessage: (input: SendAssistantMessageRequest) => ipcRenderer.invoke('knowbook:send-assistant-message', input) as Promise<SendAssistantMessageResult>,
  resolveAssistantApproval: (input: ResolveAssistantApprovalRequest) => ipcRenderer.invoke('knowbook:resolve-assistant-approval', input) as Promise<SendAssistantMessageResult>,
  cancelAssistantTurn: (sessionId: AssistantSessionId) => ipcRenderer.invoke('knowbook:cancel-assistant-turn', sessionId) as Promise<void>,
  onAssistantSessionChanged: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, change: AssistantSessionChangedEvent) => listener(change)
    ipcRenderer.on(ASSISTANT_SESSION_CHANGED_CHANNEL, wrapped)
    return () => {
      ipcRenderer.removeListener(ASSISTANT_SESSION_CHANGED_CHANNEL, wrapped)
    }
  },
  searchSemanticNotes: (input: SearchSemanticNotesInput) => ipcRenderer.invoke('knowbook:search-semantic-notes', input) as Promise<SemanticSearchResult[]>,
  askAiAboutDocument: (input: AskAiInput, requestId?: string) => ipcRenderer.invoke('knowbook:ask-ai-about-document', input, requestId) as Promise<AskAiResult>,
  previewDocumentBlockAiEdit: (input: PreviewDocumentBlockAiEditInput, requestId?: string) => ipcRenderer.invoke('knowbook:preview-document-block-ai-edit', input, requestId) as Promise<PreviewDocumentBlockAiEditResult>,
  cancelAiRequest: (requestId) => ipcRenderer.invoke('knowbook:cancel-ai-request', requestId),
  onActiveAiSummaries: (listener) => {
    let awaitingSnapshot = true
    const wrapped = (_event: Electron.IpcRendererEvent, requests: Parameters<typeof listener>[0]) => {
      awaitingSnapshot = false
      listener(requests)
    }
    ipcRenderer.on('knowbook:active-ai-summaries', wrapped)
    void ipcRenderer.invoke('knowbook:active-ai-summaries').then(requests => {
      if (awaitingSnapshot) listener(requests)
    }).catch(() => { /* The renderer may already be navigating away. */ })
    return () => {
      awaitingSnapshot = false
      ipcRenderer.removeListener('knowbook:active-ai-summaries', wrapped)
    }
  },
  runDocumentAiAutomations: (documentId: string) => ipcRenderer.invoke('knowbook:run-document-ai-automations', documentId) as Promise<RunDocumentAiAutomationsResult>,
  runPluginDocumentAction: (input: RunPluginDocumentActionInput) => ipcRenderer.invoke('knowbook:run-plugin-document-action', input) as Promise<RunPluginDocumentActionResult>,
  runPluginUiAction: (input: RunPluginUiActionInput) => ipcRenderer.invoke('knowbook:run-plugin-ui-action', input) as Promise<RunPluginUiActionResult>,
  comparePluginV2Revisions: (input: ComparePluginV2RevisionsInput) => ipcRenderer.invoke('knowbook:compare-plugin-v2-revisions', input) as Promise<PluginV2RevisionComparison>,
  getPluginV2Details: (input: GetPluginV2DetailsInput) => ipcRenderer.invoke('knowbook:get-plugin-v2-details', input) as Promise<PluginV2Details>,
  previewPluginV2: (input: PreviewPluginV2Input) => ipcRenderer.invoke('knowbook:preview-plugin-v2', input) as Promise<PluginV2Preview>,
  runPluginV2Preview: (input: RunPluginV2PreviewInput) => ipcRenderer.invoke('knowbook:run-plugin-v2-preview', input) as Promise<PluginV2PreviewStep>,
  closePluginV2Preview: (sessionId: string) => ipcRenderer.invoke('knowbook:close-plugin-v2-preview', sessionId) as Promise<void>,
  updatePluginV2Recipe: (input: UpdatePluginV2RecipeInput) => ipcRenderer.invoke('knowbook:update-plugin-v2-recipe', input) as Promise<void>,
  preparePluginV2Rollback: (input: PreparePluginV2RollbackInput) => ipcRenderer.invoke('knowbook:prepare-plugin-v2-rollback', input) as Promise<PluginV2RollbackPreview>,
  resolvePluginV2Rollback: (input: ResolvePluginV2RollbackInput) => ipcRenderer.invoke('knowbook:resolve-plugin-v2-rollback', input) as Promise<void>,
  recoverPluginV2Installation: (input: RecoverPluginV2InstallationInput) => ipcRenderer.invoke('knowbook:recover-plugin-v2-installation', input) as Promise<void>,
  setPluginV2Enabled: (input: SetPluginV2EnabledInput) => ipcRenderer.invoke('knowbook:set-plugin-v2-enabled', input) as Promise<void>,
  removePluginV2: (input: RemovePluginV2Input) => ipcRenderer.invoke('knowbook:remove-plugin-v2', input) as Promise<void>,
  exportSharedPlugin: input => ipcRenderer.invoke('knowbook:export-shared-plugin', input) as Promise<string | null>,
  prepareSharedPlugin: () => ipcRenderer.invoke('knowbook:prepare-shared-plugin') as Promise<import('../shared/plugin-sharing').SharedPluginPreview | null>,
  previewSharedPluginUpgrade: input => ipcRenderer.invoke('knowbook:preview-shared-plugin-upgrade', input) as Promise<import('../shared/plugin-sharing').SharedPluginUpgradePreview>,
  resolveSharedPlugin: input => ipcRenderer.invoke('knowbook:resolve-shared-plugin', input) as Promise<string | null>,
  installMarketplacePluginPackage: (input: MarketplacePluginPackage) => ipcRenderer.invoke('knowbook:install-marketplace-plugin-package', input) as Promise<MarketplacePluginInstallResult>,
  requestSystemPluginInstall: (input: SystemPluginInstallRequestInput) => ipcRenderer.invoke('knowbook:request-system-plugin-install', input) as Promise<SystemPluginInstallRequest>,
  chooseAndPrepareSystemPluginInstall: () => ipcRenderer.invoke('knowbook:choose-and-prepare-system-plugin-install') as Promise<SystemPluginInstallRequest | null>,
  listSystemPluginInstallRequests: () => ipcRenderer.invoke('knowbook:list-system-plugin-install-requests') as Promise<SystemPluginInstallRequest[]>,
  resolveSystemPluginInstallRequest: (input: ResolveSystemPluginInstallRequestInput) => ipcRenderer.invoke('knowbook:resolve-system-plugin-install-request', input) as Promise<SystemPluginInstallRequest>,
  listSystemPlugins: () => ipcRenderer.invoke('knowbook:list-system-plugins') as Promise<SystemPluginSummary[]>,
  setSystemPluginEnabled: (input: SetSystemPluginEnabledInput) => ipcRenderer.invoke('knowbook:set-system-plugin-enabled', input) as Promise<SystemPluginSummary>,
  uninstallSystemPlugin: (input: UninstallSystemPluginInput) => ipcRenderer.invoke('knowbook:uninstall-system-plugin', input) as Promise<SystemPluginSummary>,
  recoverSystemPlugin: (input: SystemPluginMutationInput) => ipcRenderer.invoke('knowbook:recover-system-plugin', input) as Promise<SystemPluginSummary>,
  rollbackSystemPlugin: (input: RollbackSystemPluginInput) => ipcRenderer.invoke('knowbook:rollback-system-plugin', input) as Promise<SystemPluginSummary>,
  startSystemPluginService: (input: SystemPluginMutationInput) => ipcRenderer.invoke('knowbook:start-system-plugin-service', input) as Promise<SystemPluginSummary>,
  stopSystemPluginService: (input: SystemPluginMutationInput) => ipcRenderer.invoke('knowbook:stop-system-plugin-service', input) as Promise<SystemPluginSummary>,
  requestSystemPluginOsPersistence: (input: SystemPluginMutationInput) => ipcRenderer.invoke('knowbook:request-system-plugin-os-persistence', input) as Promise<SystemPluginOsPersistenceRecord>,
  resolveSystemPluginOsPersistence: (input: ResolveSystemPluginOsPersistenceInput) => ipcRenderer.invoke('knowbook:resolve-system-plugin-os-persistence', input) as Promise<SystemPluginOsPersistenceRecord>,
  removeSystemPluginOsPersistence: (input: SystemPluginMutationInput) => ipcRenderer.invoke('knowbook:remove-system-plugin-os-persistence', input) as Promise<SystemPluginSummary>,
  openSystemPluginDataDirectory: (input: SystemPluginMutationInput) => ipcRenderer.invoke('knowbook:open-system-plugin-data-directory', input) as Promise<void>,
  openSystemPluginLogDirectory: (input: SystemPluginMutationInput) => ipcRenderer.invoke('knowbook:open-system-plugin-log-directory', input) as Promise<void>,
  restartInSystemPluginSafeMode: () => ipcRenderer.invoke('knowbook:restart-in-system-plugin-safe-mode') as Promise<void>,
  registerSystemPluginFramePolicy: (input: SystemPluginFramePolicyInput) => ipcRenderer.invoke('knowbook:register-system-plugin-frame-policy', input) as Promise<void>,
  removeSystemPluginFramePolicy: (input: RemoveSystemPluginFramePolicyInput) => ipcRenderer.invoke('knowbook:remove-system-plugin-frame-policy', input) as Promise<void>,
  invokeSystemPluginMain: (input: InvokeSystemPluginMainInput) => ipcRenderer.invoke('knowbook:invoke-system-plugin-main', input),
  triggerBackup: () => ipcRenderer.invoke('knowbook:trigger-backup') as Promise<BackupResult>,
  getBackupHealth: () => ipcRenderer.invoke(GET_BACKUP_HEALTH_CHANNEL) as Promise<BackupHealth>,
  onBackupHealth: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, state: BackupHealth) => listener(state)
    ipcRenderer.on(BACKUP_HEALTH_CHANNEL, wrapped)
    return () => { ipcRenderer.removeListener(BACKUP_HEALTH_CHANNEL, wrapped) }
  },
  restoreBackupFromFolder: () => ipcRenderer.invoke('knowbook:restore-backup-from-folder') as Promise<BackupRestoreResult | null>,
  writeClipboardText: (text: string) => ipcRenderer.invoke('knowbook:write-clipboard-text', text) as Promise<void>,
  writeSyncedBlockClipboard: (markdown, marker) => ipcRenderer.invoke('knowbook:write-synced-block-clipboard', markdown, marker),
  openExternalUrl: (url: string) => ipcRenderer.invoke('knowbook:open-external-url', url) as Promise<void>,
  importAttachments: (files) => ipcRenderer.invoke('knowbook:import-attachments', files),
  getAttachment: (url) => ipcRenderer.invoke('knowbook:get-attachment', url),
  revealAttachment: (url) => ipcRenderer.invoke('knowbook:reveal-attachment', url),
  saveAttachment: (url) => ipcRenderer.invoke('knowbook:save-attachment', url),
  saveMarkdownFile: (defaultFileName: string, content: string) => ipcRenderer.invoke('knowbook:save-markdown-file', defaultFileName, content) as Promise<string | null>,
  getSetting: (key: string) => ipcRenderer.invoke('knowbook:get-setting', key) as Promise<string | null>,
  saveSetting: (key: string, value: string) => ipcRenderer.invoke('knowbook:save-setting', key, value) as Promise<void>,
  searchDocuments: (query: string) => ipcRenderer.invoke('knowbook:search-documents', query) as Promise<GlobalSearchResult[]>,
  searchWorkspace: (input: WorkspaceSearchInput) => ipcRenderer.invoke('knowbook:search-workspace', input) as Promise<WorkspaceSearchPage>,
  resolveWorkspaceSearchOccurrence: (input: WorkspaceSearchOccurrence) => ipcRenderer.invoke('knowbook:resolve-workspace-search-occurrence', input) as Promise<WorkspaceSearchOccurrenceResult>,
  resolveSyncedCanonicalBlockAddress: (input: string) => ipcRenderer.invoke('knowbook:resolve-synced-canonical-block-address', input) as Promise<SyncedCanonicalBlockNavigationResult>,
  resolveSyncedInlineInstance: (input: ResolveSyncedInlineInstanceInput) => ipcRenderer.invoke('knowbook:resolve-synced-inline-instance', input) as Promise<SyncedInlineInstanceResult>,
  resolveSyncedStoredBlockLink: (input: ResolveSyncedStoredBlockLinkInput) => ipcRenderer.invoke('knowbook:resolve-synced-stored-block-link', input) as Promise<SyncedStoredBlockLinkResult>,
  resolveSyncedHeadingAnchor: (input: ResolveSyncedHeadingAnchorInput) => ipcRenderer.invoke('knowbook:resolve-synced-heading-anchor', input) as Promise<SyncedHeadingAnchorResult>,
  openSyncedEditingSession: (input: OpenSyncedEditingSessionInput) => ipcRenderer.invoke('knowbook:open-synced-editing-session', input) as Promise<OpenSyncedEditingSessionResult>,
  invokeSyncedEditingSession: <M extends SyncedEditingMethod>(input: SyncedEditingRequest<M>) => ipcRenderer.invoke('knowbook:invoke-synced-editing-session', input) as Promise<SyncedEditingResult<M>>,
  releaseSyncedEditingSession: (sessionId: string) => ipcRenderer.invoke('knowbook:release-synced-editing-session', sessionId) as Promise<void>,
  getSearchFacets: () => ipcRenderer.invoke('knowbook:get-search-facets') as Promise<WorkspaceSearchFacets>,
  listSavedSearches: () => ipcRenderer.invoke('knowbook:list-saved-searches') as Promise<SavedWorkspaceSearch[]>,
  saveSearch: (input: SaveWorkspaceSearchInput) => ipcRenderer.invoke('knowbook:save-search', input) as Promise<SavedWorkspaceSearch>,
  deleteSavedSearch: (id: string) => ipcRenderer.invoke('knowbook:delete-saved-search', id) as Promise<void>,
  createDocumentDatabase: (input: CreateDatabaseInput) => ipcRenderer.invoke('knowbook:create-document-database', input) as Promise<DocumentDatabase>,
  updateDatabaseMetadata: (input: UpdateDatabaseMetadataInput) => ipcRenderer.invoke('knowbook:update-database-metadata', input) as Promise<DocumentDatabase>,
  getDatabases: () => ipcRenderer.invoke('knowbook:get-databases') as Promise<DocumentDatabase[]>,
  getDatabaseEmbedSnapshot: (databaseId: string) => ipcRenderer.invoke('knowbook:get-database-embed-snapshot', databaseId) as Promise<DatabaseEmbedSnapshot>,
  deleteDatabase: (databaseId: string) => ipcRenderer.invoke('knowbook:delete-database', databaseId) as Promise<void>,
  getDatabaseSavedViews: (databaseId: string) => ipcRenderer.invoke('knowbook:get-database-saved-views', databaseId) as Promise<DatabaseSavedView[]>,
  createDatabaseSavedView: (input: CreateDatabaseSavedViewInput) => ipcRenderer.invoke('knowbook:create-database-saved-view', input) as Promise<DatabaseSavedView>,
  updateDatabaseSavedView: (input: UpdateDatabaseSavedViewInput) => ipcRenderer.invoke('knowbook:update-database-saved-view', input) as Promise<DatabaseSavedView>,
  createDatabaseSavedViewForm: (input: CreateDatabaseSavedViewInput) => ipcRenderer.invoke('knowbook:create-database-saved-view-form', input) as Promise<DatabaseSavedViewFormResult>,
  updateDatabaseSavedViewForm: (input: UpdateDatabaseSavedViewInput) => ipcRenderer.invoke('knowbook:update-database-saved-view-form', input) as Promise<DatabaseSavedViewFormResult>,
  reorderDatabaseSavedViews: (input: ReorderDatabaseSavedViewsInput) => ipcRenderer.invoke('knowbook:reorder-database-saved-views', input) as Promise<DatabaseSavedView[]>,
  deleteDatabaseSavedView: (viewId: string) => ipcRenderer.invoke('knowbook:delete-database-saved-view', viewId) as Promise<void>,
  createDatabaseEntity: (input: CreateDatabaseEntityInput) => ipcRenderer.invoke('knowbook:create-database-entity', input) as Promise<DatabaseEntity>,
  updateDatabaseEntity: (input: UpdateDatabaseEntityInput) => ipcRenderer.invoke('knowbook:update-database-entity', input) as Promise<void>,
  updateDatabaseEntities: (input: UpdateDatabaseEntitiesInput) => ipcRenderer.invoke('knowbook:update-database-entities', input) as Promise<void>,
  deleteDatabaseEntity: (entityId: string) => ipcRenderer.invoke('knowbook:delete-database-entity', entityId) as Promise<void>,
  deleteDatabaseEntities: (input: DeleteDatabaseEntitiesInput) => ipcRenderer.invoke('knowbook:delete-database-entities', input) as Promise<void>,
  getDatabaseEntities: (databaseId: string) => ipcRenderer.invoke('knowbook:get-database-entities', databaseId) as Promise<DatabaseEntity[]>
}

contextBridge.exposeInMainWorld('knowbook', api)
