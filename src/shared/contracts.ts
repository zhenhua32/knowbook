import type { DocumentRenameAdmissionInput, DocumentRenameAdmissionResult } from './document-rename-admission'
import type { PluginWorkflowApi } from './plugin-workflow'
import type { OpenEditorRecoveryDraftInput, EditorRecoveryOpened, WriteEditorRecoveryDraftsInput, EditorRecoveryReceipt,
  EditorRecoveryPageInput, EditorRecoveryPage, EditorRecoveryExpected, EditorRecoveryCandidate,
  DecideEditorRecoveryDraftInput, EditorRecoveryRecord, RetireEditorRecoveryDraftInput,
  CompleteEditorRecoveryGroupInput, PrepareEditorRecoveryGroupInput, PreparedEditorRecoveryGroup,
  PrepareEditorRecoveryGroupFloorInput, PreparedEditorRecoveryGroupFloor, PrepareEditorRecoveryCrossMoveInput, PreparedEditorRecoveryCrossMove,
  ApplyEditorRecoveryCrossMoveInput, ApplyEditorRecoveryCrossMoveResult } from './editor-recovery-drafts'
import type { LegacyEditorRecoveryPage, ParkEditorRecoveryDraftInput } from './editor-recovery-drafts'
import type { EditorCloseRequest, EditorCloseCancelled, EditorCloseAcknowledgement } from './editor-close'
export type { EditorCloseRequest, EditorCloseCancelled, EditorCloseAcknowledgement, EditorCloseReason } from './editor-close'
import type {
  AssistantEvent,
  AssistantSessionChangedEvent,
  AssistantSessionId,
  AssistantSessionSummary,
  CreateAssistantSessionRequest,
  ResolveAssistantApprovalRequest,
  SendAssistantMessageRequest,
  SendAssistantMessageResult
} from './assistant-session'
import type {
  PluginUiContribution,
  PluginUiPreparationRequest,
  PluginUiPreparationResult,
  PluginUiRuntimeFailure,
  RunPluginUiActionInput,
  RunPluginUiActionResult
} from './plugin-ui'
import type {
  MarketplacePluginInstallResult,
  MarketplacePluginPackage,
  ResolveSystemPluginInstallRequestInput,
  SystemPluginInstallRequest,
  SystemPluginInstallRequestInput
} from './plugin-trust'
import type {
  SetSystemPluginEnabledInput,
  RollbackSystemPluginInput,
  ResolveSystemPluginOsPersistenceInput,
  SystemPluginMutationInput,
  UninstallSystemPluginInput,
  SystemPluginOsPersistenceRecord,
  SystemPluginSummary
} from './system-plugin-state'
import type {
  RemoveSystemPluginFramePolicyInput,
  SystemPluginFramePolicyInput
} from './system-plugin'
import type { SystemPluginServiceRpcJson } from '../main/system-plugin/service-rpc'
import type { WorkspaceSearchOccurrence, WorkspaceSearchOccurrenceResult } from './workspace-search-occurrence'
import type { SyncedCanonicalBlockNavigationResult } from './synced-canonical-block-address'
import type { SyncedBlocksChangedEvent } from './synced-blocks'
import type { OpenSyncedEditingSessionInput, OpenSyncedEditingSessionResult, SyncedEditingMethod, SyncedEditingRequest, SyncedEditingResult } from './synced-editing-session'
export type { SyncedEditingSession, OpenSyncedEditingSessionInput, OpenSyncedEditingSessionResult, SyncedEditingMethod, SyncedEditingRequest, SyncedEditingResult } from './synced-editing-session'
export type { WorkspaceSearchOccurrence, WorkspaceSearchOccurrenceResult } from './workspace-search-occurrence'
import type { ResolveSyncedHeadingAnchorInput, ResolveSyncedInlineInstanceInput, SyncedHeadingAnchorResult, SyncedInlineInstanceResult } from './workspace-search-occurrence'
import type { ResolveSyncedStoredBlockLinkInput, SyncedStoredBlockLinkResult } from './workspace-search-occurrence'
export type { ResolveSyncedInlineInstanceInput, SyncedInlineInstanceResult, SyncedInlineInstanceAddress } from './workspace-search-occurrence'
import type {
  SaveWorkspaceSearchInput,
  SavedWorkspaceSearch,
  WorkspaceSearchFacets,
  WorkspaceSearchInput,
  WorkspaceSearchPage
} from './workspace-search'

export type {
  SaveWorkspaceSearchInput,
  SavedWorkspaceSearch,
  WorkspaceSearchFacets,
  WorkspaceSearchInput,
  WorkspaceSearchMatchMode,
  WorkspaceSearchPage,
  WorkspaceSearchResult,
  WorkspaceSearchScope,
  WorkspaceSearchSort
} from './workspace-search'

export type {
  PluginUiContribution,
  PluginUiPreparationRequest,
  PluginUiPreparationResult,
  PluginUiRuntimeFailure,
  RunPluginUiActionInput,
  RunPluginUiActionResult
} from './plugin-ui'
export type {
  MarketplacePluginInstallResult,
  MarketplacePluginPackage,
  ResolveSystemPluginInstallRequestInput,
  SystemPluginInstallRequest,
  SystemPluginInstallRequestInput
} from './plugin-trust'
export type {
  SetSystemPluginEnabledInput,
  RollbackSystemPluginInput,
  ResolveSystemPluginOsPersistenceInput,
  SystemPluginMutationInput,
  UninstallSystemPluginInput,
  SystemPluginOsPersistenceRecord,
  SystemPluginManagedResourceSummary,
  SystemPluginSummary
} from './system-plugin-state'
export type {
  RemoveSystemPluginFramePolicyInput,
  SystemPluginFramePolicyInput
} from './system-plugin'

export interface WorkspaceSummary {
  databasePath: string
  backupRoot: string
  documents: number
  blocks: number
  links: number
  lastBackupAt: string | null
}

export interface RecentDocument {
  id: string
  title: string
  path: string
  updatedAt: string
  blockCount: number
}

export interface DocumentIndexEntry {
  id: string
  title: string
  path: string
  parentId: string | null
  updatedAt: string
}

