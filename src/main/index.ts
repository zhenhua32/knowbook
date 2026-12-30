import { createEditorCloseBarrier } from './editor-close-barrier'
import { readPluginShare, writePluginShare } from './plugin-platform/shared-plugin-file'
import type { ResolveSharedPluginInput, SharedPluginPreview } from '../shared/plugin-sharing'
import { EditorRecoveryDraftStore } from './editor-recovery/draft-store'
import { EditorRecoveryDraftService } from './editor-recovery/draft-service'
import { withCrossMoveDraftCheck } from './database/synced-cross-move-draft-guard'
import { EditorRecoveryCloseReceipts } from './editor-recovery/close-receipts'
import { EDITOR_RECOVERY_CHANNELS } from '../shared/editor-recovery-channels'
import { validateEditorRecoveryWriteInput, validateEditorRecoveryPageInput,
  validateEditorRecoveryDecisionInput } from '../shared/editor-recovery-drafts'
import { runSyncedEditingSessionWithAdmission } from './synced-editing-session-admission'
import { editorReloadKey, guardEditorReloadMenu } from './editor-reload-entrypoints'
import { EDITOR_CLOSE_ACKNOWLEDGE_CHANNEL, EDITOR_CLOSE_READY_CHANNEL, EDITOR_RELOAD_REQUEST_CHANNEL } from '../shared/editor-close'
import { existsSync, mkdirSync, readFileSync, writeFileSync, createReadStream } from 'node:fs'
import { rm as removePath } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isWebClipBridgePort } from '@shared/web-clip-bridge-settings'
import type { WorkspaceSearchOccurrence, WorkspaceSearchOccurrenceResult } from '../shared/workspace-search-occurrence'
import type { ResolveSyncedInlineInstanceInput, SyncedInlineInstanceResult } from '../shared/workspace-search-occurrence'
import { resolveSyncedHeadingAnchor } from './database/synced-heading-projection2'
import type { OpenSyncedEditingSessionInput, OpenSyncedEditingSessionResult, SyncedEditingMethod, SyncedEditingRequest, SyncedEditingResult } from '../shared/synced-editing-session'
import type { SyncedBlocksChangedEvent, SyncedGroupSnapshot } from '../shared/synced-blocks'
import { canAiEditBlockText } from '@shared/blockAiEligibility'
import electron from 'electron'
import { AttachmentStore } from './attachments'
import { registerAttachmentHandlers } from './attachment-ipc'
import { WebDavSyncService } from './sync/service'
import { requestsEmptySyncReceiver } from './sync/receiver-bootstrap'
import type { IpcMainInvokeEvent, OpenDialogOptions, WebFrameMain } from 'electron'
import { PluginRendererLifecycle } from './system-plugin/renderer-lifecycle'
import type { SystemPluginRendererActivationInput } from './system-plugin/manager'
import type {
  ActiveAiSummary,
  AskAiInput,
  AskAiResult,
  BackupResult,
  BackupRestorePreview,
  BackupRestoreResult,
  ClipWebPageInput,
  ClipWebPageResult,
  ImportWebClipPayloadInput,
  CreateDatabaseInput,
  CreateDatabaseEntityInput,
  CreateDatabaseSavedViewInput,
  CreateDocumentDatabaseColumnInput,
  CreateDocumentFromTemplateInput,
  CreateQuickNoteInput,
  SaveDocumentTemplateInput,
  DatabaseEntity,
  DatabaseSavedView,
  DeleteDatabaseEntityInput,
  DeleteDatabaseEntitiesInput,
  DocumentDatabase,
  DocumentCatalogEntry,
  DocumentCatalogPageInput,
  DocumentCatalogPageIpcPayload,
  DocumentCatalogTuple,
  DocumentDatabaseColumn,
  DocumentDetail,
  DocumentSuggestion,
  GlobalSearchResult,
  WorkspaceSearchInput,
  WorkspaceSearchPage,
  WorkspaceSearchFacets,
  SavedWorkspaceSearch,
  SaveWorkspaceSearchInput,
  ComparePluginV2RevisionsInput,
  GetPluginV2DetailsInput,
  UpdatePluginV2RecipeInput,
  HomeData,
  HomeDataIpcPayload,
  InvokeSystemPluginMainInput,
  PluginHomeData,
  PluginV2Details,
  PreviewPluginV2Input,
  RunPluginV2PreviewInput,
  PreparePluginV2RollbackInput,
  ResolvePluginV2RollbackInput,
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
  SystemPluginFramePolicyInput,
  RemoveSystemPluginFramePolicyInput,
  SystemPluginMutationInput,
  UninstallSystemPluginInput,
  SystemPluginSummary,
  UpdateAiConfigInput,
  UpdateWebClipBridgeSettingsInput,
  UpdateDatabaseSavedViewInput,
  UpdateDatabaseMetadataInput,
  UpdateDatabaseEntityInput,
  UpdateDatabaseEntitiesInput,
  UpdateDocumentDatabaseColumnOptionsInput,
  UpdateDocumentDatabaseValueInput,
  UpdateDocumentInput,
  UpdateDocumentResult,
  WebClipBridgeStatus,
  WebClipExtensionExportResult
} from '@shared/contracts'
import type {
  AssistantSessionChangedEvent,
  AssistantSessionId,
  CreateAssistantSessionRequest,
  ResolveAssistantApprovalRequest,
  SendAssistantMessageRequest
} from '@shared/assistant-session'
import type {
  PluginUiContribution,
  PluginUiDocumentContribution,
  PluginUiDocumentPreparation,
  PluginUiPreparationRequest,
  PluginUiPreparationResult,
  PluginUiRuntimeFailure
} from '@shared/plugin-ui'
import { encodeDocumentCatalogEntry, encodeDocumentIndexEntry } from '@shared/document-catalog-payload'
import { buildDocumentSummarySource } from '@shared/ai-summary'
import { aiTimeoutMilliseconds } from '@shared/ai-timeout'
import { aiFetchForTimeout, AiRequestRegistry } from './ai-request'
import { samePluginFrameIdentity } from '@shared/plugin-frame-protocol'
import {
  getDocumentSummarySourceVersion,
  normalizeDocumentBlockAiEditResponse,
  normalizeGeneratedDocumentSummary,
  requestAiChatCompletion,
  sameAiEndpoint,
  resolveDocumentBlockAiEditInstruction,
  shouldGenerateDocumentSummary
} from './ai-service'
import { normalizeAiApiKey } from './ai-auth'
import { MarkdownBackupService } from './backup/exporter'
import { BackupHealthTracker } from './backup/health'
import { BACKUP_HEALTH_CHANNEL, GET_BACKUP_HEALTH_CHANNEL } from '@shared/backup-health'
import { writeMarkdownFile } from './backup/markdown-file'
import { checkMarkdownAttachment } from './markdown-attachment-check'
import { runBackupExportInWorker } from './backup/worker-client'
import { MarkdownRestoreService } from './backup/importer'
import { parseRestoreMarkdownInWorker, verifyBackupV3ArchiveInWorker } from './backup/restore-worker-client'
import { backupV3InventoryHash } from './backup/v3-format'
import { readV3VersionHeader } from './backup/versions'
import { DEFAULT_DOCUMENT_SUMMARY, KnowbookStore } from './database/store'
import { DocumentBlockMoveNeedsControlledWrite } from './database/document-block-transfers'
import { runDatabaseSavedViewForm } from './database/saved-view-form'
import { createWorkspaceEventRecord, WorkspaceEventBus } from './event-bus'
import { PluginPlatformV2Service } from './plugin-platform/platform-service'
import { parseV2DocumentAction, parseV2DocumentActionResult, requireV2ContributionText } from './plugin-platform/document-actions'
import { PluginWorkflowService } from './plugin-platform/workflows'
import type { PluginWorkflowRef, RunPluginWorkflowInput, SavePluginWorkflowInput, WorkflowTriggerInput } from '@shared/plugin-workflow'
import { QuickJsWasiPluginRuntimeFactory } from './plugin-platform/quickjs-runtime-client'
import { PLUGIN_IFRAME_CSP } from './plugin-platform/ui-materializer'
import { AssistantAgentService } from './assistant/agent-service'
import { AppUpdateManager } from './update-manager'
import { WebClipBridgeService } from './web-clip-bridge'
import { getWebClipExtensionSourceDirectory, WebClipExtensionExportService } from './web-clip-extension-export'
import { WebClipperService } from './web-clipper'
import { WebClipExtractionWorkerRunner } from './web-clip-extract-worker-client'
import { CoalescedNotifier } from './coalesced-notifier'
import { isSameOriginNavigation } from './window-navigation'
import {
  createKnowbookFullTrustServices,
  createKnowbookFullTrustServiceRpcMethods,
  createFullTrustOsPersistenceAdapter,
  createSystemPluginPackagePreparer,
  getSystemPluginRuntimeRoot,
  SystemPluginManager,
  type FullTrustPluginContextFactoryBindings,
  type SystemPluginManagerSummary
} from './system-plugin'
import { normalizeSystemPluginV3Manifest } from './system-plugin-artifact'
import { BUILTIN_SYSTEM_PLUGINS } from './system-plugin/builtin-catalog'
import { SystemPluginRendererBridge } from './system-plugin/renderer-bridge'
import { disposeSystemPluginWindow, removeSystemPluginFrameResources, snapshotSystemPluginFrameResources, SystemPluginManagedResources } from './system-plugin/managed-resources'
import { createSystemPluginStartupCommand, resolveKnowbookUserDataOverride } from './system-plugin/startup-command'
import { cleanupSystemPluginsForApplicationUninstall, isSystemPluginUninstallCleanup } from './system-plugin/uninstall-cleanup'
import { BACKUP_V3_RESTORE_ARGUMENT, BACKUP_V3_RESTORE_INVENTORY_ARGUMENT, BACKUP_V3_RESTORE_INTERACTIVE_ARGUMENT, consumeDatabaseRestoreSafeMode,
  BACKUP_V3_RESTORE_REQUEST_ARGUMENT, parseBackupV3RestoreArgument, parseBackupV3RestoreInventoryArgument,
  parseBackupV3RestoreInteractiveArgument, parseBackupV3RestoreRequestArgument, parseDatabaseRestoreArgument,
  recoverInterruptedDatabaseRestore, restoreKnowbookBackupV3, restoreKnowbookDatabase } from './database/restore-maintenance'
import type { ControlledV3RestorePreview } from './database/restore-safety'
import { writeRestoreJson } from './database/restore-safety-files'
import { isV3RestoreConsentFixture, readV3RestoreConsentFixture } from './database/restore-v3-e2e-consent'
import { extractSystemPluginArchive } from './system-plugin-archive'
import {
  createEphemeralCredentialStorage,
  isSecureStorageUsable,
  protectCredential,
  revealCredential,
  type SecureStringStorage
} from './credential-storage'

const { app, BrowserWindow, clipboard, dialog, ipcMain: electronIpcMain, safeStorage, shell, protocol } = electron
type ElectronBrowserWindow = InstanceType<typeof BrowserWindow>

const BACKUP_INTERVAL_MS = 5 * 60 * 1000
const WORKSPACE_MUTATED_CHANNEL = 'knowbook:workspace-mutated'
const PLUGINS_MUTATED_CHANNEL = 'knowbook:plugins-mutated'
const PLUGIN_UI_PREPARE_CHANNEL = 'knowbook:plugin-ui-prepare'
const ASSISTANT_SESSION_CHANGED_CHANNEL = 'knowbook:assistant-session-changed'
const KNOWBOOK_ASSET_PREVIEW_SCHEME = 'knowbook-asset'
const KNOWBOOK_PLUGIN_UI_SCHEME = 'knowbook-plugin-ui'
const PLUGIN_UI_E2E_PROBE_TOKEN = '00000000-0000-4000-8000-000000000001'
const WEB_CLIP_BRIDGE_ENABLED_KEY = 'webclip.bridge.enabled'
const PACKAGED_RUNTIME_SMOKE_RESULT_PATH = process.env['KNOWBOOK_PACKAGED_PLUGIN_RUNTIME_SMOKE_RESULT']?.trim()
const PLUGIN_UI_PREPARATION_TIMEOUT_MS = 10_000

type PendingPluginUiPreparation = {
  identity: PluginUiDocumentPreparation['identity']
  documentTokens: string[]
  resolve: () => void
  reject: (error: Error) => void
  timeout: ReturnType<typeof setTimeout>
}

const pendingPluginUiPreparations = new Map<string, PendingPluginUiPreparation>()
type PluginUiDocumentRegistration = {
  token: string
  srcdoc: string
  activeKey?: string
  owner?: import('@shared/plugin-platform').PluginActiveOwner
  preparationRequestId?: string
}
const pluginUiDocuments = new Map<string, PluginUiDocumentRegistration>()
const activePluginUiDocumentTokens = new Map<string, string>()
const fullTrustFramePolicies = new Map<string, SystemPluginFramePolicyInput>()
const fullTrustPopupWindows = new Map<number, {
  frameName: string
  window: ElectronBrowserWindow
}>()
const systemPluginManagedResources = new SystemPluginManagedResources(() => pluginMutationNotifier.notify())
const systemPluginRendererBridge = new SystemPluginRendererBridge({
  isRevisionActive: ({ pluginId, revisionHash }) => canRegisterSystemPluginRevision(pluginId, revisionHash)
})

function recordPackagedRuntimeSmoke(status: 'started' | 'passed' | 'failed', error?: unknown): void {
  if (!PACKAGED_RUNTIME_SMOKE_RESULT_PATH) return
  try {
    writeFileSync(PACKAGED_RUNTIME_SMOKE_RESULT_PATH, JSON.stringify({
      status,
      ...(error === undefined ? {} : {
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      })
    }), 'utf8')
  } catch {
    // The result file is diagnostic-only; stdout/exit code remain authoritative.
  }
}

if (process.env['KNOWBOOK_PACKAGED_PLUGIN_RUNTIME_SMOKE'] === '1') {
  recordPackagedRuntimeSmoke('started')
}
const WEB_CLIP_BRIDGE_PORT_KEY = 'webclip.bridge.port'
const WEB_CLIP_BRIDGE_TOKEN_KEY = 'webclip.bridge.token'
const SYSTEM_PLUGIN_SAFE_MODE_NEXT_BOOT_KEY = 'system-plugin.safe-mode-next-boot'
const LOCAL_WORKSPACE_ID = 'local-workspace'
const DEFAULT_WEB_CLIP_BRIDGE_PORT = 3210
const WORKSPACE_MUTATION_NOTIFY_DELAY_MS = 25
const RENDERER_SETTING_KEYS = new Set(['appearance.theme', 'pinned_documents', 'ui.language'])

protocol.registerSchemesAsPrivileged([
  {
    scheme: KNOWBOOK_ASSET_PREVIEW_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true
    }
  },
  {
    scheme: KNOWBOOK_PLUGIN_UI_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      stream: true
    }
  }
])

app.on('render-process-gone', (_event, webContents, details) => {
  console.error('Renderer process exited unexpectedly.', details)
  if (servicesInitialized && mainWindow?.webContents === webContents) {
    pluginRenderer.invalidate()
    store.releaseAllSyncedEditingSessions()
    systemPluginManager.rendererUnavailable(new Error(`Renderer process exited: ${details.reason}`))
  }
})

app.on('child-process-gone', (_event, details) => {
  console.error('Electron child process exited unexpectedly.', details)
})

process.on('unhandledRejection', (reason) => {
  console.warn('Unhandled promise rejection in the main process.', reason)
})

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception in the main process.', error)
})

let mainWindow: ElectronBrowserWindow | null = null
const pluginRenderer = new PluginRendererLifecycle<WebFrameMain>(activateRendererFrame, commitRendererFrame)
let backupTimer: NodeJS.Timeout | null = null
const backupHealth = new BackupHealthTracker((state) => {
  if (mainWindow && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send(BACKUP_HEALTH_CHANNEL, state)
})
let shutdownComplete = false
let shutdownPromise: Promise<void> | null = null
let queuedBackupV3Restore: { directory: string; inventoryHash: string; requestId: string } | null = null
const editorCloseBarrier = createEditorCloseBarrier({
  verifyRecoveryReceipt: (event, receipt) => editorRecoveryReceipts?.verify(event, receipt) === true,
  reloadEditor: (window, ignoreCache) => {
    if (window !== mainWindow || mainWindow.isDestroyed()) throw new Error('The original registered editor is unavailable')
    if (ignoreCache) mainWindow.webContents.reloadIgnoringCache()
    else mainWindow.webContents.reload()
  },
  beginShutdown: () => {
    if (!shutdownPromise) {
      shutdownPromise = shutdownServices().then(() => {
        if (!queuedBackupV3Restore) return
        const { directory, inventoryHash, requestId } = queuedBackupV3Restore
        app.relaunch({ args: [...process.argv.slice(1), `${BACKUP_V3_RESTORE_ARGUMENT}=${directory}`,
          `${BACKUP_V3_RESTORE_INVENTORY_ARGUMENT}=${inventoryHash}`, BACKUP_V3_RESTORE_INTERACTIVE_ARGUMENT,
          `${BACKUP_V3_RESTORE_REQUEST_ARGUMENT}=${requestId}`] })
      })
        .catch((error) => {
          console.error('Unexpected shutdown failure.', error)
        })
        .finally(() => {
          shutdownComplete = true
          app.quit()
        })
    }
    return shutdownPromise!
  },
  onShutdownError: (error) => console.error('Unexpected editor close shutdown failure.', error),
  onQuitCancelled: () => { queuedBackupV3Restore = null }
})
// Only actual editor mutation channels use this port. Reads and the close ACK
// remain available while saving; ACKed frames cannot start a new editor write.
const editorMutationChannels = new Set([
  'knowbook:import-attachments', 'knowbook:restore-backup-version', 'knowbook:restore-backup-from-folder',
  'knowbook:resolve-webdav-protocol5-conflict', 'knowbook:resolve-webdav-protocol5-deletion',
  'knowbook:save-document-template', 'knowbook:delete-document-template',
  'knowbook:create-document', 'knowbook:create-document-from-template', 'knowbook:create-quick-note',
  'knowbook:update-document', 'knowbook:delete-document', 'knowbook:restore-trashed-document',
  'knowbook:purge-trashed-document', 'knowbook:restore-document-history', 'knowbook:move-document',
  'knowbook:move-document-blocks', 'knowbook:undo-document-block-move', 'knowbook:redo-document-block-move',
  'knowbook:create-document-database-column', 'knowbook:rename-document-database-column',
  'knowbook:move-document-database-column', 'knowbook:update-document-database-column-options',
  'knowbook:delete-document-database-column', 'knowbook:update-document-database-value',
  'knowbook:create-document-database', 'knowbook:update-database-metadata', 'knowbook:delete-database',
  'knowbook:create-database-saved-view', 'knowbook:update-database-saved-view',
  'knowbook:create-database-saved-view-form', 'knowbook:update-database-saved-view-form',
  'knowbook:reorder-database-saved-views', 'knowbook:delete-database-saved-view',
  'knowbook:create-database-entity', 'knowbook:update-database-entity', 'knowbook:update-database-entities',
  'knowbook:delete-database-entity', 'knowbook:delete-database-entities', 'knowbook:clip-web-page',
  'knowbook:run-document-ai-automations', 'knowbook:run-plugin-document-action', 'knowbook:run-plugin-ui-action',
  'knowbook:save-plugin-workflow', 'knowbook:remove-plugin-workflow', 'knowbook:run-plugin-workflow',
  'knowbook:resolve-workflow-authorization', 'knowbook:revoke-workflow-authorization'
])
const documentAiRequests = new AiRequestRegistry()
const summaryGenerationRequests = new Map<string, {
  requestId: string
  apiKey: string
  baseUrl: string
  controller: AbortController
  model: string
  promise: Promise<string | null>
  sourceVersion: string
}>()

const ipcMain: Pick<typeof electronIpcMain, 'handle'> = {
  handle(channel, listener) {
    electronIpcMain.handle(channel, (event, ...args) => {
      if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
        throw new Error('IPC request rejected: untrusted renderer sender.')
      }
      return editorMutationChannels.has(channel)
        ? editorCloseBarrier.runEditorMutation(event, () => listener(event, ...args))
        : listener(event, ...args)
    })
  }
}

