import { hasExistingNativeHeadingTextChange, type DocumentRenameAdmissionResult } from '../../shared/document-rename-admission'
import { readDocumentRenameAdmissionOwned2, OrdinaryRenameRequiresTitle2 } from './ordinary-title-rename-admission2'
import { assertCanonicalRuntimeReadableOwned, hasCanonicalRuntimeDataOwned } from './canonical-runtime-read'
import { attachInstalledRestoreRuntime } from './restore-knowledge-runtime-authority'
import { createBackupRevisionReader } from './canonical-backup-revision'
import { nextSiblingTitle } from './document-sibling-title'
import { prepareDocumentSuggestions } from './document-suggestions'
import { createAiBlockReader } from './ai-document-context'
import { relatedNoteExcerpt, relatedNoteTerms } from '../../shared/semantic-search'
import { documentSummaryText } from '../../shared/documentSummary'
import { readConfirmedSyncedBackupV3PublicationClaimOwned, readConfirmedSyncedBackupV3PublicationOwned } from './synced-backup-v3-publication-read'
import { isTaskBlockType, isOrderedListBlockType, canBlockHaveParent, canBlockNestUnder, isListBlockType } from '@shared/blockTypes'
import { assertColumnStructure } from '@shared/columns'
import { assertDatabaseViewStructure } from '@shared/databaseViewBlock'
import { canAiEditBlockText } from '@shared/blockAiEligibility'
import { DEFAULT_AI_TIMEOUT_SECONDS, MAX_AI_TIMEOUT_SECONDS, isValidAiTimeoutSeconds, parseAiTimeoutSeconds } from '@shared/ai-timeout'
import { aiConnectionErrors, sameAiEndpoint } from '@shared/ai-endpoint'
import { normalizeListStart, parseMarkdownBlocks } from '@shared/markdown'
import { createHash, randomUUID } from 'node:crypto'
import { SyncRepository } from '../sync/repository'
import type { SyncRecord } from '../sync/model'
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync } from 'node:fs'
import { SYNC_RECEIVER_PROFILE_KEY } from '../sync/receiver-bootstrap'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import type {
  AiConfig,
  AppearanceTheme,
  AskAiInput,
  BlockReferenceResult,
  CreateDatabaseEntityInput,
  CreateDatabaseInput,
  CreateDatabaseSavedViewInput,
  CreateDocumentDatabaseColumnInput,
  CreateDocumentFromTemplateInput,
  CreateQuickNoteInput,
  DatabaseEntity,
  DatabaseEmbedSnapshot,
  DatabaseSavedView,
  DatabaseSavedViewLayoutMode,
  DatabaseSavedViewSortMode,
  DeleteDatabaseEntityInput,
  DeleteDatabaseEntitiesInput,
  DetailedHomeData,
  DocumentDatabase,
  DocumentDatabaseColumn,
  DocumentDatabaseColumnType,
  DocumentDatabaseFieldValue,
  DocumentBlockDraft,
  DocumentCatalogEntry,
  DocumentCatalogPage,
  DocumentCatalogPageInput,
  DocumentChild,
  DocumentDetail,
  DocumentLinkCheck,
  DocumentLinkIssueReason,
  DocumentIndexEntry,
  DocumentSuggestion,
  DocumentTreeNode,
  DocumentTemplate,
  HomeData,
  HomeDataPayload,
  LinkedDocument,
  MoveDocumentDatabaseColumnInput,
  PreviewDocumentBlockAiEditInput,
  RecentDocument,
  RenameDocumentDatabaseColumnInput,
  ReorderDatabaseSavedViewsInput,
  UpdateAiConfigInput,
  UpdateDatabaseSavedViewInput,
  UpdateDatabaseMetadataInput,
  UpdateDatabaseEntityInput,
  UpdateDatabaseEntitiesInput,
  UpdateDocumentDatabaseColumnOptionsInput,
  UpdateDocumentDatabaseValueInput,
  UpdateDocumentInput,
  UpdateDocumentResult,
  WorkspaceEventRecord,
  WorkspaceEventDetails,
  WorkspaceEventType,
  WorkspaceSummary,
  GlobalSearchResult,
  WorkspaceSearchInput,
  WorkspaceSearchPage,
  WorkspaceSearchFacets,
  SavedWorkspaceSearch,
  SaveWorkspaceSearchInput,
  SearchSemanticNotesInput,
  SemanticSearchResult,
  SaveDocumentTemplateInput
} from '@shared/contracts'
import { appSchema, searchIndexSchema, databaseEntityConstraintSchema, documentStatisticsSchema } from './schema'
import { CURRENT_DATABASE_SCHEMA_VERSION } from './schema-version'
import { assertNoUnsupportedSyncedContent, assertSyncedBlockSchema, installSyncedBlockSchema } from './synced-schema'
import { assertSyncedLifecycleSchema, installSyncedLifecycleSchema } from './synced-lifecycle-schema'
import { BlockIdentityRepository } from './block-identities'
import { createSyncedTemplateDocument } from './synced-host-final'
import { DatabaseSavedViewNameError } from './saved-view-form'
import { parseWorkspaceEventDetails } from '@shared/workspaceEventDetails'
import { DocumentRecoveryRepository } from './document-recovery'
import { forgetLocalDocumentDeletion, hasRegisteredLocalDocumentDeletion, recordLocalDocumentDeletion } from './local-document-deletions'
import { assertSyncedLogicalDeletionRecords } from './synced-logical-deletion-read'
import { DocumentBlockTransfers } from './document-block-transfers'
import type { MoveDocumentBlocksInput, RestoreDocumentBlockMoveInput, DocumentBlockMoveResult, DocumentBlockMoveHistoryEntry } from '../../shared/document-block-moves'
import { WorkspaceSearchRepository } from './workspace-search'
import { SyncedEditingSessionRepository } from './synced-editing-session'
import { readEditorRecoveryWorkspace } from './synced-editing-fence'
import type { OpenSyncedEditingSessionInput, OpenSyncedEditingSessionResult, SyncedEditingMethod, SyncedEditingRequest, SyncedEditingResult } from '../../shared/synced-editing-session'
import { canonicalSearchOccurrencesSql, registerCanonicalSearchFunctions, resolveWorkspaceSearchOccurrence,
  resolveSyncedInlineInstance, resolveSyncedStoredBlockLink } from './workspace-search-occurrences'
import { resolveSyncedCanonicalBlockAddress } from './synced-canonical-block-navigation'
import type { WorkspaceSearchOccurrence, WorkspaceSearchOccurrenceResult } from '../../shared/workspace-search-occurrence'
import type { ResolveSyncedInlineInstanceInput, SyncedInlineInstanceResult } from '../../shared/workspace-search-occurrence'
import { decodeMarkdownFormat, normalizeMarkdownFormat, type MarkdownBlockFormat } from '../../shared/markdownFormat'
import { SqlitePluginPlatformRepository } from '../plugin-platform/repository'
import { migratePluginShareOrigins } from '../plugin-platform/share-origin-store'
import { SqliteAssistantSessionRepository } from '../assistant/session-repository'
import { MarkdownLinkIndex, type MarkdownIndexedPathChange } from './markdown-link-index'
import { getMarkdownHeadingTargets, getMarkdownHeadingRewrites, rewriteDocumentMarkdownLinks } from '@shared/markdownLinkMaintenance'
import { parseLocalMarkdownUrl } from '@shared/markdownLinks'
import { parseWikiReference, rewriteWikiReference } from '@shared/markdownWiki'
import { builtInDocumentTemplates, documentTemplateDate, expandDocumentTemplateVariables } from '@shared/documentTemplates'
import {
  createLegacyDatabaseViewConfig,
  normalizeDatabaseViewConfig
} from '@shared/database-workspace'

import { DEFAULT_DOCUMENT_SUMMARY } from '@shared/documentSummary'
import { strictSavedViewConfig } from '../backup/v2-format'
export { DEFAULT_DOCUMENT_SUMMARY } from '@shared/documentSummary'
const DEFAULT_DOCUMENT_DATABASE_ID_SETTING_KEY = 'database.defaultId'
const DEFAULT_DOCUMENT_DATABASE_NAME = 'Default'
const DEFAULT_DOCUMENT_DATABASE_DESCRIPTION = 'Default database'
const require = createRequire(import.meta.url)
const Database = require('better-sqlite3') as typeof import('better-sqlite3')

type SqliteDatabase = InstanceType<typeof Database>

interface CountRow {
  count: number
}

interface DocumentRow {
  id: string
  title: string
  path: string
  updated_at: string
  block_count: number
}

interface DocumentCatalogRow {
  id: string
  title: string
  path: string
  summary: string
  parent_id: string | null
  parent_title: string | null
  updated_at: string
  block_count: number
  link_count: number
  child_count: number
}

interface HomeDocumentCatalogRow extends DocumentCatalogRow {
  sort_order: number
}

interface DocumentCatalogFieldRow {
  entity_id: string | null
  document_id: string | null
  column_id: string
  value_text: string | null
}

interface DocumentDatabaseColumnRow {
  id: string
  database_id?: string | null
  name: string
  type: string
  options_json: string
  sort_order: number
}

interface DocumentDatabaseValueRow {
  document_id: string
  column_id: string
  value_text: string | null
}

interface DatabaseSavedViewRow {
  id: string
  database_id: string
  name: string
  filter_query: string
  filter_scope: string
  sort_mode: string
  view_mode: string
  config_json: string
  config_version: number
  sort_order: number
  created_at: string
  updated_at: string
}

interface DatabaseEntityRow {
  id: string
  database_id: string
  title: string
  document_id: string | null
  created_at: string
  updated_at: string
}

interface DatabaseEntityFieldValueRow {
  entity_id: string
  column_id: string
  value_text: string | null
  column_name: string
  column_type: DocumentDatabaseColumnType
  options_json: string
  sort_order: number
}

interface DocumentDetailRow {
  id: string
  title: string
  path: string
  summary: string
  updated_at: string
}

interface ParentDocumentRow {
  id: string
  path: string
}

interface DocumentPathRow {
  id: string
  path: string
  title: string
  parent_id: string | null
}

interface EditableDocumentRow extends DocumentPathRow {
  summary: string
}

interface ExportDocumentRow {
  id: string
  title: string
  path: string
  summary: string
  updated_at: string
}

interface ExportBlockRow {
  id: string
  type: string
  content: string
  checked: number
  depth: number
  tags_json?: string | null
  parent_block_id: string | null
  sort_order: number
  language: string | null
  list_start: number | null
  markdown_format_json: string | null
  highlight: string | null
}

interface ExportDocumentBlockRow extends ExportBlockRow {
  document_id: string
}

interface BlockTreeRow {
  id: string
  document_id: string
  type: string
  depth: number
  parent_block_id: string | null
}

interface BlockTableInfoRow {
  name: string
}

interface LinkedDocumentRow {
  id: string
  title: string
  path: string
  label: string
  context_snippet?: string
}

interface DocumentChildRow {
  id: string
  title: string
  path: string
}

interface BlockReferenceRow {
  document_id: string
  content: string
}

interface WorkspaceEventRow {
  id: string
  type: WorkspaceEventType
  title: string
  description: string
  document_id: string | null
  created_at: string
  details_json: string | null
}

interface SemanticSearchDocumentRow {
  id: string
  title: string
  path: string
  summary: string
}

interface SemanticSearchBlockRow {
  id: string
  document_id: string
  type: string
  content: string
  depth: number
  checked: number
  sort_order: number
}

export interface SemanticSearchCandidate {
  documentId: string
  title: string
  path: string
  summary: string
  snippet: string
  content: string
}

export interface ExportDocument {
  id: string
  title: string
  path: string
  summary: string
  updatedAt: string
  documentDatabaseColumns: DocumentDatabaseColumn[]
  documentDatabaseFieldValues: Record<string, DocumentDatabaseFieldValue>
  blocks: Array<{
    id: string
    type: string
    content: string
    checked: boolean
    depth: number
    tags?: string[]
    parentBlockId: string | null
    sortOrder: number
    language?: string
    listStart?: number
    markdownFormat?: MarkdownBlockFormat
    highlight?: string
  }>
}

export interface ExportStandaloneDatabaseEntity {
  id: string
  title: string
  documentId: string | null
  documentPath: string | null
  createdAt: string
  updatedAt: string
  fieldValues: Record<string, DocumentDatabaseFieldValue>
}

export interface ExportStandaloneDatabase {
  id: string
  name: string
  description: string
  createdAt: string
  updatedAt: string
  columns: DocumentDatabaseColumn[]
  savedViews: DatabaseSavedView[]
  entities: ExportStandaloneDatabaseEntity[]
}

export interface ExportWorkspaceSnapshot {
  documents: ExportDocument[]
  catalog: ExportStandaloneDatabase
  standaloneDatabases: ExportStandaloneDatabase[]
}

const canonicalRuntimeStartup = Symbol('KnowBook complete canonical runtime startup')
const emptyReceiverStartup = Symbol('KnowBook initialize new synced receiver')

// FTS5 trigrams count Unicode code points, not UTF-16 code units.
function hasTrigram(value: string): boolean {
  return /^.{3}/su.test(value)
}

function assertSupportedDatabase(db: SqliteDatabase, capability?: typeof canonicalRuntimeStartup): number {
  return db.transaction(() => {
    const schemaVersion = db.pragma('user_version', { simple: true }) as number
    if (schemaVersion > CURRENT_DATABASE_SCHEMA_VERSION) {
      throw new Error(`Database schema version ${schemaVersion} is newer than supported version ${CURRENT_DATABASE_SCHEMA_VERSION}.`)
    }
    // Validate the original authority before a safety copy, WAL or appSchema.
    // Comparing only with CURRENT would silently skip a damaged schema26 as
    // soon as the current version becomes 27.
    if (schemaVersion >= 26) {
      if (capability === canonicalRuntimeStartup) assertCanonicalRuntimeReadableOwned(db)
      else {
        assertSyncedBlockSchema(db)
        if (schemaVersion >= 27) assertSyncedLifecycleSchema(db)
        assertNoUnsupportedSyncedContent(db)
      }
    }
    return schemaVersion
  })()
}

function preflightJournaledDatabase(databasePath: string, capability?: typeof canonicalRuntimeStartup): void {
  const sidecars = ['-wal', '-journal'].filter(suffix => existsSync(databasePath + suffix))
  if (!sidecars.length) return
  // An unsupported reader must not recover/checkpoint the original just by
  // opening and closing SQLite. A copied journal is authoritative too; copying
  // SHM would instead reuse transient locks from another process. The normal
  // profile lock excludes external writers during startup. Runtime readers
  // still repeat the gate on their actual SQLite snapshot below.
  const directory = mkdtempSync(join(tmpdir(), 'knowbook-database-preflight-'))
  let inspection: SqliteDatabase | undefined
  try {
    const copy = join(directory, 'workspace.db')
    copyFileSync(databasePath, copy, constants.COPYFILE_EXCL)
    for (const suffix of sidecars) copyFileSync(databasePath + suffix, copy + suffix, constants.COPYFILE_EXCL)
    inspection = new Database(copy, { fileMustExist: true })
    if (capability === canonicalRuntimeStartup) attachInstalledRestoreRuntime(inspection, databasePath)
    assertSupportedDatabase(inspection, capability)
  } finally {
    inspection?.close()
    rmSync(directory, { recursive: true, force: true })
  }
}

export class KnowbookStore {
  /** Explicit complete-reader startup. The legacy constructor remains fail-closed. */
  static openCanonicalRuntime(databasePath: string, seedExamples = true): KnowbookStore {
    return new KnowbookStore(databasePath, canonicalRuntimeStartup, seedExamples)
  }
  static createEmptySyncedReceiver(databasePath: string): KnowbookStore {
    return new KnowbookStore(databasePath, emptyReceiverStartup)
  }
  private readonly canonicalRuntime: boolean
  private readBackupRevision?: () => string
  private suggestDocuments?: ReturnType<typeof prepareDocumentSuggestions>
  private readonly emptyReceiver: boolean
  private readonly db: SqliteDatabase
  private readonly markdownLinks: MarkdownLinkIndex
  private syncedEditingSessions: SyncedEditingSessionRepository | null = null
  private readonly blockIdentities: BlockIdentityRepository
  readonly pluginPlatform: SqlitePluginPlatformRepository
  readonly assistantSessions: SqliteAssistantSessionRepository
  readonly documentRecovery: DocumentRecoveryRepository
  private restoringTrashedDocument = false
  private deferredLinkResyncDepth = 0
  private deferredFullLinkResyncRequested = false
  private bulkMarkdownState: {
    paths: Map<string, string>
    headings: Map<string, ReturnType<typeof getMarkdownHeadingTargets>>
    replaced: Set<string>
  } | null = null