export interface DocumentCatalogEntry extends DocumentIndexEntry {
  summary: string
  parentTitle: string | null
  blockCount: number
  linkCount: number
  childCount: number
  fieldValues: Record<string, DocumentDatabaseFieldValue>
}

export type DocumentDatabaseColumnType = 'text' | 'select' | 'multi-select' | 'date' | 'checkbox'

export type DocumentDatabaseFieldValue = string | string[] | boolean | null

export interface DocumentDatabaseColumn {
  id: string
  name: string
  type: DocumentDatabaseColumnType
  options: string[]
  sortOrder: number
}

export interface DocumentDatabase {
  id: string
  kind: DatabaseSourceKind
  name: string
  description: string
  createdAt: string
  updatedAt: string
}

export type DatabaseSavedViewSortMode = 'updated-desc' | 'updated-asc' | 'created-desc' | 'created-asc'

export type DatabaseSavedViewLayoutMode = 'cards' | 'table' | 'board'

export type DatabaseSourceKind = 'document-catalog' | 'custom'

export interface DatabaseSource {
  id: string
  kind: DatabaseSourceKind
  name: string
  description: string
  canDelete: boolean
  canCreateDetachedRecord: boolean
}

export type DatabaseFieldRole = 'title' | 'property' | 'system'

export interface DatabaseField {
  id: string
  name: string
  type: DocumentDatabaseColumnType
  role: DatabaseFieldRole
  options: string[]
  editable: boolean
  hideable: boolean
  deletable: boolean
  sortOrder: number
}

export type DatabaseRecordValue = DocumentDatabaseFieldValue | number

export interface DatabaseRecord {
  id: string
  databaseId: string
  title: string
  documentId: string | null
  fieldValues: Record<string, DatabaseRecordValue>
  createdAt: string
  updatedAt: string
}

export type DatabaseFilterOperator =
  | 'contains'
  | 'not-contains'
  | 'equals'
  | 'not-equals'
  | 'is-empty'
  | 'is-not-empty'
  | 'contains-any'
  | 'contains-all'
  | 'before'
  | 'after'
  | 'between'
  | 'is-checked'
  | 'is-not-checked'
  | 'greater-than'
  | 'less-than'

export interface DatabaseFilterRule {
  id: string
  fieldId: string
  operator: DatabaseFilterOperator
  value?: DocumentDatabaseFieldValue | [string, string] | number
}

export interface DatabaseFilterGroup {
  operator: 'and' | 'or'
  rules: Array<DatabaseFilterRule | DatabaseFilterGroup>
}

export interface DatabaseViewSort {
  fieldId: string
  direction: 'asc' | 'desc'
}

export interface DatabaseViewConfigV1 {
  version: 1
  layout: DatabaseSavedViewLayoutMode
  query: string
  filters: DatabaseFilterGroup
  sorts: DatabaseViewSort[]
  groupBy: {
    fieldId: string | null
  }
  visibleFieldIds: string[]
  fieldOrder: string[]
  columnWidths: Record<string, number>
  cardFieldIds: string[]
}