const useEphemeralE2eCredentialStorage = !app.isPackaged
  && process.env['KNOWBOOK_E2E_EPHEMERAL_CREDENTIAL_STORAGE'] === '1'
const aiCredentialStorage: SecureStringStorage = useEphemeralE2eCredentialStorage
  ? createEphemeralCredentialStorage(randomUUID)
  : {
      isEncryptionAvailable: () => isSecureStorageUsable(
        safeStorage.isEncryptionAvailable(),
        process.platform,
        process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : undefined
      ),
      encryptString: (value) => safeStorage.encryptString(value),
      decryptString: (value) => safeStorage.decryptString(value)
    }

const workspaceMutationNotifier = new CoalescedNotifier(() => {
  BrowserWindow.getAllWindows().forEach((window) => {
    if (!window.webContents.isDestroyed()) {
      window.webContents.send(WORKSPACE_MUTATED_CHANNEL)
    }
  })
}, WORKSPACE_MUTATION_NOTIFY_DELAY_MS)

const pluginMutationNotifier = new CoalescedNotifier(() => {
  pluginWorkflows?.automation.refresh()
  BrowserWindow.getAllWindows().forEach((window) => {
    if (!window.webContents.isDestroyed()) {
      window.webContents.send(PLUGINS_MUTATED_CHANNEL)
    }
  })
}, WORKSPACE_MUTATION_NOTIFY_DELAY_MS)

if (process.env['KNOWBOOK_DISABLE_HARDWARE_ACCELERATION'] === '1') {
  app.disableHardwareAcceleration()
}

const userDataOverride = resolveKnowbookUserDataOverride(process.argv, process.env['KNOWBOOK_USER_DATA_DIR'])
if (userDataOverride) {
  app.setPath('userData', resolve(userDataOverride))
}
// Only an explicitly requested, isolated test instance runs without native UI.
const backgroundElectronTest = process.env['KNOWBOOK_E2E_BACKGROUND'] === '1' && Boolean(userDataOverride)
const showNativeMessageBox = dialog.showMessageBox

let maintenanceArgumentError: unknown
let databaseRestorePath: string | null = null
let v3RestoreDirectory: string | null = null
let v3RestoreInventoryHash: string | undefined
let v3RestoreInteractive = false
let v3RestoreRequestId: string | undefined
let uninstallCleanupRequested = false
try {
  databaseRestorePath = parseDatabaseRestoreArgument(process.argv)
  v3RestoreDirectory = parseBackupV3RestoreArgument(process.argv)
  v3RestoreInventoryHash = parseBackupV3RestoreInventoryArgument(process.argv, v3RestoreDirectory)
  v3RestoreInteractive = parseBackupV3RestoreInteractiveArgument(process.argv, v3RestoreDirectory, v3RestoreInventoryHash)
  v3RestoreRequestId = parseBackupV3RestoreRequestArgument(process.argv, v3RestoreDirectory, v3RestoreInventoryHash)
  uninstallCleanupRequested = isSystemPluginUninstallCleanup(process.argv)
} catch (error) { maintenanceArgumentError = error }
const databaseRestoreRequested = process.argv.some((argument) =>
  argument.startsWith('--knowbook-restore-database') || argument.startsWith(BACKUP_V3_RESTORE_ARGUMENT))
const maintenanceRequested = uninstallCleanupRequested || databaseRestoreRequested || Boolean(maintenanceArgumentError)
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  if (maintenanceRequested) {
    if (databaseRestoreRequested && !backgroundElectronTest) dialog.showErrorBox('KnowBook 数据库恢复未执行', '该工作区仍有 KnowBook 实例运行。请完全退出应用后重试，数据库未替换。')
    app.exit(23)
  }
  else app.quit()
}
const earlyWebClipExtractionWorker = hasSingleInstanceLock && !maintenanceRequested
  && !existsSync(join(app.getPath('userData'), 'database-restore-pending.json'))
  && !existsSync(join(app.getPath('userData'), 'database-restore-safe-mode.json'))
  && !existsSync(join(app.getPath('userData'), 'database-restore-fence.json'))
  ? new WebClipExtractionWorkerRunner()
  : null

const userDataRoot = app.getPath('userData')
const databasePath = join(userDataRoot, 'storage', 'knowbook.db')
const backupRoot = join(userDataRoot, 'backups', 'markdown')
const restoreSafetyBackupRoot = join(userDataRoot, 'backups', 'restore-safety')
const webClipAssetRoot = join(userDataRoot, 'storage', 'assets')
const attachmentStore = new AttachmentStore(webClipAssetRoot)
const systemPluginRoot = join(userDataRoot, 'system-plugins')
const systemPluginStagingRoot = join(systemPluginRoot, 'staging')
const systemPluginArtifactRoot = join(systemPluginRoot, 'artifacts')
const systemPluginRuntimeRoot = join(systemPluginRoot, 'runtime')
const systemPluginDataRoot = join(systemPluginRoot, 'data')
const systemPluginLogRoot = join(systemPluginRoot, 'logs')
const systemPluginBackupRoot = join(userDataRoot, 'backups', 'system-plugins')
let store: KnowbookStore
let editorRecoverySide: EditorRecoveryDraftStore | null = null
let editorRecoveryService: EditorRecoveryDraftService | null = null
let editorRecoveryReceipts: EditorRecoveryCloseReceipts | null = null
function editorRecovery() {
  if (!servicesInitialized) throw new Error('Editor draft recovery is not ready.')
  if (!editorRecoverySide) {
    // The private side database is never the workspace database or a V3/wire
    // source. A bad side database disables recovery, not canonical startup.
    const side = new EditorRecoveryDraftStore(join(userDataRoot, 'storage', 'recovery'))
    const service = new EditorRecoveryDraftService(side, store, event => editorCloseBarrier.assertEditorMutationAllowed(event))
    editorRecoverySide = side; editorRecoveryService = service
    editorRecoveryReceipts = new EditorRecoveryCloseReceipts(side, service, editorCloseBarrier)
  }
  return { side: editorRecoverySide, service: editorRecoveryService!, receipts: editorRecoveryReceipts! }
}
let backupService: MarkdownBackupService
let restoreService: MarkdownRestoreService
let workspaceEventBus: WorkspaceEventBus
let webClipper: WebClipperService
let webClipExtractionWorker: WebClipExtractionWorkerRunner
let webClipBridge: WebClipBridgeService
let pluginPlatformV2: PluginPlatformV2Service
let pluginWorkflows: PluginWorkflowService
let systemPluginManager: SystemPluginManager<ReturnType<typeof createKnowbookFullTrustServices>>
let assistantAgent: AssistantAgentService
let appUpdateManager: AppUpdateManager
let servicesInitialized = false
let restoreWorkflowInProgress = false
let webdavSync: WebDavSyncService

function preparePluginUi(input: PluginUiDocumentPreparation): Promise<void> {
  const window = mainWindow
  if (!window || window.webContents.isDestroyed()) {
    return Promise.reject(new Error('Plugin iframe UI cannot be prepared without an active renderer.'))
  }
  const requestId = randomUUID()
  const documentTokens: string[] = []
  const frames = input.frames.map((frame) => {
    const registration = registerPluginUiDocument(frame.srcdoc, { preparationRequestId: requestId })
    documentTokens.push(registration.token)
    return {
      slot: frame.slot,
      contributionId: frame.contributionId,
      title: frame.title,
      height: frame.height,
      src: pluginUiDocumentUrl(registration.token)
    }
  })
  return new Promise<void>((resolve_, reject) => {
    const timeout = setTimeout(() => {
      pendingPluginUiPreparations.delete(requestId)
      removePluginUiDocuments(documentTokens)
      reject(new Error('Plugin iframe UI ready handshake timed out.'))
    }, PLUGIN_UI_PREPARATION_TIMEOUT_MS)
    pendingPluginUiPreparations.set(requestId, {
      identity: input.identity,
      documentTokens,
      resolve: resolve_,
      reject,
      timeout
    })
    window.webContents.send(PLUGIN_UI_PREPARE_CHANNEL, {
      identity: input.identity,
      frames,
      requestId
    } satisfies PluginUiPreparationRequest)
  })
}

function completePluginUiPreparation(result: PluginUiPreparationResult): void {
  if (!result || typeof result !== 'object') {
    throw new Error('Plugin UI preparation result is invalid.')
  }
  const requestId = typeof result.requestId === 'string' ? result.requestId.trim() : ''
  const pending = requestId ? pendingPluginUiPreparations.get(requestId) : undefined
  if (!pending) {
    throw new Error('Plugin UI preparation request is stale or unknown.')
  }
  if (!samePluginFrameIdentity(result.identity, pending.identity)) {
    throw new Error('Plugin UI preparation identity does not match its request.')
  }
  if (result.status !== 'ready' && result.status !== 'failed') {
    throw new Error('Plugin UI preparation status is invalid.')
  }
  pendingPluginUiPreparations.delete(requestId)
  clearTimeout(pending.timeout)
  removePluginUiDocuments(pending.documentTokens)
  if (result.status === 'ready') {
    pending.resolve()
  } else {
    pending.reject(new Error(
      typeof result.error === 'string' && result.error.trim()
        ? `Plugin iframe UI failed readiness: ${result.error.trim().slice(0, 2_000)}`
        : 'Plugin iframe UI failed readiness.'
    ))
  }
}

function rejectPendingPluginUiPreparations(reason: string): void {
  for (const [requestId, pending] of pendingPluginUiPreparations) {
    pendingPluginUiPreparations.delete(requestId)
    clearTimeout(pending.timeout)
    removePluginUiDocuments(pending.documentTokens)
    pending.reject(new Error(reason))
  }
}

function exposePluginUiContributions(
  contributions: PluginUiDocumentContribution[]
): PluginUiContribution[] {
  prunePluginUiDocuments()
  return contributions.map((contribution) => {
    if (contribution.value.kind !== 'iframe') {
      return {
        owner: contribution.owner,
        slot: contribution.slot,
        id: contribution.id,
        order: contribution.order,
        value: contribution.value
      }
    }
    const activeKey = [
      contribution.owner.pluginId,
      contribution.owner.revisionId,
      contribution.owner.runId,
      String(contribution.owner.epoch),
      contribution.slot,
      contribution.id
    ].join('\0')
    const existingToken = activePluginUiDocumentTokens.get(activeKey)
    const existing = existingToken ? pluginUiDocuments.get(existingToken) : undefined
    const registration = existing?.srcdoc === contribution.value.srcdoc
      ? existing
      : registerPluginUiDocument(contribution.value.srcdoc, {
          activeKey,
          owner: contribution.owner
        })
    return {
      owner: contribution.owner,
      slot: contribution.slot,
      id: contribution.id,
      order: contribution.order,
      value: {
        kind: 'iframe',
        title: contribution.value.title,
        height: contribution.value.height,
        src: pluginUiDocumentUrl(registration.token)
      }
    }
  })
}

function registerPluginUiDocument(
  srcdoc: string,
  binding: Pick<PluginUiDocumentRegistration, 'activeKey' | 'owner' | 'preparationRequestId'>
): PluginUiDocumentRegistration {
  if (binding.activeKey) {
    const previousToken = activePluginUiDocumentTokens.get(binding.activeKey)
    if (previousToken) removePluginUiDocuments([previousToken])
  }
  const token = randomUUID()
  const registration: PluginUiDocumentRegistration = {
    token,
    srcdoc,
    ...(binding.activeKey ? { activeKey: binding.activeKey } : {}),
    ...(binding.owner ? { owner: binding.owner } : {}),
    ...(binding.preparationRequestId ? { preparationRequestId: binding.preparationRequestId } : {})
  }
  pluginUiDocuments.set(token, registration)
  if (binding.activeKey) activePluginUiDocumentTokens.set(binding.activeKey, token)
  return registration
}

function removePluginUiDocuments(tokens: readonly string[]): void {
  for (const token of tokens) {
    const registration = pluginUiDocuments.get(token)
    if (!registration) continue
    pluginUiDocuments.delete(token)
    if (
      registration.activeKey
      && activePluginUiDocumentTokens.get(registration.activeKey) === token
    ) activePluginUiDocumentTokens.delete(registration.activeKey)
  }
}

function prunePluginUiDocuments(): void {
  const stale: string[] = []
  for (const registration of pluginUiDocuments.values()) {
    if (registration.owner && !pluginPlatformV2.kernel.isCurrent(registration.owner)) {
      stale.push(registration.token)
    }
  }
  removePluginUiDocuments(stale)
}

function pluginUiDocumentUrl(token: string): string {
  return `${KNOWBOOK_PLUGIN_UI_SCHEME}://frame/${token}`
}

function getPluginUiDocumentRegistration(url: string): PluginUiDocumentRegistration | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== `${KNOWBOOK_PLUGIN_UI_SCHEME}:` || parsed.hostname !== 'frame') return null
    const token = parsed.pathname.replace(/^\//, '')
    if (!/^[a-f0-9-]{36}$/i.test(token)) return null
    const registration = pluginUiDocuments.get(token)
    if (!registration) return null
    if (registration.owner && !pluginPlatformV2.kernel.isCurrent(registration.owner)) {
      removePluginUiDocuments([token])
      return null
    }
    if (
      registration.preparationRequestId
      && !pendingPluginUiPreparations.has(registration.preparationRequestId)
    ) {
      removePluginUiDocuments([token])
      return null
    }
    return registration
  } catch {
    return null
  }
}