  constructor(private readonly databasePath: string, capability?: typeof canonicalRuntimeStartup | typeof emptyReceiverStartup,
    private readonly seedExamples = true) {
    if (capability !== undefined && capability !== canonicalRuntimeStartup && capability !== emptyReceiverStartup) throw new Error('Invalid Store startup capability.')
    this.emptyReceiver = capability === emptyReceiverStartup
    this.canonicalRuntime = capability !== undefined
    const runtime: typeof canonicalRuntimeStartup | undefined = this.canonicalRuntime ? canonicalRuntimeStartup : undefined
    if (this.emptyReceiver) {
      // Exclusive new storage. Never seed, delete or reopen an existing profile in this mode.
      mkdirSync(dirname(databasePath))
      closeSync(openSync(databasePath, 'wx', 0o600))
    } else mkdirSync(dirname(databasePath), { recursive: true })
    const databaseAlreadyExists = !this.emptyReceiver && existsSync(databasePath)
    if (databaseAlreadyExists) preflightJournaledDatabase(databasePath, runtime)
    this.db = new Database(databasePath)
    if (capability === canonicalRuntimeStartup) attachInstalledRestoreRuntime(this.db, databasePath)
    this.markdownLinks = new MarkdownLinkIndex(this.db, (id) => {
      if (!this.restoringTrashedDocument) this.documentRecovery?.checkpoint(id)
    })
    try {
      const schemaVersion = assertSupportedDatabase(this.db, runtime)
      this.db.pragma('journal_mode = WAL')
      this.db.pragma('foreign_keys = ON')
      this.db.pragma('busy_timeout = 5000')
      if (databaseAlreadyExists && schemaVersion < CURRENT_DATABASE_SCHEMA_VERSION) {
        this.createMigrationSafetyCopy(schemaVersion, CURRENT_DATABASE_SCHEMA_VERSION)
      }
      this.db.exec(appSchema)
      // Local templates are independent snapshots, with no source-document FK:
      // deleting a source must not remove its template or attachment references.
      this.db.exec(`CREATE TABLE IF NOT EXISTS document_templates (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
        title TEXT NOT NULL, summary TEXT NOT NULL, blocks_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`)
      this.migrateDatabase(schemaVersion)
      migratePluginShareOrigins(this.db)
      this.blockIdentities = new BlockIdentityRepository(this.db)
      if (this.readSetting('workspace.initialized') !== 'true') this.saveSetting('workspace.initialized', 'true')
      this.pluginPlatform = new SqlitePluginPlatformRepository(this.db)
      this.assistantSessions = new SqliteAssistantSessionRepository(this.db)
      this.documentRecovery = new DocumentRecoveryRepository(this.db)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  private migrateDatabase(schemaVersion: number): void {
    if (schemaVersion === CURRENT_DATABASE_SCHEMA_VERSION) {
      this.seed()
      return
    }

    this.runInTransaction(() => {
      if (schemaVersion < 1) {
        this.migrateToSchemaVersion1()
        this.db.pragma('user_version = 1')
      }
      if (schemaVersion < 2) {
        this.migrateToSchemaVersion2()
        this.db.pragma('user_version = 2')
      }
      if (schemaVersion < 3) {
        this.migrateToSchemaVersion3()
        this.db.pragma('user_version = 3')
      }
      if (schemaVersion < 4) {
        this.migrateToSchemaVersion4()
        this.db.pragma('user_version = 4')
      }
      if (schemaVersion < 5) {
        this.migrateToSchemaVersion5()
        this.db.pragma('user_version = 5')
      }
      if (schemaVersion < 6) {
        this.migrateToSchemaVersion6()
        this.db.pragma('user_version = 6')
      }
      if (schemaVersion < 7) {
        this.migrateToSchemaVersion7()
        this.db.pragma('user_version = 7')
      }
      if (schemaVersion < 8) {
        this.migrateToSchemaVersion8()
        this.db.pragma('user_version = 8')
      }
      if (schemaVersion < 9) {
        this.migrateToSchemaVersion9()
        this.db.pragma('user_version = 9')
      }
      if (schemaVersion < 10) {
        this.migrateToSchemaVersion10()
        this.db.pragma('user_version = 10')
      }
      if (schemaVersion < 11) {
        this.migrateToSchemaVersion11()
        this.db.pragma('user_version = 11')
      }
      if (schemaVersion < 12) {
        const columns = this.db.pragma('table_info(system_plugin_installations)') as Array<{ name: string }>
        if (!columns.some((column) => column.name === 'preserve_data_on_uninstall')) {
          this.db.exec('ALTER TABLE system_plugin_installations ADD COLUMN preserve_data_on_uninstall INTEGER NOT NULL DEFAULT 0')
        }
        this.db.pragma('user_version = 12')
      }
      if (schemaVersion < 13) {
        this.ensureBlockLanguageColumn()
        this.db.pragma('user_version = 13')
      }
      if (schemaVersion < 14) {
        this.ensureBlockMarkdownFormatColumn()
        this.db.pragma('user_version = 14')
      }
      if (schemaVersion < 17) {
        for (const table of ['document', 'block']) for (const operation of ['insert', 'update', 'delete']) {
          this.db.exec(`DROP TRIGGER IF EXISTS trg_${table}_search_${operation}`)
        }
        this.db.exec(searchIndexSchema)
        this.rebuildSearchIndexes()
        // Rebuild parser positions (v16) and the unified Wiki/Markdown relation
        // projection (v17), including canonical case-insensitive Wiki bindings.
        this.markdownLinks.rebuild()
        this.resyncLinks()
        this.db.pragma('user_version = 17')
      }
      if (schemaVersion < 18) {
        // HTML destinations now participate in the same derived link index.
        // Earlier migrations already rebuilt it with the current parser.
        if (schemaVersion >= 17) {
          this.markdownLinks.rebuild()
          this.resyncLinks()
        }
        this.db.pragma('user_version = 18')
      }
      if (schemaVersion < 19) {
        // Wiki aliases, headings and image embeds change derived bindings only.
        if (schemaVersion >= 18) { this.markdownLinks.rebuild(); this.resyncLinks() }
        this.db.pragma('user_version = 19')
      }
      if (schemaVersion < 20) this.db.pragma('user_version = 20')
      if (schemaVersion < 21) {
        const columns = this.db.pragma('table_info(workspace_events)') as Array<{ name: string }>
        if (!columns.some((column) => column.name === 'details_json')) {
          this.db.exec('ALTER TABLE workspace_events ADD COLUMN details_json TEXT')
        }
        this.db.pragma('user_version = 21')
      }
      // The additive transfer journal/routes are created by appSchema first.
      if (schemaVersion < 22) this.db.pragma('user_version = 22')
      // Older stores flatten mixed container children; their startup gate must reject this semantic version.
      if (schemaVersion < 23) this.db.pragma('user_version = 23')
      // V23 readers flatten the columns/column parent roles. Gate them before repair.
      if (schemaVersion < 24) this.db.pragma('user_version = 24')
      // V24 readers cannot preserve database-view atoms or restore identities.
      if (schemaVersion < 25) this.db.pragma('user_version = 25')
      if (schemaVersion < 26) {
        // Routes bind stable identities before physical content may change owner.
        // The constructor has already written the pre-migration safety copy.
        installSyncedBlockSchema(this.db)
        assertSyncedBlockSchema(this.db)
        this.db.pragma('user_version = 26')
      }
      if (schemaVersion < 27) {
        // The constructor owns the pre-migration safety copy. Keep the entire
        // lifecycle install and final version boundary inside this transaction.
        installSyncedLifecycleSchema(this.db)
        assertSyncedLifecycleSchema(this.db)
        this.db.pragma('user_version = 27')
      }
    })
  }

  private migrateToSchemaVersion5(): void {
    // Plugin Platform v2 tables are created by appSchema before migrations run.
    // This step records the durable schema boundary for future migrations.
  }

  private migrateToSchemaVersion6(): void {
    // Assistant append-only session tables are created by appSchema.
  }

  private migrateToSchemaVersion7(): void {
    const installationColumns = new Set(
      (this.db.prepare('PRAGMA table_info(plugin_installations)').all() as Array<{ name: string }>)
        .map((column) => column.name)
    )
    const grantColumns = new Set(
      (this.db.prepare('PRAGMA table_info(plugin_grants)').all() as Array<{ name: string }>)
        .map((column) => column.name)
    )
    const addInstallationColumn = (name: string, sql: string): void => {
      if (!installationColumns.has(name)) {
        this.db.exec(`ALTER TABLE plugin_installations ADD COLUMN ${sql}`)
      }
    }
    addInstallationColumn(
      'current_revision_id',
      'current_revision_id TEXT REFERENCES plugin_revisions(id) ON DELETE SET NULL'
    )
    addInstallationColumn(
      'pending_revision_id',
      'pending_revision_id TEXT REFERENCES plugin_revisions(id) ON DELETE SET NULL'
    )
    addInstallationColumn(
      'active_run_id',
      'active_run_id TEXT REFERENCES plugin_runs(id) ON DELETE SET NULL'
    )
    addInstallationColumn(
      'current_grant_set_id',
      'current_grant_set_id TEXT REFERENCES plugin_grants(id) ON DELETE SET NULL'
    )
    addInstallationColumn(
      'pending_grant_set_id',
      'pending_grant_set_id TEXT REFERENCES plugin_grants(id) ON DELETE SET NULL'
    )
    addInstallationColumn('last_error_json', 'last_error_json TEXT')
    if (!grantColumns.has('installation_id')) {
      this.db.exec(`
        ALTER TABLE plugin_grants
        ADD COLUMN installation_id TEXT REFERENCES plugin_installations(id) ON DELETE CASCADE
      `)
    }
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_plugin_installations_restore
        ON plugin_installations(scope_kind, workspace_id, enabled, current_revision_id);
      CREATE INDEX IF NOT EXISTS idx_plugin_grants_installation_status
        ON plugin_grants(installation_id, status);
    `)
  }

  private migrateToSchemaVersion8(): void {
    const columns = new Set(
      (this.db.prepare('PRAGMA table_info(plugin_installations)').all() as Array<{ name: string }>)
        .map((column) => column.name)
    )
    const add = (name: string, sql: string): void => {
      if (!columns.has(name)) this.db.exec(`ALTER TABLE plugin_installations ADD COLUMN ${sql}`)
    }
    add('quarantined', 'quarantined INTEGER NOT NULL DEFAULT 0')
    add('violation_count', 'violation_count INTEGER NOT NULL DEFAULT 0')
    add('quarantine_reason_json', 'quarantine_reason_json TEXT')
    add('quarantined_at', 'quarantined_at TEXT')
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_plugin_installations_quarantine
        ON plugin_installations(quarantined, updated_at DESC);
    `)
  }

  private migrateToSchemaVersion9(): void {
    // System-plugin request tables are created by appSchema before migrations run.
  }

  private migrateToSchemaVersion10(): void {
    // Full Trust v3 tables are created by appSchema. Existing request tables
    // need nullable staging/result columns without changing the v1 request flow.
    const columns = new Set(
      (this.db.prepare('PRAGMA table_info(system_plugin_install_requests)').all() as Array<{ name: string }>)
        .map((column) => column.name)
    )
    const add = (name: string, sql: string): void => {
      if (!columns.has(name)) {
        this.db.exec(`ALTER TABLE system_plugin_install_requests ADD COLUMN ${sql}`)
      }
    }
    add('staged_artifact_path', 'staged_artifact_path TEXT')
    add('computed_artifact_sha256', 'computed_artifact_sha256 TEXT')
    add('manifest_snapshot_json', 'manifest_snapshot_json TEXT')
    add('dependency_plan_json', 'dependency_plan_json TEXT')
    add('confirmation_version', 'confirmation_version INTEGER')
    add('installation_id', 'installation_id TEXT')
    add('error_json', 'error_json TEXT')
  }

  private migrateToSchemaVersion11(): void {
    // Host-managed Full Trust login-item/autostart registrations are created by
    // appSchema. The descriptor is durable so uninstall can verify exact
    // ownership before attempting cleanup.
  }

  private createMigrationSafetyCopy(fromVersion: number, toVersion: number): void {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const destinationPath = `${this.databasePath}.pre-migration-v${fromVersion}-to-v${toVersion}-${timestamp}-${randomUUID()}.db`
    this.db.prepare('VACUUM INTO ?').run(destinationPath)
  }

  private migrateToSchemaVersion1(): void {
    this.ensureBlockCheckedColumn()
    this.ensureBlockDepthColumn()
    this.ensureBlockTagsColumn()
    this.ensureBlockLanguageColumn()
    this.ensureBlockMarkdownFormatColumn()
    this.ensureBlockHighlightColumn()
    this.ensureBlockParentRelationships()
    this.ensureDocumentSortOrderColumn()
    this.ensureDatabaseEntities()
    this.ensureDatabaseEntityConstraints()
    this.ensureHomeProjectionIndexes()
    this.seed()
    this.resyncLinksForAllDocuments()
  }

  private migrateToSchemaVersion2(): void {
    this.rebuildSearchIndexes()
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_documents_updated_at
        ON documents(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_blocks_document_sort
        ON blocks(document_id, sort_order);
    `)
  }

  private rebuildSearchIndexes(): void {
    this.db.exec(`
      DELETE FROM document_search;
      DELETE FROM document_search_ids;
      INSERT INTO document_search_ids(document_id) SELECT id FROM documents;
      INSERT INTO document_search(rowid, document_id, title, path, summary)
      SELECT ids.search_rowid, docs.id, docs.title, docs.path, docs.summary
      FROM documents AS docs JOIN document_search_ids AS ids ON ids.document_id = docs.id;

      DELETE FROM block_search;
      DELETE FROM block_search_ids;
      INSERT INTO block_search_ids(block_id) SELECT id FROM blocks;
      INSERT INTO block_search(rowid, block_id, document_id, content)
      SELECT ids.search_rowid, blocks.id, blocks.document_id, blocks.content
      FROM blocks JOIN block_search_ids AS ids ON ids.block_id = blocks.id;
    `)
  }

  private migrateToSchemaVersion3(): void {
    const columns = this.db.prepare('PRAGMA table_info(documents)').all() as BlockTableInfoRow[]
    const columnNames = new Set(columns.map((column) => column.name))
    if (!columnNames.has('block_count')) {
      this.db.exec('ALTER TABLE documents ADD COLUMN block_count INTEGER NOT NULL DEFAULT 0')
    }
    if (!columnNames.has('link_count')) {
      this.db.exec('ALTER TABLE documents ADD COLUMN link_count INTEGER NOT NULL DEFAULT 0')
    }
    if (!columnNames.has('child_count')) {
      this.db.exec('ALTER TABLE documents ADD COLUMN child_count INTEGER NOT NULL DEFAULT 0')
    }

    this.db.exec(documentStatisticsSchema)
  }

  private migrateToSchemaVersion4(): void {
    const savedViewColumns = this.db.prepare('PRAGMA table_info(database_saved_views)').all() as BlockTableInfoRow[]
    const savedViewColumnNames = new Set(savedViewColumns.map((column) => column.name))
    if (!savedViewColumnNames.has('config_json')) {
      this.db.exec(`ALTER TABLE database_saved_views ADD COLUMN config_json TEXT NOT NULL DEFAULT '{}'`)
    }
    if (!savedViewColumnNames.has('config_version')) {
      this.db.exec('ALTER TABLE database_saved_views ADD COLUMN config_version INTEGER NOT NULL DEFAULT 1')
    }
    if (!savedViewColumnNames.has('sort_order')) {
      this.db.exec('ALTER TABLE database_saved_views ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0')
    }

    const legacyViews = this.db.prepare(`
      SELECT id, filter_query, filter_scope, sort_mode, view_mode
      FROM database_saved_views
      WHERE config_json = '{}' OR trim(config_json) = ''
      ORDER BY database_id ASC, created_at ASC
    `).all() as Array<{
      id: string
      filter_query: string
      filter_scope: string
      sort_mode: DatabaseSavedViewSortMode
      view_mode: DatabaseSavedViewLayoutMode
    }>
    const updateViewConfig = this.db.prepare(`
      UPDATE database_saved_views
      SET config_json = ?, config_version = 1
      WHERE id = ?
    `)
    for (const view of legacyViews) {
      const config = createLegacyDatabaseViewConfig({
        filterQuery: view.filter_query,
        filterScope: view.filter_scope,
        sortMode: view.sort_mode,
        viewMode: view.view_mode
      })
      updateViewConfig.run(JSON.stringify(config), view.id)
    }

    const entityColumns = this.db.prepare('PRAGMA table_info(database_entities)').all() as BlockTableInfoRow[]
    if (!entityColumns.some((column) => column.name === 'title')) {
      this.db.exec(`ALTER TABLE database_entities ADD COLUMN title TEXT NOT NULL DEFAULT ''`)
    }
    this.db.exec(`
      UPDATE database_entities
      SET title = COALESCE(
        (SELECT documents.title FROM documents WHERE documents.id = database_entities.document_id),
        'Record ' || substr(database_entities.id, 1, 8)
      )
      WHERE trim(title) = '';

      CREATE INDEX IF NOT EXISTS idx_database_saved_views_database_sort
        ON database_saved_views(database_id, sort_order, created_at);
      CREATE INDEX IF NOT EXISTS idx_database_entities_database_title
        ON database_entities(database_id, title COLLATE NOCASE);
    `)
  }

  getHomeData(backupRoot: string): DetailedHomeData {
    const defaultDatabaseId = this.getDefaultDocumentDatabaseId()
    const databaseColumns = this.getDocumentDatabaseColumns(defaultDatabaseId)
    const documentRows = this.getHomeDocumentCatalogRows()
    const recentDocuments = this.getRecentDocuments(documentRows)
    return {
      appearanceTheme: this.getAppearanceTheme(),
      summary: this.getSummary(backupRoot, documentRows),
      recentDocuments,
      recentEvents: this.getRecentWorkspaceEvents(),
      documentCatalog: this.buildDocumentCatalog(databaseColumns, defaultDatabaseId, documentRows),
      databaseColumns,
      aiConfig: this.getAiConfig(),
      documentTree: this.buildDocumentTree(documentRows),
      initialDocumentId: recentDocuments[0]?.id ?? documentRows[0]?.id ?? null
    }
  }

  getHomeDataPayload(backupRoot: string): HomeDataPayload {
    const recentDocuments = this.getRecentDocuments()
    return {
      appearanceTheme: this.getAppearanceTheme(),
      summary: this.getSummary(backupRoot),
      recentDocuments,
      recentEvents: this.getRecentWorkspaceEvents(),
      documentCatalog: this.getDocumentIndex(),
      databaseColumns: this.getDocumentDatabaseColumns(),
      aiConfig: this.getAiConfig(),
      initialDocumentId: recentDocuments[0]?.id ?? null
    }
  }

  getDocumentIndex(): DocumentIndexEntry[] {
    return this.db.prepare(`
      SELECT id, title, path, parent_id, updated_at
      FROM documents
      ORDER BY path ASC
    `).all().map((row) => {
      const document = row as Pick<HomeDocumentCatalogRow, 'id' | 'title' | 'path' | 'parent_id' | 'updated_at'>
      return {
        id: document.id,
        title: document.title,
        path: document.path,
        parentId: document.parent_id,
        updatedAt: document.updated_at
      }
    })
  }

  /** Count distinct notes over local calendar days. New and edited are disjoint. */
  getDocumentActivityCounts(days: number) {
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('Invalid statistics window.')
    const start = new Date()
    const end = start.toISOString()
    start.setHours(0, 0, 0, 0)
    start.setDate(start.getDate() - days + 1)
    return this.db.prepare(`
      SELECT count(*) AS total,
        count(*) FILTER (WHERE created_at BETWEEN @start AND @end) AS created,
        count(*) FILTER (WHERE created_at < @start AND updated_at BETWEEN @start AND @end) AS edited,
        count(*) FILTER (WHERE trim(coalesce(summary, ''), char(9, 10, 13, 32)) IN ('', @placeholder)) AS missing
      FROM documents
    `).get({ start: start.toISOString(), end, placeholder: DEFAULT_DOCUMENT_SUMMARY }) as {
      total: number; created: number; edited: number; missing: number
    }
  }

  getDocumentCatalog(databaseId: string = this.getDefaultDocumentDatabaseId()): DocumentCatalogEntry[] {
    const databaseColumns = this.getDocumentDatabaseColumns(databaseId)
    return this.buildDocumentCatalog(databaseColumns, databaseId, this.getHomeDocumentCatalogRows())
  }

  getDatabaseEmbedSnapshot(databaseId: string): DatabaseEmbedSnapshot {
    if (typeof databaseId !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(databaseId)
      || ['__proto__', 'prototype', 'constructor'].includes(databaseId)) throw new Error('数据库来源 ID 无效。')
    return this.db.transaction((): DatabaseEmbedSnapshot => {
      const row = this.db.prepare('SELECT id, name, description, created_at, updated_at FROM databases WHERE id = ?')
        .get(databaseId) as { id: string; name: string; description: string; created_at: string; updated_at: string } | undefined
      if (!row) return { status: 'missing', databaseId }
      // Do not call the lazy default-database repair from this read API.
      const setting = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(DEFAULT_DOCUMENT_DATABASE_ID_SETTING_KEY) as { value: string } | undefined
      if (!setting || !this.db.prepare('SELECT 1 FROM databases WHERE id = ?').get(setting.value)) {
        throw new Error('默认数据库配置缺失，未更改数据。')
      }
      const catalogId = setting.value
      const columns = this.getDocumentDatabaseColumns(databaseId)
      const catalogColumns = databaseId === catalogId ? columns : this.getDocumentDatabaseColumns(catalogId)
      return { status: 'ready', database: { id: row.id, kind: databaseId === catalogId ? 'document-catalog' : 'custom',
        name: row.name, description: row.description, createdAt: row.created_at, updatedAt: row.updated_at }, columns,
        savedViews: this.getStrictDatabaseSavedViews(databaseId), entities: this.getDatabaseEntities(databaseId),
        catalogDocuments: this.buildDocumentCatalogEntries(catalogColumns, catalogId, this.getHomeDocumentCatalogRows(), [], false) }
    })()
  }

  getDocumentCatalogPage(input: DocumentCatalogPageInput): DocumentCatalogPage {
    const databaseId = input.databaseId ?? this.getDefaultDocumentDatabaseId()
    const offset = Number.isFinite(input.offset) ? Math.max(0, Math.trunc(input.offset)) : 0
    const limit = Number.isFinite(input.limit)
      ? Math.min(1_000, Math.max(1, Math.trunc(input.limit)))
      : 1_000
    const documentCount = (this.db.prepare('SELECT COUNT(*) AS count FROM documents').get() as CountRow).count
    const entityCount = (this.db.prepare(`
      SELECT COUNT(*) AS count
      FROM database_entities
      WHERE document_id IS NULL AND database_id = ?
    `).get(databaseId) as CountRow).count
    const total = documentCount + entityCount
    const documentOffset = Math.min(offset, documentCount)
    const documentLimit = Math.min(limit, Math.max(0, documentCount - documentOffset))
    const documentRows = documentLimit > 0
      ? this.db.prepare(`
          SELECT
            documents.id,
            documents.title,
            documents.path,
            documents.summary,
            documents.parent_id,
            parents.title AS parent_title,
            documents.updated_at,
            documents.block_count,
            documents.link_count,
            documents.child_count
          FROM documents
          LEFT JOIN documents AS parents ON parents.id = documents.parent_id
          ORDER BY documents.path ASC
          LIMIT ? OFFSET ?
        `).all(documentLimit, documentOffset) as DocumentCatalogRow[]
      : []
    const remainingLimit = limit - documentRows.length
    const entityOffset = Math.max(0, offset - documentCount)
    const entityRows = remainingLimit > 0
      ? this.getDocumentCatalogEntityRows(databaseId, remainingLimit, entityOffset)
      : []
    const databaseColumns = this.getDocumentDatabaseColumns(databaseId)
    const entries = this.buildDocumentCatalogEntries(
      databaseColumns,
      databaseId,
      documentRows,
      entityRows,
      true
    )
    const loadedThrough = Math.min(total, offset + entries.length)

    return {
      entries,
      total,
      nextOffset: loadedThrough < total ? loadedThrough : null
    }
  }

  getIncrementalDocumentUpdate(
    documentId: string,
    backupRoot: string
  ): Extract<UpdateDocumentResult, { requiresFullRefresh: false }> {
    const document = this.getDocumentDetail(documentId)
    if (!document) {
      throw new Error('Document not found')
    }

    const row = this.db.prepare(`
      SELECT
        documents.id,
        documents.title,
        documents.path,
        documents.summary,
        documents.parent_id,
        parents.title AS parent_title,
        documents.updated_at,
        documents.block_count,
        documents.link_count,
        documents.child_count
      FROM documents
      LEFT JOIN documents AS parents ON parents.id = documents.parent_id
      WHERE documents.id = ?
    `).get(documentId) as DocumentCatalogRow | undefined

    if (!row) {
      throw new Error('Document not found')
    }

    const defaultDatabaseId = this.getDefaultDocumentDatabaseId()
    const databaseColumns = this.getDocumentDatabaseColumns(defaultDatabaseId)
    const columnById = new Map(databaseColumns.map((column) => [column.id, column]))
    const fieldRows = this.db.prepare(`
      SELECT values_table.column_id, values_table.value_text
      FROM document_database_values AS values_table
      INNER JOIN document_database_columns AS columns_table ON columns_table.id = values_table.column_id
      WHERE values_table.document_id = ?
        AND values_table.entity_id IS NULL
        AND columns_table.database_id = ?
      ORDER BY values_table.column_id ASC
    `).all(documentId, defaultDatabaseId) as Array<{
      column_id: string
      value_text: string | null
    }>
    const fieldValues: Record<string, DocumentDatabaseFieldValue> = {}

    for (const fieldRow of fieldRows) {
      const column = columnById.get(fieldRow.column_id)
      if (column) {
        fieldValues[fieldRow.column_id] = this.parseDocumentDatabaseFieldValue(column, fieldRow.value_text)
      }
    }

    return {
      requiresFullRefresh: false,
      document,
      catalogEntry: {
        id: row.id,
        title: row.title,
        path: row.path,
        summary: row.summary,
        parentId: row.parent_id,
        parentTitle: row.parent_title,
        updatedAt: row.updated_at,
        blockCount: row.block_count,
        linkCount: row.link_count,
        childCount: row.child_count,
        fieldValues
      },
      summary: this.getSummary(backupRoot),
      recentDocuments: this.getRecentDocuments(),
      recentEvents: this.getRecentWorkspaceEvents()
    }
  }

  private healOrphanedBlockTree(blocks: Array<ExportBlockRow & { registered_reference: number }>): ExportBlockRow[] {
    const ancestors: ExportBlockRow[] = []
    let changed = false
    const healed = blocks.map(block => {
      let depth = this.normalizeNestableDepth(block.type, block.depth ?? 0)
      const parent = ancestors[depth - 1]
      const explicitListReference = block.registered_reference === 1 && depth === block.depth && parent
        && block.parent_block_id === parent.id && isListBlockType(parent.type)
      if (!explicitListReference) {
        while (depth > 0 && (!ancestors[depth - 1] || !canBlockNestUnder(ancestors[depth - 1].type, block.type))) depth--
      }
      // A read never adopts a child into an unrelated owner when its declared parent is missing.
      if (depth > 0 && block.parent_block_id !== ancestors[depth - 1].id) depth = 0
      const parentBlockId = depth > 0 ? ancestors[depth - 1].id : null
      const value = { ...block, depth, parent_block_id: parentBlockId }
      ancestors.length = depth + 1
      ancestors[depth] = value
      if (depth !== (block.depth ?? 0) || parentBlockId !== (block.parent_block_id ?? null)) changed = true
      return value
    })
    return changed ? healed : blocks
  }

  getDocumentRenameAdmission(input: unknown): DocumentRenameAdmissionResult {
    return this.db.transaction(() => readDocumentRenameAdmissionOwned2(this.db, input))()
  }

  getDocumentDetail(documentId: string): DocumentDetail | null {
    const document = this.db.prepare(`
      SELECT id, title, path, summary, updated_at
      FROM documents
      WHERE id = ?
    `).get(documentId) as DocumentDetailRow | undefined

    if (!document) {
      return null
    }

    const blocks = this.db.prepare(`
      SELECT block.id, block.type, block.content, block.checked, block.depth, block.tags_json, block.parent_block_id,
        block.sort_order, block.language, block.list_start, block.markdown_format_json, block.highlight,
        CASE WHEN block.type='synced-block' AND block.depth>0 THEN EXISTS(
          SELECT 1 FROM synced_instances AS instance
          WHERE instance.instance_id=block.id AND instance.host_document_id=block.document_id
            AND instance.parent_block_id IS block.parent_block_id AND instance.depth=block.depth
        ) ELSE 0 END AS registered_reference
      FROM blocks AS block
      WHERE block.document_id = ?
      ORDER BY block.sort_order ASC
    `).all(documentId) as Array<ExportBlockRow & { registered_reference: number }>

    const outgoingLinks = this.db.prepare(`
      SELECT target.id, target.title, target.path, links.label
      FROM links
      INNER JOIN documents AS target ON target.id = links.target_document_id
      WHERE links.source_document_id = ?
      ORDER BY target.path ASC
    `).all(documentId) as LinkedDocumentRow[]

    const backlinks = this.db.prepare(`
      SELECT source.id, source.title, source.path, links.label,
        SUBSTR(b.content, 1, 200) AS context_snippet
      FROM links
      INNER JOIN documents AS source ON source.id = links.source_document_id
      LEFT JOIN blocks AS b ON b.document_id = links.source_document_id
        AND b.content LIKE '%' || links.label || '%'
      WHERE links.target_document_id = ?
      GROUP BY source.id
      ORDER BY source.path ASC
    `).all(documentId) as LinkedDocumentRow[]

    const children = this.db.prepare(`
      SELECT id, title, path
      FROM documents
      WHERE parent_id = ?
      ORDER BY path ASC
    `).all(documentId) as DocumentChildRow[]

    return {
      id: document.id,
      title: document.title,
      path: document.path,
      summary: document.summary,
      updatedAt: document.updated_at,
      blocks: this.healOrphanedBlockTree(blocks).map((block) => ({
        id: block.id,
        type: block.type,
        content: block.content,
        checked: Boolean(block.checked),
        depth: Math.max(0, block.depth ?? 0),
        tags: this.parseBlockTags(block.tags_json),
        parentBlockId: block.parent_block_id ?? null,
        sortOrder: block.sort_order,
        language: block.language ?? undefined,
        listStart: block.list_start ?? undefined,
        markdownFormat: decodeMarkdownFormat(block.type, block.markdown_format_json),
        highlight: block.highlight ?? undefined
      })),
      children: children.map((child): DocumentChild => ({
        id: child.id,
        title: child.title,
        path: child.path
      })),
      outgoingLinks: outgoingLinks.map((link): LinkedDocument => ({
        id: link.id,
        title: link.title,
        path: link.path,
        label: link.label
      })),
      backlinks: backlinks.map((link): LinkedDocument => ({
        id: link.id,
        title: link.title,
        path: link.path,
        label: link.label,
        contextSnippet: link.context_snippet ?? undefined
      }))
    }
  }

  private preserveBlockRoutes(documents: ReadonlyArray<{ id: string; path: string }>): void {
    const remember = this.db.prepare('INSERT OR IGNORE INTO document_block_routes (document_path, block_id) SELECT ?, id FROM blocks WHERE document_id = ?')
    for (const document of documents) remember.run(document.path, document.id)
  }
  getBlockReference(documentPath: string, blockId: string): BlockReferenceResult | null {
    const actualBlockId = blockId.startsWith('^') ? blockId.slice(1) : blockId
    const row = this.db.prepare(`
      SELECT
        b.id, b.type, b.content, b.checked, b.depth, b.tags_json,
        b.parent_block_id, b.sort_order, b.language, b.list_start, b.markdown_format_json, b.highlight,
        d.id AS doc_id, d.title AS doc_title, d.path AS doc_path
      FROM blocks b
      INNER JOIN documents d ON d.id = b.document_id
      WHERE b.id = ? AND (d.path = ? OR EXISTS (
        SELECT 1 FROM document_block_routes AS route WHERE route.document_path = ? AND route.block_id = b.id
      ))
    `).get(actualBlockId, documentPath, documentPath) as {
      id: string
      type: string
      content: string
      checked: number
      depth: number
      tags_json: string
      parent_block_id: string | null
      sort_order: number
      language: string | null
      list_start: number | null
      markdown_format_json: string | null
      highlight: string | null
      doc_id: string
      doc_title: string
      doc_path: string
    } | undefined

    if (!row) {
      return null
    }

    return {
      block: {
        id: row.id,
        type: row.type,
        content: row.content,
        checked: Boolean(row.checked),
        depth: Math.max(0, row.depth ?? 0),
        tags: this.parseBlockTags(row.tags_json),
        parentBlockId: row.parent_block_id ?? null,
        sortOrder: row.sort_order,
        language: row.language ?? undefined,
        listStart: row.list_start ?? undefined,
        markdownFormat: decodeMarkdownFormat(row.type, row.markdown_format_json),
        highlight: row.highlight ?? undefined
      },
      documentId: row.doc_id,
      documentPath: row.doc_path,
      documentTitle: row.doc_title
    }
  }

  getDocumentSnapshot(documentId: string): { id: string; title: string; path: string; parentId: string | null } | null {
    const row = this.db.prepare(`
      SELECT id, title, path, parent_id
      FROM documents
      WHERE id = ?
    `).get(documentId) as DocumentPathRow | undefined

    if (!row) {
      return null
    }

    return {
      id: row.id,
      title: row.title,
      path: row.path,
      parentId: row.parent_id ?? null
    }
  }

  getDocumentSnapshotByPath(path: string): { id: string; title: string; path: string; parentId: string | null } | null {
    const row = this.db.prepare(`
      SELECT id, title, path, parent_id
      FROM documents
      WHERE path = ?
    `).get(path) as DocumentPathRow | undefined

    if (!row) {
      return null
    }

    return {
      id: row.id,
      title: row.title,
      path: row.path,
      parentId: row.parent_id ?? null
    }
  }

  getAllDocumentSnapshots(): Array<{ id: string; title: string; path: string; parentId: string | null }> {
    const rows = this.db.prepare(`
      SELECT id, title, path, parent_id
      FROM documents
      ORDER BY path ASC
    `).all() as DocumentPathRow[]

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      path: row.path,
      parentId: row.parent_id ?? null
    }))
  }

  createDocument(parentId: string | null): string {
    const now = new Date().toISOString()
    const parent = parentId
      ? (this.db.prepare('SELECT id, path FROM documents WHERE id = ?').get(parentId) as ParentDocumentRow | undefined)
      : undefined
    if (parentId && !parent) {
      throw new Error('Parent document not found')
    }

    const title = nextSiblingTitle(this.db, parentId, 'Untitled')
    const id = randomUUID()
    // Preserve the ID's uniqueness; truncated UUIDs collide in large workspaces.
    const slug = `doc-${id}`

    const maxSortOrderRow = this.db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_sort_order FROM documents WHERE parent_id IS ?').get(parentId) as { max_sort_order: number }
    const sortOrder = (maxSortOrderRow.max_sort_order ?? -1) + 1

    const path = parent ? `${parent.path}/${title}` : title
    const insertDocument = this.db.prepare(`
      INSERT INTO documents (id, title, slug, parent_id, path, summary, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertBlock = this.db.prepare(`
      INSERT INTO blocks (id, document_id, parent_block_id, sort_order, type, content, checked, depth, tags_json, language, highlight, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    const transaction = this.db.transaction(() => {
      insertDocument.run(id, title, slug, parent?.id ?? null, path, DEFAULT_DOCUMENT_SUMMARY, sortOrder, now, now)
      insertBlock.run(randomUUID(), id, null, 0, 'heading-1', title, 0, 0, '[]', null, null, now, now)
      insertBlock.run(randomUUID(), id, null, 1, 'paragraph', 'Start writing here.', 0, 0, '[]', null, null, now, now)
      this.resyncLinksForReferenceChanges([title, path])
    })

    transaction()
    return id
  }

  listDocumentTemplates(language: 'zh-CN' | 'en-US' = 'zh-CN'): DocumentTemplate[] {
    if (language !== 'zh-CN' && language !== 'en-US') throw new Error('Unsupported template language.')
    const rows = this.db.prepare(`SELECT id, name, description, title, summary, blocks_json
      FROM document_templates ORDER BY created_at, id`).all() as Array<Omit<DocumentTemplate, 'blocks' | 'builtIn'> & { blocks_json: string }>
    return [...builtInDocumentTemplates(language), ...rows.map(({ blocks_json, ...row }) => ({
      ...row, blocks: JSON.parse(blocks_json) as DocumentBlockDraft[], builtIn: false
    }))]
  }

  saveDocumentTemplate(input: SaveDocumentTemplateInput): DocumentTemplate {
    if (!input || typeof input !== 'object') throw new Error('Invalid document template.')
    const name = this.templateText(input.name, 'Template name', 200).trim()
    if (!name) throw new Error('Template name is required.')
    const description = this.templateText(input.description ?? '', 'Template description', 2000).trim()
    const title = this.templateText(input.title, 'Template title', 500)
    const summary = this.templateText(input.summary, 'Template summary', 100000)
    const blocks = this.prepareTemplateBlocks(input.blocks)
    const template: DocumentTemplate = { id: randomUUID(), name, description, title, summary, blocks, builtIn: false }
    this.db.prepare(`INSERT INTO document_templates (id, name, description, title, summary, blocks_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(template.id, name, description, title, summary, JSON.stringify(blocks), new Date().toISOString())
    return template
  }

  deleteDocumentTemplate(id: string): void {
    this.templateText(id, 'Template ID', 200)
    if (builtInDocumentTemplates().some((template) => template.id === id)) throw new Error('Built-in templates cannot be deleted.')
    if (!this.db.prepare('DELETE FROM document_templates WHERE id = ?').run(id).changes) throw new Error('Document template not found.')
  }

  createDocumentFromTemplate(input: CreateDocumentFromTemplateInput): string {
    if (!input || typeof input !== 'object') throw new Error('Invalid template creation request.')
    this.templateText(input.templateId, 'Template ID', 200)
    const template = this.listDocumentTemplates(input.language).find((candidate) => candidate.id === input.templateId)
    if (!template) throw new Error('Document template not found.')
    const requestedTitle = input.title === undefined ? template.title : this.templateText(input.title, 'Document title', 500).trim() || template.title
    const date = documentTemplateDate()
    const title = expandDocumentTemplateVariables(requestedTitle, template.name, date)
    return this.createDocumentSnapshot(input.parentId, title, template.summary, template.blocks, date)
  }

  createQuickNote(input: CreateQuickNoteInput): string {
    if (!input || typeof input !== 'object') throw new Error('Invalid quick note.')
    const content = this.templateText(input.content, 'Quick note content', 4000000)
    if (!content.trim()) throw new Error('Quick note content is required.')
    const blocks = parseMarkdownBlocks(content).map((block) => ({ ...block, checked: Boolean(block.checked),
      depth: block.depth ?? 0, language: block.language ?? undefined }))
    const inferredLine = (blocks.find((block) => /^heading-[1-6]$/.test(block.type))?.content
      ?? blocks.find((block) => block.content.trim())?.content ?? '快速记录').split(/\r?\n/)[0]
      .replace(/[\\/\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
    const inferredTitle = !inferredLine || inferredLine === '.' || inferredLine === '..' ? '快速记录' : inferredLine
    const title = input.title === undefined ? inferredTitle : this.templateText(input.title, 'Document title', 500).trim() || inferredTitle
    // Quick capture is ordinary Markdown: literal {{...}} text stays intact.
    return this.createDocumentSnapshot(input.parentId ?? null, title, '', blocks)
  }

  private templateText(value: unknown, field: string, maxLength: number): string {
    if (typeof value !== 'string' || value.length > maxLength || value.includes('\0')) throw new Error(`${field} is invalid or too long.`)
    return value
  }

  private prepareTemplateBlocks(blocks: DocumentBlockDraft[]): Array<DocumentBlockDraft & { id: string; parentBlockId: string | null }> {
    if (!Array.isArray(blocks) || blocks.length > 10000) throw new Error('Template must contain at most 10,000 blocks.')
    let contentLength = 0
    const ids = new Set<string>()
    for (const block of blocks) {
      if (!block || typeof block !== 'object') throw new Error('Invalid template block.')
      if (!this.templateText(block.type, 'Block type', 100).trim()) throw new Error('Block type is required.')
      contentLength += this.templateText(block.content, 'Block content', 4000000).length
      if (contentLength > 4000000) throw new Error('Template content is too large.')
      if (typeof block.checked !== 'boolean' || !Number.isFinite(block.depth) || block.depth < 0 || block.depth > 6) throw new Error('Invalid block state.')
      if (block.id !== undefined) {
        const id = this.templateText(block.id, 'Block ID', 200)
        if (!id.trim() || ids.has(id)) throw new Error('Template block IDs must be unique and non-empty.')
      }
      if (block.parentBlockId != null) {
        this.templateText(block.parentBlockId, 'Parent block ID', 200)
        if (!ids.has(block.parentBlockId)) throw new Error('Template parent must precede its child.')
      }
      if (block.id) ids.add(block.id)
      if (block.tags !== undefined && (!Array.isArray(block.tags) || block.tags.length > 200 || block.tags.some((tag) => typeof tag !== 'string' || tag.length > 200))) throw new Error('Invalid block tags.')
      if (block.language !== undefined) this.templateText(block.language, 'Code language', 200)
      if (block.highlight !== undefined) this.templateText(block.highlight, 'Block highlight', 100)
      if (block.listStart !== undefined && (!Number.isFinite(block.listStart) || block.listStart < 1)) throw new Error('Invalid list start.')
    }
    // JSON cloning ensures saving a draft never normalizes or mutates that draft.
    return this.buildPersistedBlocks(this.normalizeBlocks(JSON.parse(JSON.stringify(blocks)) as DocumentBlockDraft[]))
  }

  private createDocumentSnapshot(parentId: string | null, requestedTitle: string, summary: string, sourceBlocks: DocumentBlockDraft[], date?: string): string {
    if (parentId !== null) this.templateText(parentId, 'Parent document ID', 200)
    const source = this.prepareTemplateBlocks(sourceBlocks)
    const createEmptyDocument = () => {
      const parent = parentId ? this.db.prepare('SELECT id, path FROM documents WHERE id = ?').get(parentId) as ParentDocumentRow | undefined : undefined
      if (parentId && !parent) throw new Error('Parent document not found.')
      const title = nextSiblingTitle(this.db, parentId, this.normalizeDocumentTitle(requestedTitle))
      const path = parent ? `${parent.path}/${title}` : title
      const id = randomUUID()
      const now = new Date().toISOString()
      const mappedIds = new Map(source.map((block) => [block.id, randomUUID()]))
      const expand = (value: string) => date === undefined ? value : expandDocumentTemplateVariables(value, title, date)
      const copiedBlocks = source.map((block) => ({ ...block, id: mappedIds.get(block.id)!,
        parentBlockId: block.parentBlockId ? mappedIds.get(block.parentBlockId)! : null,
        content: block.type === 'database-view' ? block.content : expand(block.content) }))
      const blocks = rewriteDocumentMarkdownLinks(copiedBlocks, (link) => {
        if (link.kind === 'wiki') {
          const reference = parseWikiReference(link.url)
          const bare = !reference.hasFragment && mappedIds.get(reference.target)
          if (bare) return bare + (reference.alias === null ? '' : '|' + reference.alias)
          const fragment = reference.fragment.startsWith('^') ? reference.fragment.slice(1) : reference.fragment
          const mapped = reference.hasFragment && mappedIds.get(fragment)
          return mapped ? rewriteWikiReference(reference, '', reference.fragment.startsWith('^') ? '^' + mapped : mapped) : null
        }
        const local = parseLocalMarkdownUrl(link.url)
        const mapped = local && mappedIds.get(local.fragment)
        return mapped ? '#' + mapped : null
      })
      const { sortOrder } = this.db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS sortOrder FROM documents WHERE parent_id IS ?').get(parentId) as { sortOrder: number }
      assertDatabaseViewStructure(blocks)
      this.db.prepare(`INSERT INTO documents (id, title, slug, parent_id, path, summary, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, title, `doc-${id}`, parentId, path, expand(summary).trim(), sortOrder, now, now)
      return { documentId: id, blocks, title, path, now,
        syncReferences: () => this.resyncLinksForReferenceChanges([title, path, ...blocks.map(block => block.id)], [id]) }
    }
    if (source.some(block => block.type === 'synced-block')) {
      return createSyncedTemplateDocument(this.db, createEmptyDocument)
    }
    return this.db.transaction(() => {
      const { documentId: id, blocks, now, syncReferences } = createEmptyDocument()
      const insert = this.db.prepare(`INSERT INTO blocks
        (id, document_id, parent_block_id, sort_order, type, content, checked, depth, tags_json, language, list_start, markdown_format_json, highlight, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      blocks.forEach((block, index) => insert.run(block.id, id, block.parentBlockId, index, block.type, block.content,
        block.checked ? 1 : 0, block.depth, JSON.stringify(block.tags ?? []), block.language ?? null, block.listStart ?? null,
        block.markdownFormat ? JSON.stringify(block.markdownFormat) : null, block.highlight ?? null, now, now))
      syncReferences()
      return id
    })()
  }

  updateDocument(documentId: string, input: UpdateDocumentInput, internal: { skipCheckpoint?: boolean; skipLinkMaintenance?: boolean } = {}): string[] {
    const current = this.db.prepare('SELECT updated_at FROM documents WHERE id = ?').get(documentId) as { updated_at: string } | undefined
    if (input.expectedUpdatedAt !== undefined && current && current.updated_at !== input.expectedUpdatedAt) {
      throw new Error('文档已被其他操作或同步更新，草稿仍保留。请复制草稿后重新打开文档，避免覆盖新版本。')
    }
    const previousTime = current ? Date.parse(current.updated_at) : NaN
    const now = new Date(Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0)).toISOString()
    const document = this.db.prepare(`
      SELECT id, title, path, parent_id, summary
      FROM documents
      WHERE id = ?
    `).get(documentId) as EditableDocumentRow | undefined

    if (!document) {
      throw new Error('Document not found')
    }

    const parentPath = document.parent_id
      ? (this.db.prepare('SELECT path FROM documents WHERE id = ?').get(document.parent_id) as { path: string } | undefined)?.path
      : null

    const requestedTitle = this.normalizeDocumentTitle(input.title)
    const normalizedTitle = nextSiblingTitle(this.db, document.parent_id, requestedTitle, document.id)
    const normalizedSummary = input.summary.trim()
    const normalizedBlocks = this.normalizeBlocks(input.blocks)
    const persistedBlocks = this.buildPersistedBlocks(normalizedBlocks).map((block, index) => ({
      ...block,
      sortOrder: index,
      tagsJson: JSON.stringify(this.normalizeBlockTags(block.tags))
    }))
    const existingBlocks = this.db.prepare(`
      SELECT id, type, content, checked, depth, tags_json, parent_block_id, sort_order, language, list_start, markdown_format_json, highlight
      FROM blocks
      WHERE document_id = ?
    `).all(documentId) as ExportBlockRow[]
    const existingBlockById = new Map(existingBlocks.map((block) => [block.id, block]))
    // The ordinary writer has no group/instance guards. Reference edits use
    // the separate strict structure transaction instead of legacy normalization.
    if (existingBlocks.some(block => block.type === 'synced-block') || persistedBlocks.some(block => block.type === 'synced-block')) {
      throw new Error('同步块宿主须通过完整结构事务保存，草稿仍保留。')
    }
    const persistedBlockIds = new Set(persistedBlocks.map((block) => block.id))
    const oldPath = document.path
    const newPath = parentPath ? `${parentPath}/${normalizedTitle}` : normalizedTitle
    const pathChangedDocuments = newPath !== oldPath
      ? this.getDocumentPathChanges(document.id, newPath)
      : []
    const changedReferenceTokens = new Set<string>()
    if (newPath !== oldPath) {
      for (const token of this.getPathRewriteReferenceTokens(pathChangedDocuments)) {
        changedReferenceTokens.add(token)
      }
      changedReferenceTokens.add(document.title)
      changedReferenceTokens.add(normalizedTitle)
    }

    const changedPersistedBlocks = persistedBlocks.filter((block) => {
      const existing = existingBlockById.get(block.id)
      return !existing
        || existing.parent_block_id !== block.parentBlockId
        || existing.sort_order !== block.sortOrder
        || existing.type !== block.type
        || existing.content !== block.content
        || existing.checked !== (block.checked ? 1 : 0)
        || existing.depth !== block.depth
        || (existing.tags_json ?? '[]') !== block.tagsJson
        || existing.language !== (block.language ?? null)
        || existing.list_start !== (block.listStart ?? null)
        || existing.markdown_format_json !== (block.markdownFormat ? JSON.stringify(block.markdownFormat) : null)
        || existing.highlight !== (block.highlight ?? null)
    })
    const deletedExistingBlocks = existingBlocks.filter((block) => !persistedBlockIds.has(block.id))
    const metadataChanged = normalizedTitle !== document.title
      || newPath !== oldPath
      || normalizedSummary !== document.summary
    const blocksChanged = changedPersistedBlocks.length > 0 || deletedExistingBlocks.length > 0

    if (this.bulkMarkdownState) {
      this.bulkMarkdownState.replaced.add(documentId)
      if (this.bulkMarkdownState.paths.has(documentId) && !this.bulkMarkdownState.headings.has(documentId)
        && (blocksChanged || normalizedTitle !== document.title)) {
        const oldBlocks = this.markdownLinks.readDocument(documentId)!.blocks
        this.bulkMarkdownState.headings.set(documentId, getMarkdownHeadingTargets(oldBlocks, document.title))
      }
    }
    if (!metadataChanged && !blocksChanged) {
      return [documentId]
    }

    const maintainMarkdown = !internal.skipLinkMaintenance && this.deferredLinkResyncDepth === 0
    const nativeSectionEdit = blocksChanged && hasExistingNativeHeadingTextChange(existingBlocks, persistedBlocks)
    const markdownChanges: MarkdownIndexedPathChange[] = maintainMarkdown
      ? pathChangedDocuments.map((entry) => ({ id: entry.id, before: entry.path, after: entry.nextPath }))
      : []
    let rewrittenDocumentIds: string[] = []

    const updateDocumentMetadataStatement = this.db.prepare(`
      UPDATE documents
      SET title = ?, path = ?, summary = ?, updated_at = ?
      WHERE id = ?
    `)
    const touchDocumentStatement = this.db.prepare(`
      UPDATE documents
      SET updated_at = ?
      WHERE id = ?
    `)
    const updateDescendantsStatement = this.db.prepare(`
      UPDATE documents
      SET path = ?
      WHERE id = ?
    `)
    const deleteBlockStatement = this.db.prepare('DELETE FROM blocks WHERE id = ? AND document_id = ?')
    const insertBlockStatement = this.db.prepare(`
      INSERT INTO blocks (id, document_id, parent_block_id, sort_order, type, content, checked, depth, tags_json, language, list_start, markdown_format_json, highlight, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const updateBlockStatement = this.db.prepare(`
      UPDATE blocks
      SET parent_block_id = ?, sort_order = ?, type = ?, content = ?, checked = ?, depth = ?,
        tags_json = ?, language = ?, list_start = ?, markdown_format_json = ?, highlight = ?, updated_at = ?
      WHERE id = ? AND document_id = ?
    `)

    const transaction = this.db.transaction(() => {
      const oldBlocks = nativeSectionEdit || maintainMarkdown && (blocksChanged || normalizedTitle !== document.title)
        ? this.markdownLinks.readDocument(documentId)!.blocks : null
      const headings = oldBlocks && getMarkdownHeadingRewrites(getMarkdownHeadingTargets(oldBlocks, document.title), getMarkdownHeadingTargets(persistedBlocks, normalizedTitle))
      if (newPath !== oldPath || nativeSectionEdit && headings && headings.size) {
        const actual = this.db.prepare('SELECT title,path,parent_id,updated_at FROM documents WHERE id=?').get(documentId) as
          { title: string; path: string; parent_id: string | null; updated_at: string } | undefined
        if (!actual || !current || actual.updated_at !== current.updated_at || actual.title !== document.title
          || actual.path !== oldPath || actual.parent_id !== document.parent_id) throw new Error('The actual document changed before its rename; the complete draft is retained.')
        // A previously false readonly hint confers no permission. Re-read every
        // actual affected typed binding before the first identity/checkpoint DML.
        const admission = readDocumentRenameAdmissionOwned2(this.db, { documentId, expectedUpdatedAt: actual.updated_at,
          ...(newPath === oldPath && headings ? { headingSlugs: [...headings.keys()] } : {}) })
        if (admission.status !== 'ready') throw new Error('The actual document rename address became unavailable.')
        if (admission.requiresFencedTitle2) throw new OrdinaryRenameRequiresTitle2()
      }
      if (maintainMarkdown && headings && headings.size) {
        const changedPath = markdownChanges.find((entry) => entry.id === documentId)
        if (changedPath) changedPath.headings = headings
        else markdownChanges.push({ id: documentId, before: oldPath, after: newPath, headings })
      }
      this.blockIdentities.assertDocumentWrite(documentId, persistedBlocks.map(block => block.id))
      const identities = this.blockIdentities.getMany(persistedBlocks.map(block => block.id))
      if (newPath !== oldPath) this.preserveBlockRoutes(pathChangedDocuments)
      if (!internal.skipCheckpoint && !this.restoringTrashedDocument) this.documentRecovery.checkpoint(documentId)
      if (metadataChanged) {
        updateDocumentMetadataStatement.run(normalizedTitle, newPath, normalizedSummary, now, documentId)
      } else {
        touchDocumentStatement.run(now, documentId)
      }

      if (newPath !== oldPath) {
        for (const entry of pathChangedDocuments) {
          if (entry.id !== documentId) updateDescendantsStatement.run(entry.nextPath, entry.id)
        }
      }

      for (const block of changedPersistedBlocks) {
        const existing = existingBlockById.get(block.id)
        const checked = block.checked ? 1 : 0
        const language = block.language ?? null
        const highlight = block.highlight ?? null

        if (existing) {
          updateBlockStatement.run(
            block.parentBlockId,
            block.sortOrder,
            block.type,
            block.content,
            checked,
            block.depth,
            block.tagsJson,
            language,
            block.listStart ?? null,
            block.markdownFormat ? JSON.stringify(block.markdownFormat) : null,
            highlight,
            now,
            block.id,
            documentId
          )
        } else {
          insertBlockStatement.run(
            block.id,
            documentId,
            block.parentBlockId,
            block.sortOrder,
            block.type,
            block.content,
            checked,
            block.depth,
            block.tagsJson,
            language,
            block.listStart ?? null,
            block.markdownFormat ? JSON.stringify(block.markdownFormat) : null,
            highlight,
            identities.get(block.id)?.createdAt ?? now,
            now
          )
        }
      }

      for (const existing of deletedExistingBlocks) {
        deleteBlockStatement.run(existing.id, documentId)
      }

      const syncedMarkdownSources = new Set<string>()
      if (!internal.skipLinkMaintenance) {
        if (this.deferredLinkResyncDepth === 0) {
          rewrittenDocumentIds = this.markdownLinks.maintain(markdownChanges, [documentId], now, undefined, syncedMarkdownSources)
        }
        this.resyncLinksForReferenceChanges(
          changedReferenceTokens,
          [...(blocksChanged ? [documentId] : []), ...rewrittenDocumentIds], syncedMarkdownSources
        )
      }
    })

    if (newPath !== oldPath || nativeSectionEdit) transaction.immediate()
    else transaction()
    return [...new Set([...(newPath !== oldPath ? pathChangedDocuments.map(entry => entry.id) : [documentId]), ...rewrittenDocumentIds])]
  }

  updateDocumentSummary(documentId: string, summary: string): void {
    const normalizedSummary = summary.trim()
    const now = new Date().toISOString()
    this.db.transaction(() => {
      const existing = this.db.prepare('SELECT summary FROM documents WHERE id = ?').get(documentId) as { summary: string } | undefined
      if (!existing) throw new Error('Document not found')
      if (existing.summary === normalizedSummary) return
      this.documentRecovery.checkpoint(documentId)
      this.db.prepare('UPDATE documents SET summary = ?, updated_at = ? WHERE id = ?').run(normalizedSummary, now, documentId)
    })()
  }

  deleteDocument(documentId: string): string[] {
    const now = new Date().toISOString()
    const document = this.db.prepare(`
      SELECT id, path, title, parent_id, created_at, updated_at
      FROM documents
      WHERE id = ?
    `).get(documentId) as (DocumentPathRow & { created_at: string; updated_at: string }) | undefined

    if (!document) {
      throw new Error('Document not found')
    }

    const parentPath = document.parent_id
      ? (this.db.prepare('SELECT path FROM documents WHERE id = ?').get(document.parent_id) as { path: string } | undefined)?.path
      : null

    const directChildren = this.db.prepare(`
      SELECT id, title
      FROM documents
      WHERE parent_id = ?
    `).all(document.id) as Array<{ id: string; title: string }>
    for (const child of directChildren) {
      if (this.db.prepare('SELECT 1 FROM documents WHERE parent_id IS ? AND title = ? AND id NOT IN (?, ?)')
        .get(document.parent_id, child.title, child.id, document.id)) {
        throw new Error(`Cannot delete document because sibling title already exists: ${child.title}`)
      }
    }

    const reparentChildrenStatement = this.db.prepare(`
      UPDATE documents
      SET parent_id = ?, updated_at = ?
      WHERE parent_id = ?
    `)
    const rewriteDescendantPathStatement = this.db.prepare(`
      UPDATE documents
      SET path = ?, updated_at = ?
      WHERE id = ?
    `)
    const deleteDocumentStatement = this.db.prepare('DELETE FROM documents WHERE id = ?')
    const affectedDescendants = this.getDocumentPathChanges(document.id, parentPath ?? '').filter(entry => entry.id !== document.id)
    const changedReferenceTokens = new Set<string>([document.title, document.path])
    for (const descendant of affectedDescendants) {
      changedReferenceTokens.add(descendant.path)
      changedReferenceTokens.add(descendant.nextPath)
    }

    let rewrittenDocumentIds: string[] = []

    const transaction = this.db.transaction(() => {
      this.documentRecovery.archive(documentId)
      this.preserveBlockRoutes(affectedDescendants)
      reparentChildrenStatement.run(document.parent_id, now, document.id)
      for (const entry of affectedDescendants) rewriteDescendantPathStatement.run(entry.nextPath, now, entry.id)
      deleteDocumentStatement.run(document.id)
      recordLocalDocumentDeletion(this.db, { documentId, createdAt: document.created_at,
        path: document.path, updatedAt: document.updated_at, deletedAt: now })
      const syncedMarkdownSources = new Set<string>()
      if (this.deferredLinkResyncDepth === 0) {
        rewrittenDocumentIds = this.markdownLinks.maintain(affectedDescendants.map((entry) => ({ id: entry.id, before: entry.path,
          after: entry.nextPath })), [], now, undefined, syncedMarkdownSources)
      }
      this.resyncLinksForReferenceChanges(changedReferenceTokens, rewrittenDocumentIds, syncedMarkdownSources)
    })

    transaction()
    return [...new Set([...affectedDescendants.map((row) => row.id), ...rewrittenDocumentIds])]
  }

  moveDocumentBlocks(input: MoveDocumentBlocksInput): DocumentBlockMoveResult {
    return new DocumentBlockTransfers(this, this.markdownLinks).move(input)
  }

  readControlledDocumentBlockMoveDependencies(input: MoveDocumentBlocksInput) {
    return new DocumentBlockTransfers(this, this.markdownLinks).readControlledDependencies(input)
  }

  getDocumentBlockMoveHistory(documentId: string): DocumentBlockMoveHistoryEntry | null {
    return new DocumentBlockTransfers(this, this.markdownLinks).history(documentId)
  }

  undoDocumentBlockMove(input: RestoreDocumentBlockMoveInput): DocumentBlockMoveResult {
    return new DocumentBlockTransfers(this, this.markdownLinks).restore(input, 'undone')
  }

  redoDocumentBlockMove(input: RestoreDocumentBlockMoveInput): DocumentBlockMoveResult {
    return new DocumentBlockTransfers(this, this.markdownLinks).restore(input, 'applied')
  }

  /** Transfer content rewrites are already planned; refresh projections only. */
  refreshDocumentBlockMoveLinks(documentIds: string[], changedOwnerIds: string[], previousOwnerPaths: string[]): void {
    const selected = new Set(documentIds)
    // Later references to a recorded old route have no content change to journal,
    // but their derived relation must follow the block's actual owner as well.
    if (changedOwnerIds.length && previousOwnerPaths.length) {
      const fragments = [...new Set(changedOwnerIds.flatMap(id => [id, '^' + id]))]
      const bound = this.db.prepare(
        'SELECT DISTINCT source_document_id AS id FROM markdown_link_sources ' +
        'WHERE target_path IN (SELECT value FROM json_each(?)) AND fragment IN (SELECT value FROM json_each(?)) ' +
        "AND kind NOT IN ('image', 'wiki-heading')"
      ).all(JSON.stringify([...new Set(previousOwnerPaths)]), JSON.stringify(fragments)) as Array<{ id: string }>
      for (const row of bound) selected.add(row.id)
    }
    const projectionIds = [...selected]
    // Remove both owners' old projections before inserting any new ownership.
    this.db.prepare('DELETE FROM markdown_link_sources WHERE source_document_id IN (SELECT value FROM json_each(?))')
      .run(JSON.stringify(projectionIds))
    for (const id of projectionIds) this.markdownLinks.syncDocument(id)
    this.resyncLinks(projectionIds)
  }

  restoreDocumentHistory(documentId: string, versionId: string, expectedUpdatedAt: string): string[] {
    return this.db.transaction(() => {
      const document = this.getDocumentDetail(documentId)
      if (!document || document.updatedAt !== expectedUpdatedAt) throw new Error('Document changed. Reload before restoring history.')
      const version = this.documentRecovery.getHistory(documentId, versionId)
      const ids = version.content.blocks.flatMap(block => block.id ? [block.id] : [])
      const foreign = this.db.prepare('SELECT id FROM blocks WHERE document_id <> ? AND id IN (SELECT value FROM json_each(?)) LIMIT 1')
        .get(documentId, JSON.stringify(ids))
      if (foreign) throw new Error('历史版本中的块已移到其他文档。请先撤销成对移动，或将此版本复制为新文档；不会覆盖其他文档。')
      const movedRemoval = this.db.prepare(
        'SELECT 1 FROM blocks AS block JOIN document_block_moves AS operation ' +
        "ON (operation.state = 'applied' AND operation.target_document_id = block.document_id) " +
        "OR (operation.state = 'undone' AND operation.source_document_id = block.document_id) " +
        'WHERE block.document_id = ? AND block.id NOT IN (SELECT value FROM json_each(?)) ' +
        'AND block.id IN (SELECT value FROM json_each(operation.moved_ids_json)) LIMIT 1'
      ).get(documentId, JSON.stringify(ids))
      if (movedRemoval) throw new Error('此历史版本会移除仍属于成对移动的块。请先撤销成对移动后恢复历史；不会删除移入块。')
      this.documentRecovery.checkpoint(documentId, 'restore')
      return this.updateDocument(documentId, version.content)
    })()
  }

  restoreTrashedDocument(documentId: string): string {
    return this.db.transaction(() => {
      const snapshot = this.documentRecovery.getTrash(documentId)
      const old = snapshot.document
      const restoreAsCopy = assertSyncedLogicalDeletionRecords(this.db).has('doc:' + documentId)
        || hasRegisteredLocalDocumentDeletion(this.db, documentId)
      const parent = old.parent_id ? this.getDocumentSnapshot(old.parent_id) : null
      const now = new Date().toISOString()
      let restoredId = old.id
      let title: string, path: string
      if (restoreAsCopy) {
        restoredId = this.createDocumentSnapshot(parent?.id ?? null, old.title, snapshot.content.summary, snapshot.content.blocks)
        const restored = this.getDocumentSnapshot(restoredId)
        if (!restored) throw new Error('恢复后的文档副本缺失。')
        title = restored.title
        path = restored.path
      } else {
        const ids = snapshot.content.blocks.flatMap(block => block.id ? [block.id] : [])
        if (this.db.prepare('SELECT 1 FROM blocks WHERE document_id <> ? AND id IN (SELECT value FROM json_each(?)) LIMIT 1')
          .get(documentId, JSON.stringify(ids))) throw new Error('回收站中的块已移到其他文档。请将此版本复制为新文档；不会覆盖其他文档，回收站副本已保留。')
        if (this.getDocumentSnapshot(documentId)) throw new Error('A document with this ID already exists. The trash copy has been kept.')
        title = nextSiblingTitle(this.db, parent?.id ?? null, old.title)
        path = parent ? `${parent.path}/${title}` : title
        this.db.prepare(`INSERT INTO documents (id, title, slug, parent_id, path, summary, sort_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(old.id, title, `doc-${old.id}`, parent?.id ?? null, path, '', old.sort_order, old.created_at, now)
        this.restoringTrashedDocument = true
        try { this.updateDocument(old.id, { ...snapshot.content, title }) }
        finally { this.restoringTrashedDocument = false }
        if (old.path !== path) this.preserveBlockRoutes([{ id: old.id, path: old.path }])
      }
      const restoreValue = (columnId: string, valueText: string | null, databaseId?: string): string | null => {
        const row = this.db.prepare('SELECT * FROM document_database_columns WHERE id = ?').get(columnId) as DocumentDatabaseColumnRow | undefined
        if (!row || (databaseId && row.database_id !== databaseId)) return null
        const column = this.mapDocumentDatabaseColumnRow(row)
        let value = this.parseDocumentDatabaseFieldValue(column, valueText)
        if (column.type === 'select' && !column.options.includes(value as string)) return null
        if (column.type === 'multi-select') value = (Array.isArray(value) ? value : []).filter((item) => column.options.includes(item))
        return this.serializeDocumentDatabaseFieldValue(column, value)
      }
      for (const value of snapshot.values) {
        const text = restoreValue(value.column_id, value.value_text)
        if (text !== null) this.db.prepare(`INSERT INTO document_database_values (document_id, column_id, value_text, updated_at)
          VALUES (?, ?, ?, ?)`).run(restoredId, value.column_id, text, now)
      }
      for (const entity of snapshot.entities) {
        if (!this.db.prepare('SELECT 1 FROM databases WHERE id = ?').get(entity.database_id)) continue
        const entityId = restoreAsCopy ? randomUUID() : entity.id
        this.db.prepare(`INSERT INTO database_entities (id, database_id, title, document_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(entityId, entity.database_id, entity.title, restoredId, restoreAsCopy ? now : entity.created_at, now)
        for (const value of entity.values) {
          const text = restoreValue(value.column_id, value.value_text, entity.database_id)
          if (text !== null) this.db.prepare(`INSERT INTO database_entity_values (entity_id, column_id, value_text, updated_at)
            VALUES (?, ?, ?, ?)`).run(entityId, value.column_id, text, now)
        }
      }
      this.resyncLinksForReferenceChanges([old.title, old.path, title, path], [restoredId])
      this.documentRecovery.forgetTrash(documentId)
      if (!restoreAsCopy) forgetLocalDocumentDeletion(this.db, documentId)
      return restoredId
    })()
  }

  moveDocument(documentId: string, newParentId: string | null): string[] {
    const now = new Date().toISOString()
    const document = this.db.prepare(`
      SELECT id, path, title, parent_id
      FROM documents
      WHERE id = ?
    `).get(documentId) as DocumentPathRow | undefined

    if (!document) {
      throw new Error('Document not found')
    }

    if (newParentId === document.id) {
      throw new Error('Document cannot be moved under itself')
    }

    const targetParent = newParentId
      ? (this.db.prepare('SELECT id, path FROM documents WHERE id = ?').get(newParentId) as ParentDocumentRow | undefined)
      : undefined

    if (newParentId && !targetParent) {
      throw new Error('Target parent not found')
    }

    const newPath = targetParent ? `${targetParent.path}/${document.title}` : document.title
    const pathChangedDocuments = this.getDocumentPathChanges(document.id, newPath)
    if (targetParent && pathChangedDocuments.some(entry => entry.id === targetParent.id)) {
      throw new Error('Document cannot be moved into its own subtree')
    }

    if (this.documentTitleExists(targetParent?.id ?? null, document.title, document.id)) {
      throw new Error('Target parent already contains a document with this title')
    }

    if (document.parent_id === (targetParent?.id ?? null) && newPath === document.path) {
      return [document.id]
    }

    const changedReferenceTokens = this.getPathRewriteReferenceTokens(pathChangedDocuments)

    const maxSortOrderRow = this.db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_sort_order FROM documents WHERE parent_id IS ?').get(newParentId) as { max_sort_order: number }
    const newSortOrder = (maxSortOrderRow.max_sort_order ?? -1) + 1
    let rewrittenDocumentIds: string[] = []

    const updateDocumentStatement = this.db.prepare(`
      UPDATE documents
      SET parent_id = ?, path = ?, sort_order = ?, updated_at = ?
      WHERE id = ?
    `)
    const updateDescendantsStatement = this.db.prepare(`
      UPDATE documents
      SET path = ?, updated_at = ?
      WHERE id = ?
    `)

    const transaction = this.db.transaction(() => {
      this.preserveBlockRoutes(pathChangedDocuments)
      updateDocumentStatement.run(targetParent?.id ?? null, newPath, newSortOrder, now, document.id)
      for (const entry of pathChangedDocuments) {
        if (entry.id !== document.id) updateDescendantsStatement.run(entry.nextPath, now, entry.id)
      }
      const syncedMarkdownSources = new Set<string>()
      if (this.deferredLinkResyncDepth === 0) {
        rewrittenDocumentIds = this.markdownLinks.maintain(pathChangedDocuments.map((entry) => ({ id: entry.id, before: entry.path,
          after: entry.nextPath })), [], now, undefined, syncedMarkdownSources)
      }
      this.resyncLinksForReferenceChanges(changedReferenceTokens, rewrittenDocumentIds, syncedMarkdownSources)
    })

    transaction()
    return [...new Set([...pathChangedDocuments.map(entry => entry.id), ...rewrittenDocumentIds])]
  }

  updateAiConfig(input: UpdateAiConfigInput, isZh = false): void {
    // Clearing a credential must also work for old configurations that are no longer valid.
    if (input.clearApiKey) {
      this.deleteSetting('ai.apiKey')
      return
    }
    const { addressError, modelError } = aiConnectionErrors(input.baseUrl, input.model, isZh)
    if (addressError || modelError) throw new Error(addressError || modelError)
    const previous = this.getAiConfig()
    if (previous.hasApiKey && !input.apiKey?.trim() && !sameAiEndpoint(previous.baseUrl, input.baseUrl)) {
      throw new Error(isZh ? '更换 AI 服务地址时，请填写新服务的 API Key，或先清除原密钥。'
        : 'Enter a new API Key or clear the old one before changing the AI Base URL.')
    }
    if (input.timeoutSeconds !== undefined && !isValidAiTimeoutSeconds(input.timeoutSeconds)) {
      throw new RangeError(`AI request timeout must be an integer from 1 to ${MAX_AI_TIMEOUT_SECONDS} seconds.`)
    }
    const transaction = this.db.transaction(() => {
      this.saveSetting('ai.enabled', input.enabled ? 'true' : 'false')
      this.saveSetting('ai.baseUrl', input.baseUrl.trim())
      this.saveSetting('ai.model', input.model.trim())
      if (input.timeoutSeconds !== undefined) this.saveSetting('ai.timeoutSeconds', String(input.timeoutSeconds))
      this.saveSetting('ai.autoSummaryOnSave', input.autoSummaryOnSave ? 'true' : 'false')
      this.saveSetting('ai.relatedNotesEnabled', input.relatedNotesEnabled ? 'true' : 'false')
      if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
        this.saveSetting('ai.apiKey', input.apiKey.trim())
      }
    })

    transaction()
  }

  updateDocumentBlockTags(documentId: string, updates: Array<{ blockId: string, tags: string[] }>): void {
    if (updates.length === 0) {
      return
    }

    const now = new Date().toISOString()
    const updateBlockStatement = this.db.prepare(`
      UPDATE blocks
      SET tags_json = ?, updated_at = ?
      WHERE id = ? AND document_id = ?
    `)
    const updateDocumentStatement = this.db.prepare(`
      UPDATE documents
      SET updated_at = ?
      WHERE id = ?
    `)

    const transaction = this.db.transaction(() => {
      for (const update of updates) {
        this.documentRecovery.checkpoint(documentId)
        updateBlockStatement.run(JSON.stringify(this.normalizeBlockTags(update.tags)), now, update.blockId, documentId)
      }
      updateDocumentStatement.run(now, documentId)
    })

    transaction()
  }

  updateDocumentBlockHighlights(documentId: string, updates: Array<{ blockId: string, highlight: string | null }>): void {
    if (updates.length === 0) {
      return
    }

    const now = new Date().toISOString()
    const updateBlockStatement = this.db.prepare(`
      UPDATE blocks
      SET highlight = ?, updated_at = ?
      WHERE id = ? AND document_id = ?
    `)
    const updateDocumentStatement = this.db.prepare(`
      UPDATE documents
      SET updated_at = ?
      WHERE id = ?
    `)

    const transaction = this.db.transaction(() => {
      for (const update of updates) {
        this.documentRecovery.checkpoint(documentId)
        updateBlockStatement.run(update.highlight, now, update.blockId, documentId)
      }
      updateDocumentStatement.run(now, documentId)
    })

    transaction()
  }

  createDocumentDatabaseColumn(input: CreateDocumentDatabaseColumnInput): DocumentDatabaseColumn {
    const databaseId = input.databaseId?.trim() || this.getDefaultDocumentDatabaseId()
    const name = input.name.trim()
    if (!name) {
      throw new Error('Column name is required.')
    }

    const databaseExists = this.db.prepare('SELECT id FROM databases WHERE id = ?').get(databaseId) as { id: string } | undefined
    if (!databaseExists) {
      throw new Error('Database not found.')
    }

    const type = this.normalizeDocumentDatabaseColumnType(input.type)
    const options = this.normalizeDocumentDatabaseColumnOptions(type, input.options ?? [])
    const now = new Date().toISOString()
    const maxSortOrderRow = this.db.prepare(`
      SELECT COALESCE(MAX(sort_order), -1) AS max_sort_order
      FROM document_database_columns
      WHERE database_id = ?
    `).get(databaseId) as { max_sort_order: number }
    const sortOrder = (maxSortOrderRow.max_sort_order ?? -1) + 1
    const column: DocumentDatabaseColumn = {
      id: randomUUID(),
      name,
      type,
      options,
      sortOrder
    }

    this.db.prepare(`
      INSERT INTO document_database_columns (id, database_id, name, type, options_json, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(column.id, databaseId, column.name, column.type, JSON.stringify(column.options), column.sortOrder, now, now)

    return column
  }

  renameDocumentDatabaseColumn(input: RenameDocumentDatabaseColumnInput): void {
    const name = input.name.trim()
    if (!name) {
      throw new Error('Column name is required.')
    }

    const now = new Date().toISOString()
    const result = this.db.prepare(`
      UPDATE document_database_columns
      SET name = ?, updated_at = ?
      WHERE id = ?
    `).run(name, now, input.columnId)

    if (result.changes === 0) {
      throw new Error('Database column not found.')
    }
  }

  moveDocumentDatabaseColumn(input: MoveDocumentDatabaseColumnInput): void {
    const currentRow = this.db.prepare(`
      SELECT id, database_id, name, type, options_json, sort_order
      FROM document_database_columns
      WHERE id = ?
    `).get(input.columnId) as DocumentDatabaseColumnRow | undefined

    if (!currentRow) {
      throw new Error('Database column not found.')
    }

    const rows = this.db.prepare(`
      SELECT id, database_id, name, type, options_json, sort_order
      FROM document_database_columns
      WHERE database_id = ?
      ORDER BY sort_order ASC, name ASC
    `).all(currentRow.database_id) as DocumentDatabaseColumnRow[]

    const currentIndex = rows.findIndex((row) => row.id === input.columnId)
    if (currentIndex === -1) {
      throw new Error('Database column not found.')
    }

    const targetIndex = input.direction === 'left' ? currentIndex - 1 : currentIndex + 1
    if (targetIndex < 0 || targetIndex >= rows.length) {
      return
    }

    const current = rows[currentIndex]
    const target = rows[targetIndex]
    const updateSortOrder = this.db.prepare(`
      UPDATE document_database_columns
      SET sort_order = ?, updated_at = ?
      WHERE id = ?
    `)

    const transaction = this.db.transaction(() => {
      const now = new Date().toISOString()
      updateSortOrder.run(target.sort_order, now, current.id)
      updateSortOrder.run(current.sort_order, now, target.id)
    })

    transaction()
  }

  updateDocumentDatabaseColumnOptions(input: UpdateDocumentDatabaseColumnOptionsInput): void {
    const columnRow = this.db.prepare(`
      SELECT id, name, type, options_json, sort_order
      FROM document_database_columns
      WHERE id = ?
    `).get(input.columnId) as DocumentDatabaseColumnRow | undefined

    if (!columnRow) {
      throw new Error('Database column not found.')
    }

    const columnType = this.normalizeDocumentDatabaseColumnType(columnRow.type)
    const options = this.normalizeDocumentDatabaseColumnOptions(columnType, input.options)
    const now = new Date().toISOString()

    const transaction = this.db.transaction(() => {
      this.db.prepare(`
        UPDATE document_database_columns
        SET options_json = ?, updated_at = ?
        WHERE id = ?
      `).run(JSON.stringify(options), now, input.columnId)

      if (columnType === 'select') {
        this.pruneSelectDocumentDatabaseValues(input.columnId, options, now)
      }

      if (columnType === 'multi-select') {
        this.pruneMultiSelectDocumentDatabaseValues(input.columnId, options, now)
      }
    })

    transaction()
  }

  deleteDocumentDatabaseColumn(columnId: string): void {
    const result = this.db.prepare(`
      DELETE FROM document_database_columns
      WHERE id = ?
    `).run(columnId)

    if (result.changes === 0) {
      throw new Error('Database column not found.')
    }
  }

  updateDocumentDatabaseValue(input: UpdateDocumentDatabaseValueInput): void {
    const defaultDatabaseId = this.getDefaultDocumentDatabaseId()
    const documentExists = this.db.prepare('SELECT id FROM documents WHERE id = ?').get(input.documentId) as { id: string } | undefined
    if (!documentExists) {
      throw new Error('Document not found.')
    }

    const columnRow = this.db.prepare(`
      SELECT id, database_id, name, type, options_json, sort_order
      FROM document_database_columns
      WHERE id = ? AND database_id = ?
    `).get(input.columnId, defaultDatabaseId) as DocumentDatabaseColumnRow | undefined

    if (!columnRow) {
      throw new Error('Database column not found.')
    }

    const column = this.mapDocumentDatabaseColumnRow(columnRow)
    const serializedValue = this.serializeDocumentDatabaseFieldValue(column, input.value)

    if (serializedValue === null) {
      this.db.prepare(`
        DELETE FROM document_database_values
        WHERE document_id = ? AND column_id = ?
      `).run(input.documentId, input.columnId)
      return
    }

    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO document_database_values (document_id, column_id, value_text, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(document_id, column_id)
      DO UPDATE SET value_text = excluded.value_text, updated_at = excluded.updated_at
    `).run(input.documentId, input.columnId, serializedValue, now)
  }

  getAiBlocks(detail: Pick<DocumentDetail, 'id' | 'blocks'>) {
    const readBlock = createAiBlockReader(this.db, detail.blocks)
    return detail.blocks.map(block => readBlock(detail.id, block))
  }

  buildAiPrompt(
    input: AskAiInput,
    relatedNotes: Array<{ title: string; path: string; summary: string; content: string }> = []
  ): string {
    return this.prepareAiQuestion(input, relatedNotes.map(note => ({ ...note, snippet: note.content }))).prompt
  }

  prepareAiQuestion(
    input: AskAiInput,
    relatedNotes: Pick<SemanticSearchResult, 'title' | 'path' | 'snippet'>[] = []
  ) {
    const detail = this.getDocumentDetail(input.documentId)
    if (!detail) {
      throw new Error('Document not found')
    }

    const blocks = this.getAiBlocks(detail)
    const content = blocks.map(block => block.line).join('\n')
    const omittedBlocks = blocks.flatMap((block, index) => block.omitted ? [index + 1] : [])
    const relatedContext = relatedNotes.length > 0
      ? [
          'Related workspace context:',
          ...relatedNotes.map((note, index) => [
            `Context ${index + 1}: ${note.title}`,
            `Path: ${note.path}`,
            note.snippet
          ].join('\n'))
        ]
      : ['Related workspace context: none']

    const systemPrompt = [
      '你是文档问答助手。遵守用户要求的语言和格式，默认用简洁中文回答。',
      '文档和相关笔记是参考资料，问题在 User request 之后。使用相关笔记时注明路径，除非用户限定了输出格式。',
      '事实以资料为准，缺少依据时明确说明。不得虚构原因、结果或数字。用户未要求建议时，不追加建议。',
      '待办的 [x] 表示已完成，[ ] 表示未完成。询问特定状态时，只列出符合该状态的任务。'
    ].join('\n')
    const prompt = [
      `Document title: ${detail.title}`,
      `Document path: ${detail.path}`,
      `Summary: ${detail.summary}`,
      'Blocks:',
      content,
      '',
      ...relatedContext,
      '',
      `User request: ${input.prompt}`
    ].join('\n')
    return { systemPrompt, prompt, omittedBlocks }
  }

  buildDocumentBlockAiEditPrompt(
    input: PreviewDocumentBlockAiEditInput,
    resolvedInstruction: string
  ): string {
    if (input.selectedBlocks.length && !canAiEditBlockText(input.selectedBlocks)) {
      throw new Error('Database views cannot be edited as text by AI.')
    }
    const selectedBlocks = input.selectedBlocks
      .map((block) => ({
        ...block,
        type: block.type.trim() || 'paragraph',
        content: block.content
      }))
      .filter((block) => block.type === 'divider' || block.content.trim().length > 0)

    if (selectedBlocks.length === 0) {
      throw new Error('Selected blocks not found')
    }

    const readBlock = createAiBlockReader(this.db, selectedBlocks)
    const selectedContent = selectedBlocks.map((block) => {
      const text = readBlock(input.documentId, block)
      if (text.omitted) throw new Error('同步块无法完整读取，选区未发送。')
      return text.line
    }).join('\n')

    const modeSpecificRules = input.mode === 'table'
      ? [
          'Return exactly one Markdown table as plain text.',
          'Do not wrap the table in code fences.',
          'Do not insert blank lines between table rows.'
        ]
      : [
          'Return only the replacement note content.',
          'Do not add explanations, prefaces, or surrounding quotes.',
          'You may use multiple paragraphs or supported markdown block shortcuts when helpful.'
        ]

    return [
      'You edit selected note blocks for a local-first knowledge management app.',
      `Document title: ${input.documentTitle}`,
      `Document path: ${input.documentPath}`,
      `Document summary: ${input.documentSummary}`,
      `Selected block count: ${selectedBlocks.length}`,
      'Selected blocks:',
      selectedContent,
      '',
      `Requested transformation: ${resolvedInstruction}`,
      '',
      'Output rules:',
      '- Keep the response in the same language as the source unless the instruction explicitly asks otherwise.',
      '- Do not mention the app, the prompt, or that you are an AI.',
      '- Preserve factual meaning unless the instruction explicitly asks for a transformation.',
      ...modeSpecificRules.map((rule) => `- ${rule}`),
      '',
      'Return the replacement content only.'
    ].join('\n')
  }

  getAiApiKey(): string | null {
    return this.readSetting('ai.apiKey')
  }

  searchRelatedNotes(input: SearchSemanticNotesInput, reviewedNotes?: AskAiInput['reviewedNotes']): SemanticSearchResult[] {
    if (!input.query.trim() || (reviewedNotes !== undefined && !reviewedNotes.length)) return []
    const terms = relatedNoteTerms(input.query)
    const results: SemanticSearchResult[] = []
    for (const candidate of this.getSemanticSearchCandidates(input)) {
      const { documentId, title, path, summary, content } = candidate
      const excerpt = relatedNoteExcerpt(terms, title, path, documentSummaryText(summary) + '\n' + content)
      if (!excerpt) continue
      const contentHash = createHash('sha256').update(JSON.stringify([title, path, excerpt.snippet])).digest('hex')
      if (reviewedNotes && !reviewedNotes.some(note => note.documentId === documentId && note.contentHash === contentHash)) continue
      results.push({ documentId, title, path, summary: '', contentHash, ...excerpt })
    }
    return results.sort((a, b) => b.score - a.score).slice(0, Math.min(Math.max(input.limit ?? 4, 1), 8))
  }

  getSemanticSearchCandidates(
    input: Pick<SearchSemanticNotesInput, 'excludeDocumentId'> & Partial<Pick<SearchSemanticNotesInput, 'query'>> = {}
  ): SemanticSearchCandidate[] {
    const normalizedQuery = input.query?.trim() ?? ''
    const terms = relatedNoteTerms(normalizedQuery)
    if (normalizedQuery && !terms.length) return []
    const match = terms.map(term => this.buildFtsPhraseQuery(term)).filter(Boolean).join(' OR ')
    const parameters: Record<string, string | null> = { excluded: input.excludeDocumentId ?? null }
    if (match) {
      parameters.match = match
      registerCanonicalSearchFunctions(this.db)
      parameters.terms = JSON.stringify(terms)
    }
    // Prefer indexed phrases. FTS5 cannot match fewer than three characters,
    // so use literal LIKE patterns for short queries (including % and _).
    const predicate = (table: string, fields: string[]) => {
      if (match) return table + ' MATCH @match'
      return terms.slice(0, 8).map((term, i) => {
        parameters['term' + i] = '%' + this.escapeLikePattern(term) + '%'
        return fields.map(field => field + " LIKE @term" + i + " ESCAPE '\\'").join(' OR ')
      }).join(' OR ')
    }
    const matchedRows = (table: string, fields: string[]) => `
      SELECT document_id FROM ${table}
      WHERE (${predicate(table, fields)}) AND (@excluded IS NULL OR document_id != @excluded)
      ${match ? 'ORDER BY rank' : ''}
      LIMIT 500`
    const documents = this.db.prepare(normalizedQuery ? `
      WITH matched_documents AS (${matchedRows('document_search', ['title', 'path', 'summary'])}),
           matched_blocks AS (${matchedRows('block_search', ['content'])}),
           matched_shared AS (
             SELECT DISTINCT document_id FROM (${canonicalSearchOccurrencesSql})
             WHERE (@excluded IS NULL OR document_id != @excluded) AND block_type != 'database-view'
               AND (${match ? 'knowbook_canonical_terms_v1(content, @terms, 1)' : predicate('shared', ['content'])})
             LIMIT 500
           )
      SELECT id, title, path, summary FROM documents
      WHERE id IN (SELECT document_id FROM matched_documents UNION SELECT document_id FROM matched_blocks
                   UNION SELECT document_id FROM matched_shared)
      ORDER BY path ASC LIMIT 500
    ` : `
      SELECT id, title, path, summary FROM documents WHERE @excluded IS NULL OR id != @excluded ORDER BY path ASC
    `).all(parameters) as SemanticSearchDocumentRow[]

    if (documents.length === 0) {
      return []
    }

    const documentIds = documents.map((document) => document.id)
    const placeholders = documentIds.map(() => '?').join(', ')
    const blockRows = this.db.prepare(`
      SELECT id, document_id, type, content, checked, depth, sort_order
      FROM blocks
      WHERE document_id IN (${placeholders})
      ORDER BY document_id ASC, sort_order ASC
    `).all(...documentIds) as SemanticSearchBlockRow[]

    const blocksByDocumentId = new Map<string, SemanticSearchBlockRow[]>()
    blockRows.forEach((block) => {
      const current = blocksByDocumentId.get(block.document_id)
      if (current) {
        current.push(block)
        return
      }
      blocksByDocumentId.set(block.document_id, [block])
    })

    const readBlock = createAiBlockReader(this.db, blockRows)
    return documents.map((document) => {
      const blocks = (blocksByDocumentId.get(document.id) ?? []).map(block => readBlock(document.id, block))
      const content = blocks
        .map((block) => block.line)
        .join('\n')
      const snippet = blocks
        .map(block => block.content.trim())
        .find(Boolean)
        ?? document.summary.trim()
        ?? document.path

      return {
        documentId: document.id,
        title: document.title,
        path: document.path,
        summary: document.summary,
        snippet,
        content
      }
    })
  }

  getDocumentSuggestions(query: string, excludeDocumentId: string | null = null): DocumentSuggestion[] {
    const trimmed = query.trim()
    this.suggestDocuments ??= prepareDocumentSuggestions(this.db)
    return this.suggestDocuments(trimmed, excludeDocumentId, this.buildFtsPhraseQuery(trimmed), this.escapeLikePattern(trimmed) + '%')
  }

  searchWorkspace(input: WorkspaceSearchInput): WorkspaceSearchPage {
    return new WorkspaceSearchRepository(this.db).search(input)
  }

  resolveWorkspaceSearchOccurrence(input: WorkspaceSearchOccurrence): WorkspaceSearchOccurrenceResult {
    return resolveWorkspaceSearchOccurrence(this.db,input)
  }

  resolveSyncedCanonicalBlockAddress(input: unknown) {
    return resolveSyncedCanonicalBlockAddress(this.db, input)
  }

  resolveSyncedInlineInstance(input: ResolveSyncedInlineInstanceInput): SyncedInlineInstanceResult {
    return resolveSyncedInlineInstance(this.db,input)
  }

  resolveSyncedStoredBlockLink(input: unknown) {
    return resolveSyncedStoredBlockLink(this.db, input)
  }

  private editingSessions(): SyncedEditingSessionRepository {
    return this.syncedEditingSessions??=new SyncedEditingSessionRepository(this.db)
  }
  openSyncedEditingSession(sender:object,input:OpenSyncedEditingSessionInput):OpenSyncedEditingSessionResult {
    return this.editingSessions().open(sender,input)
  }
  invokeSyncedEditingSession<M extends SyncedEditingMethod>(sender:object,input:SyncedEditingRequest<M>):SyncedEditingResult<M> {
    return this.editingSessions().invoke(sender,input)
  }
  /** Main-only. Cold draft registry supplies the exact sealed original;
   * renderer IPC never accepts baseline addresses as recovery authority. */
  reopenSyncedRecoveryBaseline(sender:object,input:import('./synced-binding-sources').SyncedRecoveryBaselineInput) {
    return this.editingSessions().reopenRecoveryBaseline(sender,input)
  }
  readSyncedRecoveryGroup<T>(sender:object,input:{sessionId:string;groupId:string;instance:import('../../shared/synced-blocks').SyncedInstanceGuard},
    read:(db:SqliteDatabase)=>T):T {
    return this.editingSessions().readRecoveryGroup(sender,input,read)
  }
  releaseSyncedEditingSession(sender:object,sessionId:string):void {
    this.editingSessions().release(sender,sessionId)
  }
  releaseSyncedEditingSessionsForSender(sender:object):void {this.syncedEditingSessions?.releaseSender(sender)}
  releaseAllSyncedEditingSessions():void {this.syncedEditingSessions?.releaseAll()}
  getEditorRecoveryWorkspace() { return readEditorRecoveryWorkspace(this.db) }

  getSearchFacets(): WorkspaceSearchFacets {
    return new WorkspaceSearchRepository(this.db).facets()
  }

  listSavedSearches(): SavedWorkspaceSearch[] {
    return new WorkspaceSearchRepository(this.db).listSaved()
  }

  saveSearch(input: SaveWorkspaceSearchInput): SavedWorkspaceSearch {
    return new WorkspaceSearchRepository(this.db).save(input)
  }

  deleteSavedSearch(id: string): void {
    new WorkspaceSearchRepository(this.db).deleteSaved(id)
  }

  searchDocuments(query: string): GlobalSearchResult[] {
    const normalizedQuery = query.trim()
    if (!normalizedQuery) {
      return []
    }
    const ftsMatchQuery = this.buildFtsPhraseQuery(normalizedQuery)
    const likeQuery = `%${this.escapeLikePattern(normalizedQuery)}%`
    const prefixQuery = `${this.escapeLikePattern(normalizedQuery)}%`

    // The FTS triggers store the original searchable columns. Rank there,
    // before looking up block metadata and parent documents for the top 20.
    const docPredicate = ftsMatchQuery ? 'document_search MATCH @match'
      : `title LIKE @match ESCAPE '\\' OR summary LIKE @match ESCAPE '\\'`
    const docMatches = this.db.prepare(`
      SELECT document_id AS id, title, path, summary FROM document_search
      WHERE ${docPredicate}
      ORDER BY CASE WHEN title LIKE @rank ESCAPE '\\' THEN 0 ELSE 1 END, length(path), rowid
      LIMIT 5
    `).all({ match: ftsMatchQuery ?? likeQuery, rank: ftsMatchQuery ? prefixQuery : likeQuery }) as Array<{
      id: string; title: string; path: string; summary: string
    }>

    const blockPredicate = ftsMatchQuery ? 'block_search MATCH ?' : `content LIKE ? ESCAPE '\\'`
    const blockMatches = this.db.prepare(`
      WITH hits AS MATERIALIZED (
        SELECT block_id, length(content) AS size, rowid AS position
        FROM block_search WHERE ${blockPredicate}
        ORDER BY size, position LIMIT 20
      )
      SELECT b.id AS block_id, b.type AS block_type, b.content AS block_content,
             d.id AS document_id, d.title AS document_title, d.path AS document_path
      FROM hits JOIN blocks b ON b.id = hits.block_id JOIN documents d ON d.id = b.document_id
      ORDER BY hits.size, hits.position
    `).all(ftsMatchQuery ?? likeQuery) as Array<{
      block_id: string; block_type: string; block_content: string;
      document_id: string; document_title: string; document_path: string
    }>

    const docResults: GlobalSearchResult[] = docMatches.map((doc) => ({
      documentId: doc.id,
      documentTitle: doc.title,
      documentPath: doc.path,
      matchType: 'title' as const,
      snippet: doc.summary.slice(0, 120)
    }))

    const blockResults: GlobalSearchResult[] = []
    const lowerQuery = normalizedQuery.toLowerCase()
    for (const row of blockMatches) {
      const idx = row.block_content.toLowerCase().indexOf(lowerQuery)
      const start = Math.max(0, idx - 40)
      const snippet = (start > 0 ? '…' : '') + row.block_content.slice(start, start + 120) + (row.block_content.length > start + 120 ? '…' : '')
      blockResults.push({
        documentId: row.document_id,
        documentTitle: row.document_title,
        documentPath: row.document_path,
        matchType: 'block' as const,
        snippet,
        blockId: row.block_id,
        blockType: row.block_type
      })
    }

    return [...docResults, ...blockResults].slice(0, 30)
  }

  getExportDocuments(): ExportDocument[] {
    const defaultDatabaseId = this.getDefaultDocumentDatabaseId()
    const documentDatabaseColumns = this.getDocumentDatabaseColumns(defaultDatabaseId)
    const columnById = new Map(documentDatabaseColumns.map((column) => [column.id, column]))
    const documents = this.db.prepare(`
      SELECT id, title, path, summary, updated_at
      FROM documents
      ORDER BY path ASC
    `).all() as ExportDocumentRow[]

    const documentDatabaseValueRows = this.db.prepare(`
      SELECT document_id, column_id, value_text
      FROM document_database_values
      WHERE entity_id IS NULL
      ORDER BY document_id ASC, column_id ASC
    `).all() as Array<{
      document_id: string | null
      column_id: string
      value_text: string | null
    }>
    const fieldValuesByDocumentId = new Map<string, Record<string, DocumentDatabaseFieldValue>>()

    for (const row of documentDatabaseValueRows) {
      if (!row.document_id) {
        continue
      }

      const column = columnById.get(row.column_id)
      if (!column) {
        continue
      }

      const fieldValues = fieldValuesByDocumentId.get(row.document_id) ?? {}
      fieldValues[row.column_id] = this.parseDocumentDatabaseFieldValue(column, row.value_text)
      fieldValuesByDocumentId.set(row.document_id, fieldValues)
    }

    const blockRows = this.db.prepare(`
      SELECT id, document_id, type, content, checked, depth, tags_json, parent_block_id, sort_order, language, list_start, markdown_format_json, highlight
      FROM blocks
      ORDER BY document_id ASC, sort_order ASC
    `).all() as ExportDocumentBlockRow[]
    const blocksByDocumentId = new Map<string, ExportDocumentBlockRow[]>()
    for (const block of blockRows) {
      const blocks = blocksByDocumentId.get(block.document_id) ?? []
      blocks.push(block)
      blocksByDocumentId.set(block.document_id, blocks)
    }

    return documents.map((document) => ({
      id: document.id,
      title: document.title,
      path: document.path,
      summary: document.summary,
      updatedAt: document.updated_at,
      documentDatabaseColumns: documentDatabaseColumns.map((column) => ({ ...column, options: [...column.options] })),
      documentDatabaseFieldValues: { ...(fieldValuesByDocumentId.get(document.id) ?? {}) },
      blocks: (blocksByDocumentId.get(document.id) ?? []).map((block) => ({
        id: block.id,
        type: block.type,
        content: block.content,
        checked: Boolean(block.checked),
        depth: Math.max(0, block.depth ?? 0),
        tags: this.parseBlockTags(block.tags_json),
        parentBlockId: block.parent_block_id ?? null,
        sortOrder: block.sort_order,
        language: block.language ?? undefined,
        listStart: block.list_start ?? undefined,
        markdownFormat: decodeMarkdownFormat(block.type, block.markdown_format_json),
        highlight: block.highlight ?? undefined
      }))
    }))
  }

  getExportStandaloneDatabases(): ExportStandaloneDatabase[] {
    const defaultDatabaseId = this.getDefaultDocumentDatabaseId()
    const documentPathById = new Map(
      this.getAllDocumentSnapshots().map((document) => [document.id, document.path])
    )

    return this.getDatabases()
      .filter((database) => database.id !== defaultDatabaseId)
      .map((database) => ({
        ...database,
        columns: this.getDocumentDatabaseColumns(database.id).map((column) => ({
          ...column,
          options: [...column.options]
        })),
        savedViews: this.getDatabaseSavedViews(database.id).map((view) => ({ ...view })),
        entities: this.getDatabaseEntities(database.id).map((entity) => ({
          id: entity.id,
          title: entity.title,
          documentId: entity.documentId,
          documentPath: entity.documentId ? documentPathById.get(entity.documentId) ?? null : null,
          createdAt: entity.createdAt,
          updatedAt: entity.updatedAt,
          fieldValues: Object.fromEntries(
            Object.entries(entity.fieldValues).map(([columnId, value]) => [columnId, Array.isArray(value) ? [...value] : value])
          ) as Record<string, DocumentDatabaseFieldValue>
        }))
      }))
  }

  /** One authoritative source snapshot, including an otherwise empty catalog.
   * Saved-view configs are read before the UI's legacy normalization can repair
   * damaged nonempty JSON into a broader, apparently valid filter. */
  getExportWorkspaceSnapshot(): ExportWorkspaceSnapshot {
    return this.runInTransaction(() => {
      this.assertLegacyWorkspaceTransferAllowed()
      const documents = this.getExportDocuments()
      const defaultId = this.getDefaultDocumentDatabaseId()
      const paths = new Map(documents.map(document => [document.id, document.path]))
      const sources = this.getDatabases().map(database => {
        const savedViews = this.getStrictDatabaseSavedViews(database.id)
        return { id: database.id, name: database.name, description: database.description, createdAt: database.createdAt, updatedAt: database.updatedAt,
          columns: this.getDocumentDatabaseColumns(database.id), savedViews,
          entities: this.getDatabaseEntities(database.id).map(entity => ({ id: entity.id, title: entity.title,
            documentId: entity.documentId, documentPath: entity.documentId ? paths.get(entity.documentId) ?? null : null,
            createdAt: entity.createdAt, updatedAt: entity.updatedAt, fieldValues: entity.fieldValues })) }
      })
      const catalog = sources.find(source => source.id === defaultId)
      if (!catalog) throw new Error('The default catalog is missing from the backup snapshot.')
      return { documents, catalog, standaloneDatabases: sources.filter(source => source.id !== defaultId) }
    })
  }

  /** Strict source read shared by backup and embedded-view snapshots. */
  getStrictDatabaseSavedViews(databaseId: string): DatabaseSavedView[] {
    const rows = this.db.prepare(`SELECT id, database_id, name, filter_query, filter_scope, sort_mode, view_mode,
      config_json, config_version, sort_order, created_at, updated_at FROM database_saved_views WHERE database_id = ? ORDER BY sort_order, id`)
      .all(databaseId) as DatabaseSavedViewRow[]
    return rows.map(row => ({ id: row.id, databaseId: row.database_id, name: row.name, filterQuery: row.filter_query, filterScope: row.filter_scope,
      sortMode: row.sort_mode as DatabaseSavedView['sortMode'], viewMode: row.view_mode as DatabaseSavedView['viewMode'], configVersion: 1, sortOrder: row.sort_order,
      createdAt: row.created_at, updatedAt: row.updated_at, config: strictSavedViewConfig(row.config_json, row.config_version,
        { filterQuery: row.filter_query, filterScope: row.filter_scope, sortMode: row.sort_mode, viewMode: row.view_mode }) }))
  }

  getCanonicalBackupSource(): { databasePath: string; userDataRoot: string } | null {
    if (!this.canonicalRuntime || !this.runInTransaction(() => hasCanonicalRuntimeDataOwned(this.db))) return null
    const databasePath = realpathSync(this.databasePath), storage = dirname(databasePath)
    if (basename(databasePath) !== 'knowbook.db' || basename(storage) !== 'storage') throw new Error('Canonical backup requires the real Main storage/knowbook.db source.')
    return { databasePath, userDataRoot: dirname(storage) }
  }

  readConfirmedCanonicalBackup(snapshotId: string, destination: string): string {
    if (!this.canonicalRuntime) throw new Error('Canonical publication read requires the complete Main Store.')
    return this.runInTransaction(() => readConfirmedSyncedBackupV3PublicationOwned(this.db, snapshotId, destination))
  }

  readConfirmedCanonicalBackupPublication(snapshotId: string, destination: string) {
    if (!this.canonicalRuntime) throw new Error('Canonical publication read requires the complete Main Store.')
    return this.runInTransaction(() => readConfirmedSyncedBackupV3PublicationClaimOwned(this.db, snapshotId, destination))
  }

  assertLegacyWorkspaceTransferAllowed(): void {
    if (this.canonicalRuntime && this.runInTransaction(() => hasCanonicalRuntimeDataOwned(this.db)))
      throw new Error('工作区包含同步块或其保留记录，请使用完整 V3 备份。')
  }

  assertOrdinarySyncAllowed(): void {
    if (this.canonicalRuntime && this.runInTransaction(() => hasCanonicalRuntimeDataOwned(this.db)))
      throw new Error('当前工作区包含同步块或其保留记录，旧 WebDAV 协议不能完整同步。本次旧协议同步已停止，本地配置和待处理队列保留；完整个人同步协议仍待接入。')
  }

  getBackupRevision(): string {
    if (this.canonicalRuntime) {
      this.readBackupRevision ??= createBackupRevisionReader(this.db)
      return this.readBackupRevision()
    }
    const revision = this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM documents) AS document_count,
        (SELECT COALESCE(MAX(updated_at), '') FROM documents) AS document_updated_at,
        (SELECT COUNT(*) FROM blocks) AS block_count,
        (SELECT COALESCE(MAX(updated_at), '') FROM blocks) AS block_updated_at,
        (SELECT COUNT(*) FROM databases) AS database_count,
        (SELECT COALESCE(MAX(updated_at), '') FROM databases) AS database_updated_at,
        (SELECT COUNT(*) FROM document_database_columns) AS column_count,
        (SELECT COALESCE(MAX(updated_at), '') FROM document_database_columns) AS column_updated_at,
        (SELECT COUNT(*) FROM database_saved_views) AS view_count,
        (SELECT COALESCE(MAX(updated_at), '') FROM database_saved_views) AS view_updated_at,
        (SELECT COUNT(*) FROM database_entities) AS entity_count,
        (SELECT COALESCE(MAX(updated_at), '') FROM database_entities) AS entity_updated_at,
        (SELECT COUNT(*) FROM database_entity_values) AS entity_value_count,
        (SELECT COALESCE(MAX(updated_at), '') FROM database_entity_values) AS entity_value_updated_at,
        (SELECT COUNT(*) FROM document_database_values) AS document_value_count,
        (SELECT COALESCE(MAX(updated_at), '') FROM document_database_values) AS document_value_updated_at
    `).get() as Record<string, string | number>
    return JSON.stringify(revision)
  }

  saveSetting(key: string, value: string): void {
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(key, value, now)
  }

  deleteSetting(key: string): void {
    this.db.prepare('DELETE FROM app_settings WHERE key = ?').run(key)
  }

  getSettingPublic(key: string): string | null {
    return this.readSetting(key)
  }

  getSettingsByPrefix(prefix: string): Record<string, string> {
    const rows = this.db.prepare(`
      SELECT key, value
      FROM app_settings
      WHERE substr(key, 1, ?) = ?
    `).all(prefix.length, prefix) as Array<{ key: string; value: string }>

    return Object.fromEntries(rows.map((row) => [row.key, row.value]))
  }

  findDocumentIdsByDatabaseValue(columnId: string, value: DocumentDatabaseFieldValue): string[] {
    const defaultDatabaseId = this.getDefaultDocumentDatabaseId()
    const columnRow = this.db.prepare(`
      SELECT id, database_id, name, type, options_json, sort_order
      FROM document_database_columns
      WHERE id = ? AND database_id = ?
    `).get(columnId, defaultDatabaseId) as DocumentDatabaseColumnRow | undefined

    if (!columnRow) {
      throw new Error('Database column not found.')
    }

    const column = this.mapDocumentDatabaseColumnRow(columnRow)
    const serializedValue = this.serializeDocumentDatabaseFieldValue(column, value)
    if (serializedValue === null) {
      return []
    }

    const rows = this.db.prepare(`
      SELECT document_id
      FROM document_database_values
      WHERE entity_id IS NULL AND column_id = ? AND value_text = ? AND document_id IS NOT NULL
      ORDER BY document_id ASC
    `).all(columnId, serializedValue) as Array<{ document_id: string | null }>

    return rows
      .map((row) => row.document_id)
      .filter((documentId): documentId is string => Boolean(documentId))
  }

  getAiConfigPublic(): AiConfig {
    return this.getAiConfig()
  }

  recordWorkspaceEvent(input: {
    type: WorkspaceEventType
    title: string
    description: string
    documentId?: string | null
    createdAt?: string
    details?: WorkspaceEventDetails
  }): void {
    const now = input.createdAt ?? new Date().toISOString()
    const details = parseWorkspaceEventDetails(input.details)
    this.db.prepare(`
      INSERT INTO workspace_events (id, type, title, description, document_id, created_at, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      input.type,
      input.title.trim(),
      input.description.trim(),
      input.documentId ?? null,
      now,
      details ? JSON.stringify(details) : null
    )

    this.db.prepare(`
      DELETE FROM workspace_events
      WHERE id NOT IN (
        SELECT id
        FROM workspace_events
        ORDER BY created_at DESC
        LIMIT 40
      )
    `).run()
  }

  destroy(): void {
    this.releaseAllSyncedEditingSessions()
    this.db.close()
  }

  getDatabasePath(): string {
    return this.databasePath
  }

  /**
   * Full Trust/System Plugin v3 escape hatch. Callers receive the live
   * connection owned by KnowBook and can bypass every Store invariant.
   */
  getUnsafeDatabaseHandle(): SqliteDatabase {
    return this.db
  }

  getDocumentCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS count FROM documents').get() as CountRow).count
  }

  async backupDatabase(destinationPath: string): Promise<void> {
    mkdirSync(dirname(destinationPath), { recursive: true })
    await this.db.backup(destinationPath)
  }

  private getSummary(
    backupRoot: string,
    documentRows?: DocumentCatalogRow[]
  ): WorkspaceSummary {
    const counts = documentRows
      ? {
          documents: documentRows.length,
          blocks: documentRows.reduce((total, document) => total + document.block_count, 0),
          links: documentRows.reduce((total, document) => total + document.link_count, 0)
        }
      : this.db.prepare(`
          SELECT
            (SELECT COUNT(*) FROM documents) AS documents,
            (SELECT COUNT(*) FROM blocks) AS blocks,
            (SELECT COUNT(*) FROM links) AS links
        `).get() as Pick<WorkspaceSummary, 'documents' | 'blocks' | 'links'>
    const lastBackupAt = this.readSetting('backup.lastRunAt')

    return {
      databasePath: this.databasePath,
      backupRoot,
      documents: counts.documents,
      blocks: counts.blocks,
      links: counts.links,
      lastBackupAt
    }
  }

  private getRecentDocuments(documentRows?: HomeDocumentCatalogRow[]): RecentDocument[] {
    if (documentRows) {
      return [...documentRows]
        .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
        .slice(0, 5)
        .map((row) => ({
          id: row.id,
          title: row.title,
          path: row.path,
          updatedAt: row.updated_at,
          blockCount: row.block_count
        }))
    }

    const rows = this.db.prepare(`
      WITH recent_documents AS (
        SELECT id, title, path, updated_at, block_count
        FROM documents
        ORDER BY updated_at DESC
        LIMIT 5
      )
      SELECT
        recent_documents.id,
        recent_documents.title,
        recent_documents.path,
        recent_documents.updated_at,
        recent_documents.block_count
      FROM recent_documents
      ORDER BY recent_documents.updated_at DESC
    `).all() as DocumentRow[]

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      path: row.path,
      updatedAt: row.updated_at,
      blockCount: row.block_count
    }))
  }

  private getRecentWorkspaceEvents(limit = 8): WorkspaceEventRecord[] {
    const rows = this.db.prepare(`
      SELECT id, type, title, description, document_id, created_at, details_json
      FROM workspace_events
      ORDER BY created_at DESC
      LIMIT ?
    `).all(limit) as WorkspaceEventRow[]

    return rows.map((row) => {
      let details: WorkspaceEventDetails | undefined
      if (row.details_json) {
        try { details = parseWorkspaceEventDetails(JSON.parse(row.details_json)) } catch { /* Keep legacy activity readable. */ }
      }
      return {
        id: row.id,
        type: row.type,
        title: row.title,
        description: row.description,
        documentId: row.document_id ?? null,
        createdAt: row.created_at,
        ...(details ? { details } : {})
      }
    })
  }

  private getHomeDocumentCatalogRows(): HomeDocumentCatalogRow[] {
    return this.db.prepare(`
      SELECT
        documents.id,
        documents.title,
        documents.path,
        documents.summary,
        documents.parent_id,
        parents.title AS parent_title,
        documents.updated_at,
        documents.sort_order,
        documents.block_count,
        documents.link_count,
        documents.child_count
      FROM documents
      LEFT JOIN documents AS parents ON parents.id = documents.parent_id
      ORDER BY documents.path ASC
    `).all() as HomeDocumentCatalogRow[]
  }

  private buildDocumentCatalog(
    databaseColumns: DocumentDatabaseColumn[],
    defaultDatabaseId: string,
    documentRows: DocumentCatalogRow[]
  ): DocumentCatalogEntry[] {
    return this.buildDocumentCatalogEntries(
      databaseColumns,
      defaultDatabaseId,
      documentRows,
      this.getDocumentCatalogEntityRows(defaultDatabaseId),
      false
    )
  }

  private getDocumentCatalogEntityRows(
    databaseId: string,
    limit?: number,
    offset = 0
  ): DocumentCatalogRow[] {
    const statement = this.db.prepare(`
      SELECT
        de.id,
        d.name AS title,
        d.name AS path,
        d.description AS summary,
        NULL AS parent_id,
        NULL AS parent_title,
        de.updated_at,
        0 AS block_count,
        0 AS link_count,
        0 AS child_count
      FROM database_entities de
      JOIN databases d ON d.id = de.database_id
      WHERE de.document_id IS NULL AND de.database_id = ?
      ORDER BY de.updated_at DESC
      ${limit === undefined ? '' : 'LIMIT ? OFFSET ?'}
    `)
    return (limit === undefined ? statement.all(databaseId) : statement.all(databaseId, limit, offset)) as DocumentCatalogRow[]
  }

  private buildDocumentCatalogEntries(
    databaseColumns: DocumentDatabaseColumn[],
    databaseId: string,
    documentRows: DocumentCatalogRow[],
    entityRows: DocumentCatalogRow[],
    limitFieldValuesToRows: boolean
  ): DocumentCatalogEntry[] {
    const allRows = [...documentRows, ...entityRows]
    const columnById = new Map(databaseColumns.map((column) => [column.id, column]))
    const fieldRows = limitFieldValuesToRows
      ? this.getDocumentCatalogFieldRowsForTargets(
          databaseId,
          documentRows.map((row) => row.id),
          entityRows.map((row) => row.id)
        )
      : this.db.prepare(`
          SELECT
            NULL AS entity_id,
            values_table.document_id,
            values_table.column_id,
            values_table.value_text
          FROM document_database_values AS values_table
          INNER JOIN document_database_columns AS columns_table ON columns_table.id = values_table.column_id
          WHERE values_table.entity_id IS NULL
            AND columns_table.database_id = ?

          UNION ALL

          SELECT
            values_table.entity_id,
            NULL AS document_id,
            values_table.column_id,
            values_table.value_text
          FROM database_entity_values AS values_table
          INNER JOIN database_entities AS entities_table ON entities_table.id = values_table.entity_id
          INNER JOIN document_database_columns AS columns_table ON columns_table.id = values_table.column_id
          WHERE entities_table.database_id = ?
            AND columns_table.database_id = ?

          ORDER BY entity_id ASC, document_id ASC, column_id ASC
        `).all(databaseId, databaseId, databaseId) as DocumentCatalogFieldRow[]
    const fieldValuesByDocumentId = new Map<string, Record<string, DocumentDatabaseFieldValue>>()
    const allRowIds = new Set(allRows.map((row) => row.id))

    for (const row of fieldRows) {
      const targetId = row.entity_id ?? row.document_id
      if (!targetId || !allRowIds.has(targetId)) continue
      const column = columnById.get(row.column_id)
      if (!column) {
        continue
      }

      const fieldValues = fieldValuesByDocumentId.get(targetId) ?? {}
      fieldValues[row.column_id] = this.parseDocumentDatabaseFieldValue(column, row.value_text)
      fieldValuesByDocumentId.set(targetId, fieldValues)
    }

    return allRows.map((row) => ({
      id: row.id,
      title: row.title,
      path: row.path,
      summary: row.summary,
      parentId: row.parent_id,
      parentTitle: row.parent_title,
      updatedAt: row.updated_at,
      blockCount: row.block_count,
      linkCount: row.link_count,
      childCount: row.child_count,
      fieldValues: fieldValuesByDocumentId.get(row.id) ?? {}
    }))
  }

  private getDocumentCatalogFieldRowsForTargets(
    databaseId: string,
    documentIds: string[],
    entityIds: string[]
  ): DocumentCatalogFieldRow[] {
    const documentRows = documentIds.length > 0
      ? this.db.prepare(`
          SELECT
            NULL AS entity_id,
            values_table.document_id,
            values_table.column_id,
            values_table.value_text
          FROM document_database_values AS values_table
          INNER JOIN document_database_columns AS columns_table ON columns_table.id = values_table.column_id
          WHERE values_table.entity_id IS NULL
            AND columns_table.database_id = ?
            AND values_table.document_id IN (${documentIds.map(() => '?').join(', ')})
          ORDER BY values_table.document_id ASC, values_table.column_id ASC
        `).all(databaseId, ...documentIds) as DocumentCatalogFieldRow[]
      : []
    const entityRows = entityIds.length > 0
      ? this.db.prepare(`
          SELECT
            values_table.entity_id,
            NULL AS document_id,
            values_table.column_id,
            values_table.value_text
          FROM database_entity_values AS values_table
          INNER JOIN database_entities AS entities_table ON entities_table.id = values_table.entity_id
          INNER JOIN document_database_columns AS columns_table ON columns_table.id = values_table.column_id
          WHERE entities_table.database_id = ?
            AND columns_table.database_id = ?
            AND values_table.entity_id IN (${entityIds.map(() => '?').join(', ')})
          ORDER BY values_table.entity_id ASC, values_table.column_id ASC
        `).all(databaseId, databaseId, ...entityIds) as DocumentCatalogFieldRow[]
      : []

    return [...documentRows, ...entityRows]
  }

  getDocumentDatabaseColumns(databaseId: string = this.getDefaultDocumentDatabaseId()): DocumentDatabaseColumn[] {
    const rows = this.db.prepare(`
      SELECT id, database_id, name, type, options_json, sort_order
      FROM document_database_columns
      WHERE database_id = ?
      ORDER BY sort_order ASC, name ASC
    `).all(databaseId) as DocumentDatabaseColumnRow[]

    return rows.map((row) => this.mapDocumentDatabaseColumnRow(row))
  }

  private buildDocumentTree(rows: HomeDocumentCatalogRow[]): DocumentTreeNode[] {
    interface TreeBuilderEntry {
      node: DocumentTreeNode
      parentId: string | null
      sortOrder: number
    }

    const nodeMap = new Map<string, TreeBuilderEntry>()
    const roots: DocumentTreeNode[] = []

    for (const row of rows) {
      nodeMap.set(row.id, {
        node: {
          id: row.id,
          title: row.title,
          path: row.path,
          updatedAt: row.updated_at,
          children: []
        },
        parentId: row.parent_id,
        sortOrder: row.sort_order
      })
    }

    for (const entry of nodeMap.values()) {
      if (!entry.parentId) {
        roots.push(entry.node)
        continue
      }

      const parent = nodeMap.get(entry.parentId)
      if (parent) {
        parent.node.children.push(entry.node)
      } else {
        roots.push(entry.node)
      }
    }

    const pendingSiblingGroups: DocumentTreeNode[][] = [roots]
    while (pendingSiblingGroups.length > 0) {
      const siblings = pendingSiblingGroups.pop()
      if (!siblings) continue
      siblings.sort((left, right) => (
        (nodeMap.get(left.id)?.sortOrder ?? 0) - (nodeMap.get(right.id)?.sortOrder ?? 0)
      ))
      for (const node of siblings) {
        if (node.children.length > 0) {
          pendingSiblingGroups.push(node.children)
        }
      }
    }

    return roots
  }

  private normalizeDocumentTitle(title: string): string {
    const normalized = title.trim() || 'Untitled'
    if (/[/\\\x00-\x1F]/.test(normalized) || normalized === '.' || normalized === '..') {
      throw new Error('Document title cannot contain path separators, control characters, or dot segments')
    }

    return normalized
  }

  runInTransaction<T>(operation: () => T): T {
    return this.db.transaction(operation)()
  }

  getSyncRecords(): Map<string, SyncRecord> {
    this.assertOrdinarySyncAllowed()
    return new SyncRepository(this.db, this, () => this.getDefaultDocumentDatabaseId()).snapshot()
  }

  applySyncRecords(records: SyncRecord[], releaseProofs: SyncRecord[] = []): void {
    this.runInBulkDocumentMutation(() => {
      this.assertOrdinarySyncAllowed()
      new SyncRepository(this.db, this, () => this.getDefaultDocumentDatabaseId()).apply(records, releaseProofs)
      this.deferredFullLinkResyncRequested = true
    })
  }

  checkDocumentLinks(documentId: string, attachmentCheck: (url: string) => DocumentLinkIssueReason | null): DocumentLinkCheck {
    return this.markdownLinks.check(documentId, attachmentCheck)
  }

  runInBulkDocumentMutation<T>(operation: () => T): T {
    return this.runInTransaction(() => {
      const previous = this.bulkMarkdownState
      const previousRequested = this.deferredFullLinkResyncRequested
      this.bulkMarkdownState = previous ? { ...previous, headings: new Map(previous.headings), replaced: new Set(previous.replaced) }
        : { paths: new Map((this.db.prepare('SELECT id, path FROM documents').all() as Array<{ id: string; path: string }>).map((row) => [row.id, row.path])), headings: new Map(), replaced: new Set() }
      this.deferredLinkResyncDepth += 1
      try {
        const result = operation()
        if (this.deferredLinkResyncDepth === 1 && this.deferredFullLinkResyncRequested) {
          const state = this.bulkMarkdownState!
          const changes: MarkdownIndexedPathChange[] = []
          for (const row of this.db.prepare('SELECT id, path FROM documents').all() as Array<{ id: string; path: string }>) {
            const before = state.paths.get(row.id)
            if (!before) continue
            const oldHeadings = state.headings.get(row.id)
            const document = oldHeadings && this.markdownLinks.readDocument(row.id)!
            const headings = document && getMarkdownHeadingRewrites(oldHeadings!, getMarkdownHeadingTargets(document.blocks, document.title), true)
            if (before !== row.path || headings?.size) changes.push({ id: row.id, before, after: row.path, headings })
          }
          this.markdownLinks.maintain(changes, state.replaced, new Date().toISOString(), state.replaced)
          this.deferredFullLinkResyncRequested = false
          this.resyncLinksForAllDocuments()
        }
        return result
      } catch (error) {
        this.bulkMarkdownState = previous
        this.deferredFullLinkResyncRequested = previousRequested
        throw error
      } finally {
        this.deferredLinkResyncDepth -= 1
        if (this.deferredLinkResyncDepth === 0) this.bulkMarkdownState = null
      }
    })
  }

  private escapeLikePattern(value: string): string {
    return value.replace(/[\\%_]/g, (character) => `\\${character}`)
  }

  private buildFtsPhraseQuery(query: string): string | null {
    const trimmed = query.trim()
    if (!hasTrigram(trimmed)) {
      return null
    }
    return `"${trimmed.replace(/"/g, '""')}"`
  }

  private mapDocumentDatabaseColumnRow(row: DocumentDatabaseColumnRow): DocumentDatabaseColumn {
    const type = this.normalizeDocumentDatabaseColumnType(row.type)
    return {
      id: row.id,
      name: row.name,
      type,
      options: this.normalizeDocumentDatabaseColumnOptions(type, this.parseDocumentDatabaseColumnOptions(row.options_json)),
      sortOrder: row.sort_order
    }
  }

  private getDatabaseSavedView(viewId: string): DatabaseSavedView {
    const row = this.db.prepare(`
      SELECT id, database_id, name, filter_query, filter_scope, sort_mode, view_mode,
        config_json, config_version, sort_order, created_at, updated_at
      FROM database_saved_views
      WHERE id = ?
    `).get(viewId) as DatabaseSavedViewRow | undefined

    if (!row) {
      throw new Error('Saved view not found.')
    }

    return this.mapDatabaseSavedViewRow(row)
  }

  private mapDatabaseSavedViewRow(row: DatabaseSavedViewRow): DatabaseSavedView {
    const sortMode = this.normalizeDatabaseSavedViewSortMode(row.sort_mode)
    const viewMode = this.normalizeDatabaseSavedViewLayoutMode(row.view_mode)
    const fallbackConfig = createLegacyDatabaseViewConfig({
      filterQuery: row.filter_query,
      filterScope: row.filter_scope,
      sortMode,
      viewMode
    })
    let parsedConfig: unknown = fallbackConfig
    try {
      parsedConfig = JSON.parse(row.config_json)
    } catch {
      parsedConfig = fallbackConfig
    }

    return {
      id: row.id,
      databaseId: row.database_id,
      name: row.name,
      filterQuery: row.filter_query,
      filterScope: row.filter_scope,
      sortMode,
      viewMode,
      config: normalizeDatabaseViewConfig(parsedConfig, fallbackConfig),
      configVersion: 1,
      sortOrder: row.sort_order,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  private assertDatabaseExists(databaseId: string): void {
    const normalizedDatabaseId = databaseId.trim()
    const row = normalizedDatabaseId
      ? this.db.prepare('SELECT id FROM databases WHERE id = ?').get(normalizedDatabaseId) as { id: string } | undefined
      : undefined

    if (!row) {
      throw new Error('Database not found.')
    }
  }

  private assertDatabaseSavedViewNameAvailable(databaseId: string, name: string, excludeViewId?: string): void {
    const existing = excludeViewId
      ? this.db.prepare(`
          SELECT id
          FROM database_saved_views
          WHERE database_id = ?
            AND name = ? COLLATE NOCASE
            AND id != ?
        `).get(databaseId, name, excludeViewId) as { id: string } | undefined
      : this.db.prepare(`
          SELECT id
          FROM database_saved_views
          WHERE database_id = ?
            AND name = ? COLLATE NOCASE
        `).get(databaseId, name) as { id: string } | undefined

    if (existing) {
      throw new DatabaseSavedViewNameError('name-taken', 'A saved view with this name already exists in this database.')
    }
  }

  private normalizeDatabaseSavedViewName(name: string): string {
    const trimmedName = name.trim()
    if (!trimmedName) {
      throw new DatabaseSavedViewNameError('name-required', 'Saved view name is required.')
    }

    return trimmedName
  }

  private normalizeDatabaseSavedViewSortMode(sortMode: string): DatabaseSavedViewSortMode {
    switch (sortMode) {
      case 'updated-desc':
      case 'updated-asc':
      case 'created-desc':
      case 'created-asc':
        return sortMode
      default:
        throw new Error(`Unsupported saved view sort mode: ${sortMode}`)
    }
  }

  private normalizeDatabaseSavedViewLayoutMode(viewMode: string): DatabaseSavedViewLayoutMode {
    switch (viewMode) {
      case 'cards':
      case 'table':
      case 'board':
        return viewMode
      default:
        throw new Error(`Unsupported saved view layout mode: ${viewMode}`)
    }
  }

  private normalizeDocumentDatabaseColumnType(type: string): DocumentDatabaseColumnType {
    switch (type) {
      case 'text':
      case 'select':
      case 'multi-select':
      case 'date':
      case 'checkbox':
        return type
      default:
        throw new Error(`Unsupported database column type: ${type}`)
    }
  }

  private parseDocumentDatabaseColumnOptions(optionsJson: string): string[] {
    try {
      const parsed = JSON.parse(optionsJson) as unknown
      return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : []
    } catch {
      return []
    }
  }

  private normalizeDocumentDatabaseColumnOptions(type: DocumentDatabaseColumnType, options: string[]): string[] {
    const normalizedOptions = [...new Set(options.map((option) => option.trim()).filter(Boolean))]

    if ((type === 'select' || type === 'multi-select') && normalizedOptions.length === 0) {
      throw new Error(`${type === 'select' ? 'Select' : 'Multi-select'} columns require at least one option.`)
    }

    return normalizedOptions
  }

  private pruneSelectDocumentDatabaseValues(columnId: string, options: string[], now: string): void {
    const placeholders = options.map(() => '?').join(', ')

    this.db.prepare(`
      DELETE FROM document_database_values
      WHERE column_id = ?
        AND value_text IS NOT NULL
        AND value_text NOT IN (${placeholders})
    `).run(columnId, ...options)
  }

  private pruneMultiSelectDocumentDatabaseValues(columnId: string, options: string[], now: string): void {
    const rows = this.db.prepare(`
      SELECT document_id, column_id, value_text
      FROM document_database_values
      WHERE column_id = ? AND value_text IS NOT NULL
    `).all(columnId) as DocumentDatabaseValueRow[]

    const deleteValue = this.db.prepare(`
      DELETE FROM document_database_values
      WHERE document_id = ? AND column_id = ?
    `)
    const updateValue = this.db.prepare(`
      UPDATE document_database_values
      SET value_text = ?, updated_at = ?
      WHERE document_id = ? AND column_id = ?
    `)

    for (const row of rows) {
      let parsedValue: unknown
      try {
        parsedValue = row.value_text ? JSON.parse(row.value_text) : []
      } catch {
        parsedValue = []
      }

      const normalizedValues = Array.isArray(parsedValue)
        ? parsedValue.filter((value): value is string => typeof value === 'string' && options.includes(value))
        : []

      if (normalizedValues.length === 0) {
        deleteValue.run(row.document_id, row.column_id)
        continue
      }

      const nextValueText = JSON.stringify([...new Set(normalizedValues)])
      if (nextValueText !== row.value_text) {
        updateValue.run(nextValueText, now, row.document_id, row.column_id)
      }
    }
  }

  private parseDocumentDatabaseFieldValue(column: DocumentDatabaseColumn, valueText: string | null): DocumentDatabaseFieldValue {
    if (valueText === null) {
      return null
    }

    switch (column.type) {
      case 'checkbox':
        return valueText === 'true'
      case 'multi-select':
        try {
          const parsed = JSON.parse(valueText) as unknown
          return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : []
        } catch {
          return []
        }
      case 'text':
      case 'select':
      case 'date':
      default:
        return valueText
    }
  }

  private serializeDocumentDatabaseFieldValue(column: DocumentDatabaseColumn, value: DocumentDatabaseFieldValue): string | null {
    if (value === null || value === undefined) {
      return null
    }

    switch (column.type) {
      case 'text': {
        if (typeof value !== 'string') {
          throw new Error(`Value for ${column.name} must be a string.`)
        }

        const nextValue = value.trim()
        return nextValue.length > 0 ? nextValue : null
      }
      case 'select': {
        if (typeof value !== 'string') {
          throw new Error(`Value for ${column.name} must be a string.`)
        }

        const nextValue = value.trim()
        if (!nextValue) {
          return null
        }

        if (!column.options.includes(nextValue)) {
          throw new Error(`"${nextValue}" is not a valid option for ${column.name}.`)
        }

        return nextValue
      }
      case 'multi-select': {
        if (!Array.isArray(value)) {
          throw new Error(`Value for ${column.name} must be a list of options.`)
        }

        const normalizedValues = [...new Set(value.map((item) => item.trim()).filter(Boolean))]
        if (normalizedValues.length === 0) {
          return null
        }

        const invalidOption = normalizedValues.find((option) => !column.options.includes(option))
        if (invalidOption) {
          throw new Error(`"${invalidOption}" is not a valid option for ${column.name}.`)
        }

        return JSON.stringify(normalizedValues)
      }
      case 'date': {
        if (typeof value !== 'string') {
          throw new Error(`Value for ${column.name} must be a date string (YYYY-MM-DD).`)
        }

        const nextValue = value.trim()
        if (!nextValue) {
          return null
        }

        if (!/^\d{4}-\d{2}-\d{2}$/.test(nextValue)) {
          throw new Error('Date values must use YYYY-MM-DD format.')
        }

        return nextValue
      }
      case 'checkbox': {
        if (typeof value !== 'boolean') {
          throw new Error(`Value for ${column.name} must be a boolean.`)
        }
        return value ? 'true' : 'false'
      }
      default:
        return null
    }
  }

  private normalizeBlocks(blocks: DocumentBlockDraft[]): DocumentBlockDraft[] {
    assertColumnStructure(blocks)
    assertDatabaseViewStructure(blocks)
    const normalized = blocks.map((block) => {
      const type = block.type.trim() || 'paragraph'
      const normalizedLanguage = type === 'code' && typeof block.language === 'string' && block.language.trim()
        ? block.language.trim()
        : undefined
      return {
        id: block.id,
        type,
        content: block.content,
        checked: isTaskBlockType(type) ? Boolean(block.checked) : false,
        depth: this.normalizeNestableDepth(type, block.depth ?? 0),
        parentBlockId: block.parentBlockId ?? null,
        tags: this.normalizeBlockTags(block.tags),
        language: normalizedLanguage,
        listStart: isOrderedListBlockType(type) ? normalizeListStart(block.listStart) : undefined,
        markdownFormat: normalizeMarkdownFormat(type, block.markdownFormat),
        highlight: this.normalizeBlockHighlight(block.highlight)
      }
    })

    if (normalized.length > 0) {
      return normalized
    }

    return [
      {
        type: 'paragraph',
        content: '',
        checked: false,
        depth: 0,
        tags: [],
        highlight: undefined
      }
    ]
  }

  private normalizeBlockHighlight(highlight: string | undefined): string | undefined {
    if (typeof highlight !== 'string') {
      return undefined
    }

    const normalized = highlight.trim().toLowerCase()
    if (!normalized) {
      return undefined
    }

    return ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'].includes(normalized)
      ? normalized
      : undefined
  }

  private normalizeBlockTags(tags: string[] | undefined): string[] {
    if (!Array.isArray(tags) || tags.length === 0) {
      return []
    }

    const uniqueTags = new Set<string>()
    for (const rawTag of tags) {
      const tag = rawTag.trim()
      if (tag) {
        uniqueTags.add(tag)
      }
    }

    return [...uniqueTags]
  }

  private parseBlockTags(tagsJson: string | null | undefined): string[] | undefined {
    if (!tagsJson) {
      return undefined
    }

    try {
      const parsed = JSON.parse(tagsJson) as unknown
      const normalized = this.normalizeBlockTags(Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : [])
      return normalized.length > 0 ? normalized : undefined
    } catch {
      return undefined
    }
  }

  private normalizeNestableDepth(type: string, depth: number): number {
    return canBlockHaveParent(type) && Number.isFinite(depth) ? Math.max(0, Math.min(6, Math.trunc(depth))) : 0
  }

  private resolveBlockRelationship(
    type: string,
    requestedDepth: number,
    requestedParentBlockId: string | null,
    blockId: string,
    resolvedDepthById: Map<string, number>,
    depthStack: Array<string | null>,
    resolvedTypeById: Map<string, string>
  ): { depth: number; parentBlockId: string | null } {
    const parentId = requestedParentBlockId?.trim() ? requestedParentBlockId : null
    const parentDepth = parentId && parentId !== blockId ? resolvedDepthById.get(parentId) : undefined
    const parentType = parentId ? resolvedTypeById.get(parentId) : undefined
    if (parentDepth !== undefined && parentDepth < 6 && depthStack[parentDepth] === parentId
      && parentType && canBlockNestUnder(parentType, type)) {
      return { depth: parentDepth + 1, parentBlockId: parentId }
    }
    let depth = this.normalizeNestableDepth(type, requestedDepth)
    while (depth > 0) {
      const ownerId = depthStack[depth - 1], ownerType = ownerId ? resolvedTypeById.get(ownerId) : undefined
      if (ownerType && canBlockNestUnder(ownerType, type)) break
      depth--
    }
    return { depth, parentBlockId: depth > 0 ? depthStack[depth - 1] ?? null : null }
  }

  private buildPersistedBlocks(blocks: DocumentBlockDraft[]): Array<
    DocumentBlockDraft & {
      id: string
      parentBlockId: string | null
    }
  > {
    const resolvedDepthById = new Map<string, number>()
    const resolvedTypeById = new Map<string, string>()
    const depthStack: Array<string | null> = []

    const persisted = blocks.map((block) => {
      const id = block.id?.trim() ? block.id : randomUUID()
      const { depth, parentBlockId } = this.resolveBlockRelationship(
        block.type,
        block.depth,
        block.parentBlockId ?? null,
        id,
        resolvedDepthById,
        depthStack,
        resolvedTypeById
      )

      depthStack.length = depth + 1
      depthStack[depth] = id
      resolvedDepthById.set(id, depth)
      resolvedTypeById.set(id, block.type)

      return {
        ...block,
        id,
        depth,
        parentBlockId
      }
    })
    assertColumnStructure(persisted, { checkParentIds: true })
    assertDatabaseViewStructure(persisted)
    return persisted
  }

  private resyncLinksForAllDocuments(): void {
    this.markdownLinks.rebuild()
    this.resyncLinks()
  }

  private resyncLinksForReferenceChanges(
    referenceTokens: Iterable<string>,
    additionalSourceDocumentIds: Iterable<string> = [],
    syncedMarkdownSources: ReadonlySet<string> = new Set()
  ): void {
    if (this.deferredLinkResyncDepth > 0) {
      this.deferredFullLinkResyncRequested = true
      return
    }

    const normalizedReferenceTokens = new Set(
      [...referenceTokens]
        .map((token) => token.trim())
        .filter(Boolean)
    )
    const sourceDocumentIds = new Set(additionalSourceDocumentIds)
    const wikiReferenceTokens = new Set([...normalizedReferenceTokens].map((token) => token.toLowerCase()))
    const indexedSources = this.db.prepare('SELECT DISTINCT source_document_id AS id FROM markdown_link_sources WHERE target_path = ?')
    for (const token of normalizedReferenceTokens) {
      for (const { id } of indexedSources.all(token) as Array<{ id: string }>) sourceDocumentIds.add(id)
    }

    if (normalizedReferenceTokens.size > 0) {
      // Trigram FTS only matches needles of 3+ characters; shorter tokens
      // fall back to the full scan below so no reference is missed.
      const indexedTokens = [...normalizedReferenceTokens].filter(hasTrigram)

      let candidateBlocks: BlockReferenceRow[]
      if (indexedTokens.length > 0) {
        const matchExpression = indexedTokens
          .map((token) => `"${token.replace(/"/g, '""')}"`)
          .join(' OR ')
        candidateBlocks = this.db.prepare(`
          SELECT document_id, content
          FROM block_search
          WHERE block_search MATCH ?
        `).all(matchExpression) as BlockReferenceRow[]
        if (indexedTokens.length < normalizedReferenceTokens.size) {
          candidateBlocks = candidateBlocks.concat(this.db.prepare(`
            SELECT document_id, content
            FROM blocks
            WHERE instr(content, '[[') > 0
          `).all() as BlockReferenceRow[])
        }
      } else {
        candidateBlocks = this.db.prepare(`
          SELECT document_id, content
          FROM blocks
          WHERE instr(content, '[[') > 0
        `).all() as BlockReferenceRow[]
      }

      for (const block of candidateBlocks) {
        if (this.extractLinkTargets(block.content).some((token) => {
          const name = token.split('|', 1)[0].split('#', 1)[0].trim().replace(/\.md$/i, '').replace(/^\//, '')
          return [token, name, name.split('/').at(-1)!].some((candidate) => wikiReferenceTokens.has(candidate.toLowerCase()))
        })) {
          sourceDocumentIds.add(block.document_id)
        }
      }
    }

    // Maintenance has already indexed its final rewrites in this transaction.
    // Newly resolvable/ambiguous Wiki sources still need their own refresh.
    for (const id of sourceDocumentIds) if (!syncedMarkdownSources.has(id)) this.markdownLinks.syncDocument(id)
    this.resyncLinks(sourceDocumentIds)
  }

  private getDocumentPathChanges(rootId: string, rootPath: string): Array<{ id: string; path: string; nextPath: string }> {
    // Parent identity defines the tree. LIKE is case-insensitive for ASCII and
    // SQLite substr counts code points, whereas JS offsets count UTF-16 units.
    // Keep original paths for route/link maintenance; build new paths from the
    // actual titles without slicing either representation. UNION bounds even a
    // corrupt parent cycle, which the traversal rejects before any writes.
    const rows = this.db.prepare(`
      WITH RECURSIVE subtree(id) AS (
        SELECT id FROM documents WHERE id = ?
        UNION
        SELECT child.id FROM documents child JOIN subtree parent ON child.parent_id = parent.id
      )
      SELECT document.id, document.path, document.title, document.parent_id
      FROM documents document JOIN subtree ON subtree.id = document.id
      ORDER BY document.path, document.id
    `).all(rootId) as Array<{ id: string; path: string; title: string; parent_id: string | null }>
    const children = new Map<string, typeof rows>()
    for (const row of rows) {
      if (row.parent_id !== null) {
        const siblings = children.get(row.parent_id) ?? []
        siblings.push(row)
        children.set(row.parent_id, siblings)
      }
    }
    const root = rows.find(row => row.id === rootId)
    if (!root) throw new Error('Document not found')
    const changes = [{ id: root.id, path: root.path, nextPath: rootPath }]
    const seen = new Set([rootId])
    for (let index = 0; index < changes.length; index++) {
      const parent = changes[index]
      for (const child of children.get(parent.id) ?? []) {
        if (seen.has(child.id)) throw new Error('Document subtree contains a parent cycle')
        seen.add(child.id)
        changes.push({ id: child.id, path: child.path, nextPath: parent.nextPath ? `${parent.nextPath}/${child.title}` : child.title })
      }
    }
    return changes
  }

  private getPathRewriteReferenceTokens(
    documents: Array<{ path: string; nextPath: string }>
  ): Set<string> {
    const tokens = new Set<string>()
    for (const document of documents) {
      tokens.add(document.path)
      tokens.add(document.nextPath)
    }
    return tokens
  }

  private resyncLinks(sourceDocumentIds?: Iterable<string>): void {
    const selectedSourceDocumentIds = sourceDocumentIds
      ? [...new Set(sourceDocumentIds)]
      : null
    if (selectedSourceDocumentIds && selectedSourceDocumentIds.length === 0) {
      return
    }

    const deleteSourceLinks = this.db.prepare('DELETE FROM links WHERE source_document_id = ?')
    const deleteAllLinks = this.db.prepare('DELETE FROM links')
    const insertLink = this.db.prepare(`
      INSERT INTO links (id, source_document_id, target_document_id, label, created_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    // All relations use the same parsed source index as navigation/maintenance.
    // Regex scans used to count Wiki text in code, math and image alt labels.
    const selectMarkdownLinks = this.db.prepare(`SELECT DISTINCT source.source_document_id, target.id AS target_id, source.url
      FROM markdown_link_sources AS source JOIN documents AS target ON target.path = source.target_path
      WHERE (source.kind IN ('wiki', 'wiki-heading') OR target.id <> source.source_document_id)
      ${selectedSourceDocumentIds ? 'AND source.source_document_id IN (SELECT value FROM json_each(?))' : ''}`)
    const markdownLinks = (selectedSourceDocumentIds
      ? selectMarkdownLinks.all(JSON.stringify(selectedSourceDocumentIds)) : selectMarkdownLinks.all()) as Array<{ source_document_id: string; target_id: string; url: string }>

    const transaction = this.db.transaction(() => {
      if (selectedSourceDocumentIds) {
        for (const documentId of selectedSourceDocumentIds) {
          deleteSourceLinks.run(documentId)
        }
      } else {
        deleteAllLinks.run()
      }

      const createdAt = new Date().toISOString()
      for (const link of markdownLinks) insertLink.run(randomUUID(), link.source_document_id, link.target_id, link.url, createdAt)
    })

    transaction()
  }

  private extractLinkTargets(content: string): string[] {
    const matches = content.matchAll(/\[\[([^\]]+)\]\]/g)
    const targets = new Set<string>()
    for (const match of matches) {
      const token = match[1]?.trim()
      if (token) {
        targets.add(token)
      }
    }
    return [...targets]
  }

  private documentTitleExists(parentId: string | null, title: string, excludeDocumentId: string): boolean {
    return Boolean(this.db.prepare(`SELECT 1 FROM documents
      WHERE parent_id IS ? AND title = ? COLLATE NOCASE AND id != ? LIMIT 1`)
      .get(parentId, title, excludeDocumentId))
  }

  private getAiConfig(): AiConfig {
    const baseUrl = this.readSetting('ai.baseUrl') ?? 'https://api.openai.com/v1'
    return {
      enabled: this.readSetting('ai.enabled') !== 'false',
      baseUrl,
      model: this.readSetting('ai.model') ?? 'gpt-4.1-mini',
      timeoutSeconds: parseAiTimeoutSeconds(this.readSetting('ai.timeoutSeconds')) ?? DEFAULT_AI_TIMEOUT_SECONDS,
      autoSummaryOnSave: this.readSetting('ai.autoSummaryOnSave') === 'true',
      relatedNotesEnabled: this.readSetting('ai.relatedNotesEnabled') !== 'false',
      hasApiKey: Boolean(this.readSetting('ai.apiKey'))
    }
  }

  private ensureBlockMarkdownFormatColumn(): void {
    const columns = this.db.pragma('table_info(blocks)') as Array<{ name: string }>
    if (!columns.some((column) => column.name === 'markdown_format_json')) {
      this.db.exec('ALTER TABLE blocks ADD COLUMN markdown_format_json TEXT')
    }
  }

  private ensureBlockLanguageColumn(): void {
    const columns = this.db.prepare('PRAGMA table_info(blocks)').all() as BlockTableInfoRow[]
    if (!columns.some((column) => column.name === 'list_start')) {
      this.db.exec('ALTER TABLE blocks ADD COLUMN list_start INTEGER')
    }
    if (!columns.some((column) => column.name === 'language')) {
      this.db.exec('ALTER TABLE blocks ADD COLUMN language TEXT')
    }
  }

  private ensureBlockTagsColumn(): void {
    const columns = this.db.prepare('PRAGMA table_info(blocks)').all() as BlockTableInfoRow[]
    if (!columns.some((column) => column.name === 'tags_json')) {
      this.db.exec(`ALTER TABLE blocks ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'`)
    }
  }

  private ensureBlockHighlightColumn(): void {
    const columns = this.db.prepare('PRAGMA table_info(blocks)').all() as BlockTableInfoRow[]
    if (!columns.some((column) => column.name === 'highlight')) {
      this.db.exec('ALTER TABLE blocks ADD COLUMN highlight TEXT')
    }
  }

  private ensureBlockCheckedColumn(): void {
    const columns = this.db.prepare('PRAGMA table_info(blocks)').all() as BlockTableInfoRow[]
    if (!columns.some((column) => column.name === 'checked')) {
      this.db.exec('ALTER TABLE blocks ADD COLUMN checked INTEGER NOT NULL DEFAULT 0')
    }
  }

  private ensureBlockDepthColumn(): void {
    const columns = this.db.prepare('PRAGMA table_info(blocks)').all() as BlockTableInfoRow[]
    if (!columns.some((column) => column.name === 'depth')) {
      this.db.exec('ALTER TABLE blocks ADD COLUMN depth INTEGER NOT NULL DEFAULT 0')
    }
  }

  private ensureBlockParentRelationships(): void {
    const rows = this.db.prepare(`
      SELECT id, document_id, type, depth, parent_block_id
      FROM blocks
      ORDER BY document_id ASC, sort_order ASC
    `).all() as BlockTreeRow[]

    const updateBlock = this.db.prepare(`
      UPDATE blocks
      SET parent_block_id = ?, depth = ?
      WHERE id = ?
    `)

    const transaction = this.db.transaction(() => {
      let currentDocumentId: string | null = null
      let resolvedDepthById = new Map<string, number>()
      let resolvedTypeById = new Map<string, string>()
      let depthStack: Array<string | null> = []

      for (const row of rows) {
        if (row.document_id !== currentDocumentId) {
          currentDocumentId = row.document_id
          resolvedDepthById = new Map<string, number>()
          resolvedTypeById = new Map<string, string>()
          depthStack = []
        }

        const { depth, parentBlockId } = this.resolveBlockRelationship(
          row.type,
          row.depth ?? 0,
          row.parent_block_id ?? null,
          row.id,
          resolvedDepthById,
          depthStack,
          resolvedTypeById
        )

        depthStack.length = depth + 1
        depthStack[depth] = row.id
        resolvedDepthById.set(row.id, depth)
        resolvedTypeById.set(row.id, row.type)

        if ((row.parent_block_id ?? null) !== parentBlockId || row.depth !== depth) {
          updateBlock.run(parentBlockId, depth, row.id)
        }
      }
    })

    transaction()
  }

   private ensureDocumentSortOrderColumn(): void {
    const columns = this.db.prepare('PRAGMA table_info(documents)').all() as BlockTableInfoRow[]
    if (!columns.some((column) => column.name === 'sort_order')) {
      this.db.exec('ALTER TABLE documents ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0')

      const documents = this.db.prepare('SELECT id, parent_id, path FROM documents ORDER BY parent_id, path').all() as Array<{
        id: string
        parent_id: string | null
        path: string
      }>

      let currentParentId: string | null | undefined = undefined
      let sortOrder = 0

      const updateStmt = this.db.prepare('UPDATE documents SET sort_order = ? WHERE id = ?')

      for (const doc of documents) {
        if (doc.parent_id !== currentParentId) {
          currentParentId = doc.parent_id
          sortOrder = 0
        }
        updateStmt.run(sortOrder, doc.id)
        sortOrder++
      }
    }

    this.db.exec('CREATE INDEX IF NOT EXISTS idx_documents_parent_sort_order ON documents(parent_id, sort_order)')
  }

  private ensureDatabaseEntities(): void {
    // Check if database_id column exists in document_database_columns
    const columns = this.db.prepare('PRAGMA table_info(document_database_columns)').all() as BlockTableInfoRow[]
    if (!columns.some((column) => column.name === 'database_id')) {
      // Add database_id column
      this.db.exec(
        'ALTER TABLE document_database_columns ADD COLUMN database_id TEXT REFERENCES databases(id) ON DELETE CASCADE'
      )
    }

    const defaultDatabaseId = this.getDefaultDocumentDatabaseId()
    this.db.prepare(`
      UPDATE document_database_columns SET database_id = ? WHERE database_id IS NULL
    `).run(defaultDatabaseId)
    this.db.exec(
      'CREATE INDEX IF NOT EXISTS idx_document_database_columns_database_id ON document_database_columns(database_id)'
    )

    // Check if entity_id column exists in document_database_values
    const valueColumns = this.db
      .prepare('PRAGMA table_info(document_database_values)')
      .all() as BlockTableInfoRow[]
    if (!valueColumns.some((column) => column.name === 'entity_id')) {
      // Add entity_id column
      this.db.exec(
        'ALTER TABLE document_database_values ADD COLUMN entity_id TEXT REFERENCES database_entities(id) ON DELETE CASCADE'
      )
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS database_entity_values (
        entity_id TEXT NOT NULL REFERENCES database_entities(id) ON DELETE CASCADE,
        column_id TEXT NOT NULL REFERENCES document_database_columns(id) ON DELETE CASCADE,
        value_text TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (entity_id, column_id)
      )
    `)

    this.db.exec(`
      INSERT INTO database_entity_values (entity_id, column_id, value_text, updated_at)
      SELECT entity_id, column_id, value_text, updated_at
      FROM document_database_values
      WHERE entity_id IS NOT NULL
      ON CONFLICT(entity_id, column_id) DO UPDATE SET
        value_text = excluded.value_text,
        updated_at = excluded.updated_at
    `)
    this.db.exec('DELETE FROM document_database_values WHERE entity_id IS NOT NULL')
  }

  private ensureDatabaseEntityConstraints(): void {
    this.db.exec(databaseEntityConstraintSchema)
  }

  private ensureHomeProjectionIndexes(): void {
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_documents_updated_at
        ON documents(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_database_entities_database_updated
        ON database_entities(database_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_document_database_columns_database_sort
        ON document_database_columns(database_id, sort_order, name);
      CREATE INDEX IF NOT EXISTS idx_document_database_values_column_id
        ON document_database_values(column_id);
    `)
  }

  private readSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined
    return row?.value ?? null
  }

  private getDefaultDocumentDatabaseId(): string {
    const storedId = this.readSetting(DEFAULT_DOCUMENT_DATABASE_ID_SETTING_KEY)
    if (storedId) {
      const existing = this.db.prepare('SELECT id FROM databases WHERE id = ?').get(storedId) as { id: string } | undefined
      if (existing) {
        return existing.id
      }
    }

    const columnDatabase = this.db.prepare(`
      SELECT database_id
      FROM document_database_columns
      WHERE database_id IS NOT NULL AND database_id != ''
      ORDER BY sort_order ASC
      LIMIT 1
    `).get() as { database_id: string } | undefined

    const namedDefault = this.db.prepare(`
      SELECT id
      FROM databases
      WHERE name = ? AND description = ?
      ORDER BY created_at ASC
      LIMIT 1
    `).get(DEFAULT_DOCUMENT_DATABASE_NAME, DEFAULT_DOCUMENT_DATABASE_DESCRIPTION) as { id: string } | undefined

    const defaultDatabaseId = columnDatabase?.database_id ?? namedDefault?.id ?? this.createDefaultDocumentDatabase()
    this.saveSetting(DEFAULT_DOCUMENT_DATABASE_ID_SETTING_KEY, defaultDatabaseId)
    return defaultDatabaseId
  }

  private createDefaultDocumentDatabase(): string {
    const id = randomUUID()
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO databases (id, name, description, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, DEFAULT_DOCUMENT_DATABASE_NAME, DEFAULT_DOCUMENT_DATABASE_DESCRIPTION, now, now)
    return id
  }

  getDatabases(): DocumentDatabase[] {
    const rows = this.db.prepare(`
      SELECT id, name, description, created_at, updated_at
      FROM databases
      ORDER BY name ASC
    `).all() as Array<{ id: string; name: string; description: string; created_at: string; updated_at: string }>

    const defaultDatabaseId = this.getDefaultDocumentDatabaseId()
    return rows.map((row) => ({
      id: row.id,
      kind: row.id === defaultDatabaseId ? 'document-catalog' : 'custom',
      name: row.name,
      description: row.description,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
  }

  getDatabaseSavedViews(databaseId: string): DatabaseSavedView[] {
    const normalizedDatabaseId = databaseId.trim()
    if (!normalizedDatabaseId) {
      return []
    }

    this.assertDatabaseExists(normalizedDatabaseId)

    const rows = this.db.prepare(`
      SELECT id, database_id, name, filter_query, filter_scope, sort_mode, view_mode,
        config_json, config_version, sort_order, created_at, updated_at
      FROM database_saved_views
      WHERE database_id = ?
      ORDER BY sort_order ASC, created_at ASC
    `).all(normalizedDatabaseId) as DatabaseSavedViewRow[]

    return rows.map((row) => this.mapDatabaseSavedViewRow(row))
  }

  createDatabaseSavedView(input: CreateDatabaseSavedViewInput): DatabaseSavedView {
    const databaseId = input.databaseId.trim()
    this.assertDatabaseExists(databaseId)

    const name = this.normalizeDatabaseSavedViewName(input.name)
    this.assertDatabaseSavedViewNameAvailable(databaseId, name)

    const id = randomUUID()
    const now = new Date().toISOString()
    const filterQuery = input.filterQuery ?? ''
    const filterScope = input.filterScope?.trim() ?? ''
    const sortMode = this.normalizeDatabaseSavedViewSortMode(input.sortMode ?? 'updated-desc')
    const viewMode = this.normalizeDatabaseSavedViewLayoutMode(input.viewMode ?? 'cards')
    const legacyConfig = createLegacyDatabaseViewConfig({ filterQuery, filterScope, sortMode, viewMode })
    const config = normalizeDatabaseViewConfig(input.config, legacyConfig)
    const nextSortOrder = (this.db.prepare(`
      SELECT COALESCE(MAX(sort_order), -1) + 1 AS sort_order
      FROM database_saved_views
      WHERE database_id = ?
    `).get(databaseId) as { sort_order: number }).sort_order
    const sortOrder = input.sortOrder !== undefined && Number.isFinite(input.sortOrder)
      ? Math.max(0, Math.round(input.sortOrder))
      : nextSortOrder

    this.db.prepare(`
      INSERT INTO database_saved_views (
        id, database_id, name, filter_query, filter_scope, sort_mode, view_mode,
        config_json, config_version, sort_order, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(id, databaseId, name, filterQuery, filterScope, sortMode, viewMode, JSON.stringify(config), sortOrder, now, now)

    return this.getDatabaseSavedView(id)
  }

  updateDatabaseSavedView(input: UpdateDatabaseSavedViewInput): DatabaseSavedView {
    const currentRow = this.db.prepare(`
      SELECT id, database_id, name, filter_query, filter_scope, sort_mode, view_mode,
        config_json, config_version, sort_order, created_at, updated_at
      FROM database_saved_views
      WHERE id = ?
    `).get(input.viewId) as DatabaseSavedViewRow | undefined

    if (!currentRow) {
      throw new Error('Saved view not found.')
    }

    const name = input.name !== undefined
      ? this.normalizeDatabaseSavedViewName(input.name)
      : currentRow.name

    this.assertDatabaseSavedViewNameAvailable(currentRow.database_id, name, currentRow.id)

    const filterQuery = input.filterQuery !== undefined ? input.filterQuery : currentRow.filter_query
    const filterScope = input.filterScope !== undefined ? input.filterScope.trim() : currentRow.filter_scope
    const sortMode = input.sortMode !== undefined
      ? this.normalizeDatabaseSavedViewSortMode(input.sortMode)
      : this.normalizeDatabaseSavedViewSortMode(currentRow.sort_mode)
    const viewMode = input.viewMode !== undefined
      ? this.normalizeDatabaseSavedViewLayoutMode(input.viewMode)
      : this.normalizeDatabaseSavedViewLayoutMode(currentRow.view_mode)
    const legacyConfig = createLegacyDatabaseViewConfig({ filterQuery, filterScope, sortMode, viewMode })
    let currentConfigValue: unknown = legacyConfig
    try {
      currentConfigValue = JSON.parse(currentRow.config_json)
    } catch {
      currentConfigValue = legacyConfig
    }
    const config = normalizeDatabaseViewConfig(input.config ?? currentConfigValue, legacyConfig)
    const sortOrder = input.sortOrder !== undefined && Number.isFinite(input.sortOrder)
      ? Math.max(0, Math.round(input.sortOrder))
      : currentRow.sort_order
    const now = new Date().toISOString()

    this.db.prepare(`
      UPDATE database_saved_views
      SET name = ?, filter_query = ?, filter_scope = ?, sort_mode = ?, view_mode = ?,
        config_json = ?, config_version = 1, sort_order = ?, updated_at = ?
      WHERE id = ?
    `).run(name, filterQuery, filterScope, sortMode, viewMode, JSON.stringify(config), sortOrder, now, currentRow.id)

    return this.getDatabaseSavedView(currentRow.id)
  }

  getAppearanceTheme(): AppearanceTheme {
    return this.readSetting('appearance.theme') === 'dark' ? 'dark' : 'light'
  }

  setAppearanceTheme(theme: AppearanceTheme): AppearanceTheme {
    if (theme !== 'light' && theme !== 'dark') {
      throw new Error('Appearance theme must be light or dark.')
    }
    this.saveSetting('appearance.theme', theme)
    return theme
  }

  reorderDatabaseSavedViews(input: ReorderDatabaseSavedViewsInput): DatabaseSavedView[] {
    const databaseId = input.databaseId.trim()
    this.assertDatabaseExists(databaseId)
    const viewIds = [...new Set(input.viewIds.map((viewId) => viewId.trim()).filter(Boolean))]
    const existingIds = (this.db.prepare(`
      SELECT id
      FROM database_saved_views
      WHERE database_id = ?
      ORDER BY sort_order ASC, created_at ASC
    `).all(databaseId) as Array<{ id: string }>).map((row) => row.id)
    if (viewIds.length !== existingIds.length || existingIds.some((viewId) => !viewIds.includes(viewId))) {
      throw new Error('Saved view order must contain every view in the database exactly once.')
    }

    const updateOrder = this.db.prepare(`
      UPDATE database_saved_views
      SET sort_order = ?
      WHERE id = ? AND database_id = ?
    `)
    this.db.transaction(() => {
      viewIds.forEach((viewId, index) => updateOrder.run(index, viewId, databaseId))
    })()
    return this.getDatabaseSavedViews(databaseId)
  }

  deleteDatabaseSavedView(viewId: string): void {
    const result = this.db.prepare(`
      DELETE FROM database_saved_views
      WHERE id = ?
    `).run(viewId)

    if (result.changes === 0) {
      throw new Error('Saved view not found.')
    }
  }

  createDatabase(input: CreateDatabaseInput): DocumentDatabase {
    const trimmedName = input.name.trim()
    if (!trimmedName) {
      throw new Error('Database name is required.')
    }

    const id = randomUUID()
    const now = new Date().toISOString()

    this.db.prepare(`
      INSERT INTO databases (id, name, description, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, trimmedName, (input.description ?? '').trim(), now, now)

    return {
      id,
      kind: 'custom',
      name: trimmedName,
      description: (input.description ?? '').trim(),
      createdAt: now,
      updatedAt: now
    }
  }

  updateDatabaseMetadata(input: UpdateDatabaseMetadataInput): void {
    const name = input.name.trim()
    if (!name) {
      throw new Error('Database name is required.')
    }

    const description = input.description.trim()
    const now = new Date().toISOString()
    const result = this.db.prepare(`
      UPDATE databases
      SET name = ?, description = ?, updated_at = ?
      WHERE id = ?
    `).run(name, description, now, input.databaseId)

    if (result.changes === 0) {
      throw new Error('Database not found.')
    }
  }

  deleteDatabase(databaseId: string): void {
    const normalizedDatabaseId = databaseId.trim()
    if (!normalizedDatabaseId) {
      throw new Error('Database not found.')
    }

    if (normalizedDatabaseId === this.getDefaultDocumentDatabaseId()) {
      throw new Error('Default document database cannot be deleted.')
    }

    const result = this.db.prepare(`
      DELETE FROM databases
      WHERE id = ?
    `).run(normalizedDatabaseId)

    if (result.changes === 0) {
      throw new Error('Database not found.')
    }
  }

  createDatabaseEntity(input: CreateDatabaseEntityInput): DatabaseEntity {
    const { databaseId, documentId = null, fieldValues = {} } = input
    const entityId = randomUUID()
    const now = new Date().toISOString()

    const dbExists = this.db.prepare('SELECT id FROM databases WHERE id = ?').get(databaseId)
    if (!dbExists) {
      throw new Error('Database not found.')
    }

    let linkedDocumentTitle: string | null = null
    if (documentId) {
      const document = this.db.prepare('SELECT id, title FROM documents WHERE id = ?').get(documentId) as
        | { id: string; title: string }
        | undefined
      if (!document) {
        throw new Error('Document not found.')
      }
      linkedDocumentTitle = document.title
    }

    const title = input.title !== undefined
      ? input.title.trim()
      : linkedDocumentTitle?.trim() || `Record ${entityId.slice(0, 8)}`
    if (!title) {
      throw new Error('Database record title is required.')
    }

    if (documentId) {
      const existing = this.db.prepare(
        'SELECT id FROM database_entities WHERE database_id = ? AND document_id = ?'
      ).get(databaseId, documentId)
      if (existing) {
        throw new Error('A database record already exists for this document in this database.')
      }
    }

    const preparedValues: Array<{ columnId: string; valueText: string }> = []
    for (const [columnId, value] of Object.entries(fieldValues)) {
      const columnRow = this.db.prepare(`
        SELECT id, database_id, name, type, options_json, sort_order
        FROM document_database_columns
        WHERE id = ? AND database_id = ?
      `).get(columnId, databaseId) as DocumentDatabaseColumnRow | undefined

      if (!columnRow) {
        throw new Error('Database column not found.')
      }

      const valueText = this.serializeDocumentDatabaseFieldValue(this.mapDocumentDatabaseColumnRow(columnRow), value)
      if (valueText !== null) {
        preparedValues.push({ columnId, valueText })
      }
    }

    const insertEntity = this.db.prepare(`
      INSERT INTO database_entities (id, database_id, title, document_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    const insertValue = this.db.prepare(
      'INSERT INTO database_entity_values (entity_id, column_id, value_text, updated_at) VALUES (?, ?, ?, ?)'
    )

    this.db.transaction(() => {
      insertEntity.run(entityId, databaseId, title, documentId, now, now)
      for (const preparedValue of preparedValues) {
        insertValue.run(entityId, preparedValue.columnId, preparedValue.valueText, now)
      }
    })()

    return this.getDatabaseEntity(entityId)
  }
  
  private getDatabaseEntity(entityId: string): DatabaseEntity {
    const row = this.db.prepare(`
      SELECT id, database_id, title, document_id, created_at, updated_at
      FROM database_entities
      WHERE id = ?
    `).get(entityId) as DatabaseEntityRow | undefined
    
    if (!row) {
      throw new Error('Database record not found.')
    }
    
    const fieldRows = this.db.prepare(`
      SELECT
        values_table.entity_id,
        values_table.column_id,
        values_table.value_text,
        columns.name AS column_name,
        columns.type AS column_type,
        columns.options_json,
        columns.sort_order
      FROM database_entity_values AS values_table
      INNER JOIN document_database_columns AS columns ON columns.id = values_table.column_id
      WHERE values_table.entity_id = ?
    `).all(entityId) as DatabaseEntityFieldValueRow[]

    return this.mapDatabaseEntityRows([row], fieldRows)[0]!
  }
  
  updateDatabaseEntity(input: UpdateDatabaseEntityInput): void {
    const { entityId, title: titleInput, fieldValues, documentId } = input

    const entity = this.db.prepare('SELECT * FROM database_entities WHERE id = ?').get(entityId) as
      | { id: string; database_id: string; title: string; document_id: string | null }
      | undefined
    
    if (!entity) {
      throw new Error('Database record not found.')
    }
    
    const now = new Date().toISOString()
    const title = titleInput !== undefined ? titleInput.trim() : entity.title
    if (!title) {
      throw new Error('Database record title is required.')
    }
    
    if (documentId !== undefined) {
      if (documentId) {
        const docExists = this.db.prepare('SELECT id FROM documents WHERE id = ?').get(documentId)
        if (!docExists) {
          throw new Error('Document not found.')
        }
        
        // 验证在该数据库中是否唯一
        const existing = this.db.prepare(
          'SELECT id FROM database_entities WHERE database_id = ? AND document_id = ? AND id != ?'
        ).get(entity.database_id, documentId, entityId)
        if (existing) {
          throw new Error('A database record already exists for this document in this database.')
        }
      }
    }

    const preparedValues: Array<{ columnId: string; valueText: string | null }> = []
    if (fieldValues) {
      for (const [columnId, value] of Object.entries(fieldValues)) {
        const columnRow = this.db.prepare(`
          SELECT id, database_id, name, type, options_json, sort_order
          FROM document_database_columns
          WHERE id = ? AND database_id = ?
        `).get(columnId, entity.database_id) as DocumentDatabaseColumnRow | undefined

        if (!columnRow) {
          throw new Error('Database column not found.')
        }

        const valueText = this.serializeDocumentDatabaseFieldValue(this.mapDocumentDatabaseColumnRow(columnRow), value)
        preparedValues.push({ columnId, valueText })
      }
    }

    const updateEntity = this.db.prepare(
      'UPDATE database_entities SET title = ?, document_id = ?, updated_at = ? WHERE id = ?'
    )
    const touchEntity = this.db.prepare('UPDATE database_entities SET title = ?, updated_at = ? WHERE id = ?')
    const deleteValue = this.db.prepare('DELETE FROM database_entity_values WHERE entity_id = ? AND column_id = ?')
    const insertValue = this.db.prepare(`
      INSERT INTO database_entity_values (entity_id, column_id, value_text, updated_at)
      VALUES (?, ?, ?, ?)
    `)

    this.db.transaction(() => {
      if (documentId !== undefined) {
        updateEntity.run(title, documentId, now, entityId)
      } else if (fieldValues || titleInput !== undefined) {
        touchEntity.run(title, now, entityId)
      }

      for (const preparedValue of preparedValues) {
        deleteValue.run(entityId, preparedValue.columnId)
        if (preparedValue.valueText !== null) {
          insertValue.run(entityId, preparedValue.columnId, preparedValue.valueText, now)
        }
      }
    })()
  }

  updateDatabaseEntities(input: UpdateDatabaseEntitiesInput): void {
    this.runInTransaction(() => {
      for (const update of input.updates) {
        this.updateDatabaseEntity(update)
      }
    })
  }
  
  deleteDatabaseEntity(entityId: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM database_entity_values WHERE entity_id = ?').run(entityId)
      this.db.prepare('DELETE FROM database_entities WHERE id = ?').run(entityId)
    })()
  }

  deleteDatabaseEntities(input: DeleteDatabaseEntitiesInput): void {
    const entityIds = [...new Set(input.entityIds)]

    this.runInTransaction(() => {
      for (const entityId of entityIds) {
        const entity = this.db.prepare('SELECT id FROM database_entities WHERE id = ?').get(entityId)
        if (!entity) {
          throw new Error('Database record not found.')
        }
      }

      for (const entityId of entityIds) {
        this.deleteDatabaseEntity(entityId)
      }
    })
  }
  
  getDatabaseEntities(databaseId: string): DatabaseEntity[] {
    const rows = this.db.prepare(
      'SELECT id, database_id, title, document_id, created_at, updated_at FROM database_entities WHERE database_id = ? ORDER BY updated_at DESC'
    ).all(databaseId) as DatabaseEntityRow[]
    const fieldRows = this.db.prepare(`
      SELECT
        values_table.entity_id,
        values_table.column_id,
        values_table.value_text,
        columns.name AS column_name,
        columns.type AS column_type,
        columns.options_json,
        columns.sort_order
      FROM database_entity_values AS values_table
      INNER JOIN database_entities AS entities ON entities.id = values_table.entity_id
      INNER JOIN document_database_columns AS columns ON columns.id = values_table.column_id
      WHERE entities.database_id = ?
    `).all(databaseId) as DatabaseEntityFieldValueRow[]

    return this.mapDatabaseEntityRows(rows, fieldRows)
  }

  private mapDatabaseEntityRows(
    rows: DatabaseEntityRow[],
    fieldRows: DatabaseEntityFieldValueRow[]
  ): DatabaseEntity[] {
    const fieldValuesByEntityId = new Map<string, Record<string, DocumentDatabaseFieldValue>>()

    for (const fieldRow of fieldRows) {
      const fieldValues = fieldValuesByEntityId.get(fieldRow.entity_id) ?? {}
      const column: DocumentDatabaseColumn = {
        id: fieldRow.column_id,
        name: fieldRow.column_name,
        type: fieldRow.column_type,
        options: JSON.parse(fieldRow.options_json || '[]'),
        sortOrder: fieldRow.sort_order
      }
      fieldValues[fieldRow.column_id] = this.parseDocumentDatabaseFieldValue(column, fieldRow.value_text)
      fieldValuesByEntityId.set(fieldRow.entity_id, fieldValues)
    }

    return rows.map((row) => ({
      id: row.id,
      databaseId: row.database_id,
      title: row.title,
      documentId: row.document_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      fieldValues: fieldValuesByEntityId.get(row.id) ?? {}
    }))
  }

  private seed(): void {
    if (this.readSetting('workspace.initialized') === 'true') return
    if (this.emptyReceiver || !this.seedExamples) {
      this.getDefaultDocumentDatabaseId()
      if (this.emptyReceiver) this.saveSetting(SYNC_RECEIVER_PROFILE_KEY, 'true')
      this.saveSetting('workspace.initialized', 'true')
      return
    }
    const documentCount = (this.db.prepare('SELECT COUNT(*) AS count FROM documents').get() as CountRow).count
    if (documentCount > 0) {
      return
    }

    const homeId = randomUUID()
    const productId = randomUUID()
    const roadmapId = randomUUID()

    const insertDocument = this.db.prepare(`
      INSERT INTO documents (id, title, slug, parent_id, path, summary, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertBlock = this.db.prepare(`
      INSERT INTO blocks (id, document_id, parent_block_id, sort_order, type, content, checked, depth, tags_json, language, highlight, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertLink = this.db.prepare(`
      INSERT INTO links (id, source_document_id, target_document_id, label, created_at)
      VALUES (?, ?, ?, ?, ?)
    `)

    const seedTransaction = this.db.transaction(() => {
      const now = new Date().toISOString()
      insertDocument.run(homeId, 'Home', 'home', null, 'Home', '从第一篇记录开始，建立属于你的知识库。', 0, now, now)
      insertDocument.run(productId, 'Product', 'product', homeId, 'Home/Product', '一个项目笔记示例：整理想法、目标和下一步。', 0, now, now)
      insertDocument.run(roadmapId, 'Roadmap', 'roadmap', productId, 'Home/Product/Roadmap', '用子文档拆分计划，让每一步都有清晰的去处。', 0, now, now)

      insertBlock.run(randomUUID(), homeId, null, 0, 'heading-1', 'Home', 0, 0, '[]', null, null, now, now)
      insertBlock.run(randomUUID(), homeId, null, 1, 'paragraph', '欢迎使用 KnowBook。点击侧栏的 + 新建文档，或用“快速记录”保存一个想法。输入 / 插入标题、列表和待办，用 Ctrl/Cmd+K 查找记录。内容会自动保存到本机；这些示例文档可以自由修改或删除。', 0, 0, '[]', null, null, now, now)
      insertBlock.run(randomUUID(), productId, null, 0, 'heading-1', 'Product', 0, 0, '[]', null, null, now, now)
      insertBlock.run(randomUUID(), productId, null, 1, 'todo', '写下项目目标，并在 [[Roadmap]] 中列出下一步。', 0, 0, '[]', null, null, now, now)
      insertBlock.run(randomUUID(), roadmapId, null, 0, 'heading-1', 'Roadmap', 0, 0, '[]', null, null, now, now)
      insertBlock.run(randomUUID(), roadmapId, null, 1, 'paragraph', '从一个小目标开始，把进展、问题和决定记录在这里。你可以拖动侧栏中的文档调整层级，也可以在设置的“存储与恢复”中导出 Markdown 备份。', 0, 0, '[]', null, null, now, now)

      this.saveSetting('ai.enabled', 'true')
      this.saveSetting('ai.baseUrl', 'https://api.openai.com/v1')
      this.saveSetting('ai.model', 'gpt-4.1-mini')
      this.saveSetting('ai.autoSummaryOnSave', 'false')
    })

    seedTransaction()
  }
}