export interface DatabaseSavedView {
  id: string
  databaseId: string
  name: string
  filterQuery: string
  filterScope: string
  sortMode: DatabaseSavedViewSortMode
  viewMode: DatabaseSavedViewLayoutMode
  config: DatabaseViewConfigV1
  configVersion: 1
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export type DatabaseSavedViewFormResult =
  | { status: 'saved'; view: DatabaseSavedView }
  | { status: 'invalid-name'; reason: 'name-required' | 'name-taken'; message: string }

export interface DatabaseEntity {
  id: string
  databaseId: string
  title: string
  documentId: string | null  // 可选关联到文档
  createdAt: string
  updatedAt: string
  fieldValues: Record<string, DocumentDatabaseFieldValue>
}

/** One read transaction, with no fallback to another database. Catalog entries
 * contain real documents only; detached entities remain explicit in entities. */
export type DatabaseEmbedSnapshot =
  | { status: 'missing'; databaseId: string }
  | {
      status: 'ready'
      database: DocumentDatabase
      columns: DocumentDatabaseColumn[]
      savedViews: DatabaseSavedView[]
      entities: DatabaseEntity[]
      catalogDocuments: DocumentCatalogEntry[]
    }

export interface CreateDatabaseInput {
  name: string
  description?: string
}

export interface UpdateDatabaseMetadataInput {
  databaseId: string
  name: string
  description: string
}

export interface CreateDatabaseSavedViewInput {
  databaseId: string
  name: string
  filterQuery?: string
  filterScope?: string
  sortMode?: DatabaseSavedViewSortMode
  viewMode?: DatabaseSavedViewLayoutMode
  config?: DatabaseViewConfigV1
  sortOrder?: number
}

export interface UpdateDatabaseSavedViewInput {
  viewId: string
  name?: string
  filterQuery?: string
  filterScope?: string
  sortMode?: DatabaseSavedViewSortMode
  viewMode?: DatabaseSavedViewLayoutMode
  config?: DatabaseViewConfigV1
  sortOrder?: number
}

export interface ReorderDatabaseSavedViewsInput {
  databaseId: string
  viewIds: string[]
}

export interface CreateDocumentDatabaseColumnInput {
  databaseId?: string
  name: string
  type: DocumentDatabaseColumnType
  options?: string[]
}

export interface RenameDocumentDatabaseColumnInput {
  columnId: string
  name: string
}

export interface MoveDocumentDatabaseColumnInput {
  columnId: string
  direction: 'left' | 'right'
}

export interface UpdateDocumentDatabaseColumnOptionsInput {
  columnId: string
  options: string[]
}

export interface UpdateDocumentDatabaseValueInput {
  documentId: string
  columnId: string
  value: DocumentDatabaseFieldValue
}

export interface CreateDatabaseEntityInput {
  databaseId: string
  title?: string
  documentId?: string
  fieldValues?: Record<string, DocumentDatabaseFieldValue>
}

export interface UpdateDatabaseEntityInput {
  entityId: string
  title?: string
  fieldValues?: Record<string, DocumentDatabaseFieldValue>
  documentId?: string | null
}

export interface UpdateDatabaseEntitiesInput {
  updates: UpdateDatabaseEntityInput[]
}

export interface DeleteDatabaseEntityInput {
  entityId: string
}

export interface DeleteDatabaseEntitiesInput {
  entityIds: string[]
}

export interface GetDatabaseEntitiesInput {
  databaseId: string
}

export interface DocumentTreeNode {
  id: string
  title: string
  path: string
  updatedAt: string
  children: DocumentTreeNode[]
}

export interface DocumentBlock {
  id: string
  type: string
  content: string
  checked: boolean
  depth: number
  parentBlockId: string | null
  sortOrder: number
  tags?: string[]
  language?: string
  /** Explicit starting number on the first item of an ordered list. */
  listStart?: number
  markdownFormat?: import('./markdownFormat').MarkdownBlockFormat
  highlight?: string
}

export interface DocumentBlockDraft {
  id?: string
  type: string
  content: string
  checked: boolean
  depth: number
  parentBlockId?: string | null
  tags?: string[]
  language?: string
  /** Explicit starting number on the first item of an ordered list. */
  listStart?: number
  markdownFormat?: import('./markdownFormat').MarkdownBlockFormat
  highlight?: string
}

export interface LinkedDocument {
  id: string
  title: string
  path: string
  label: string
  contextSnippet?: string
}

export interface BlockReferenceResult {
  block: DocumentBlock
  documentId: string
  documentPath: string
  documentTitle: string
}

export interface DocumentSuggestion {
  id: string
  title: string
  path: string
}

export interface GlobalSearchResult {
  documentId: string
  documentTitle: string
  documentPath: string
  matchType: 'title' | 'block'
  snippet: string
  blockId?: string
  blockType?: string
}

export interface DocumentChild {
  id: string
  title: string
  path: string
}

export interface DocumentDetail {
  id: string
  title: string
  path: string
  summary: string
  updatedAt: string
  blocks: DocumentBlock[]
  children: DocumentChild[]
  outgoingLinks: LinkedDocument[]
  backlinks: LinkedDocument[]
}

export interface AiConfig {
  enabled: boolean
  baseUrl: string
  model: string
  /** Per model request. Older clients may omit this field. */
  timeoutSeconds?: number
  autoSummaryOnSave: boolean
  relatedNotesEnabled: boolean
  hasApiKey: boolean
}

export interface SemanticSearchResult {
  documentId: string
  /** Identifies the exact title, path and excerpt shown in the local preview. */
  contentHash?: string
  title: string
  path: string
  summary: string
  snippet: string
  score: number
}

export type WorkspaceEventType =
  | 'document.created'
  | 'document.updated'
  | 'document.summary.generated'
  | 'document.moved'
  | 'document.deleted'
  | 'ai.config.updated'
  | 'plugin.loaded'
  | 'plugin.reloaded'
  | 'plugin.installed'
  | 'plugin.updated'
  | 'plugin.removed'
  | 'plugin.action.executed'
  | 'plugin.action.failed'

export interface WorkspaceEventDetails {
  schemaVersion: 1
  documentTitle?: string
  path?: string
  previousPath?: string
  affectedDocumentCount?: number
  pathChanged?: boolean
  model?: string
  aiEnabled?: boolean
}

export interface WorkspaceEventRecord {
  id: string
  type: WorkspaceEventType
  title: string
  description: string
  documentId: string | null
  createdAt: string
  details?: WorkspaceEventDetails
}

export interface PluginDashboardCard {
  pluginId: string
  id: string
  title: string
  body: string
}

export interface PluginDocumentAction {
  pluginId: string
  id: string
  label: string
  description?: string
}

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'not-available'
  | 'error'
  | 'unsupported'

export interface AppUpdateState {
  status: AppUpdateStatus
  currentVersion: string
  availableVersion: string | null
  downloadedVersion: string | null
  releaseName: string | null
  releaseNotes: string | null
  checkedAt: string | null
  progressPercent: number | null
  message: string
  error: string | null
  updatesEnabled: boolean
  canInstall: boolean
}

export interface HomeData {
  appearanceTheme: AppearanceTheme
  summary: WorkspaceSummary
  recentDocuments: RecentDocument[]
  recentEvents: WorkspaceEventRecord[]
  documentCatalog: DocumentIndexEntry[]
  databaseColumns: DocumentDatabaseColumn[]
  aiConfig: AiConfig
  documentTree: DocumentTreeNode[]
  initialDocumentId: string | null
  pluginDashboardCards?: PluginDashboardCard[]
  pluginDocumentActions?: PluginDocumentAction[]
  pluginUiContributions?: PluginUiContribution[]
  pluginV2Installations?: PluginV2InstallationSummary[]
  systemPluginInstallRequests?: SystemPluginInstallRequest[]
  systemPlugins?: SystemPluginSummary[]
}

export type AppearanceTheme = 'light' | 'dark'

export type DetailedHomeData = Omit<HomeData, 'documentCatalog'> & {
  documentCatalog: DocumentCatalogEntry[]
}

export type HomeDataPayload = Omit<HomeData, 'documentTree'>

export type DocumentIndexTuple = [
  id: string,
  title: string,
  path: string,
  parentId: string | null,
  updatedAt: string
]

export type DocumentCatalogTuple = [
  id: string,
  title: string,
  path: string,
  summary: string,
  parentId: string | null,
  parentTitle: string | null,
  updatedAt: string,
  blockCount: number,
  linkCount: number,
  childCount: number,
  fieldValues: Record<string, DocumentDatabaseFieldValue> | null
]

export interface DocumentCatalogPageInput {
  databaseId?: string | null
  offset: number
  limit: number
}

export interface DocumentCatalogPage {
  entries: DocumentCatalogEntry[]
  total: number
  nextOffset: number | null
}

export type DocumentCatalogPageIpcPayload = Omit<DocumentCatalogPage, 'entries'> & {
  entries: DocumentCatalogTuple[]
}

export type HomeDataIpcPayload = Omit<HomeDataPayload, 'documentCatalog'> & {
  documentCatalog: DocumentIndexTuple[]
}

export interface PluginHomeData {
  pluginDashboardCards: PluginDashboardCard[]
  pluginDocumentActions: PluginDocumentAction[]
  pluginUiContributions: PluginUiContribution[]
  pluginV2Installations: PluginV2InstallationSummary[]
  systemPluginInstallRequests: SystemPluginInstallRequest[]
  systemPlugins: SystemPluginSummary[]
}

export interface PluginV2InstallationSummary {
  failedDraft?: { revisionId: string; message: string }
  pluginId: string
  reauthorizationPermissions?: string[]
  pendingRevisionId?: string | null
  sharedCopy?: boolean
  name: string
  version: string
  description: string
  author: string | null
  source: 'builtin' | 'dynamic' | 'marketplace' | 'system' | 'legacy'
  scope: 'workspace'
  enabled: boolean
  currentRevisionId: string | null
  activeRunId: string | null
  revisionCount: number
  updatedAt: string
  lastError: import('./plugin-platform').PluginJsonValue | null
  quarantined: boolean
  violationCount: number
  quarantineReason: import('./plugin-platform').PluginJsonValue | null
  quarantinedAt: string | null
}

export interface PluginV2RevisionSummary {
  name?: string
  /** Metadata only. The full diff is computed for the two selected revisions on demand. */
  changes?: {
    renamed: boolean
    description: boolean
    modules: boolean
    stateSchema: boolean
    addedPermissions: number
    removedPermissions: number
  }
  id: string
  version: string
  previousRevisionId: string | null
  createdAt: string
  staticCheckStatus: 'passed' | 'warning' | 'failed'
  permissionCount: number
  activated: boolean
  current: boolean
}

export interface PluginV2PermissionSummary {
  capability: string
  version: number
}

export interface PluginV2LogSummary {
  id: string
  revisionId: string | null
  runId: string | null
  level: 'debug' | 'info' | 'warning' | 'error'
  event: string
  message: string
  createdAt: string
}

export interface PluginV2Details {
  pendingRevisionId?: string | null
  pluginId: string
  currentRevisionId: string | null
  permissions: PluginV2PermissionSummary[]
  canCompare?: boolean
  revisions: PluginV2RevisionSummary[]
  recentLogs: PluginV2LogSummary[]
  /** Only available for an enabled, verified host template on its installed revision. */
  recipeSettings?: PluginRecipeSettings
}

export interface ComparePluginV2RevisionsInput {
  pluginId: string
  fromRevisionId: string
  toRevisionId: string
}

export interface PluginV2TextDiff {
  truncated: boolean
  lines: { kind: 'added' | 'removed'; number: number; text: string }[]
}

export interface PluginV2RevisionComparison extends ComparePluginV2RevisionsInput {
  permissions: { added: string[]; removed: string[]; retained: string[] }
  worker: PluginV2TextDiff
  settings: PluginV2TextDiff
  manifest: PluginV2TextDiff
  changedAssets: string[]
}

export interface GetPluginV2DetailsInput {
  pluginId: string
}

export type PluginRecipeBadgeTone = 'default' | 'info' | 'success' | 'warning'
export type PluginRecipeSettings = {
  name: string
  language: 'zh-CN' | 'en-US'
} & (
  | { kind: 'writing-overview'; days: number; buttonLabel?: string; badgeTone?: PluginRecipeBadgeTone }
  | { kind: 'note-template'; headings: string[]; buttonLabel?: string; badgeTone?: PluginRecipeBadgeTone }
  | { kind: 'reading-check'; wordsPerMinute: number }
)

export interface UpdatePluginV2RecipeInput {
  pluginId: string
  fromRevisionId: string
  settings: PluginRecipeSettings
}

export interface PluginV2PreviewAction {
  contributionId: string
  slot: string
  handler: string
  arguments?: import('./plugin-platform').PluginJsonValue
  control?: RunPluginUiActionInput['control']
}

export interface PreviewPluginV2Input {
  pluginId: string
  revisionId: string
}

export interface RunPluginV2PreviewInput {
  sessionId: string
  sequence: number
  action: PluginV2PreviewAction
}

export interface PluginV2Preview {
  sessionId: string
  revisionId: string
  currentRevisionId: string | null
  name: string
  version: string
  views: Array<{ slot: string; id: string; root: import('./plugin-ui').PluginViewNode }>
  documents: Array<{ id: string; handler: string; label: string }>
  skipped: string[]
}

export interface PluginV2PreviewStep {
  sequence: number
  skipped: string[]
  outcome: {
    notifications: string[]
    created: Array<{ title: string; headings: string[] }>
    updated: string[]
    capabilities: string[]
    themes: string[]
    result: import('./plugin-platform').PluginJsonValue
  }
}

export interface PreparePluginV2RollbackInput {
  pluginId: string
  fromRevisionId: string
  targetRevisionId: string
}

export interface PluginV2RollbackPreview extends PreparePluginV2RollbackInput {
  requestId: string
  fromName: string
  fromVersion: string
  targetName: string
  targetVersion: string
  added: string[]
  removed: string[]
  retained: string[]
  stateSchemaChanged: boolean
}

export interface ResolvePluginV2RollbackInput extends PreparePluginV2RollbackInput {
  requestId: string
  decision: 'confirm' | 'cancel'
}

export interface RecoverPluginV2InstallationInput {
  pluginId: string
}

export interface SetPluginV2EnabledInput {
  pluginId: string
  enabled: boolean
  confirmedRevisionId?: string
}

export interface RemovePluginV2Input {
  pluginId: string
}

export type UpdateDocumentResult =
  | {
      requiresFullRefresh: true
      document: DocumentDetail
    }
  | {
      requiresFullRefresh: false
      document: DocumentDetail
      catalogEntry: DocumentCatalogEntry
      summary: WorkspaceSummary
      recentDocuments: RecentDocument[]
      recentEvents: WorkspaceEventRecord[]
    }

export interface BackupResult {
  exported: number
  root: string
  at: string
}

export interface BackupRestoreResult {
  restored: number
  created: number
  updated: number
  deleted: number
  conflictsResolved: number
  placeholdersCreated: number
  root: string
  at: string
  safetyBackupPath?: string
  importReport?: MarkdownImportReport
}

export type MarkdownImportIssueReason = DocumentLinkIssueReason | 'outside-import-root'
  | 'unsupported-html' | 'html-attributes' | 'wiki-syntax'

export interface MarkdownImportIssue {
  reason: MarkdownImportIssueReason
  blockId: string
  offset: number
  source: string
}

export interface MarkdownImportFileResult {
  sourcePath: string
  documentPath: string
  documentId: string
  status: 'created' | 'updated'
  issues: MarkdownImportIssue[]
  omittedIssueCount: number
}

export interface MarkdownImportReport {
  files: MarkdownImportFileResult[]
  issueCount: number
  ignoredExternalCount: number
}

export interface BackupRestorePreview {
  root: string
  restored: number
  created: number
  updated: number
  deleted: number
  conflictsResolved: number
  placeholdersCreated: number
  standaloneDatabases: number
  standaloneDatabasesCreated: number
  standaloneDatabasesUpdated: number
  standaloneDatabasesDeleted: number
}

export interface CreateDocumentResult {
  id: string
}

export interface DocumentTemplate {
  id: string
  name: string
  description: string
  title: string
  summary: string
  blocks: DocumentBlockDraft[]
  builtIn: boolean
}

export interface SaveDocumentTemplateInput {
  name: string
  description?: string
  title: string
  summary: string
  blocks: DocumentBlockDraft[]
}

export interface CreateDocumentFromTemplateInput {
  templateId: string
  parentId: string | null
  title?: string
  language?: 'zh-CN' | 'en-US'
}

export interface CreateQuickNoteInput {
  content: string
  title?: string
  parentId?: string | null
}

export interface ClipWebPageInput {
  url: string
  parentId: string | null
}

export interface ImportWebClipPayloadInput {
  url: string
  parentId: string | null
  title?: string
  html?: string
  articleHtml?: string
  markdown?: string
  text?: string
  notes?: string
  sourceSite?: string
  excerpt?: string
  author?: string | null
  publishedAt?: string | null
  coverImage?: string | null
}

export interface ClipWebPageResult {
  documentId: string
  title: string
  sourceUrl: string
  warnings: string[]
  created: boolean
  duplicateOfDocumentId: string | null
}

export interface WebClipBridgeStatus {
  enabled: boolean
  running: boolean
  /** Saved listening port, including while the service is stopped or unable to start. */
  configuredPort: number
  /** Actual listening port; null when the service is not running. */
  port: number | null
  token: string
  endpoint: string | null
  lastError: string | null
}

export interface UpdateWebClipBridgeSettingsInput {
  enabled: boolean
  port: number
  /** Rotate only the token using persisted settings; do not change enabled or port. */
  regenerateToken?: boolean
}

export interface WebClipExtensionExportResult {
  directory: string
  version: string
}

export interface UpdateDocumentInput {
  expectedUpdatedAt?: string
  title: string
  summary: string
  blocks: DocumentBlockDraft[]
}

export interface UpdateAiConfigInput {
  enabled: boolean
  baseUrl: string
  model: string
  /** Omit to retain the saved timeout. */
  timeoutSeconds?: number
  autoSummaryOnSave: boolean
  relatedNotesEnabled: boolean
  apiKey?: string
  /** Clear only the saved API key; preserve the current saved non-key settings. */
  clearApiKey?: boolean
}

export interface SearchSemanticNotesInput {
  query: string
  limit?: number
  excludeDocumentId?: string | null
}

export interface AskAiInput {
  documentId: string
  prompt: string
  /** No selection means automatic matching. An empty list explicitly opts out. */
  reviewedNotes?: Array<{ documentId: string; contentHash: string }>
}

export interface AskAiResult {
  answer: string
  references: SemanticSearchResult[]
  /** One-based positions in the current document with unavailable content. */
  omittedBlocks?: number[]
}

export type DocumentBlockAiEditMode = 'summarize' | 'rewrite' | 'table' | 'custom'

export interface PreviewDocumentBlockAiEditInput {
  documentId: string
  documentTitle: string
  documentPath: string
  documentSummary: string
  selectedBlocks: DocumentBlockDraft[]
  mode: DocumentBlockAiEditMode
  instruction?: string
}

export interface PreviewDocumentBlockAiEditResult {
  documentId: string
  mode: DocumentBlockAiEditMode
  instruction: string
  replacementText: string
}

export interface RunDocumentAiAutomationsResult {
  summaryGenerated: boolean
  cancelled?: boolean
}

export interface ActiveAiSummary {
  documentId: string
  requestId: string
}

export interface RunPluginDocumentActionInput {
  pluginId: string
  actionId: string
  documentId: string
}

export interface RunPluginDocumentActionResult {
  message: string
  refreshDocument: boolean
}

export interface InvokeSystemPluginMainInput {
  pluginId: string
  revisionHash: string
  method: string
  input?: SystemPluginServiceRpcJson
}

export type DocumentLinkIssueReason = 'missing-document' | 'missing-heading' | 'missing-block'
  | 'missing-attachment' | 'unmanaged-attachment' | 'invalid-path' | 'ambiguous-reference'

export interface DocumentLinkIssue {
  blockId: string
  offset: number
  url: string
  reason: DocumentLinkIssueReason
}

export interface DocumentLinkCheck {
  documentId: string
  checkedAt: string
  checkedCount: number
  ignoredExternalCount: number
  issues: DocumentLinkIssue[]
}

export interface ElectronApi extends PluginWorkflowApi {
  onEditorCloseRequest: (listener: (request: EditorCloseRequest) => void) => () => void
  openEditorRecoveryDraft: (input: OpenEditorRecoveryDraftInput) => Promise<EditorRecoveryOpened>
  writeEditorRecoveryDrafts: (input: WriteEditorRecoveryDraftsInput) => Promise<EditorRecoveryReceipt>
  listEditorRecoveryDrafts: (input: EditorRecoveryPageInput) => Promise<EditorRecoveryPage>
  readEditorRecoveryDraft: (input: EditorRecoveryExpected) => Promise<EditorRecoveryCandidate>
  listLegacyEditorRecoveryDrafts: (afterRecordId?: string) => Promise<LegacyEditorRecoveryPage>
  readLegacyEditorRecoveryDraft: (input: EditorRecoveryExpected) => Promise<string | null>
  decideEditorRecoveryDraft: (input: DecideEditorRecoveryDraftInput) => Promise<EditorRecoveryRecord | null>
  retireCleanEditorRecoveryDraft: (input: RetireEditorRecoveryDraftInput) => Promise<boolean>
  prepareEditorRecoveryGroup: (input: PrepareEditorRecoveryGroupInput) => Promise<PreparedEditorRecoveryGroup>
  prepareEditorRecoveryGroupFloor: (input: PrepareEditorRecoveryGroupFloorInput) => Promise<PreparedEditorRecoveryGroupFloor>
  prepareEditorRecoveryCrossMove: (input: PrepareEditorRecoveryCrossMoveInput) => Promise<PreparedEditorRecoveryCrossMove>
  applyEditorRecoveryCrossMove: (input: ApplyEditorRecoveryCrossMoveInput) => Promise<ApplyEditorRecoveryCrossMoveResult>
  completeEditorRecoveryGroup: (input: CompleteEditorRecoveryGroupInput) => Promise<boolean>
  parkEditorRecoveryDraft: (input: ParkEditorRecoveryDraftInput) => Promise<void>
  onEditorCloseCancelled: (listener: (request: EditorCloseCancelled) => void) => () => void
  acknowledgeEditorClose: (input: EditorCloseAcknowledgement) => Promise<boolean>
  /** Requests a Main-owned editor drain; true means admitted to the handshake,
   * not a fabricated save ACK or permission for renderer location.reload(). */
  requestEditorReload: () => Promise<boolean>
  getHomeData: () => Promise<HomeData>
  getPluginHomeData: () => Promise<PluginHomeData>
  onWorkspaceMutated: (listener: () => void) => () => void
  onSyncedBlocksChanged: (listener: (event: SyncedBlocksChangedEvent) => void) => () => void
  onPluginsMutated: (listener: () => void) => () => void
  onPluginNotification: (listener: (notification: import('./app-notification').PluginNotification) => void) => () => void
  onPluginUiPreparation: (listener: (request: PluginUiPreparationRequest) => void) => () => void
  reportPluginUiPreparation: (result: PluginUiPreparationResult) => Promise<void>
  reportPluginUiRuntimeFailure: (failure: PluginUiRuntimeFailure) => Promise<void>
  getAppUpdateState: () => Promise<AppUpdateState>
  checkForAppUpdates: () => Promise<AppUpdateState>
  installAppUpdate: () => Promise<void>
  getDocumentDetail: (documentId: string) => Promise<DocumentDetail | null>
  getDocumentRenameAdmission: (input: DocumentRenameAdmissionInput) => Promise<DocumentRenameAdmissionResult>
  checkDocumentLinks: (documentId: string) => Promise<DocumentLinkCheck>
  clipWebPage: (input: ClipWebPageInput) => Promise<ClipWebPageResult>
  getWebClipBridgeStatus: () => Promise<WebClipBridgeStatus>
  updateWebClipBridgeSettings: (input: UpdateWebClipBridgeSettingsInput) => Promise<WebClipBridgeStatus>
  exportWebClipExtension: () => Promise<WebClipExtensionExportResult | null>
  openWebClipExtensionDirectory: () => Promise<void>
  createDocument: (parentId: string | null) => Promise<CreateDocumentResult>
  listDocumentTemplates: (language?: 'zh-CN' | 'en-US') => Promise<DocumentTemplate[]>
  saveDocumentTemplate: (input: SaveDocumentTemplateInput) => Promise<DocumentTemplate>
  deleteDocumentTemplate: (id: string) => Promise<void>
  createDocumentFromTemplate: (input: CreateDocumentFromTemplateInput) => Promise<CreateDocumentResult>
  createQuickNote: (input: CreateQuickNoteInput) => Promise<CreateDocumentResult>
  getDocumentCatalog: (databaseId?: string | null) => Promise<DocumentCatalogEntry[]>
  getDocumentCatalogPage: (input: DocumentCatalogPageInput) => Promise<DocumentCatalogPage>
  getDocumentDatabaseColumns: (databaseId?: string | null) => Promise<DocumentDatabaseColumn[]>
  createDocumentDatabaseColumn: (input: CreateDocumentDatabaseColumnInput) => Promise<DocumentDatabaseColumn>
  renameDocumentDatabaseColumn: (input: RenameDocumentDatabaseColumnInput) => Promise<void>
  moveDocumentDatabaseColumn: (input: MoveDocumentDatabaseColumnInput) => Promise<void>
  updateDocumentDatabaseColumnOptions: (input: UpdateDocumentDatabaseColumnOptionsInput) => Promise<void>
  deleteDocumentDatabaseColumn: (columnId: string) => Promise<void>
  updateDocumentDatabaseValue: (input: UpdateDocumentDatabaseValueInput) => Promise<void>
  updateDocument: (documentId: string, input: UpdateDocumentInput) => Promise<UpdateDocumentResult>
  deleteDocument: (documentId: string) => Promise<void>
  listTrashedDocuments: () => Promise<import('./document-recovery').DocumentRecoveryEntry[]>
  getTrashedDocument: (documentId: string) => Promise<UpdateDocumentInput>
  restoreTrashedDocument: (documentId: string) => Promise<string>
  purgeTrashedDocument: (documentId: string) => Promise<void>
  listDocumentHistory: (documentId: string) => Promise<import('./document-recovery').DocumentRecoveryEntry[]>
  getDocumentHistory: (documentId: string, versionId: string) => Promise<import('./document-recovery').DocumentRecoveryPreview>
  restoreDocumentHistory: (documentId: string, versionId: string, expectedUpdatedAt: string) => Promise<void>
  listBackupVersions: () => Promise<import('./document-recovery').BackupVersion[]>
  restoreBackupVersion: (versionId: string) => Promise<BackupRestoreResult | null>
  moveDocument: (documentId: string, newParentId: string | null) => Promise<void>
  getDocumentBlockMoveHistory: (documentId: string) => Promise<import('./document-block-moves').DocumentBlockMoveHistoryEntry | null>
  readControlledDocumentBlockMoveDependencies: (input: import('./document-block-moves').MoveDocumentBlocksInput) => Promise<import('./document-block-moves').ControlledDocumentBlockMove | null>
  moveDocumentBlocks: (input: import('./document-block-moves').MoveDocumentBlocksInput) => Promise<
    import('./document-block-moves').DocumentBlockMoveResult | import('./document-block-moves').ControlledDocumentBlockMove>
  undoDocumentBlockMove: (input: import('./document-block-moves').RestoreDocumentBlockMoveInput) => Promise<import('./document-block-moves').DocumentBlockMoveResult>
  redoDocumentBlockMove: (input: import('./document-block-moves').RestoreDocumentBlockMoveInput) => Promise<import('./document-block-moves').DocumentBlockMoveResult>
  updateAiConfig: (input: UpdateAiConfigInput) => Promise<AiConfig>
  listAssistantSessions: () => Promise<AssistantSessionSummary[]>
  createAssistantSession: (input?: CreateAssistantSessionRequest) => Promise<AssistantSessionSummary>
  getAssistantSessionEvents: (
    sessionId: AssistantSessionId,
    afterSeq?: number,
    limit?: number
  ) => Promise<AssistantEvent[]>
  sendAssistantMessage: (input: SendAssistantMessageRequest) => Promise<SendAssistantMessageResult>
  resolveAssistantApproval: (input: ResolveAssistantApprovalRequest) => Promise<SendAssistantMessageResult>
  cancelAssistantTurn: (sessionId: AssistantSessionId) => Promise<void>
  onAssistantSessionChanged: (listener: (event: AssistantSessionChangedEvent) => void) => () => void
  searchSemanticNotes: (input: SearchSemanticNotesInput) => Promise<SemanticSearchResult[]>
  askAiAboutDocument: (input: AskAiInput, requestId?: string) => Promise<AskAiResult>
  previewDocumentBlockAiEdit: (input: PreviewDocumentBlockAiEditInput, requestId?: string) => Promise<PreviewDocumentBlockAiEditResult>
  cancelAiRequest: (requestId: string) => Promise<boolean>
  onActiveAiSummaries: (listener: (requests: ActiveAiSummary[]) => void) => () => void
  runDocumentAiAutomations: (documentId: string) => Promise<RunDocumentAiAutomationsResult>
  runPluginDocumentAction: (input: RunPluginDocumentActionInput) => Promise<RunPluginDocumentActionResult>
  runPluginUiAction: (input: RunPluginUiActionInput) => Promise<RunPluginUiActionResult>
  comparePluginV2Revisions: (input: ComparePluginV2RevisionsInput) => Promise<PluginV2RevisionComparison>
  getPluginV2Details: (input: GetPluginV2DetailsInput) => Promise<PluginV2Details>
  previewPluginV2: (input: PreviewPluginV2Input) => Promise<PluginV2Preview>
  runPluginV2Preview: (input: RunPluginV2PreviewInput) => Promise<PluginV2PreviewStep>
  closePluginV2Preview: (sessionId: string) => Promise<void>
  updatePluginV2Recipe: (input: UpdatePluginV2RecipeInput) => Promise<void>
  preparePluginV2Rollback: (input: PreparePluginV2RollbackInput) => Promise<PluginV2RollbackPreview>
  resolvePluginV2Rollback: (input: ResolvePluginV2RollbackInput) => Promise<void>
  recoverPluginV2Installation: (input: RecoverPluginV2InstallationInput) => Promise<void>
  setPluginV2Enabled: (input: SetPluginV2EnabledInput) => Promise<void>
  removePluginV2: (input: RemovePluginV2Input) => Promise<void>
  exportSharedPlugin: (input: { pluginId: string; revisionId: string }) => Promise<string | null>
  prepareSharedPlugin: () => Promise<import('./plugin-sharing').SharedPluginPreview | null>
  previewSharedPluginUpgrade: (
    input: import('./plugin-sharing').PreviewSharedPluginUpgradeInput
  ) => Promise<import('./plugin-sharing').SharedPluginUpgradePreview>
  resolveSharedPlugin: (input: import('./plugin-sharing').ResolveSharedPluginInput) => Promise<string | null>
  installMarketplacePluginPackage: (input: MarketplacePluginPackage) => Promise<MarketplacePluginInstallResult>
  requestSystemPluginInstall: (input: SystemPluginInstallRequestInput) => Promise<SystemPluginInstallRequest>
  chooseAndPrepareSystemPluginInstall: () => Promise<SystemPluginInstallRequest | null>
  listSystemPluginInstallRequests: () => Promise<SystemPluginInstallRequest[]>
  resolveSystemPluginInstallRequest: (input: ResolveSystemPluginInstallRequestInput) => Promise<SystemPluginInstallRequest>
  listSystemPlugins: () => Promise<SystemPluginSummary[]>
  setSystemPluginEnabled: (input: SetSystemPluginEnabledInput) => Promise<SystemPluginSummary>
  uninstallSystemPlugin: (input: UninstallSystemPluginInput) => Promise<SystemPluginSummary>
  recoverSystemPlugin: (input: SystemPluginMutationInput) => Promise<SystemPluginSummary>
  rollbackSystemPlugin: (input: RollbackSystemPluginInput) => Promise<SystemPluginSummary>
  startSystemPluginService: (input: SystemPluginMutationInput) => Promise<SystemPluginSummary>
  stopSystemPluginService: (input: SystemPluginMutationInput) => Promise<SystemPluginSummary>
  requestSystemPluginOsPersistence: (input: SystemPluginMutationInput) => Promise<SystemPluginOsPersistenceRecord>
  resolveSystemPluginOsPersistence: (input: ResolveSystemPluginOsPersistenceInput) => Promise<SystemPluginOsPersistenceRecord>
  removeSystemPluginOsPersistence: (input: SystemPluginMutationInput) => Promise<SystemPluginSummary>
  openSystemPluginDataDirectory: (input: SystemPluginMutationInput) => Promise<void>
  openSystemPluginLogDirectory: (input: SystemPluginMutationInput) => Promise<void>
  restartInSystemPluginSafeMode: () => Promise<void>
  registerSystemPluginFramePolicy: (input: SystemPluginFramePolicyInput) => Promise<void>
  removeSystemPluginFramePolicy: (input: RemoveSystemPluginFramePolicyInput) => Promise<void>
  invokeSystemPluginMain: (input: InvokeSystemPluginMainInput) => Promise<SystemPluginServiceRpcJson>
  triggerBackup: () => Promise<BackupResult>
  getWebDavSyncStatus: () => Promise<import('./webdav-sync').WebDavSyncStatus>
  saveWebDavSyncConfig: (input: import('./webdav-sync').SaveWebDavSyncConfig) => Promise<import('./webdav-sync').WebDavSyncStatus>
  testWebDavConnection: () => Promise<import('./webdav-sync').WebDavSyncStatus>
  syncWebDavNow: () => Promise<import('./webdav-sync').WebDavSyncStatus>
  cancelWebDavSync: () => Promise<import('./webdav-sync').WebDavSyncStatus>
  previewWebDavProtocol5Conflicts: () => Promise<import('./webdav-sync').WebDavSyncStatus>
  rejoinWebDavAfterRestore: () => Promise<import('./webdav-sync').WebDavSyncStatus>
  resolveWebDavProtocol5Conflict: (input: import('./webdav-sync').ResolveWebDavProtocol5Conflict) => Promise<import('./webdav-sync').WebDavSyncStatus>
  previewWebDavProtocol5Deletions: () => Promise<import('./webdav-sync').WebDavSyncStatus>
  resolveWebDavProtocol5Deletion: (input: import('./webdav-sync').ResolveWebDavProtocol5Deletion) => Promise<import('./webdav-sync').WebDavSyncStatus>
  getBackupHealth: () => Promise<import('./backup-health').BackupHealth>
  onBackupHealth: (listener: (state: import('./backup-health').BackupHealth) => void) => () => void
  restoreBackupFromFolder: () => Promise<BackupRestoreResult | null>
  writeClipboardText: (text: string) => Promise<void>
  writeSyncedBlockClipboard: (markdown: string, marker: string) => Promise<void>
  openExternalUrl: (url: string) => Promise<void>
  importAttachments: (files: import('./attachments').AttachmentInput[]) => Promise<import('./attachments').ManagedAttachment[]>
  getAttachment: (url: string) => Promise<import('./attachments').ManagedAttachment>
  revealAttachment: (url: string) => Promise<void>
  saveAttachment: (url: string) => Promise<string | null>
  saveMarkdownFile: (defaultFileName: string, content: string) => Promise<string | null>
  getSetting: (key: string) => Promise<string | null>
  saveSetting: (key: string, value: string) => Promise<void>
  createDocumentDatabase: (input: CreateDatabaseInput) => Promise<DocumentDatabase>
  updateDatabaseMetadata: (input: UpdateDatabaseMetadataInput) => Promise<DocumentDatabase>
  getDatabases: () => Promise<DocumentDatabase[]>
  getDatabaseEmbedSnapshot: (databaseId: string) => Promise<DatabaseEmbedSnapshot>
  deleteDatabase: (databaseId: string) => Promise<void>
  getDatabaseSavedViews: (databaseId: string) => Promise<DatabaseSavedView[]>
  createDatabaseSavedView: (input: CreateDatabaseSavedViewInput) => Promise<DatabaseSavedView>
  updateDatabaseSavedView: (input: UpdateDatabaseSavedViewInput) => Promise<DatabaseSavedView>
  createDatabaseSavedViewForm: (input: CreateDatabaseSavedViewInput) => Promise<DatabaseSavedViewFormResult>
  updateDatabaseSavedViewForm: (input: UpdateDatabaseSavedViewInput) => Promise<DatabaseSavedViewFormResult>
  reorderDatabaseSavedViews: (input: ReorderDatabaseSavedViewsInput) => Promise<DatabaseSavedView[]>
  deleteDatabaseSavedView: (viewId: string) => Promise<void>
  createDatabaseEntity: (input: CreateDatabaseEntityInput) => Promise<DatabaseEntity>
  updateDatabaseEntity: (input: UpdateDatabaseEntityInput) => Promise<void>
  updateDatabaseEntities: (input: UpdateDatabaseEntitiesInput) => Promise<void>
  deleteDatabaseEntity: (entityId: string) => Promise<void>
  deleteDatabaseEntities: (input: DeleteDatabaseEntitiesInput) => Promise<void>
  getDatabaseEntities: (databaseId: string) => Promise<DatabaseEntity[]>
  searchDocuments: (query: string) => Promise<GlobalSearchResult[]>
  searchWorkspace: (input: WorkspaceSearchInput) => Promise<WorkspaceSearchPage>
  resolveWorkspaceSearchOccurrence: (input: WorkspaceSearchOccurrence) => Promise<WorkspaceSearchOccurrenceResult>
  resolveSyncedCanonicalBlockAddress: (input: string) => Promise<SyncedCanonicalBlockNavigationResult>
  resolveSyncedInlineInstance: (input: ResolveSyncedInlineInstanceInput) => Promise<SyncedInlineInstanceResult>
  resolveSyncedStoredBlockLink: (input: ResolveSyncedStoredBlockLinkInput) => Promise<SyncedStoredBlockLinkResult>
  resolveSyncedHeadingAnchor: (input: ResolveSyncedHeadingAnchorInput) => Promise<SyncedHeadingAnchorResult>
  openSyncedEditingSession: (input: OpenSyncedEditingSessionInput) => Promise<OpenSyncedEditingSessionResult>
  invokeSyncedEditingSession: <M extends SyncedEditingMethod>(input: SyncedEditingRequest<M>) => Promise<SyncedEditingResult<M>>
  releaseSyncedEditingSession: (sessionId: string) => Promise<void>
  getSearchFacets: () => Promise<WorkspaceSearchFacets>
  listSavedSearches: () => Promise<SavedWorkspaceSearch[]>
  saveSearch: (input: SaveWorkspaceSearchInput) => Promise<SavedWorkspaceSearch>
  deleteSavedSearch: (id: string) => Promise<void>
  getBlockReference: (documentPath: string, blockId: string) => Promise<BlockReferenceResult | null>
  getDocumentSuggestions: (query: string, excludeDocumentId?: string | null) => Promise<DocumentSuggestion[]>
}

declare global {
  interface Window {
    knowbook: ElectronApi
  }
}

export {}