function initializeServices(emptyReceiver: boolean): void {
  const seedExamples = backgroundElectronTest && process.env.KNOWBOOK_E2E_SEED_EXAMPLES === '1'
  store = emptyReceiver ? KnowbookStore.createEmptySyncedReceiver(databasePath) : KnowbookStore.openCanonicalRuntime(databasePath, seedExamples)
  webdavSync = new WebDavSyncService(store, userDataRoot, aiCredentialStorage, notifyWorkspaceMutation, () => restoreWorkflowInProgress)
  try {
    getDecryptedAiApiKey()
  } catch (error) {
    console.warn(
      'The stored AI API key could not be verified or migrated.',
      error instanceof Error ? error.message : 'Unknown credential storage error.'
    )
  }
  backupService = new MarkdownBackupService(store, backupRoot, webClipAssetRoot, runBackupExportInWorker)
  restoreService = new MarkdownRestoreService(
    store,
    webClipAssetRoot,
    {},
    parseRestoreMarkdownInWorker
  )
  workspaceEventBus = new WorkspaceEventBus()
  pluginPlatformV2 = new PluginPlatformV2Service(
    store,
    join(userDataRoot, 'storage', 'plugin-revisions-v2'),
    {
      shareKeyRoot: join(userDataRoot, 'private', 'plugin-share-keys'),
      workspaceId: LOCAL_WORKSPACE_ID,
      runtimeFactory: new QuickJsWasiPluginRuntimeFactory(),
      preparePluginUi,
      onDocumentCreated: async (document, owner) => {
        await workspaceEventBus.emit({
          type: 'document.created',
          createdAt: new Date().toISOString(),
          documentId: document.id,
          documentTitle: document.title,
          path: document.path,
          parentId: store.getDocumentSnapshot(document.id)?.parentId ?? null,
          originPluginId: owner.pluginId,
          correlationId: owner.runId
        })
        notifyWorkspaceMutation()
      },
      onDocumentUpdated: async (document, owner) => {
        await workspaceEventBus.emit({
          type: 'document.updated',
          createdAt: new Date().toISOString(),
          documentId: document.id,
          documentTitle: document.title,
          path: document.path,
          affectedDocumentIds: [document.id],
          pathChanged: false,
          originPluginId: owner.pluginId,
          correlationId: owner.runId
        })
        notifyWorkspaceMutation()
      },
      runDocumentSummaryAutomation: runEnabledDocumentSummary,
      notify: (notification) => {
        if (mainWindow && !mainWindow.webContents.isDestroyed()) {
          mainWindow.webContents.send('knowbook:plugin-notification', notification)
        }
      },
      setAppearanceTheme: (theme) => {
        store.setAppearanceTheme(theme)
        notifyWorkspaceMutation()
      }
    }
  )
  pluginWorkflows = new PluginWorkflowService(store, pluginPlatformV2, {
    approvalPath: join(userDataRoot, 'private', 'workflow-approvals-v1.json'),
    changed: id => {
      const sender = mainWindow?.webContents
      if (sender && !sender.isDestroyed()) sender.send('knowbook:workflow-automation-changed', id)
    },
    available: () => !editorCloseBarrier.isShuttingDown() && !restoreWorkflowInProgress && !queuedBackupV3Restore,
    admit: job => {
      const sender = mainWindow?.webContents
      if (!sender || sender.isDestroyed()) throw new Error('Editor unavailable.')
      return editorCloseBarrier.runEditorMutation({ sender, senderFrame: sender.mainFrame }, job)
    }
  })
  const createFullTrustPluginServices = (
    bindings: Pick<FullTrustPluginContextFactoryBindings, 'plugin' | 'registerDisposable'>
  ) => {
    const pluginRunCorrelationId = randomUUID()
    return createKnowbookFullTrustServices({
      store,
      sqlite: store.getUnsafeDatabaseHandle(),
      workspaceEventBus,
      workspaceEventContext: {
        originPluginId: bindings.plugin.id,
        correlationId: pluginRunCorrelationId
      },
      electron,
      getMainWindow: () => mainWindow,
      fetchImplementation: (input, init) => aiFetchForTimeout(
        aiTimeoutMilliseconds(store.getAiConfigPublic().timeoutSeconds)
      )(input, init),
      getAiCredentials: () => {
        const config = store.getAiConfigPublic()
        return {
          enabled: config.enabled,
          apiKey: getDecryptedAiApiKey(),
          baseUrl: config.baseUrl,
          model: config.model
        }
      },
      notifyWorkspaceMutation,
      cancelDocumentSummaryGeneration,
      registerDisposable: bindings.registerDisposable,
      desktopResources: systemPluginManagedResources.forPlugin(bindings.plugin),
      requestOsPersistence: () => systemPluginManager.requestOsPersistence(
        bindings.plugin.id,
        'plugin'
      ),
      renderer: {
        ...systemPluginRendererBridge.forPlugin({
          pluginId: bindings.plugin.id,
          revisionHash: bindings.plugin.revisionHash
        }),
        activate: async (input) => {
          await activateFullTrustRenderer(input)
          await pluginRenderer.commit(input.pluginId, input.revisionHash)
        },
        deactivate: deactivateFullTrustRenderer
      },
      paths: {
        userData: app.getPath('userData'),
        appData: app.getPath('appData'),
        documents: app.getPath('documents'),
        downloads: app.getPath('downloads'),
        temp: app.getPath('temp')
      }
    })
  }
  systemPluginManager = new SystemPluginManager({
    repository: store.pluginPlatform,
    builtinPlugins: BUILTIN_SYSTEM_PLUGINS,
    stagingRoot: systemPluginStagingRoot,
    artifactRoot: systemPluginArtifactRoot,
    dataRoot: systemPluginDataRoot,
    backupRoot: systemPluginBackupRoot,
    runtimeRoot: systemPluginRuntimeRoot,
    logRoot: systemPluginLogRoot,
    osPersistenceAdapter: createFullTrustOsPersistenceAdapter({
      platform: process.platform,
      electronApp: app
    }),
    osPersistenceCommand: (pluginId) => createSystemPluginStartupCommand({
      executable: process.execPath,
      appPath: app.getAppPath(),
      isPackaged: app.isPackaged,
      userDataRoot,
      pluginId
    }),
    serviceEnvironment: () => {
      const ai = store.getAiConfigPublic()
      return {
        KNOWBOOK_USER_DATA: userDataRoot,
        KNOWBOOK_DATABASE_PATH: databasePath,
        KNOWBOOK_APP_PATH: app.getAppPath(),
        KNOWBOOK_AI_ENABLED: ai.enabled ? '1' : '0',
        KNOWBOOK_AI_API_KEY: getDecryptedAiApiKey() ?? '',
        KNOWBOOK_AI_BASE_URL: ai.baseUrl,
        KNOWBOOK_AI_MODEL: ai.model
      }
    },
    backupDatabase: (destinationPath) => store.backupDatabase(destinationPath),
    preparePublishedPackage: createSystemPluginPackagePreparer({
      repository: store.pluginPlatform,
      runtimeRoot: systemPluginRuntimeRoot,
      logRoot: systemPluginLogRoot
    }),
    activateRenderer: activateFullTrustRenderer,
    commitRenderer: (id, hash) => pluginRenderer.commit(id, hash),
    deactivateRenderer: deactivateFullTrustRenderer,
    getRendererProcessId: () => mainWindow && !mainWindow.webContents.isDestroyed()
      ? mainWindow.webContents.getOSProcessId() || null : null,
    createServices: createFullTrustPluginServices,
    createServiceRpcMethods: ({ plugin }) => createKnowbookFullTrustServiceRpcMethods(
      createFullTrustPluginServices({
        plugin,
        registerDisposable: () => undefined
      })
    )
  })
  assistantAgent = new AssistantAgentService(
    store.assistantSessions,
    pluginPlatformV2,
    {
      workspaceId: LOCAL_WORKSPACE_ID,
      getAiConfig: () => {
        const config = store.getAiConfigPublic()
        return {
          enabled: config.enabled,
          apiKey: config.enabled ? getDecryptedAiApiKey() : null,
          baseUrl: config.baseUrl,
          timeoutSeconds: config.timeoutSeconds,
          model: config.model
        }
      },
      onChanged: (change: AssistantSessionChangedEvent) => {
        BrowserWindow.getAllWindows().forEach((window) => {
          if (!window.webContents.isDestroyed()) {
            window.webContents.send(ASSISTANT_SESSION_CHANGED_CHANNEL, change)
          }
        })
        pluginMutationNotifier.notify()
      }
    }
  )
  webClipExtractionWorker = earlyWebClipExtractionWorker ?? new WebClipExtractionWorkerRunner()
  webClipper = new WebClipperService(store, webClipAssetRoot, {
    allowPrivateNetwork: process.env['KNOWBOOK_ALLOW_PRIVATE_WEB_CLIP'] === '1',
    extractWebClip: webClipExtractionWorker.run
  })
  webClipBridge = new WebClipBridgeService({
    onImport: async (payload: ImportWebClipPayloadInput) => {
      const result = await webClipper.importWebClipPayload(payload)
      await emitClipMutationEvents(result)
      notifyWorkspaceMutation()
      return result
    }
  })
  appUpdateManager = new AppUpdateManager()
  servicesInitialized = true
}

function protectAiApiKey(apiKey: string): string {
  return protectCredential(apiKey, aiCredentialStorage)
}

function getDecryptedAiApiKey(): string | null {
  const storedApiKey = store.getAiApiKey()
  if (!storedApiKey) {
    return null
  }

  const revealed = revealCredential(storedApiKey, aiCredentialStorage)
  if (revealed.protectedValueToPersist) {
    store.saveSetting('ai.apiKey', revealed.protectedValueToPersist)
  }
  return revealed.value
}

function formatRestorePreviewDetail(preview: BackupRestorePreview): string {
  return [
    `文档：${preview.restored} 个（新建 ${preview.created}，更新 ${preview.updated}，删除 ${preview.deleted}）`,
    `独立数据库：${preview.standaloneDatabases} 个（新建 ${preview.standaloneDatabasesCreated}，更新 ${preview.standaloneDatabasesUpdated}，删除 ${preview.standaloneDatabasesDeleted}）`,
    `路径冲突：${preview.conflictsResolved} 个；父级占位：${preview.placeholdersCreated} 个`,
    '',
    '同一文档（优先匹配备份 ID，其次匹配完整路径）会以导入内容覆盖。普通 Markdown 目录不会删除未包含的文档；带完整备份清单时按清单恢复。',
    '目录内可找到的相对图片和附件会复制到工作区；找不到的资源保留原链接。完成后显示逐文件导入报告，可定位附件、链接和语法兼容性问题。',
    '',
    '继续后会先创建数据库安全副本，再应用恢复内容。'
  ].join('\n')
}

async function createRestoreSafetyBackup(): Promise<string> {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const destinationPath = join(restoreSafetyBackupRoot, `knowbook-before-restore-${timestamp}-${randomUUID()}.db`)
  await store.backupDatabase(destinationPath)
  return destinationPath
}

async function activateFullTrustRenderer(input: SystemPluginRendererActivationInput): Promise<void> {
  const window = mainWindow
  if (!window || window.webContents.isDestroyed()) {
    throw new Error('Full Trust renderer activation requires an active KnowBook window.')
  }
  await pluginRenderer.activate(input)
}

async function activateRendererFrame(frame: WebFrameMain, input: SystemPluginRendererActivationInput): Promise<void> {
  const payload = JSON.stringify(input)
  const script = `
    (async () => {
      const input = ${payload};
      const registry = window.knowbookFullTrust;
      if (!registry || typeof registry.activatePlugin !== 'function') {
        throw new Error('Full Trust renderer registry is unavailable.');
      }
      await registry.activatePlugin({
        id: input.pluginId,
        version: input.version,
        revisionHash: input.revisionHash
      }, async (api) => {
        let exported;
        if (/^\\s*(?:import|export)\\s/m.test(input.source)) {
          const url = URL.createObjectURL(new Blob([input.source], { type: 'text/javascript' }));
          try {
            exported = await import(url);
          } finally {
            URL.revokeObjectURL(url);
          }
        } else {
          const module = { exports: {} };
          const evaluate = new Function(
            'module',
            'exports',
            'React',
            'ReactDOM',
            'ReactDOMClient',
            'window',
            'document',
            input.source + '\\n//# sourceURL=knowbook-full-trust://' + encodeURIComponent(input.pluginId) + '/renderer.js'
          );
          const returned = evaluate(
            module,
            module.exports,
            api.React,
            api.ReactDOM,
            api.ReactDOMClient,
            window,
            document
          );
          exported = returned === undefined ? module.exports : returned;
        }
        const initializer = exported?.default ?? exported?.activate ?? exported;
        if (typeof initializer !== 'function') {
          throw new Error('Full Trust renderer entry must export an initializer function.');
        }
        return await initializer(api);
      });
    })()
  `
  await frame.executeJavaScript(script, true)
}

async function commitRendererFrame(frame: WebFrameMain, pluginId: string, revisionHash: string): Promise<void> {
  const encodedPluginId = JSON.stringify(pluginId)
  const encodedRevisionHash = JSON.stringify(revisionHash)
  await frame.executeJavaScript(
    `(() => {
      const registry = window.knowbookFullTrust;
      if (!registry || typeof registry.commitPlugin !== 'function') {
        throw new Error('Full Trust renderer registry commit API is unavailable.');
      }
      return registry.commitPlugin(${encodedPluginId}, ${encodedRevisionHash});
    })()`,
    true
  )
}

async function deactivateFullTrustRenderer(pluginId: string): Promise<void> {
  pluginRenderer.deactivate(pluginId)
  try {
    const frame = pluginRenderer.frame
    if (!frame || frame.isDestroyed()) return
    const encodedPluginId = JSON.stringify(pluginId)
    await frame.executeJavaScript(
      `window.knowbookFullTrust?.deactivatePlugin(${encodedPluginId})`,
      true
    )
  } finally {
    removeSystemPluginFramePolicies(pluginId)
  }
}

async function deactivateAllFullTrustRenderers(): Promise<void> {
  try {
    const window = mainWindow
    if (!window || window.webContents.isDestroyed()) return
    await window.webContents.executeJavaScript(
      'window.knowbookFullTrust?.deactivateAll()',
      true
    )
  } finally {
    const pluginIds = new Set(
      [...fullTrustFramePolicies.values()].map((policy) => policy.pluginId)
    )
    for (const pluginId of pluginIds) removeSystemPluginFramePolicies(pluginId)
  }
}

async function synchronizeFullTrustRendererPlugins(
  isCurrent: () => boolean,
  restore: (input: SystemPluginRendererActivationInput) => Promise<void>
): Promise<void> {
  if (!servicesInitialized) return
  // Startup and replay share the renderer registry's single staging slot.
  await systemPluginManager.waitForStartup()
  if (!isCurrent()) return
  for (const summary of systemPluginManager.list()) {
    if (!isCurrent()) return
    const packageRecord = summary.currentPackage
    if (
      summary.installation.status !== 'active'
      || !packageRecord
      || summary.runtime?.status !== 'active'
      || summary.runtime.packageId !== packageRecord.id
    ) continue
    const manifest = normalizeSystemPluginV3Manifest(packageRecord.manifestSnapshot)
    if (!manifest.entries.renderer) continue
    const runtimeRoot = getSystemPluginRuntimeRoot(packageRecord)
    const entryPath = resolve(runtimeRoot, manifest.entries.renderer)
    if (!isPathInsideRoot(entryPath, runtimeRoot)) {
      console.error(`Blocked Full Trust renderer entry outside package root: ${manifest.id}`)
      await systemPluginManager.disable(manifest.id).catch(() => undefined)
      continue
    }
    try {
      await restore({
        pluginId: manifest.id,
        version: manifest.version,
        revisionHash: `sha256:${packageRecord.contentHash}`,
        source: readFileSync(entryPath, 'utf8')
      })
      if (!isCurrent()) return
      systemPluginManager.rendererReady(manifest.id, `sha256:${packageRecord.contentHash}`)
    } catch (error) {
      if (!isCurrent()) return
      console.error(`Full Trust renderer activation failed for ${manifest.id}.`, error)
      systemPluginManager.rendererFailed(manifest.id, `sha256:${packageRecord.contentHash}`, error)
      await systemPluginManager.disable(manifest.id).catch(() => undefined)
    }
  }
}

function createWindow(): ElectronBrowserWindow {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 760,
    minHeight: 760,
    backgroundColor: '#f3f5f9',
    title: 'KnowBook',
    show: !backgroundElectronTest,
    focusable: !backgroundElectronTest,
    skipTaskbar: backgroundElectronTest,
    webPreferences: {
      backgroundThrottling: !backgroundElectronTest,
      offscreen: backgroundElectronTest,
      preload: join(app.getAppPath(), 'out', 'preload', 'index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })

  editorCloseBarrier.registerWindow(mainWindow)
  const editorWindow = mainWindow
  const releaseRecoveryFrame = () => {
    if (mainWindow === editorWindow) {
      documentAiRequests.cancelAll()
      if (servicesInitialized) void pluginPlatformV2.closeAllPreviews()
    }
    editorRecoveryService?.releaseSender(editorWindow.webContents)
    editorRecoveryReceipts?.releaseSender(editorWindow.webContents)
  }
  editorWindow.webContents.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
    if (isMainFrame && !inPlace) releaseRecoveryFrame()
  })
  // A departing renderer can reach Main after navigation starts. Its frame
  // may be reused, so clear its volatile owners again at top-level commit.
  editorWindow.webContents.on('did-frame-navigate', (_event, _url, _code, _status, isMainFrame) => {
    if (isMainFrame) releaseRecoveryFrame()
  })
  editorWindow.webContents.on('render-process-gone', releaseRecoveryFrame)
  editorWindow.webContents.on('destroyed', releaseRecoveryFrame)
  editorWindow.webContents.on('before-input-event', (event, input) => {
    const reload = editorReloadKey(input)
    if (!reload) return
    // preventDefault also prevents Electron's menu accelerator. A composed
    // editor must answer blocked through the real nonce, not lose its IME W.
    event.preventDefault()
    editorCloseBarrier.requestReload({ sender: editorWindow.webContents, senderFrame: editorWindow.webContents.mainFrame }, reload.ignoreCache)
  })
  const oldMenu = electron.Menu.getApplicationMenu() ?? electron.Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }
  ])
  const reloadMenu = guardEditorReloadMenu(oldMenu, items => electron.Menu.buildFromTemplate(items), (focused, ignoreCache) => {
    const target = focused ? BrowserWindow.fromId(focused.id) : mainWindow
    if (!target || target !== mainWindow) return false
    editorCloseBarrier.requestReload({ sender: target.webContents, senderFrame: target.webContents.mainFrame }, ignoreCache)
    return true // A blocked registered editor must never fall back to native reload.
  })
  if (reloadMenu !== oldMenu || !electron.Menu.getApplicationMenu()) electron.Menu.setApplicationMenu(reloadMenu)

  mainWindow.webContents.setWindowOpenHandler((details) => {
    const policyEntry = [...fullTrustFramePolicies.entries()].find(([, candidate]) => (
      candidate.popupName === details.frameName
    ))
    const policy = policyEntry?.[1]
    if (
      policyEntry
      && policy
      && policy.allowPopups
      && isActiveSystemPluginRevision(policy.pluginId, policy.revisionHash)
      && isAllowedFullTrustFrameUrl(details.url, policy.allowedOrigins)
    ) {
      const [frameName] = policyEntry
      const popup = new BrowserWindow({
        width: 960,
        height: 720,
        parent: mainWindow ?? undefined,
        show: !backgroundElectronTest,
        focusable: !backgroundElectronTest,
        skipTaskbar: backgroundElectronTest,
        webPreferences: {
          backgroundThrottling: !backgroundElectronTest,
          offscreen: backgroundElectronTest,
          contextIsolation: false,
          sandbox: false,
          nodeIntegration: true
        }
      })
      const webContentsId = popup.webContents.id
      fullTrustPopupWindows.set(webContentsId, { frameName, window: popup })
      pluginMutationNotifier.notify()
      popup.once('closed', () => {
        fullTrustPopupWindows.delete(webContentsId)
        pluginMutationNotifier.notify()
      })
      popup.on('page-title-updated', () => pluginMutationNotifier.notify())
      popup.webContents.on('will-navigate', (event, url) => {
        const livePolicy = fullTrustFramePolicies.get(frameName)
        if (
          !livePolicy
          || !isActiveSystemPluginRevision(livePolicy.pluginId, livePolicy.revisionHash)
          || !isAllowedFullTrustFrameUrl(url, livePolicy.allowedOrigins)
        ) event.preventDefault()
      })
      popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      void popup.loadURL(details.url).catch((error) => {
        console.error(`Full Trust popup failed to load for ${policy.pluginId}.`, error)
        if (!popup.isDestroyed()) popup.close()
      })
    }
    // v2 and ordinary renderer frames remain blocked. Full Trust popups require
    // an exact, live policy token registered by an active v3 plugin. The host
    // creates a separate privileged BrowserWindow because Electron prevents a
    // sandboxed opener from elevating a native child window's preferences.
    return { action: 'deny' }
  })

  const fullTrustDownloadHandler = (
    event: Electron.Event,
    item: Electron.DownloadItem
  ): void => {
    const url = item.getURL()
    const allowed = [...fullTrustFramePolicies.values()].some((policy) => (
      policy.allowDownloads
      && isActiveSystemPluginRevision(policy.pluginId, policy.revisionHash)
      && isAllowedFullTrustFrameUrl(url, policy.allowedOrigins)
    ))
    if (!allowed) event.preventDefault()
  }
  const pluginSession = mainWindow.webContents.session
  pluginSession.setPermissionRequestHandler((webContents, _permission, callback, details) => {
    callback(Boolean(findFullTrustPermissionPolicy(
      webContents,
      details.requestingUrl,
      details.isMainFrame
    )))
  })
  pluginSession.setPermissionCheckHandler((webContents, _permission, requestingOrigin, details) => (
    Boolean(findFullTrustPermissionPolicy(
      webContents,
      details.requestingUrl ?? details.securityOrigin ?? requestingOrigin,
      details.isMainFrame
    ))
  ))
  pluginSession.setDevicePermissionHandler((details) => (
    [...fullTrustFramePolicies.values()].some((policy) => (
      policy.allowPermissions
      && isActiveSystemPluginRevision(policy.pluginId, policy.revisionHash)
      && isAllowedFullTrustFrameUrl(details.origin, policy.allowedOrigins)
    ))
  ))
  pluginSession.on('will-download', fullTrustDownloadHandler)
  mainWindow.once('closed', () => {
    pluginSession.removeListener('will-download', fullTrustDownloadHandler)
    pluginSession.setPermissionRequestHandler(null)
    pluginSession.setPermissionCheckHandler(null)
    pluginSession.setDevicePermissionHandler(null)
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isSameOriginNavigation(mainWindow?.webContents.getURL(), url)) {
      return
    }

    event.preventDefault()
    void openManagedExternalUrl(url).catch((error) => {
      console.warn('Blocked or failed to navigate renderer to an external URL.', error)
    })
  })

  mainWindow.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame) {
      const policy = event.frame?.name ? fullTrustFramePolicies.get(event.frame.name) : null
      if (
        policy
        && policy.allowNavigation
        && isActiveSystemPluginRevision(policy.pluginId, policy.revisionHash)
        && isAllowedFullTrustFrameUrl(event.url, policy.allowedOrigins)
      ) return
      // Only exact, live documents issued by the main-process registry may be
      // loaded in a subframe. Self-navigation to network/file/data/blob URLs is
      // rejected before Chromium issues the request.
      if (!getPluginUiDocumentRegistration(event.url)) event.preventDefault()
    }
  })

  mainWindow.on('closed', () => {
    if (mainWindow !== editorWindow) return
    pluginRenderer.invalidate()
    if(servicesInitialized)store.releaseAllSyncedEditingSessions()
    rejectPendingPluginUiPreparations('Plugin iframe UI preparation was cancelled because the renderer closed.')
    mainWindow = null
    for (const popup of fullTrustPopupWindows.values()) {
      disposeSystemPluginWindow(popup.window)
    }
    fullTrustPopupWindows.clear()
    fullTrustFramePolicies.clear()
  })

  mainWindow.webContents.on('did-finish-load', () => {
    if (mainWindow !== editorWindow) return
    void pluginRenderer.loaded(editorWindow.webContents.mainFrame, synchronizeFullTrustRendererPlugins).catch((error) => {
      console.error('Full Trust renderer synchronization failed.', error)
    })
  })
  mainWindow.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (servicesInitialized && mainWindow === editorWindow && isMainFrame && !isInPlace) {
      pluginRenderer.invalidate()
      store.releaseAllSyncedEditingSessions()
      systemPluginManager.rendererUnavailable()
    }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']).catch((error) => {
      console.warn('Failed to load the renderer dev server URL.', error)
    })
  } else {
    void mainWindow.loadFile(join(app.getAppPath(), 'out', 'renderer', 'index.html')).catch((error) => {
      console.error('Failed to load the packaged renderer entry.', error)
    })
  }
  return mainWindow
}

function registerWorkspaceEventHandlers(restoredDatabaseSafeMode: boolean): void {
  if (restoredDatabaseSafeMode) pluginWorkflows.automation.stop(true)
  else workspaceEventBus.subscribe(event => {
    if (event.type === 'document.created' || event.type === 'document.updated') {
      pluginWorkflows.automation.handleEvent(event)
    }
  })
  workspaceEventBus.subscribe((event) => {
    const record = createWorkspaceEventRecord(event)
    store.recordWorkspaceEvent(record)
  })

  // The workspace preference must also work without a running plugin runtime.
  // A save must not wait for the model, or send data during restore recovery.
  if (!restoredDatabaseSafeMode) {
    workspaceEventBus.subscribe(event => {
      if (event.type !== 'document.updated') return
      setImmediate(() => {
        if (editorCloseBarrier.isShuttingDown()) return
        void runEnabledDocumentSummary(event.documentId).catch(error => {
          console.warn('Automatic document summary failed.', error)
        })
      })
    })
  }

  workspaceEventBus.subscribe((event) => {
    setImmediate(() => {
      void pluginPlatformV2.handleWorkspaceEvent(event).catch((error) => {
        console.warn('Plugin Platform v2 workspace event handling failed.', error)
      })
    })
  })
}

function getPluginHomeData(): PluginHomeData {
  const v2DashboardCards = pluginPlatformV2
    .listExperienceContributions<Record<string, import('@shared/plugin-platform').PluginJsonValue>>('dashboard.card')
    .flatMap((contribution) => {
      try {
        const value = parseV2DashboardCard(contribution.value)
        return [{
          pluginId: contribution.owner.pluginId,
          id: contribution.id,
          title: value.title,
          body: value.body
        }]
      } catch (error) {
        console.warn(`Ignoring invalid v2 dashboard contribution from ${contribution.owner.pluginId}.`, error)
        return []
      }
    })
  const v2DocumentActions = pluginPlatformV2
    .listExperienceContributions<Record<string, import('@shared/plugin-platform').PluginJsonValue>>('document.action')
    .flatMap((contribution) => {
      try {
        const value = parseV2DocumentAction(contribution.value)
        return [{
          pluginId: contribution.owner.pluginId,
          id: contribution.id,
          label: value.label,
          ...(value.description ? { description: value.description } : {})
        }]
      } catch (error) {
        console.warn(`Ignoring invalid v2 document action from ${contribution.owner.pluginId}.`, error)
        return []
      }
    })
  return {
    pluginDashboardCards: v2DashboardCards,
    pluginDocumentActions: v2DocumentActions,
    pluginUiContributions: exposePluginUiContributions(pluginPlatformV2.listUiContributions()),
    pluginV2Installations: pluginPlatformV2.listWorkspacePluginSummaries(),
    systemPluginInstallRequests: store.pluginPlatform.listSystemPluginInstallRequests(),
    systemPlugins: getSystemPluginSummaries()
  }
}

function getSystemPluginSummaries(): SystemPluginSummary[] {
  return systemPluginManager.list().map(toSystemPluginSummary)
}

function toSystemPluginSummary(summary: SystemPluginManagerSummary): SystemPluginSummary {
  const packageRecord = summary.pendingPackage ?? summary.currentPackage
  const manifest = packageRecord
    ? normalizeSystemPluginV3Manifest(packageRecord.manifestSnapshot)
    : null
  return {
    pluginId: summary.pluginId,
    source: systemPluginManager.isBuiltin(summary.pluginId) ? 'builtin' : 'installed',
    name: manifest?.name ?? summary.pluginId,
    description: manifest?.description ?? '',
    publisher: manifest?.publisher ?? '—',
    enabled: summary.installation.enabled,
    safeModeDisabled: summary.installation.safeModeDisabled,
    preserveDataOnUninstall: summary.installation.preserveDataOnUninstall,
    status: summary.installation.status,
    currentVersion: summary.currentPackage?.version ?? null,
    currentArtifactSha256: summary.currentPackage?.contentHash ?? null,
    pendingVersion: summary.pendingPackage?.version ?? null,
    pendingArtifactSha256: summary.pendingPackage?.contentHash ?? null,
    riskDeclarations: manifest?.riskDeclarations ?? [],
    lastError: summary.installation.lastError,
    restartRequired: summary.installation.status === 'pending-restart'
      || summary.installation.status === 'uninstall-pending',
    updatedAt: summary.installation.updatedAt,
    runtimeStatus: summary.runtime?.status ?? null,
    backupPath: summary.installation.backupPath,
    availablePackages: store.pluginPlatform.listSystemPluginPackages(summary.pluginId, 1_000)
      .map((packageRecord) => ({
        packageId: packageRecord.id,
        version: packageRecord.version,
        artifactSha256: packageRecord.contentHash,
        status: packageRecord.status,
        createdAt: packageRecord.createdAt
      })),
    dependencyJobs: packageRecord
      ? store.pluginPlatform.listSystemPluginDependencyJobs(packageRecord.id, 100)
      : [],
    lastRun: summary.lastRun,
    recentRuns: summary.recentRuns,
    managedResources: [
      ...systemPluginManagedResources.snapshot(summary.pluginId),
      ...snapshotSystemPluginFrameResources(summary.pluginId, fullTrustFramePolicies, fullTrustPopupWindows)
    ],
    osPersistence: summary.osPersistence,
    dataPath: join(systemPluginDataRoot, summary.pluginId),
    logPath: join(systemPluginLogRoot, summary.pluginId)
  }
}

function isActiveSystemPluginRevision(pluginId: string, revisionHash: string): boolean {
  const summary = systemPluginManager.get(pluginId)
  const packageRecord = summary?.currentPackage
  return Boolean(
    summary
    && packageRecord
    && summary.installation.enabled
    && summary.installation.status === 'active'
    && summary.runtime?.status === 'active'
    && summary.runtime.packageId === packageRecord.id
    && revisionHash === `sha256:${packageRecord.contentHash}`
  )
}

function canRegisterSystemPluginRevision(pluginId: string, revisionHash: string): boolean {
  return systemPluginManager.isActivatingRevision(pluginId, revisionHash)
    || isActiveSystemPluginRevision(pluginId, revisionHash)
}

function normalizeSystemPluginFramePolicy(input: SystemPluginFramePolicyInput): SystemPluginFramePolicyInput {
  if (!canRegisterSystemPluginRevision(input.pluginId, input.revisionHash)) {
    throw new Error('Full Trust frame policies require the exact staging or active System Plugin v3 revision.')
  }
  const escapedPluginId = input.pluginId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (!new RegExp(`^knowbook-full-trust-frame:${escapedPluginId}:[a-f0-9-]{36}$`, 'i').test(input.frameName)) {
    throw new Error('Full Trust frame policy name is invalid.')
  }
  if (!new RegExp(`^knowbook-full-trust-popup:${escapedPluginId}:[a-f0-9-]{36}$`, 'i').test(input.popupName)) {
    throw new Error('Full Trust popup policy name is invalid.')
  }
  if (!Array.isArray(input.allowedOrigins) || input.allowedOrigins.length < 1 || input.allowedOrigins.length > 100) {
    throw new Error('Full Trust frame policy requires 1 to 100 allowed origins.')
  }
  const allowedOrigins = input.allowedOrigins.map((value) => {
    if (value === '*' || value === 'javascript:') {
      throw new Error('Full Trust frame origins must be explicit and cannot use javascript: URLs.')
    }
    if (/^(?:about|blob|data|file|knowbook-plugin-ui):$/i.test(value)) return value.toLowerCase()
    const parsed = new URL(value)
    if (!parsed.origin || parsed.origin === 'null') {
      throw new Error(`Full Trust frame origin "${value}" must be an absolute origin or protocol token.`)
    }
    return parsed.origin
  })
  return {
    pluginId: input.pluginId,
    revisionHash: input.revisionHash,
    frameName: input.frameName,
    popupName: input.popupName,
    allowedOrigins: [...new Set(allowedOrigins)],
    allowPopups: input.allowPopups === true,
    allowNavigation: input.allowNavigation === true,
    allowDownloads: input.allowDownloads === true,
    allowPermissions: input.allowPermissions === true
  }
}

function isAllowedFullTrustFrameUrl(url: string, allowedOrigins: string[]): boolean {
  try {
    const parsed = new URL(url)
    const origin = parsed.origin && parsed.origin !== 'null' ? parsed.origin : parsed.protocol
    return allowedOrigins.includes(origin)
  } catch {
    return false
  }
}

function removeSystemPluginFramePolicies(pluginId: string): void {
  for (const [frameName, policy] of fullTrustFramePolicies) {
    if (policy.pluginId !== pluginId) continue
    removeSystemPluginFramePolicy(frameName)
  }
}

function removeSystemPluginFramePolicy(frameName: string): void {
  removeSystemPluginFrameResources(frameName, fullTrustFramePolicies, fullTrustPopupWindows)
  pluginMutationNotifier.notify()
}

function findFullTrustPermissionPolicy(
  webContents: Electron.WebContents | null,
  requestingUrl: string,
  isMainFrame: boolean
): SystemPluginFramePolicyInput | null {
  if (!webContents || !isAllowedPermissionUrl(requestingUrl)) return null
  if (mainWindow && webContents.id === mainWindow.webContents.id) {
    if (isMainFrame) return null
    return [...fullTrustFramePolicies.values()].find((policy) => (
      policy.allowPermissions
      && isActiveSystemPluginRevision(policy.pluginId, policy.revisionHash)
      && isAllowedFullTrustFrameUrl(requestingUrl, policy.allowedOrigins)
    )) ?? null
  }
  const popup = fullTrustPopupWindows.get(webContents.id)
  const policy = popup ? fullTrustFramePolicies.get(popup.frameName) : null
  return policy
    && policy.allowPermissions
    && isActiveSystemPluginRevision(policy.pluginId, policy.revisionHash)
    && isAllowedFullTrustFrameUrl(requestingUrl, policy.allowedOrigins)
    ? policy
    : null
}

function isAllowedPermissionUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol !== 'javascript:'
  } catch {
    return false
  }
}

function parseV2DashboardCard(value: Record<string, unknown>): { title: string; body: string } {
  return {
    title: requireV2ContributionText(value.title, 'v2 dashboard card title', 500),
    body: requireV2ContributionText(value.body, 'v2 dashboard card body', 10_000)
  }
}

async function runV2DocumentAction(input: RunPluginDocumentActionInput): Promise<RunPluginDocumentActionResult> {
  const contribution = pluginPlatformV2
    .listExperienceContributions<Record<string, import('@shared/plugin-platform').PluginJsonValue>>('document.action')
    .find((candidate) => candidate.owner.pluginId === input.pluginId && candidate.id === input.actionId)
  if (!contribution) {
    throw new Error('Plugin document action is unavailable.')
  }
  const action = parseV2DocumentAction(contribution.value)
  const rawResult = await pluginPlatformV2.invokeHandler(
    contribution.owner,
    action.handlerId,
    { documentId: input.documentId }
  )
  return parseV2DocumentActionResult(rawResult)
}

function registerIpcHandlers(): void {
  const webClipExtensionExport = new WebClipExtensionExportService({
    sourceDirectory: getWebClipExtensionSourceDirectory({
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
      resourcesPath: process.resourcesPath
    }),
    openDirectory: directory => shell.openPath(directory)
  })
  ipcMain.handle('knowbook:export-web-clip-extension', (event): Promise<WebClipExtensionExportResult | null> => webClipExtensionExport.export(async () => {
    const targetWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow ?? undefined
    const isZh = (store.getSettingPublic('ui.language') ?? app.getLocale()).toLowerCase().startsWith('zh')
    const options: OpenDialogOptions = {
      title: isZh ? '选择浏览器扩展导出位置' : 'Choose extension export location',
      buttonLabel: isZh ? '导出到此处' : 'Export here',
      defaultPath: app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory']
    }
    const result = targetWindow ? await dialog.showOpenDialog(targetWindow, options) : await dialog.showOpenDialog(options)
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  }))
  ipcMain.handle('knowbook:open-web-clip-extension-directory', () => webClipExtensionExport.openDirectory())
  registerAttachmentHandlers(ipcMain, attachmentStore)
  ipcMain.handle('knowbook:get-webdav-sync-status', () => webdavSync.getStatus())
  ipcMain.handle('knowbook:save-webdav-sync-config', (_event, input: import('../shared/webdav-sync').SaveWebDavSyncConfig) => webdavSync.saveConfig(input))
  ipcMain.handle('knowbook:test-webdav-connection', () => webdavSync.testConnection())
  ipcMain.handle('knowbook:sync-webdav-now', () => webdavSync.sync())
  ipcMain.handle('knowbook:rejoin-webdav-after-restore', event => webdavSync.rejoinProtocol5AfterRestore(async (baselineCount, remoteAdvanced) => {
    if (backgroundElectronTest && (app.isPackaged || process.env['KNOWBOOK_E2E_V3_WEB_DAV_REJOIN'] !== '1'
      || !isV3RestoreConsentFixture(userDataRoot) || dialog.showMessageBox === showNativeMessageBox)) return false
    const options = { type: 'warning' as const, title: '恢复后续接 WebDAV',
      message: '使用原共同版本续接这个同步目录？',
      detail: `已核对 ${baselineCount} 项原共同版本。${remoteAdvanced ? '远端有后续修改。' : '远端清单与上次同步相同。'}`,
      buttons: ['续接', '取消'], defaultId: 1, cancelId: 1, noLink: true }
    const parent = BrowserWindow.fromWebContents(event.sender)
    const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
    return result.response === 0
  }))
  ipcMain.handle('knowbook:cancel-webdav-sync', () => webdavSync.cancel())
  ipcMain.handle('knowbook:preview-webdav-protocol5-conflicts', () => webdavSync.previewProtocol5Conflicts())
  ipcMain.handle('knowbook:resolve-webdav-protocol5-conflict', (_event, input: unknown) => webdavSync.resolveProtocol5Conflict(input))
  ipcMain.handle('knowbook:preview-webdav-protocol5-deletions', () => webdavSync.previewProtocol5Deletions())
  ipcMain.handle('knowbook:resolve-webdav-protocol5-deletion', (_event, input: unknown) => webdavSync.resolveProtocol5Deletion(input))
  ipcMain.handle('knowbook:get-home-data', () => {
    const homeData = store.getHomeDataPayload(backupRoot)
    const data: HomeDataIpcPayload = {
      ...homeData,
      documentCatalog: homeData.documentCatalog.map(encodeDocumentIndexEntry),
      ...getPluginHomeData()
    }
    return data
  })

  ipcMain.handle('knowbook:get-plugin-home-data', () => getPluginHomeData())

  ipcMain.handle('knowbook:get-app-update-state', () => {
    return appUpdateManager.getState()
  })

  ipcMain.handle('knowbook:check-for-app-updates', async () => {
    return appUpdateManager.checkForUpdates()
  })

  ipcMain.handle('knowbook:install-app-update', () => {
    appUpdateManager.installUpdate()
  })

  ipcMain.handle('knowbook:get-document-detail', (_event, documentId: string) => {
    const document: DocumentDetail | null = store.getDocumentDetail(documentId)
    return document
  })

  ipcMain.handle('knowbook:get-document-rename-admission', (_event, input: unknown) => store.getDocumentRenameAdmission(input))

  ipcMain.handle('knowbook:check-document-links', (_event, documentId: string) => {
    if (typeof documentId !== 'string' || !documentId) throw new Error('Invalid document ID')
    return store.checkDocumentLinks(documentId, (url) => checkMarkdownAttachment(url, webClipAssetRoot))
  })

  ipcMain.handle('knowbook:clip-web-page', async (_event, input: ClipWebPageInput) => {
    const result: ClipWebPageResult = await webClipper.clipWebPage(input)
    await emitClipMutationEvents(result)
    return result
  })

  ipcMain.handle('knowbook:get-web-clip-bridge-status', () => {
    return webClipBridge.getStatus()
  })

  ipcMain.handle('knowbook:update-web-clip-bridge-settings', async (_event, input: UpdateWebClipBridgeSettingsInput) => {
    return updateWebClipBridgeSettings(input)
  })

  ipcMain.handle('knowbook:get-block-reference', (_event, documentPath: string, blockId: string) => {
    const result = store.getBlockReference(documentPath, blockId)
    return result
  })

  ipcMain.handle('knowbook:get-document-suggestions', (_event, query: string, excludeDocumentId: string | null = null) => {
    const suggestions: DocumentSuggestion[] = store.getDocumentSuggestions(query, excludeDocumentId)
    return suggestions
  })

  ipcMain.handle('knowbook:create-document', async (_event, parentId: string | null) => {
    const id = store.createDocument(parentId)
    const document = store.getDocumentSnapshot(id)
    if (document) {
      await workspaceEventBus.emit({
        type: 'document.created',
        createdAt: new Date().toISOString(),
        documentId: document.id,
        documentTitle: document.title,
        path: document.path,
        parentId: document.parentId
      })
    }
    return { id }
  })

  ipcMain.handle('knowbook:list-document-templates', (_event, language?: 'zh-CN' | 'en-US') => store.listDocumentTemplates(language))
  ipcMain.handle('knowbook:save-document-template', (_event, input: SaveDocumentTemplateInput) => store.saveDocumentTemplate(input))
  ipcMain.handle('knowbook:delete-document-template', (_event, id: string) => store.deleteDocumentTemplate(id))
  const finishCapturedDocument = async (id: string) => {
    const document = store.getDocumentSnapshot(id)
    if (document) {
      try {
        await workspaceEventBus.emit({ type: 'document.created', createdAt: new Date().toISOString(),
          documentId: document.id, documentTitle: document.title, path: document.path, parentId: document.parentId })
      } catch (error) {
        console.warn('Document was created, but a workspace subscriber failed.', error)
      }
    }
    notifyWorkspaceMutation()
    return { id }
  }
  ipcMain.handle('knowbook:create-document-from-template', (_event, input: CreateDocumentFromTemplateInput) =>
    finishCapturedDocument(store.createDocumentFromTemplate(input)))
  ipcMain.handle('knowbook:create-quick-note', (_event, input: CreateQuickNoteInput) =>
    finishCapturedDocument(store.createQuickNote(input)))

  ipcMain.handle('knowbook:get-document-database-columns', (_event, databaseId: string | null = null) => {
    const columns: DocumentDatabaseColumn[] = store.getDocumentDatabaseColumns(databaseId ?? undefined)
    return columns
  })

  ipcMain.handle('knowbook:get-document-catalog', (_event, databaseId: string | null = null) => {
    const entries: DocumentCatalogEntry[] = store.getDocumentCatalog(databaseId ?? undefined)
    return entries.map(encodeDocumentCatalogEntry) satisfies DocumentCatalogTuple[]
  })

  ipcMain.handle('knowbook:get-document-catalog-page', (_event, input: DocumentCatalogPageInput) => {
    const page = store.getDocumentCatalogPage(input)
    return {
      ...page,
      entries: page.entries.map(encodeDocumentCatalogEntry)
    } satisfies DocumentCatalogPageIpcPayload
  })

  ipcMain.handle('knowbook:create-document-database-column', (_event, input: CreateDocumentDatabaseColumnInput) => {
    const column: DocumentDatabaseColumn = store.createDocumentDatabaseColumn(input)
    notifyWorkspaceMutation()
    return column
  })

  ipcMain.handle('knowbook:rename-document-database-column', (_event, input: RenameDocumentDatabaseColumnInput) => {
    store.renameDocumentDatabaseColumn(input)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:move-document-database-column', (_event, input: MoveDocumentDatabaseColumnInput) => {
    store.moveDocumentDatabaseColumn(input)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:update-document-database-column-options', (_event, input: UpdateDocumentDatabaseColumnOptionsInput) => {
    store.updateDocumentDatabaseColumnOptions(input)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:delete-document-database-column', (_event, columnId: string) => {
    store.deleteDocumentDatabaseColumn(columnId)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:update-document-database-value', (_event, input: UpdateDocumentDatabaseValueInput) => {
    store.updateDocumentDatabaseValue(input)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:create-document-database', (_event, input: CreateDatabaseInput) => {
    const database: DocumentDatabase = store.createDatabase(input)
    notifyWorkspaceMutation()
    return database
  })

  ipcMain.handle('knowbook:get-databases', () => {
    const databases: DocumentDatabase[] = store.getDatabases()
    return databases
  })

  ipcMain.handle('knowbook:get-database-embed-snapshot', (_event, databaseId: string) => store.getDatabaseEmbedSnapshot(databaseId))

  ipcMain.handle('knowbook:update-database-metadata', (_event, input: UpdateDatabaseMetadataInput) => {
    store.updateDatabaseMetadata(input)
    const updatedDatabase = store.getDatabases().find((database) => database.id === input.databaseId)
    if (!updatedDatabase) {
      throw new Error('Database not found after metadata update.')
    }
    notifyWorkspaceMutation()
    return updatedDatabase
  })

  ipcMain.handle('knowbook:delete-database', (_event, databaseId: string) => {
    store.deleteDatabase(databaseId)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:get-database-saved-views', (_event, databaseId: string) => {
    const views: DatabaseSavedView[] = store.getDatabaseSavedViews(databaseId)
    return views
  })

  ipcMain.handle('knowbook:create-database-saved-view', (_event, input: CreateDatabaseSavedViewInput) => {
    const view: DatabaseSavedView = store.createDatabaseSavedView(input)
    notifyWorkspaceMutation()
    return view
  })

  ipcMain.handle('knowbook:update-database-saved-view', (_event, input: UpdateDatabaseSavedViewInput) => {
    const view: DatabaseSavedView = store.updateDatabaseSavedView(input)
    notifyWorkspaceMutation()
    return view
  })

  ipcMain.handle('knowbook:create-database-saved-view-form', (_event, input: CreateDatabaseSavedViewInput) => {
    const result = runDatabaseSavedViewForm(() => store.createDatabaseSavedView(input))
    if (result.status === 'saved') notifyWorkspaceMutation()
    return result
  })

  ipcMain.handle('knowbook:update-database-saved-view-form', (_event, input: UpdateDatabaseSavedViewInput) => {
    const result = runDatabaseSavedViewForm(() => store.updateDatabaseSavedView(input))
    if (result.status === 'saved') notifyWorkspaceMutation()
    return result
  })

  ipcMain.handle('knowbook:reorder-database-saved-views', (_event, input: ReorderDatabaseSavedViewsInput) => {
    const views = store.reorderDatabaseSavedViews(input)
    notifyWorkspaceMutation()
    return views
  })

  ipcMain.handle('knowbook:delete-database-saved-view', (_event, viewId: string) => {
    store.deleteDatabaseSavedView(viewId)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:create-database-entity', (_event, input: CreateDatabaseEntityInput) => {
    const entity: DatabaseEntity = store.createDatabaseEntity(input)
    notifyWorkspaceMutation()
    return entity
  })

  ipcMain.handle('knowbook:update-database-entity', (_event, input: UpdateDatabaseEntityInput) => {
    store.updateDatabaseEntity(input)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:update-database-entities', (_event, input: UpdateDatabaseEntitiesInput) => {
    store.updateDatabaseEntities(input)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:delete-database-entity', (_event, entityId: string) => {
    store.deleteDatabaseEntity(entityId)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:delete-database-entities', (_event, input: DeleteDatabaseEntitiesInput) => {
    store.deleteDatabaseEntities(input)
    notifyWorkspaceMutation()
  })

  ipcMain.handle('knowbook:get-database-entities', (_event, databaseId: string) => {
    const entities: DatabaseEntity[] = store.getDatabaseEntities(databaseId)
    return entities
  })

  ipcMain.handle('knowbook:update-document', async (
    _event,
    documentId: string,
    input: UpdateDocumentInput
  ): Promise<UpdateDocumentResult> => {
    const beforeDocument = store.getDocumentSnapshot(documentId)
    const affectedDocumentIds = store.updateDocument(documentId, input)
    const afterDocument = store.getDocumentSnapshot(documentId)
    const pathChanged = beforeDocument?.path !== afterDocument?.path

    if (beforeDocument && afterDocument) {
      await workspaceEventBus.emit({
        type: 'document.updated',
        createdAt: new Date().toISOString(),
        documentId: afterDocument.id,
        documentTitle: afterDocument.title,
        path: afterDocument.path,
        affectedDocumentIds,
        pathChanged
      })
    }

    if (pathChanged || affectedDocumentIds.some((id) => id !== documentId)) {
      const document = store.getDocumentDetail(documentId)
      if (!document) {
        throw new Error('Document not found')
      }
      return {
        requiresFullRefresh: true,
        document
      }
    }

    return store.getIncrementalDocumentUpdate(documentId, backupRoot)
  })

  ipcMain.handle('knowbook:delete-document', async (_event, documentId: string) => {
    const document = store.getDocumentSnapshot(documentId)
    cancelDocumentSummaryGeneration(documentId)
    const affectedDocumentIds = store.deleteDocument(documentId)

    if (document) {
      await workspaceEventBus.emit({
        type: 'document.deleted',
        createdAt: new Date().toISOString(),
        documentId: document.id,
        documentTitle: document.title,
        oldPath: document.path,
        affectedDocumentIds
      })
    }
  })

  ipcMain.handle('knowbook:list-trashed-documents', () => store.documentRecovery.listTrash())
  ipcMain.handle('knowbook:get-trashed-document', (_event, documentId: string) => store.documentRecovery.getTrash(documentId).content)
  ipcMain.handle('knowbook:purge-trashed-document', (_event, documentId: string) => {
    store.documentRecovery.purge(documentId)
    notifyWorkspaceMutation()
  })
  ipcMain.handle('knowbook:restore-trashed-document', async (_event, documentId: string) => {
    const id = store.restoreTrashedDocument(documentId)
    const document = store.getDocumentSnapshot(id)!
    await workspaceEventBus.emit({ type: 'document.created', createdAt: new Date().toISOString(),
      documentId: id, documentTitle: document.title, path: document.path, parentId: document.parentId })
    notifyWorkspaceMutation()
    return id
  })
  ipcMain.handle('knowbook:list-document-history', (_event, documentId: string) => store.documentRecovery.listHistory(documentId))
  ipcMain.handle('knowbook:get-document-history', (_event, documentId: string, versionId: string) => store.documentRecovery.getHistory(documentId, versionId))
  ipcMain.handle('knowbook:restore-document-history', async (_event, documentId: string, versionId: string, expectedUpdatedAt: string) => {
    cancelDocumentSummaryGeneration(documentId)
    const before = store.getDocumentSnapshot(documentId)
    const affectedDocumentIds = store.restoreDocumentHistory(documentId, versionId, expectedUpdatedAt)
    const document = store.getDocumentSnapshot(documentId)!
    await workspaceEventBus.emit({ type: 'document.updated', createdAt: new Date().toISOString(), documentId,
      documentTitle: document.title, path: document.path, affectedDocumentIds, pathChanged: before?.path !== document.path })
    notifyWorkspaceMutation()
  })

  const finishBlockMove = async (result: import('@shared/document-block-moves').DocumentBlockMoveResult) => {
    for (const id of result.affectedDocumentIds) cancelDocumentSummaryGeneration(id)
    for (const id of result.affectedDocumentIds) {
      const document = store.getDocumentSnapshot(id)
      if (!document) continue
      await workspaceEventBus.emit({
        type: 'document.updated', createdAt: new Date().toISOString(), documentId: id,
        documentTitle: document.title, path: document.path,
        affectedDocumentIds: result.affectedDocumentIds, pathChanged: false, correlationId: result.operationId
      })
    }
    notifyWorkspaceMutation()
    return result
  }
  ipcMain.handle('knowbook:document-block-move-history', async (_event, documentId: string) => store.getDocumentBlockMoveHistory(documentId))
  ipcMain.handle('knowbook:read-controlled-document-block-move-dependencies', async (_event, input: import('@shared/document-block-moves').MoveDocumentBlocksInput) =>
    store.readControlledDocumentBlockMoveDependencies(input))
  ipcMain.handle('knowbook:move-document-blocks', async (_event, input: import('@shared/document-block-moves').MoveDocumentBlocksInput) => {
    try { return finishBlockMove(store.moveDocumentBlocks(input)) }
    catch (error) {
      if (!(error instanceof DocumentBlockMoveNeedsControlledWrite)) throw error
      return { state: 'controlled-required', dependencies: error.dependencies } satisfies import('@shared/document-block-moves').ControlledDocumentBlockMove
    }
  })
  ipcMain.handle('knowbook:undo-document-block-move', async (_event, input: import('@shared/document-block-moves').RestoreDocumentBlockMoveInput) =>
    finishBlockMove(store.undoDocumentBlockMove(input)))
  ipcMain.handle('knowbook:redo-document-block-move', async (_event, input: import('@shared/document-block-moves').RestoreDocumentBlockMoveInput) =>
    finishBlockMove(store.redoDocumentBlockMove(input)))
  ipcMain.handle('knowbook:move-document', async (_event, documentId: string, newParentId: string | null) => {
    const beforeDocument = store.getDocumentSnapshot(documentId)
    const affectedDocumentIds = store.moveDocument(documentId, newParentId)
    const afterDocument = store.getDocumentSnapshot(documentId)

    if (beforeDocument && afterDocument) {
      await workspaceEventBus.emit({
        type: 'document.moved',
        createdAt: new Date().toISOString(),
        documentId: afterDocument.id,
        documentTitle: afterDocument.title,
        oldPath: beforeDocument.path,
        newPath: afterDocument.path,
        affectedDocumentIds
      })
    }
  })

  ipcMain.handle('knowbook:update-ai-config', async (_event, input: UpdateAiConfigInput) => {
    const previous = store.getAiConfigPublic()
    const isZh = (store.getSettingPublic('ui.language') ?? app.getLocale()).toLowerCase().startsWith('zh')
    const protectedApiKey = !input.clearApiKey && typeof input.apiKey === 'string' && input.apiKey.trim()
      ? protectAiApiKey(normalizeAiApiKey(input.apiKey))
      : undefined
    store.updateAiConfig({ ...input, apiKey: protectedApiKey }, isZh)
    const savedConfig = store.getAiConfigPublic()
    assistantAgent.onAiConfigChanged(savedConfig)
    const accessRevoked = !savedConfig.enabled || !savedConfig.hasApiKey
      || !sameAiEndpoint(previous.baseUrl, savedConfig.baseUrl)
    if (accessRevoked) documentAiRequests.cancelAll()
    if (accessRevoked || !savedConfig.autoSummaryOnSave) {
      cancelAllDocumentSummaryGeneration()
    }

    await workspaceEventBus.emit({
      type: 'ai.config.updated',
      createdAt: new Date().toISOString(),
      model: savedConfig.model,
      aiEnabled: savedConfig.enabled
    })
    return savedConfig
  })

  ipcMain.handle('knowbook:list-assistant-sessions', () => assistantAgent.listSessions(store.getAiConfigPublic().baseUrl))

  ipcMain.handle('knowbook:create-assistant-session', (_event, input: CreateAssistantSessionRequest = {}) => {
    return assistantAgent.createSession(input)
  })

  ipcMain.handle('knowbook:get-assistant-session-events', (_event, sessionId: AssistantSessionId, afterSeq = 0, limit = 500) => {
    return assistantAgent.listEvents(sessionId, afterSeq, limit)
  })

  ipcMain.handle('knowbook:send-assistant-message', (_event, input: SendAssistantMessageRequest) => {
    return assistantAgent.sendMessage(input)
  })

  ipcMain.handle('knowbook:resolve-assistant-approval', (_event, input: ResolveAssistantApprovalRequest) => {
    return assistantAgent.resolveApproval(input)
  })

  ipcMain.handle('knowbook:cancel-assistant-turn', (_event, sessionId: AssistantSessionId) => {
    return assistantAgent.cancelTurn(sessionId)
  })

  ipcMain.handle('knowbook:search-semantic-notes', async (_event, input: SearchSemanticNotesInput) => {
    return searchSemanticNotes(input)
  })

  ipcMain.handle('knowbook:ask-ai-about-document', (_event, input: AskAiInput, requestId?: string) => {
    return documentAiRequests.run(requestId, signal => askAiAboutDocument(input, signal))
  })

  ipcMain.handle('knowbook:preview-document-block-ai-edit', (_event, input: PreviewDocumentBlockAiEditInput, requestId?: string) => {
    return documentAiRequests.run(requestId, signal => previewDocumentBlockAiEdit(input, signal))
  })

  ipcMain.handle('knowbook:active-ai-summaries', activeAiSummaries)
  ipcMain.handle('knowbook:cancel-ai-request', (_event, requestId: string) => {
    if (documentAiRequests.cancel(requestId)) return true
    for (const [documentId, request] of summaryGenerationRequests) {
      if (request.requestId === requestId) {
        cancelDocumentSummaryGeneration(documentId)
        return true
      }
    }
    return false
  })

  ipcMain.handle('knowbook:run-document-ai-automations', async (_event, documentId: string) => {
    const result = await runDocumentAiAutomations(documentId)
    return result
  })

  ipcMain.handle('knowbook:get-plugin-workflows', () => pluginWorkflows.get())
  ipcMain.handle('knowbook:get-workflow-automation', (_event, ref: PluginWorkflowRef) => pluginWorkflows.automation.status(ref))
  ipcMain.handle('knowbook:prepare-workflow-authorization', (_event, input: WorkflowTriggerInput) =>
    pluginWorkflows.automation.prepare(input))
  ipcMain.handle('knowbook:resolve-workflow-authorization', (_event, input: { requestId: string; decision: 'confirm' | 'cancel' }) =>
    pluginWorkflows.automation.resolve(input))
  ipcMain.handle('knowbook:revoke-workflow-authorization', (_event, ref: PluginWorkflowRef) =>
    pluginWorkflows.automation.revoke(ref))
  ipcMain.handle('knowbook:save-plugin-workflow', (_event, input: SavePluginWorkflowInput) => pluginWorkflows.save(input))
  ipcMain.handle('knowbook:remove-plugin-workflow', (_event, input: PluginWorkflowRef) => pluginWorkflows.remove(input))
  ipcMain.handle('knowbook:run-plugin-workflow', (event, input: RunPluginWorkflowInput) =>
    pluginWorkflows.run(input, step => {
      if (!event.sender.isDestroyed()) event.sender.send('knowbook:plugin-workflow-progress', step)
    }))

  ipcMain.handle('knowbook:run-plugin-document-action', async (_event, input: RunPluginDocumentActionInput) => {
    const result: RunPluginDocumentActionResult = await runV2DocumentAction(input)
    return result
  })

  ipcMain.handle('knowbook:run-plugin-ui-action', async (_event, input: RunPluginUiActionInput) => {
    const result: RunPluginUiActionResult = await pluginPlatformV2.runUiAction(input)
    return result
  })

  ipcMain.handle('knowbook:compare-plugin-v2-revisions', (_event, input: ComparePluginV2RevisionsInput) =>
    pluginPlatformV2.compareWorkspaceRevisions(input))

  ipcMain.handle('knowbook:get-plugin-v2-details', (
    _event,
    input: GetPluginV2DetailsInput
  ): PluginV2Details => pluginPlatformV2.getWorkspacePluginDetails(input.pluginId))

  ipcMain.handle('knowbook:update-plugin-v2-recipe', async (_event, input: UpdatePluginV2RecipeInput) => {
    try {
      await pluginPlatformV2.updateWorkspaceRecipe(input)
    } finally {
      pluginMutationNotifier.notify()
    }
  })

  ipcMain.handle('knowbook:preview-plugin-v2', (_event, input: PreviewPluginV2Input) =>
    pluginPlatformV2.previewWorkspaceRevision(input))
  ipcMain.handle('knowbook:run-plugin-v2-preview', (_event, input: RunPluginV2PreviewInput) =>
    pluginPlatformV2.runPreviewAction(input))
  ipcMain.handle('knowbook:close-plugin-v2-preview', (_event, sessionId: string) =>
    pluginPlatformV2.closePreview(sessionId))

  ipcMain.handle('knowbook:prepare-plugin-v2-rollback', (_event, input: PreparePluginV2RollbackInput) =>
    pluginPlatformV2.prepareWorkspaceRollback(input))

  ipcMain.handle('knowbook:resolve-plugin-v2-rollback', async (_event, input: ResolvePluginV2RollbackInput) => {
    try {
      await pluginPlatformV2.resolveWorkspaceRollback(input)
    } finally {
      if (input?.decision === 'confirm') pluginMutationNotifier.notify()
    }
  })

  ipcMain.handle('knowbook:report-plugin-ui-preparation', (_event, result: PluginUiPreparationResult) => {
    completePluginUiPreparation(result)
  })

  ipcMain.handle('knowbook:report-plugin-ui-runtime-failure', async (_event, failure: PluginUiRuntimeFailure) => {
    await pluginPlatformV2.reportUiRuntimeFailure(failure)
    pluginMutationNotifier.notify()
  })

  ipcMain.handle('knowbook:recover-plugin-v2-installation', (_event, input: RecoverPluginV2InstallationInput) => {
    pluginPlatformV2.recoverWorkspaceInstallation(input.pluginId)
    pluginMutationNotifier.notify()
  })

  ipcMain.handle('knowbook:set-plugin-v2-enabled', async (_event, input: SetPluginV2EnabledInput) => {
    try {
      await pluginPlatformV2.setWorkspacePluginEnabled(input.pluginId, input.enabled, input.confirmedRevisionId)
    } finally {
      pluginMutationNotifier.notify()
    }
  })

  ipcMain.handle('knowbook:remove-plugin-v2', async (_event, input: RemovePluginV2Input) => {
    await pluginPlatformV2.removeWorkspacePlugin(input.pluginId)
    pluginMutationNotifier.notify()
  })

  ipcMain.handle('knowbook:export-shared-plugin', async (event, input: { pluginId: string; revisionId: string }) => {
    const archive = pluginPlatformV2.exportSharedPlugin(input.pluginId)
    if (input.revisionId !== archive.revisionId) throw new Error('插件已更新，请重新查看要分享的版本。')
    const owner = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
    const zh = (store.getSettingPublic('ui.language') ?? app.getLocale()).toLowerCase().startsWith('zh')
    const options = {
      title: zh ? '导出 v2 插件分享包' : 'Export v2 plugin',
      defaultPath: join(app.getPath('documents'), archive.fileName),
      filters: [{ name: 'KnowBook v2', extensions: ['json'] }],
      showOverwriteConfirmation: true
    }
    const saved = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options)
    if (saved.canceled || !saved.filePath) return null
    await writePluginShare(saved.filePath, archive.content)
    return saved.filePath
  })
  ipcMain.handle('knowbook:prepare-shared-plugin', async (event): Promise<SharedPluginPreview | null> => {
    const owner = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
    const zh = (store.getSettingPublic('ui.language') ?? app.getLocale()).toLowerCase().startsWith('zh')
    const options: OpenDialogOptions = {
      title: zh ? '导入 v2 插件分享包' : 'Import shared v2 plugin',
      buttonLabel: zh ? '检查插件' : 'Review plugin',
      properties: ['openFile'], filters: [{ name: 'KnowBook v2 (*.kbplugin.json)', extensions: ['json'] }]
    }
    const choice = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (choice.canceled || !choice.filePaths[0]) return null
    return pluginPlatformV2.prepareSharedPlugin(await readPluginShare(choice.filePaths[0]), zh)
  })
  ipcMain.handle('knowbook:preview-shared-plugin-upgrade', (_event, input: import('../shared/plugin-sharing').PreviewSharedPluginUpgradeInput) =>
    pluginPlatformV2.previewSharedPluginUpgrade(input))
  ipcMain.handle('knowbook:resolve-shared-plugin', async (_event, input: ResolveSharedPluginInput) => {
    try {
      return await pluginPlatformV2.resolveSharedPlugin(input)
    } finally {
      if (input?.decision === 'confirm') pluginMutationNotifier.notify()
    }
  })

  ipcMain.handle('knowbook:install-marketplace-plugin-package', async (
    _event,
    input: MarketplacePluginPackage
  ): Promise<MarketplacePluginInstallResult> => {
    const result = await pluginPlatformV2.installMarketplacePackage(input)
    pluginMutationNotifier.notify()
    return result
  })

  ipcMain.handle('knowbook:request-system-plugin-install', (
    _event,
    input: SystemPluginInstallRequestInput
  ): SystemPluginInstallRequest => store.pluginPlatform.createSystemPluginInstallRequest(input))

  ipcMain.handle('knowbook:choose-and-prepare-system-plugin-install', async (event): Promise<SystemPluginInstallRequest | null> => {
    const targetWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow ?? undefined
    const sourceChoiceOptions = {
      type: 'warning' as const,
      title: '安装 Full Trust 系统插件',
      message: '选择插件来源',
      detail: '目录和 ZIP 都会先复制到 staging、校验并计算精确 SHA-256；确认前不会执行任何插件代码。',
      buttons: ['选择目录', '选择 ZIP', '取消'],
      defaultId: 0,
      cancelId: 2,
      noLink: true
    }
    const sourceChoice = targetWindow
      ? await dialog.showMessageBox(targetWindow, sourceChoiceOptions)
      : await dialog.showMessageBox(sourceChoiceOptions)
    if (sourceChoice.response === 2) return null
    const options: OpenDialogOptions = {
      title: sourceChoice.response === 0
        ? '选择 Full Trust 系统插件目录'
        : '选择 Full Trust 系统插件 ZIP',
      buttonLabel: '检查插件',
      properties: sourceChoice.response === 0 ? ['openDirectory'] : ['openFile'],
      ...(sourceChoice.response === 1
        ? { filters: [{ name: 'ZIP archive', extensions: ['zip'] }] }
        : {})
    }
    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    let extracted: Awaited<ReturnType<typeof extractSystemPluginArchive>> | null = null
    try {
      const sourceDirectory = sourceChoice.response === 1
        ? (extracted = await extractSystemPluginArchive({
            archivePath: result.filePaths[0],
            // The importer copies into staging and rejects overlapping source trees.
            extractionRoot: join(systemPluginRoot, 'archive-imports')
          })).artifactDirectory
        : result.filePaths[0]
      const request = await systemPluginManager.prepareInstallFromDirectory({
        sourceDirectory,
        reason: '用户从插件中心选择本地 Full Trust artifact。',
        requestedBy: 'user'
      })
      pluginMutationNotifier.notify()
      return request
    } finally {
      if (extracted) {
        await removePath(extracted.extractionDirectory, { recursive: true, force: true })
          .catch(() => undefined)
      }
    }
  })

  ipcMain.handle('knowbook:list-system-plugin-install-requests', (): SystemPluginInstallRequest[] => (
    store.pluginPlatform.listSystemPluginInstallRequests()
  ))

  ipcMain.handle('knowbook:resolve-system-plugin-install-request', async (
    _event,
    input: ResolveSystemPluginInstallRequestInput
  ): Promise<SystemPluginInstallRequest> => {
    const resolution = await systemPluginManager.resolveInstallRequest({ ...input, actor: 'user' })
    pluginMutationNotifier.notify()
    return resolution.request
  })

  ipcMain.handle('knowbook:list-system-plugins', (): SystemPluginSummary[] => getSystemPluginSummaries())

  ipcMain.handle('knowbook:invoke-system-plugin-main', (
    _event,
    input: InvokeSystemPluginMainInput
  ) => systemPluginRendererBridge.invoke(input))

  ipcMain.handle('knowbook:set-system-plugin-enabled', async (
    _event,
    input: SetSystemPluginEnabledInput
  ): Promise<SystemPluginSummary> => {
    const summary = input.enabled
      ? await systemPluginManager.enable(input.pluginId)
      : await systemPluginManager.disable(input.pluginId)
    if (!input.enabled) {
      removeSystemPluginFramePolicies(input.pluginId)
    }
    pluginMutationNotifier.notify()
    return toSystemPluginSummary(summary)
  })

  ipcMain.handle('knowbook:uninstall-system-plugin', async (
    _event,
    input: UninstallSystemPluginInput
  ): Promise<SystemPluginSummary> => {
    removeSystemPluginFramePolicies(input.pluginId)
    const summary = await systemPluginManager.requestUninstall(input.pluginId, input.preserveData)
    pluginMutationNotifier.notify()
    return toSystemPluginSummary(summary)
  })

  ipcMain.handle('knowbook:recover-system-plugin', async (
    _event,
    input: SystemPluginMutationInput
  ): Promise<SystemPluginSummary> => {
    const summary = await systemPluginManager.recover(input.pluginId)
    pluginMutationNotifier.notify()
    return toSystemPluginSummary(summary)
  })

  ipcMain.handle('knowbook:rollback-system-plugin', async (
    _event,
    input: RollbackSystemPluginInput
  ): Promise<SystemPluginSummary> => {
    const summary = await systemPluginManager.rollback(input.pluginId, input.packageId)
    pluginMutationNotifier.notify()
    return toSystemPluginSummary(summary)
  })

  ipcMain.handle('knowbook:start-system-plugin-service', async (
    _event,
    input: SystemPluginMutationInput
  ): Promise<SystemPluginSummary> => {
    const summary = await systemPluginManager.startService(input.pluginId)
    pluginMutationNotifier.notify()
    return toSystemPluginSummary(summary)
  })

  ipcMain.handle('knowbook:stop-system-plugin-service', async (
    _event,
    input: SystemPluginMutationInput
  ): Promise<SystemPluginSummary> => {
    const summary = await systemPluginManager.stopService(input.pluginId)
    pluginMutationNotifier.notify()
    return toSystemPluginSummary(summary)
  })

  ipcMain.handle('knowbook:request-system-plugin-os-persistence', (
    _event,
    input: SystemPluginMutationInput
  ) => {
    const record = systemPluginManager.requestOsPersistence(input.pluginId, 'user')
    pluginMutationNotifier.notify()
    return record
  })

  ipcMain.handle('knowbook:resolve-system-plugin-os-persistence', async (
    _event,
    input: ResolveSystemPluginOsPersistenceInput
  ) => {
    const record = await systemPluginManager.resolveOsPersistence({
      ...input,
      actor: 'user'
    })
    pluginMutationNotifier.notify()
    return record
  })

  ipcMain.handle('knowbook:remove-system-plugin-os-persistence', async (
    _event,
    input: SystemPluginMutationInput
  ): Promise<SystemPluginSummary> => {
    await systemPluginManager.removeOsPersistence(input.pluginId, 'user')
    pluginMutationNotifier.notify()
    const summary = systemPluginManager.get(input.pluginId)
    if (!summary) throw new Error('System plugin is not installed.')
    return toSystemPluginSummary(summary)
  })

  ipcMain.handle('knowbook:open-system-plugin-data-directory', async (
    _event,
    input: SystemPluginMutationInput
  ): Promise<void> => {
    const summary = systemPluginManager.get(input.pluginId)
    if (!summary) throw new Error('System plugin is not installed.')
    const directory = join(systemPluginDataRoot, summary.pluginId)
    mkdirSync(directory, { recursive: true })
    const errorMessage = await shell.openPath(directory)
    if (errorMessage) throw new Error(errorMessage)
  })

  ipcMain.handle('knowbook:open-system-plugin-log-directory', async (
    _event,
    input: SystemPluginMutationInput
  ): Promise<void> => {
    const summary = systemPluginManager.get(input.pluginId)
    if (!summary) throw new Error('System plugin is not installed.')
    const directory = join(systemPluginLogRoot, summary.pluginId)
    mkdirSync(directory, { recursive: true })
    const errorMessage = await shell.openPath(directory)
    if (errorMessage) throw new Error(errorMessage)
  })

  ipcMain.handle('knowbook:restart-in-system-plugin-safe-mode', (): void => {
    store.saveSetting(SYSTEM_PLUGIN_SAFE_MODE_NEXT_BOOT_KEY, '1')
    app.relaunch()
    app.quit()
  })

  ipcMain.handle('knowbook:register-system-plugin-frame-policy', (
    _event,
    input: SystemPluginFramePolicyInput
  ): void => {
    const policy = normalizeSystemPluginFramePolicy(input)
    const existing = fullTrustFramePolicies.get(policy.frameName)
    if (existing && (
      existing.pluginId !== policy.pluginId
      || existing.revisionHash !== policy.revisionHash
    )) {
      throw new Error('Full Trust frame policy token is already owned by another plugin revision.')
    }
    fullTrustFramePolicies.set(policy.frameName, policy)
    pluginMutationNotifier.notify()
  })

  ipcMain.handle('knowbook:remove-system-plugin-frame-policy', (
    _event,
    input: RemoveSystemPluginFramePolicyInput
  ): void => {
    const existing = fullTrustFramePolicies.get(input.frameName)
    if (!existing) return
    if (existing.pluginId !== input.pluginId || existing.revisionHash !== input.revisionHash) {
      throw new Error('Full Trust frame policy belongs to another plugin revision.')
    }
    removeSystemPluginFramePolicy(input.frameName)
  })

  ipcMain.handle(GET_BACKUP_HEALTH_CHANNEL, () => backupHealth.getSnapshot())
  ipcMain.handle('knowbook:trigger-backup', async () => {
    if (restoreWorkflowInProgress || queuedBackupV3Restore) throw new Error('A restore workflow is already in progress.')
    const result: BackupResult = await backupService.exportAll(true)
    backupHealth.report(null)
    return result
  })

  ipcMain.handle('knowbook:list-backup-versions', () => backupService.listVersions())
  ipcMain.handle('knowbook:restore-backup-version', (event, versionId: string) => restoreBackupWorkflow(event, versionId))
  ipcMain.handle('knowbook:restore-backup-from-folder', (event) => restoreBackupWorkflow(event))

  async function restoreBackupWorkflow(event: IpcMainInvokeEvent, versionId?: string): Promise<BackupRestoreResult | null> {
    if (restoreWorkflowInProgress || queuedBackupV3Restore) {
      throw new Error('A restore workflow is already in progress.')
    }

    restoreWorkflowInProgress = true
    try {
      await webdavSync.waitForIdle()
      await backupService.waitForIdle()
      const targetWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow ?? undefined
      let restoreRoot: string
      if (versionId !== undefined) {
        restoreRoot = backupService.resolveVersion(versionId)
      } else {
        const openDialogOptions: OpenDialogOptions = {
          title: '选择 Markdown 或备份目录',
          buttonLabel: '选择目录',
          properties: ['openDirectory']
        }
        const result = targetWindow
          ? await dialog.showOpenDialog(targetWindow, openDialogOptions)
          : await dialog.showOpenDialog(openDialogOptions)
        if (result.canceled || result.filePaths.length === 0) return null
        restoreRoot = result.filePaths[0]
      }
      if (readV3VersionHeader(restoreRoot)) {
        const verification = await verifyBackupV3ArchiveInWorker(restoreRoot)
        const requestId = randomUUID()
        const options = {
          type: 'warning' as const, title: '确认恢复 V3 备份',
          message: 'KnowBook 将重启并准备恢复计划。',
          detail: `备份包含 ${verification.manifest.documentIds.length} 篇文档和 ${verification.manifest.syncedGroups.length} 个同步组。重启后可在安装前查看并确认合并计划。`,
          buttons: ['重启并预览', '取消'], defaultId: 1, cancelId: 1, noLink: true
        }
        const confirmation = targetWindow ? await dialog.showMessageBox(targetWindow, options) : await dialog.showMessageBox(options)
        if (confirmation.response !== 0) return null
        queuedBackupV3Restore = { directory: restoreRoot, inventoryHash: backupV3InventoryHash(verification.files), requestId }
        app.quit()
        return null
      }
      const preview = await restoreService.previewFromDirectory(restoreRoot)
      const deletionCount = preview.deleted + preview.standaloneDatabasesDeleted
      const confirmationOptions = {
        type: 'warning' as const,
        title: '确认恢复备份',
        message: deletionCount > 0
          ? `此恢复将删除 ${deletionCount} 项当前数据，是否继续？`
          : '已完成恢复预检，是否继续？',
        detail: formatRestorePreviewDetail(preview),
        buttons: ['继续恢复', '取消'],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      }
      const confirmation = targetWindow
        ? await dialog.showMessageBox(targetWindow, confirmationOptions)
        : await dialog.showMessageBox(confirmationOptions)

      if (confirmation.response !== 0) {
        return null
      }

      const safetyBackupPath = await createRestoreSafetyBackup()
      const restored = {
        ...await restoreService.restoreFromDirectory(restoreRoot),
        safetyBackupPath
      }
      notifyWorkspaceMutation()
      return restored
    } finally {
      restoreWorkflowInProgress = false
    }
  }

  ipcMain.handle('knowbook:write-clipboard-text', (_event, text: string) => {
    clipboard.writeText(text)
  })

  ipcMain.handle('knowbook:write-synced-block-clipboard', (event, text: unknown, marker: unknown) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame
      || typeof text !== 'string' || typeof marker !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(marker)) {
      throw new Error('Invalid synced-block clipboard write.')
    }
    const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    clipboard.write({ text, html: `<pre data-knowbook-markdown-source="true" data-knowbook-synced-clipboard="${marker}">${escaped}</pre>` })
  })

  ipcMain.handle('knowbook:open-external-url', async (_event, url: string) => {
    await openManagedExternalUrl(url)
  })

  ipcMain.handle('knowbook:save-markdown-file', async (event, defaultFileName: string, content: string): Promise<string | null> => {
    const targetWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow ?? undefined
    const saveDialogOptions = {
      title: '导出 Markdown',
      defaultPath: join(app.getPath('documents'), sanitizeMarkdownFileName(defaultFileName)),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
      showsTagField: false,
      showOverwriteConfirmation: true
    }
    const result = targetWindow
      ? await dialog.showSaveDialog(targetWindow, saveDialogOptions)
      : await dialog.showSaveDialog(saveDialogOptions)

    if (result.canceled || !result.filePath) {
      return null
    }

    writeMarkdownFile(result.filePath, content, webClipAssetRoot)
    return result.filePath
  })

  ipcMain.handle('knowbook:search-documents', (_event, query: string): GlobalSearchResult[] => {
    return store.searchDocuments(query)
  })
  ipcMain.handle('knowbook:search-workspace', (_event, input: WorkspaceSearchInput): WorkspaceSearchPage => {
    return store.searchWorkspace(input)
  })
  ipcMain.handle('knowbook:resolve-workspace-search-occurrence', (_event, input: WorkspaceSearchOccurrence): WorkspaceSearchOccurrenceResult => {
    return store.resolveWorkspaceSearchOccurrence(input)
  })
  ipcMain.handle('knowbook:resolve-synced-canonical-block-address', (_event, input: unknown) => store.resolveSyncedCanonicalBlockAddress(input))
  ipcMain.handle('knowbook:resolve-synced-stored-block-link', (_event, input: unknown) => store.resolveSyncedStoredBlockLink(input))
  ipcMain.handle('knowbook:resolve-synced-inline-instance', (_event, input: ResolveSyncedInlineInstanceInput): SyncedInlineInstanceResult => {
    return store.resolveSyncedInlineInstance(input)
  })
  ipcMain.handle('knowbook:resolve-synced-heading-anchor', (_event, input: unknown) => resolveSyncedHeadingAnchor(store.getUnsafeDatabaseHandle(), input))
  ipcMain.handle(EDITOR_CLOSE_READY_CHANNEL, event => editorCloseBarrier.replayPending(event))
  ipcMain.handle(EDITOR_RELOAD_REQUEST_CHANNEL, event => editorCloseBarrier.requestReload(event) !== null)
  ipcMain.handle(EDITOR_CLOSE_ACKNOWLEDGE_CHANNEL, (event, input: unknown) => editorCloseBarrier.acknowledge(event, input))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.open, (event, input: unknown) => editorRecovery().service.open(event, input))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.write, (event, input: unknown) => {
    const request = validateEditorRecoveryWriteInput(input), recovery = editorRecovery()
    return request.purpose === 'close'
      ? recovery.receipts.seal(event, request.requestId, { records: request.records })
      : recovery.service.write(event, { records: request.records }, { kind: 'background' })
  })
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.list, (event, input: unknown) => editorRecovery().service.list(event, validateEditorRecoveryPageInput(input)))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.read, (event, input: unknown) => editorRecovery().service.read(event, input))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.listLegacy, (_event, afterRecordId?: string) =>
    editorRecovery().side.legacy?.list({ afterRecordId, limit: 20 }) ?? { records: [], next: null })
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.readLegacy, (_event, input: unknown) =>
    editorRecovery().side.legacy?.read(input)?.payload ?? null)
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.retire, (event, input: unknown) => editorRecovery().service.retireClean(event, input))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.prepareGroup, (event, input: unknown) => editorRecovery().service.prepareGroup(event, input))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.prepareGroupFloor, (event, input: unknown) => editorRecovery().service.prepareGroupFloor(event, input))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.prepareGroupCrossMove, (event, input: unknown) => editorRecovery().service.prepareGroupCrossMove(event, input))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.completeGroup, (event, input: unknown) => editorRecovery().service.completeGroup(event, input))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.park, (event, input: unknown) => editorRecovery().service.park(event, input))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.decide, (event, input: unknown) => {
    const request = validateEditorRecoveryDecisionInput(input)
    return editorRecovery().service.decide(event, request.recoveryOwnerId, request.decision)
  })
  ipcMain.handle('knowbook:open-synced-editing-session', (event, input: OpenSyncedEditingSessionInput): OpenSyncedEditingSessionResult => {
    return store.openSyncedEditingSession(event.senderFrame!,input)
  })
  function dispatchSyncedEditing<M extends SyncedEditingMethod>(event: IpcMainInvokeEvent, input: SyncedEditingRequest<M>): SyncedEditingResult<M>
  function dispatchSyncedEditing(event: IpcMainInvokeEvent, input: SyncedEditingRequest) {
      const dispatch = () => {
        const result=store.invokeSyncedEditingSession(event.senderFrame!,input)
        if(result&&typeof result==='object'&&'status'in result&&(result.status==='saved'||result.status==='applied')){
          const snapshots:SyncedGroupSnapshot[]='snapshot'in result?[result.snapshot]:('groups'in result?result.groups:[])
          const kind:'content'|'topology'=input.method==='updateSyncedBlockGroup'||input.method==='restoreSyncedGroupOperation'?'content':'topology'
          const changed:SyncedBlocksChangedEvent={operationId:result.operationId,
            changes:snapshots.map(snapshot=>({groupId:snapshot.groupId,revision:snapshot.revision,topologyRevision:snapshot.topologyRevision,
              kind})),
            affectedInstanceIds:'affectedInstanceIds'in result?result.affectedInstanceIds:snapshots.flatMap(snapshot=>snapshot.instances.map(instance=>instance.instanceId))}
          // A synced host save bypasses update-document. A retried acknowledgement must not run it twice.
          if (result.status === 'applied' && 'hosts' in result && !result.replayed) {
            for (const id of new Set(result.hosts.map(host => host.documentId))) {
              pluginWorkflows.automation.handleEvent({ type: 'document.updated', documentId: id })
            }
          }
          event.sender.send('knowbook:synced-blocks-changed',changed)
          notifyWorkspaceMutation()
        }
        return result
      }
      const needsDraftCheck = input.method === 'prepareSyncedCrossHostMove'
        || input.method === 'applySyncedHostStructure' && ((input.input?.hostsWorkingBefore?.length ?? 0) > 2
          || input.input?.mode === 'command' && input.input.action?.kind === 'move-batch')
        || input.method === 'restoreSyncedHostOperation'
      return needsDraftCheck ? withCrossMoveDraftCheck(store.getUnsafeDatabaseHandle(),
        (...args) => editorRecovery().service.crossMoveDraftCheck(event)(...args), dispatch) : dispatch()
  }
  ipcMain.handle('knowbook:invoke-synced-editing-session', (event, input: SyncedEditingRequest) =>
    runSyncedEditingSessionWithAdmission(editorCloseBarrier, event, input.method, () => dispatchSyncedEditing(event, input)))
  ipcMain.handle(EDITOR_RECOVERY_CHANNELS.applyCrossMove, (event, value: unknown) => editorCloseBarrier.runEditorMutation(event, () =>
    editorRecovery().service.applyHotCrossMove(event, value, original => dispatchSyncedEditing(event, original))))
  ipcMain.handle('knowbook:release-synced-editing-session', (event, sessionId: string) => {
    store.releaseSyncedEditingSession(event.senderFrame!,sessionId)
  })
  ipcMain.handle('knowbook:get-search-facets', (): WorkspaceSearchFacets => store.getSearchFacets())
  ipcMain.handle('knowbook:list-saved-searches', (): SavedWorkspaceSearch[] => store.listSavedSearches())
  ipcMain.handle('knowbook:save-search', (_event, input: SaveWorkspaceSearchInput): SavedWorkspaceSearch => {
    return store.saveSearch(input)
  })
  ipcMain.handle('knowbook:delete-saved-search', (_event, id: string): void => store.deleteSavedSearch(id))

  ipcMain.handle('knowbook:get-setting', (_event, key: string): string | null => {
    if (!RENDERER_SETTING_KEYS.has(key)) {
      throw new Error('Setting is not available to the renderer.')
    }
    return store.getSettingPublic(key)
  })

  ipcMain.handle('knowbook:save-setting', (_event, key: string, value: string): void => {
    if (!RENDERER_SETTING_KEYS.has(key)) {
      throw new Error('Setting is not available to the renderer.')
    }
    store.saveSetting(key, value)
  })
}

async function emitClipMutationEvents(result: ClipWebPageResult): Promise<void> {
  if (!result.created) {
    return
  }

  const document = store.getDocumentSnapshot(result.documentId)
  if (!document) {
    return
  }

  await workspaceEventBus.emit({
    type: 'document.created',
    createdAt: new Date().toISOString(),
    documentId: document.id,
    documentTitle: document.title,
    path: document.path,
    parentId: document.parentId
  })
  await workspaceEventBus.emit({
    type: 'document.updated',
    createdAt: new Date().toISOString(),
    documentId: document.id,
    documentTitle: document.title,
    path: document.path,
    affectedDocumentIds: [document.id],
    pathChanged: false
  })
}

function notifyWorkspaceMutation(): void {
  workspaceMutationNotifier.notify()
}

function protectWebClipBridgeToken(token: string): string {
  return protectCredential(token, aiCredentialStorage)
}

function persistWebClipBridgeToken(storedValue: string): void {
  store.saveSetting(WEB_CLIP_BRIDGE_TOKEN_KEY, storedValue)
}

function createWebClipBridgeToken(): string {
  const token = randomUUID().replace(/-/g, '')
  try {
    persistWebClipBridgeToken(protectWebClipBridgeToken(token))
  } catch (error) {
    console.warn(
      'The web clip bridge token could not be encrypted; storing it in plain text instead.',
      error instanceof Error ? error.message : 'Unknown credential storage error.'
    )
    persistWebClipBridgeToken(token)
  }
  return token
}

function getStoredWebClipBridgeToken(): string {
  const storedToken = store.getSettingPublic(WEB_CLIP_BRIDGE_TOKEN_KEY)
  if (!storedToken) {
    return createWebClipBridgeToken()
  }

  try {
    const revealed = revealCredential(storedToken, aiCredentialStorage)
    if (revealed.protectedValueToPersist) {
      persistWebClipBridgeToken(revealed.protectedValueToPersist)
    }
    return revealed.value
  } catch (error) {
    console.warn(
      'The stored web clip bridge token could not be decrypted; regenerating it.',
      error instanceof Error ? error.message : 'Unknown credential storage error.'
    )
    return createWebClipBridgeToken()
  }
}

function getStoredWebClipBridgeConfig(): { enabled: boolean; port: number; token: string } {
  const enabled = store.getSettingPublic(WEB_CLIP_BRIDGE_ENABLED_KEY) === 'true'
  const storedPort = Number.parseInt(store.getSettingPublic(WEB_CLIP_BRIDGE_PORT_KEY) ?? `${DEFAULT_WEB_CLIP_BRIDGE_PORT}`, 10)

  return {
    enabled,
    port: Number.isInteger(storedPort) && storedPort > 0 && storedPort <= 65_535
      ? storedPort
      : DEFAULT_WEB_CLIP_BRIDGE_PORT,
    token: getStoredWebClipBridgeToken()
  }
}

async function updateWebClipBridgeSettings(input: UpdateWebClipBridgeSettingsInput): Promise<WebClipBridgeStatus> {
  if (!input || typeof input !== 'object' || typeof input.enabled !== 'boolean' || !isWebClipBridgePort(input.port)
    || (input.regenerateToken !== undefined && typeof input.regenerateToken !== 'boolean')) {
    throw new TypeError('Invalid bridge settings. Enter an integer port between 1 and 65535.')
  }
  const current = getStoredWebClipBridgeConfig()
  const nextPort = input.regenerateToken ? current.port : input.port
  const nextEnabled = input.regenerateToken ? current.enabled : input.enabled
  const nextToken = input.regenerateToken ? randomUUID().replace(/-/g, '') : current.token

  if (!input.regenerateToken) {
    store.saveSetting(WEB_CLIP_BRIDGE_ENABLED_KEY, nextEnabled ? 'true' : 'false')
    store.saveSetting(WEB_CLIP_BRIDGE_PORT_KEY, `${nextPort}`)
  }
  try {
    persistWebClipBridgeToken(protectWebClipBridgeToken(nextToken))
  } catch (error) {
    console.warn(
      'The web clip bridge token could not be encrypted; storing it in plain text instead.',
      error instanceof Error ? error.message : 'Unknown credential storage error.'
    )
    persistWebClipBridgeToken(nextToken)
  }

  return webClipBridge.applyConfig({
    enabled: nextEnabled,
    port: nextPort,
    token: nextToken
  })
}

async function askAiAboutDocument(input: AskAiInput, signal: AbortSignal): Promise<AskAiResult> {
  const aiConfig = store.getAiConfigPublic()
  if (!aiConfig.enabled) {
    throw new Error('AI is disabled. Enable AI in settings first.')
  }

  const apiKey = getDecryptedAiApiKey()
  if (!apiKey) {
    throw new Error('Missing API key. Save an API key in AI settings.')
  }

  let relatedNotes: SemanticSearchResult[] = []
  if (aiConfig.relatedNotesEnabled) {
    try {
      relatedNotes = store.searchRelatedNotes({
        query: input.prompt,
        excludeDocumentId: input.documentId,
        limit: 4
      }, input.reviewedNotes)
    } catch (error) {
      console.warn('Semantic retrieval failed. Falling back to current document only.', error)
    }
  }

  signal.throwIfAborted()
  const { systemPrompt, prompt, omittedBlocks } = store.prepareAiQuestion(input, relatedNotes)
  const answer = await requestAiChatCompletion({
    apiKey,
    baseUrl: aiConfig.baseUrl,
    emptyResponseMessage: 'AI returned an empty response.',
    failureLabel: 'AI request',
    model: aiConfig.model,
    systemPrompt,
    temperature: 0.3,
    userPrompt: prompt,
    signal
  }, { timeoutMilliseconds: aiTimeoutMilliseconds(aiConfig.timeoutSeconds) })

  return {
    answer,
    ...(omittedBlocks.length ? { omittedBlocks } : {}),
    references: relatedNotes
  }
}

async function previewDocumentBlockAiEdit(
  input: PreviewDocumentBlockAiEditInput,
  signal: AbortSignal
): Promise<PreviewDocumentBlockAiEditResult> {
  if (input.selectedBlocks.length && !canAiEditBlockText(input.selectedBlocks)) {
    throw new Error('Database views cannot be edited as text by AI.')
  }
  const aiConfig = store.getAiConfigPublic()
  if (!aiConfig.enabled) {
    throw new Error('AI is disabled. Enable AI in settings first.')
  }

  const apiKey = getDecryptedAiApiKey()
  if (!apiKey) {
    throw new Error('Missing API key. Save an API key in AI settings.')
  }

  const resolvedInstruction = resolveDocumentBlockAiEditInstruction(input)
  const prompt = store.buildDocumentBlockAiEditPrompt(input, resolvedInstruction)
  const replacementText = await requestAiChatCompletion({
    apiKey,
    baseUrl: aiConfig.baseUrl,
    emptyResponseMessage: 'AI returned an empty block edit response.',
    failureLabel: 'AI block edit request',
    model: aiConfig.model,
    systemPrompt: 'You transform selected note content. Return only the edited replacement content, with no meta commentary.',
    temperature: input.mode === 'table' ? 0.2 : 0.3,
    userPrompt: prompt,
    signal
  }, { timeoutMilliseconds: aiTimeoutMilliseconds(aiConfig.timeoutSeconds) })

  return {
    documentId: input.documentId,
    mode: input.mode,
    instruction: resolvedInstruction,
    replacementText: normalizeDocumentBlockAiEditResponse(input.mode, replacementText)
  }
}

async function runEnabledDocumentSummary(documentId: string) {
  const config = store.getAiConfigPublic()
  if (!config.enabled || !config.autoSummaryOnSave || !config.hasApiKey) {
    return { summaryGenerated: false }
  }
  const { summaryGenerated } = await runDocumentAiAutomations(documentId)
  return { summaryGenerated }
}

async function runDocumentAiAutomations(documentId: string): Promise<RunDocumentAiAutomationsResult> {
  const aiConfig = store.getAiConfigPublic()
  if (!aiConfig.enabled) {
    throw new Error('AI is disabled. Enable AI in settings first.')
  }

  if (!aiConfig.autoSummaryOnSave) {
    throw new Error('Auto summary is disabled. Enable summary automation in AI settings first.')
  }

  const apiKey = getDecryptedAiApiKey()
  if (!apiKey) {
    throw new Error('Missing API key. Save an API key in AI settings.')
  }

  let detail = store.getDocumentDetail(documentId)
  if (!detail) {
    throw new Error('Document not found.')
  }

  const result: RunDocumentAiAutomationsResult = {
    summaryGenerated: false
  }

  const blocks = store.getAiBlocks(detail)
  const shouldGenerateSummary = aiConfig.autoSummaryOnSave && shouldGenerateDocumentSummary(
    detail.summary,
    blocks.map(block => block.content),
    DEFAULT_DOCUMENT_SUMMARY
  )
  if (shouldGenerateSummary) {
    const request = getOrStartDocumentSummary(detail, blocks.map(block => block.line), aiConfig, apiKey)
    const generatedSummary = await request.promise
    if (request.controller.signal.aborted) return { summaryGenerated: false, cancelled: true }
    if (generatedSummary && generatedSummary !== detail.summary.trim()) {
      const latestAiConfig = store.getAiConfigPublic()
      const updatedDetail = latestAiConfig.enabled && latestAiConfig.autoSummaryOnSave
        ? commitGeneratedSummaryIfCurrent(detail, request.sourceVersion, generatedSummary)
        : null
      if (updatedDetail) {
        detail = updatedDetail
        result.summaryGenerated = true
        await workspaceEventBus.emit({
          type: 'document.summary.generated',
          createdAt: new Date().toISOString(),
          documentId: detail.id,
          documentTitle: detail.title,
          path: detail.path,
          summary: generatedSummary
        })
        notifyWorkspaceMutation()
      }
    }
  } else {
    cancelDocumentSummaryGeneration(documentId)
  }

  return result
}

async function searchSemanticNotes(input: SearchSemanticNotesInput): Promise<SemanticSearchResult[]> {
  return store.searchRelatedNotes(input)
}

async function generateDocumentSummary(
  detail: DocumentDetail,
  renderedBlocks: string[],
  aiConfig: HomeData['aiConfig'],
  apiKey: string,
  signal?: AbortSignal
): Promise<string | null> {
  const content = buildDocumentSummarySource([renderedBlocks.join('\n')])

  if (content.length < 40) {
    return null
  }

  const summary = await requestAiChatCompletion({
    apiKey,
    baseUrl: aiConfig.baseUrl,
    emptyResponseMessage: 'AI returned an empty summary response.',
    failureLabel: 'AI summary request',
    model: aiConfig.model,
    systemPrompt: 'You summarize notes for a knowledge management app. Produce one concise summary sentence in the same primary language as the document, with no markdown, no bullet points, and no surrounding quotes.',
    temperature: 0.2,
    userPrompt: [
      `Document title: ${detail.title}`,
      `Document path: ${detail.path}`,
      'Document content:',
      content,
      '',
      'Return only a compact one-sentence summary in the document language.'
    ].join('\n'),
    signal
  }, { timeoutMilliseconds: aiTimeoutMilliseconds(aiConfig.timeoutSeconds) })
  return normalizeGeneratedDocumentSummary(summary)
}

function activeAiSummaries(): ActiveAiSummary[] {
  return Array.from(summaryGenerationRequests, ([documentId, { requestId }]) => ({ documentId, requestId }))
}

function notifyActiveAiSummaries(): void {
  if (mainWindow && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('knowbook:active-ai-summaries', activeAiSummaries())
  }
}

function getOrStartDocumentSummary(
  detail: DocumentDetail,
  renderedBlocks: string[],
  aiConfig: HomeData['aiConfig'],
  apiKey: string
) {
  const sourceVersion = getDocumentSummarySourceVersion(detail, renderedBlocks)
  const existing = summaryGenerationRequests.get(detail.id)
  if (existing
    && existing.sourceVersion === sourceVersion
    && existing.baseUrl === aiConfig.baseUrl
    && existing.model === aiConfig.model
    && existing.apiKey === apiKey) {
    return existing
  }

  existing?.controller.abort()
  const controller = new AbortController()
  const promise = generateDocumentSummary(detail, renderedBlocks, aiConfig, apiKey, controller.signal)
    .catch((error) => {
      if (controller.signal.aborted) {
        return null
      }
      throw error
    })
    .finally(() => {
      if (summaryGenerationRequests.get(detail.id)?.promise === promise) {
        summaryGenerationRequests.delete(detail.id)
        notifyActiveAiSummaries()
      }
    })

  const request = {
    requestId: randomUUID(),
    apiKey,
    baseUrl: aiConfig.baseUrl,
    controller,
    model: aiConfig.model,
    promise,
    sourceVersion
  }
  summaryGenerationRequests.set(detail.id, request)
  notifyActiveAiSummaries()
  return request
}

function cancelDocumentSummaryGeneration(documentId: string): void {
  const request = summaryGenerationRequests.get(documentId)
  if (!request) return
  request.controller.abort()
  summaryGenerationRequests.delete(documentId)
  notifyActiveAiSummaries()
}

function cancelAllDocumentSummaryGeneration(): void {
  if (!summaryGenerationRequests.size) return
  for (const request of summaryGenerationRequests.values()) {
    request.controller.abort()
  }
  summaryGenerationRequests.clear()
  notifyActiveAiSummaries()
}

function commitGeneratedSummaryIfCurrent(
  sourceDetail: DocumentDetail,
  sourceVersion: string,
  generatedSummary: string
): DocumentDetail | null {
  return store.runInTransaction(() => {
    const latestDetail = store.getDocumentDetail(sourceDetail.id)
    if (!latestDetail || getDocumentSummarySourceVersion(latestDetail, store.getAiBlocks(latestDetail).map(block => block.line)) !== sourceVersion) {
      return null
    }

    store.updateDocumentSummary(sourceDetail.id, generatedSummary)
    return store.getDocumentDetail(sourceDetail.id)
  })
}

function sanitizeMarkdownFileName(fileName: string): string {
  const normalized = fileName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '-')
    .replace(/\s+/g, ' ')

  if (!normalized) {
    return 'document.md'
  }

  return normalized.toLowerCase().endsWith('.md') ? normalized : `${normalized}.md`
}

function isPathInsideRoot(candidatePath: string, rootPath: string): boolean {
  const candidate = resolve(candidatePath)
  const root = resolve(rootPath)
  const normalizedCandidate = process.platform === 'win32' ? candidate.toLowerCase() : candidate
  const normalizedRoot = process.platform === 'win32' ? root.toLowerCase() : root
  return normalizedCandidate === normalizedRoot || normalizedCandidate.startsWith(`${normalizedRoot}${sep}`)
}

async function openManagedExternalUrl(url: string): Promise<void> {
  const parsed = new URL(url)
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
    await shell.openExternal(parsed.toString())
    return
  }

  if (parsed.protocol === 'file:') {
    const filePath = attachmentStore.resolve(url)
    if (/\.(exe|com|bat|cmd|ps1|msi|scr|lnk|url|sh|bash|js|mjs|cjs|vbs|vbe|jse|wsf|wsh|hta|reg|py|pyw|jar|app|dmg|pkg|appimage|desktop|webloc)$/i.test(filePath)) {
      const confirmation = await dialog.showMessageBox({ type: 'warning', buttons: ['取消 / Cancel', '打开 / Open'], defaultId: 0, cancelId: 0,
        message: '此附件可能运行程序。仅打开你信任的文件。 / This attachment may run a program. Only open files you trust.', detail: attachmentStore.get(url).name })
      if (confirmation.response !== 1) return
    }

    const errorMessage = await shell.openPath(filePath)
    if (errorMessage) {
      throw new Error(errorMessage)
    }
    return
  }

  throw new Error('Unsupported external URL protocol.')
}

function startBackupSchedule(): void {
  runScheduledBackup()
  backupTimer = setInterval(() => {
    runScheduledBackup()
  }, BACKUP_INTERVAL_MS)
}

async function runScheduledBackup(): Promise<void> {
  if (restoreWorkflowInProgress || queuedBackupV3Restore) return
  try {
    await backupService.exportAll()
    backupHealth.report(null)
  } catch (error) {
    backupHealth.report(error instanceof Error ? error.message : String(error))
    console.warn('Scheduled workspace backup failed.', error)
  }
}

async function shutdownServices(): Promise<void> {
  if (!servicesInitialized) {
    await earlyWebClipExtractionWorker?.destroy()
    return
  }

  if (backupTimer) {
    clearInterval(backupTimer)
    backupTimer = null
  }
  pluginWorkflows.automation.stop()
  workspaceMutationNotifier.dispose()
  await webdavSync.stop()
  pluginMutationNotifier.dispose()
  documentAiRequests.cancelAll()
  cancelAllDocumentSummaryGeneration()

  try {
    const restoreCompleted = await Promise.race([
      restoreService.waitForIdle(),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10_000))
    ])
    if (!restoreCompleted) {
      console.warn('Pending markdown restore did not finish before shutdown timeout.')
    }
  } catch (error) {
    console.warn('Failed to await pending markdown restore during shutdown.', error)
  }

  try {
    await backupService.waitForIdle()
  } catch (error) {
    console.warn('Pending workspace backup failed during shutdown.', error)
  }

  try {
    // Shutdown's usual export could rotate the exact selected V3 archive.
    if (!queuedBackupV3Restore) await backupService.exportAll()
  } catch (error) {
    console.warn('Final workspace backup failed during shutdown.', error)
  }

  try {
    await assistantAgent.destroy()
  } catch (error) {
    console.warn('Assistant cleanup failed during shutdown.', error)
  }

  try {
    await systemPluginManager.destroy()
  } catch (error) {
    console.warn('Full Trust system plugin cleanup failed during shutdown.', error)
  }

  try {
    await deactivateAllFullTrustRenderers()
  } catch (error) {
    console.warn('Full Trust renderer cleanup failed during shutdown.', error)
  }

  const results = await Promise.allSettled([
    webClipBridge.destroy(),
    webClipExtractionWorker.destroy(),
    pluginPlatformV2.destroy()
  ])
  for (const result of results) {
    if (result.status === 'rejected') {
      console.warn('Service cleanup failed during shutdown.', result.reason)
    }
  }

  rejectPendingPluginUiPreparations('Plugin iframe UI preparation was cancelled during shutdown.')
  pluginUiDocuments.clear()
  activePluginUiDocumentTokens.clear()
  editorRecoveryService?.dispose(); editorRecoveryService = null
  editorRecoveryReceipts = null
  editorRecoverySide?.close(); editorRecoverySide = null
  store.destroy()
}

function registerAssetPreviewProtocol(): void {
  protocol.handle(KNOWBOOK_ASSET_PREVIEW_SCHEME, (request) => {
    try {
      const requestUrl = new URL(request.url)
      const source = requestUrl.searchParams.get('source')
      if (!source) {
        return new Response('Missing asset source.', { status: 400 })
      }

      const sourceUrl = new URL(source)
      if (sourceUrl.protocol !== 'file:') {
        return new Response('Unsupported asset source.', { status: 400 })
      }

      const assetPath = attachmentStore.resolve(sourceUrl.href)

      const stream = createReadStream(assetPath)
      const body = Readable.toWeb(stream) as ReadableStream
      return new Response(body, {
        status: 200,
        headers: {
          'cache-control': 'public, max-age=31536000, immutable',
          'content-type': getAssetContentType(assetPath),
          'content-security-policy': "default-src 'none'; sandbox",
          'x-content-type-options': 'nosniff'
        }
      })
    } catch (error) {
      console.warn('Failed to resolve local web clip asset preview.', error)
      return new Response('Asset preview failed.', { status: 404 })
    }
  })
}

function registerPluginUiProtocol(): void {
  protocol.handle(KNOWBOOK_PLUGIN_UI_SCHEME, (request) => {
    const registration = getPluginUiDocumentRegistration(request.url)
    if (!registration) {
      return new Response('Plugin UI document is stale or unavailable.', {
        status: 410,
        headers: { 'content-type': 'text/plain; charset=utf-8' }
      })
    }
    return new Response(registration.srcdoc, {
      status: 200,
      headers: {
        'cache-control': 'no-store',
        'content-security-policy': PLUGIN_IFRAME_CSP,
        'content-type': 'text/html; charset=utf-8',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff'
      }
    })
  })
  registerPluginUiE2EProbe()
}

function registerPluginUiE2EProbe(): void {
  if (
    app.isPackaged
    || process.env['KNOWBOOK_E2E_EPHEMERAL_CREDENTIAL_STORAGE'] !== '1'
    || process.env['KNOWBOOK_E2E_PLUGIN_UI_PROBE'] !== '1'
  ) return
  const target = process.env['KNOWBOOK_E2E_PLUGIN_UI_TARGET']?.trim() ?? ''
  try {
    const parsed = new URL(target)
    if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') return
  } catch {
    return
  }
  pluginUiDocuments.set(PLUGIN_UI_E2E_PROBE_TOKEN, {
    token: PLUGIN_UI_E2E_PROBE_TOKEN,
    srcdoc: `<!doctype html><script>parent.postMessage('plugin-frame-loaded','*');setTimeout(()=>{location.href=${JSON.stringify(target)};open(${JSON.stringify(`${target}?popup=1`)})},50)<\/script>`
  })
}

function getAssetContentType(filePath: string): string {
  const extension = extname(filePath).toLowerCase()

  switch (extension) {
    case '.gif':
      return 'image/gif'
    case '.jpeg':
    case '.jpg':
      return 'image/jpeg'
    case '.png':
      return 'image/png'
    case '.svg':
      return 'image/svg+xml'
    case '.webp':
      return 'image/webp'
    case '.avif':
      return 'image/avif'
    case '.bmp':
      return 'image/bmp'
    case '.ico':
      return 'image/x-icon'
    default:
      return 'application/octet-stream'
  }
}

function relaunchAfterV3Restore(): void {
  app.relaunch({ args: process.argv.slice(1).filter(argument => !argument.startsWith(BACKUP_V3_RESTORE_ARGUMENT)) })
}

async function confirmV3RestorePlan(preview: ControlledV3RestorePreview): Promise<boolean> {
  if (backgroundElectronTest) {
    if (process.env['KNOWBOOK_E2E_V3_RESTORE_CONSENT'] !== '1' || !isV3RestoreConsentFixture(userDataRoot)) return false
    return readV3RestoreConsentFixture(userDataRoot, preview)
  }
  const counts = (label: string, value: ControlledV3RestorePreview['documents']) =>
    `${label}：新增 ${value.incoming}，更新 ${value.replaced}，保留 ${value.retained}。`
  const absentSourceGroups = preview.sourceOwnedMissingGroups?.length ?? 0
  const retiring = preview.sourceGroupRetirements ?? []
  const { response } = await dialog.showMessageBox({
    title: '确认 V3 恢复计划', type: 'warning',
    message: '安装此恢复计划并重新打开 KnowBook？',
    detail: [counts('文档', preview.documents), counts('同步组', preview.groups),
      ...(absentSourceGroups ? [`当前备份缺少 ${absentSourceGroups} 个由直接前驱备份安装的同步组。本次恢复保留这些同步组。`] : []),
      ...(retiring.length ? [`本次恢复将移除 ${retiring.length} 个已在 WebDAV 删除且没有引用的同步组。`,
        ...retiring.map(group => `同步组 ${group.groupId}，创建于 ${group.createdAt}，来源备份 ${group.sourceSnapshotId}。`)] : []),
      `未解决的冲突：${preview.conflicts}。`].join('\n'),
    buttons: [retiring.length ? '确认移除并安装' : '安装此计划', '取消'], defaultId: 1, cancelId: 1, noLink: true
  })
  return response === 0
}

if (hasSingleInstanceLock && (databaseRestoreRequested || maintenanceArgumentError)) {
  const report = (value: object) => writeRestoreJson(join(userDataRoot, 'database-restore-result.json'),
    { ...value, ...(v3RestoreRequestId ? { requestId: v3RestoreRequestId } : {}) }, userDataRoot)
  void app.whenReady().then(async () => {
    if (maintenanceArgumentError) throw maintenanceArgumentError
    if (!v3RestoreDirectory && !databaseRestorePath) throw new Error('数据库恢复备份路径缺失。')
    const result = v3RestoreDirectory ? await restoreKnowbookBackupV3(userDataRoot, v3RestoreDirectory, v3RestoreInventoryHash,
      v3RestoreInteractive ? confirmV3RestorePlan : undefined, v3RestoreRequestId, aiCredentialStorage)
      : await restoreKnowbookDatabase({ userDataRoot, backupPath: databaseRestorePath! })
    if (result === null) {
      await report({ status: 'cancelled', ...(v3RestoreRequestId ? { operationId: v3RestoreRequestId } : {}) })
        .catch(error => console.error('无法写入数据库恢复结果。', error))
      console.log('KnowBook 恢复计划已取消。')
      if (v3RestoreRequestId) console.log(JSON.stringify({ status: 'cancelled', requestId: v3RestoreRequestId, operationId: v3RestoreRequestId }))
      if (!backgroundElectronTest) relaunchAfterV3Restore()
      app.exit(0)
      return
    }
    // A failed diagnostic write cannot convert an already committed install
    // into a failed restore. The exact request acknowledgement is on disk.
    await report({ ...result, status: 'restored' }).catch(error => console.error('无法写入数据库恢复结果。', error))
    console.log(`KnowBook 数据库已恢复，下次启动将进入安全模式。原始文件：${result.recoveryDirectory}`)
    if (v3RestoreRequestId) console.log(JSON.stringify({ status: 'restored', requestId: v3RestoreRequestId, operationId: result.operationId }))
    if (v3RestoreDirectory && v3RestoreInventoryHash && !backgroundElectronTest) relaunchAfterV3Restore()
    app.exit(0)
  }).catch(async (error) => {
    const message = error instanceof AggregateError ? [error.message, ...error.errors.map(String)].join('\n') : String(error)
    console.error('KnowBook 数据库恢复失败。', message)
    await report({ status: 'failed', error: message }).catch(error => console.error('无法写入数据库恢复结果。', error))
    if (!backgroundElectronTest) dialog.showErrorBox('KnowBook 数据库恢复未完成', message)
    if (v3RestoreDirectory && v3RestoreInventoryHash && !backgroundElectronTest) relaunchAfterV3Restore()
    app.exit(25)
  })
} else if (hasSingleInstanceLock && uninstallCleanupRequested) {
  // The NSIS maintenance process must never activate a plugin or initialize
  // renderer, AI, updater, worker, or third-party uninstall hooks.
  void app.whenReady().then(() => cleanupSystemPluginsForApplicationUninstall({
    userDataRoot, executable: process.execPath, app,
    ...(userDataOverride ? { discoverProfiles: async () => [] } : {})
  })).then(() => app.exit(0), (error) => {
    console.error('KnowBook application uninstall cleanup failed.', error)
    app.exit(24)
  })
} else if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    if (!mainWindow || backgroundElectronTest) {
      return
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    mainWindow.show()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    const emptyReceiver = requestsEmptySyncReceiver(process.argv, userDataRoot)
    const restoredDatabaseSafeMode = emptyReceiver ? false : await recoverInterruptedDatabaseRestore(userDataRoot)
    if (editorCloseBarrier.isShuttingDown()) return
    initializeServices(emptyReceiver)
    registerAssetPreviewProtocol()
    registerPluginUiProtocol()
    appUpdateManager.initialize()
    registerWorkspaceEventHandlers(restoredDatabaseSafeMode)
    registerIpcHandlers()
    if (process.env['KNOWBOOK_PACKAGED_PLUGIN_RUNTIME_SMOKE'] === '1' && !restoredDatabaseSafeMode) {
      void pluginPlatformV2.activateBuiltinPlugins().then(() => {
        recordPackagedRuntimeSmoke('passed')
        console.log('KnowBook packaged Plugin Platform runtime smoke passed.')
      }).catch((error) => {
        process.exitCode = 1
        recordPackagedRuntimeSmoke('failed', error)
        console.error('KnowBook packaged Plugin Platform runtime smoke failed.', error)
      }).finally(async () => {
        // The probe still owns a live QuickJS utility process after activation.
        // Dispose every service before asking Electron to tear down its Node
        // environment; an abrupt app.exit() can race the utility-process module
        // loader and turn an otherwise successful probe into a native V8 crash.
        try {
          await shutdownServices()
        } catch (error) {
          process.exitCode = 1
          recordPackagedRuntimeSmoke('failed', error)
          console.error('KnowBook packaged runtime smoke cleanup failed.', error)
        }
        shutdownComplete = true
        app.quit()
      })
      return
    }
    const startupWindow = createWindow()
    let pluginStartupStarted = false
    let pluginStartupFallback: NodeJS.Timeout | null = null
    const startPluginStartup = () => {
      if (pluginStartupStarted) {
        return
      }
      pluginStartupStarted = true
      if (pluginStartupFallback) {
        clearTimeout(pluginStartupFallback)
        pluginStartupFallback = null
      }
      setImmediate(() => {
        const safeModeNextBoot = store.getSettingPublic(SYSTEM_PLUGIN_SAFE_MODE_NEXT_BOOT_KEY) === '1'
        if (safeModeNextBoot) store.deleteSetting(SYSTEM_PLUGIN_SAFE_MODE_NEXT_BOOT_KEY)
        void Promise.allSettled([
          restoredDatabaseSafeMode ? Promise.resolve() : pluginPlatformV2.activateBuiltinPlugins().then(() => {
            if (!editorCloseBarrier.isShuttingDown()) {
              pluginWorkflows.automation.start(safeModeNextBoot || process.env['KNOWBOOK_SYSTEM_PLUGIN_SAFE_MODE'] === '1')
            }
          }),
          systemPluginManager.startup({
            safeMode: restoredDatabaseSafeMode || safeModeNextBoot || process.env['KNOWBOOK_SYSTEM_PLUGIN_SAFE_MODE'] === '1'
          })
        ]).then((results) => {
          for (const result of results) {
            if (result.status === 'rejected') {
              console.error('Background plugin startup failed.', result.reason)
            }
          }
        }).catch((error) => {
          console.error('Plugin startup coordination failed.', error)
        }).finally(() => {
          pluginMutationNotifier.notify()
          if (restoredDatabaseSafeMode) void consumeDatabaseRestoreSafeMode(userDataRoot).catch(console.error)
        })
      })
    }
    startupWindow.webContents.once('did-finish-load', startPluginStartup)
    startupWindow.webContents.once('did-fail-load', startPluginStartup)
    startupWindow.once('closed', startPluginStartup)
    pluginStartupFallback = setTimeout(startPluginStartup, 5_000)
    pluginStartupFallback.unref()
    startBackupSchedule()
    if (!restoredDatabaseSafeMode) webdavSync.start()
    appUpdateManager.scheduleStartupCheck()
    void webClipBridge.applyConfig(getStoredWebClipBridgeConfig()).catch((error) => {
      console.error('Web clip bridge startup failed.', error)
    })

    app.on('activate', () => {
      if (!editorCloseBarrier.isShuttingDown() && BrowserWindow.getAllWindows().length === 0) {
        createWindow()
      }
    })
  }).catch((error) => {
    console.error('KnowBook 启动前数据库检查失败。', error)
    if (!backgroundElectronTest) dialog.showErrorBox('KnowBook 无法安全打开数据库', String(error))
    app.exit(26)
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })

  app.on('before-quit', (event) => {
    if (shutdownComplete) {
      return
    }

    event.preventDefault()
    editorCloseBarrier.requestQuit()
  })
}
