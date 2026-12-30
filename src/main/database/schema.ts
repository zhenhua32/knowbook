// FTS UNINDEXED IDs cannot support point deletes. Stable lookup row IDs avoid
// scanning every block on an edit and remain valid across database VACUUM.
export const searchIndexSchema = `
CREATE TABLE IF NOT EXISTS document_search_ids (
  search_rowid INTEGER PRIMARY KEY,
  document_id TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS block_search_ids (
  search_rowid INTEGER PRIMARY KEY,
  block_id TEXT NOT NULL UNIQUE
);

CREATE TRIGGER IF NOT EXISTS trg_document_search_insert
AFTER INSERT ON documents BEGIN
  INSERT INTO document_search_ids(document_id) VALUES (new.id);
  INSERT INTO document_search(rowid, document_id, title, path, summary)
  VALUES ((SELECT search_rowid FROM document_search_ids WHERE document_id = new.id), new.id, new.title, new.path, new.summary);
END;

CREATE TRIGGER IF NOT EXISTS trg_document_search_update
AFTER UPDATE OF title, path, summary ON documents BEGIN
  DELETE FROM document_search WHERE rowid = (SELECT search_rowid FROM document_search_ids WHERE document_id = old.id);
  INSERT INTO document_search(rowid, document_id, title, path, summary)
  VALUES ((SELECT search_rowid FROM document_search_ids WHERE document_id = old.id), new.id, new.title, new.path, new.summary);
END;

CREATE TRIGGER IF NOT EXISTS trg_document_search_delete
AFTER DELETE ON documents BEGIN
  DELETE FROM document_search WHERE rowid = (SELECT search_rowid FROM document_search_ids WHERE document_id = old.id);
  DELETE FROM document_search_ids WHERE document_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_block_search_insert
AFTER INSERT ON blocks BEGIN
  INSERT INTO block_search_ids(block_id) VALUES (new.id);
  INSERT INTO block_search(rowid, block_id, document_id, content)
  VALUES ((SELECT search_rowid FROM block_search_ids WHERE block_id = new.id), new.id, new.document_id, new.content);
END;

CREATE TRIGGER IF NOT EXISTS trg_block_search_update
AFTER UPDATE OF document_id, content ON blocks BEGIN
  DELETE FROM block_search WHERE rowid = (SELECT search_rowid FROM block_search_ids WHERE block_id = old.id);
  INSERT INTO block_search(rowid, block_id, document_id, content)
  VALUES ((SELECT search_rowid FROM block_search_ids WHERE block_id = old.id), new.id, new.document_id, new.content);
END;

CREATE TRIGGER IF NOT EXISTS trg_block_search_delete
AFTER DELETE ON blocks BEGIN
  DELETE FROM block_search WHERE rowid = (SELECT search_rowid FROM block_search_ids WHERE block_id = old.id);
  DELETE FROM block_search_ids WHERE block_id = old.id;
END;
`

// Shared verbatim with Store initialization and the private restore writer.
export const databaseEntityConstraintSchema = `
      CREATE TRIGGER IF NOT EXISTS trg_document_database_columns_database_id_insert
      BEFORE INSERT ON document_database_columns
      FOR EACH ROW
      WHEN NEW.database_id IS NULL OR trim(NEW.database_id) = ''
      BEGIN
        SELECT RAISE(ABORT, 'Database id is required.');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_document_database_columns_database_id_update
      BEFORE UPDATE OF database_id ON document_database_columns
      FOR EACH ROW
      WHEN NEW.database_id IS NULL OR trim(NEW.database_id) = ''
      BEGIN
        SELECT RAISE(ABORT, 'Database id is required.');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_database_entities_document_unique_insert
      BEFORE INSERT ON database_entities
      FOR EACH ROW
      WHEN NEW.document_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM database_entities
        WHERE database_id = NEW.database_id AND document_id = NEW.document_id
      )
      BEGIN
        SELECT RAISE(ABORT, 'A database record already exists for this document in this database.');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_database_entities_document_unique_update
      BEFORE UPDATE OF database_id, document_id ON database_entities
      FOR EACH ROW
      WHEN NEW.document_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM database_entities
        WHERE database_id = NEW.database_id
          AND document_id = NEW.document_id
          AND id != OLD.id
      )
      BEGIN
        SELECT RAISE(ABORT, 'A database record already exists for this document in this database.');
      END;
    `

// Original schema3 migration SQL, including its initial count update.
// Store executes it verbatim; private stage validation extracts only CREATE TRIGGER DDL.
export const documentStatisticsSchema = `
      UPDATE documents
      SET
        block_count = (SELECT COUNT(*) FROM blocks WHERE blocks.document_id = documents.id),
        link_count = (SELECT COUNT(*) FROM links WHERE links.source_document_id = documents.id),
        child_count = (SELECT COUNT(*) FROM documents AS children WHERE children.parent_id = documents.id);

      CREATE TRIGGER IF NOT EXISTS trg_document_stats_block_insert
      AFTER INSERT ON blocks BEGIN
        UPDATE documents SET block_count = block_count + 1 WHERE id = new.document_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_document_stats_block_delete
      AFTER DELETE ON blocks BEGIN
        UPDATE documents SET block_count = MAX(0, block_count - 1) WHERE id = old.document_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_document_stats_block_move
      AFTER UPDATE OF document_id ON blocks
      WHEN old.document_id != new.document_id BEGIN
        UPDATE documents SET block_count = MAX(0, block_count - 1) WHERE id = old.document_id;
        UPDATE documents SET block_count = block_count + 1 WHERE id = new.document_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_document_stats_link_insert
      AFTER INSERT ON links BEGIN
        UPDATE documents SET link_count = link_count + 1 WHERE id = new.source_document_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_document_stats_link_delete
      AFTER DELETE ON links BEGIN
        UPDATE documents SET link_count = MAX(0, link_count - 1) WHERE id = old.source_document_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_document_stats_link_move
      AFTER UPDATE OF source_document_id ON links
      WHEN old.source_document_id != new.source_document_id BEGIN
        UPDATE documents SET link_count = MAX(0, link_count - 1) WHERE id = old.source_document_id;
        UPDATE documents SET link_count = link_count + 1 WHERE id = new.source_document_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_document_stats_child_insert
      AFTER INSERT ON documents
      WHEN new.parent_id IS NOT NULL BEGIN
        UPDATE documents SET child_count = child_count + 1 WHERE id = new.parent_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_document_stats_child_delete
      AFTER DELETE ON documents
      WHEN old.parent_id IS NOT NULL BEGIN
        UPDATE documents SET child_count = MAX(0, child_count - 1) WHERE id = old.parent_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_document_stats_child_move
      AFTER UPDATE OF parent_id ON documents
      WHEN old.parent_id IS NOT new.parent_id BEGIN
        UPDATE documents SET child_count = MAX(0, child_count - 1) WHERE id = old.parent_id;
        UPDATE documents SET child_count = child_count + 1 WHERE id = new.parent_id;
      END;
    `

export const appSchema = `
CREATE TABLE IF NOT EXISTS document_history (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  title TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  content_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_document_history_document ON document_history(document_id, created_at DESC);
CREATE TABLE IF NOT EXISTS document_trash (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  path TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  parent_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  path TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  block_count INTEGER NOT NULL DEFAULT 0,
  link_count INTEGER NOT NULL DEFAULT 0,
  child_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_documents_parent_id ON documents(parent_id);
CREATE INDEX IF NOT EXISTS idx_documents_path ON documents(path);
CREATE INDEX IF NOT EXISTS idx_documents_title ON documents(title);
CREATE INDEX IF NOT EXISTS idx_documents_title_nocase_parent ON documents(title COLLATE NOCASE, parent_id);
CREATE INDEX IF NOT EXISTS idx_documents_path_nocase ON documents(path COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_documents_suggestion_order ON documents(length(path), path);

CREATE TABLE IF NOT EXISTS blocks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  parent_block_id TEXT REFERENCES blocks(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL,
  type TEXT NOT NULL,
  content TEXT NOT NULL,
  checked INTEGER NOT NULL DEFAULT 0,
  depth INTEGER NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL DEFAULT '[]',
  language TEXT,
  highlight TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blocks_document_id ON blocks(document_id);
CREATE INDEX IF NOT EXISTS idx_blocks_parent_block_id ON blocks(parent_block_id);
CREATE INDEX IF NOT EXISTS idx_blocks_synced_document ON blocks(document_id) WHERE type = 'synced-block';

CREATE TABLE IF NOT EXISTS document_block_routes (
  document_path TEXT NOT NULL,
  block_id TEXT NOT NULL REFERENCES blocks(id) ON DELETE CASCADE,
  PRIMARY KEY (document_path, block_id)
);
CREATE TABLE IF NOT EXISTS document_block_moves (
  id TEXT PRIMARY KEY,
  source_document_id TEXT NOT NULL,
  target_document_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('applied', 'undone')),
  moved_ids_json TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  expected_versions_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_document_block_moves_source ON document_block_moves(source_document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_document_block_moves_target ON document_block_moves(target_document_id, created_at DESC);

-- Restore provenance survives missing target objects and deliberately missing
-- references. No target FK may cascade away its identity reservation.
CREATE TABLE IF NOT EXISTS backup_restore_identities (
  lineage TEXT NOT NULL,
  kind TEXT NOT NULL,
  source_database_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('live', 'missing')),
  target_id TEXT NOT NULL,
  PRIMARY KEY (lineage, kind, source_database_id, source_id, state)
);

CREATE VIRTUAL TABLE IF NOT EXISTS document_search USING fts5(
  document_id UNINDEXED,
  title,
  path,
  summary,
  tokenize='trigram'
);

CREATE VIRTUAL TABLE IF NOT EXISTS block_search USING fts5(
  block_id UNINDEXED,
  document_id UNINDEXED,
  content,
  tokenize='trigram'
);

${searchIndexSchema}

CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  source_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  target_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_links_source_document_id ON links(source_document_id);
CREATE INDEX IF NOT EXISTS idx_links_target_document_id ON links(target_document_id);

CREATE TABLE IF NOT EXISTS markdown_link_sources (
  source_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  source_block_id TEXT NOT NULL REFERENCES blocks(id) ON DELETE CASCADE,
  source_offset INTEGER NOT NULL,
  url TEXT NOT NULL,
  kind TEXT NOT NULL,
  target_path TEXT,
  fragment TEXT,
  PRIMARY KEY (source_block_id, source_offset)
);
CREATE INDEX IF NOT EXISTS idx_markdown_links_source ON markdown_link_sources(source_document_id);
CREATE INDEX IF NOT EXISTS idx_markdown_links_target ON markdown_link_sources(target_path);

CREATE TABLE IF NOT EXISTS databases (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS database_saved_views (
  id TEXT PRIMARY KEY,
  database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  filter_query TEXT NOT NULL DEFAULT '',
  filter_scope TEXT NOT NULL DEFAULT '',
  sort_mode TEXT NOT NULL DEFAULT 'updated-desc',
  view_mode TEXT NOT NULL DEFAULT 'cards',
  config_json TEXT NOT NULL DEFAULT '{}',
  config_version INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_database_saved_views_database_name
  ON database_saved_views(database_id, name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS document_database_columns (
  id TEXT PRIMARY KEY,
  database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_document_database_columns_sort_order ON document_database_columns(sort_order);

CREATE TABLE IF NOT EXISTS database_entities (
  id TEXT PRIMARY KEY,
  database_id TEXT NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS database_entity_values (
  entity_id TEXT NOT NULL REFERENCES database_entities(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL REFERENCES document_database_columns(id) ON DELETE CASCADE,
  value_text TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (entity_id, column_id)
);

CREATE TABLE IF NOT EXISTS document_database_values (
  document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL REFERENCES document_database_columns(id) ON DELETE CASCADE,
  value_text TEXT,
  updated_at TEXT NOT NULL,
  entity_id TEXT REFERENCES database_entities(id) ON DELETE CASCADE,
  PRIMARY KEY (document_id, column_id)
);

CREATE TABLE IF NOT EXISTS workspace_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  details_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_workspace_events_created_at ON workspace_events(created_at);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plugin_definitions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source TEXT NOT NULL,
  persistence_scope TEXT NOT NULL,
  created_session_id TEXT,
  current_revision_id TEXT,
  pending_revision_id TEXT,
  active_run_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plugin_share_origins (
  plugin_id TEXT PRIMARY KEY REFERENCES plugin_definitions(id) ON DELETE CASCADE,
  source_key TEXT NOT NULL,
  source_plugin_id TEXT NOT NULL,
  source_revision_id TEXT NOT NULL,
  baseline_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plugin_share_source ON plugin_share_origins(source_key, source_plugin_id);

CREATE TABLE IF NOT EXISTS plugin_revisions (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL REFERENCES plugin_definitions(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  previous_revision_id TEXT REFERENCES plugin_revisions(id) ON DELETE SET NULL,
  manifest_json TEXT NOT NULL,
  requested_permissions_json TEXT NOT NULL DEFAULT '[]',
  api_version TEXT NOT NULL,
  state_schema_version INTEGER,
  size_bytes INTEGER NOT NULL,
  static_check_status TEXT NOT NULL,
  static_check_json TEXT NOT NULL DEFAULT '[]',
  generated_by_session_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(plugin_id, content_hash)
);

CREATE INDEX IF NOT EXISTS idx_plugin_revisions_plugin_created
  ON plugin_revisions(plugin_id, created_at DESC);

CREATE TABLE IF NOT EXISTS plugin_installations (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL REFERENCES plugin_definitions(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL,
  workspace_id TEXT,
  session_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  current_revision_id TEXT REFERENCES plugin_revisions(id) ON DELETE SET NULL,
  pending_revision_id TEXT REFERENCES plugin_revisions(id) ON DELETE SET NULL,
  active_run_id TEXT REFERENCES plugin_runs(id) ON DELETE SET NULL,
  current_grant_set_id TEXT REFERENCES plugin_grants(id) ON DELETE SET NULL,
  pending_grant_set_id TEXT REFERENCES plugin_grants(id) ON DELETE SET NULL,
  last_error_json TEXT,
  quarantined INTEGER NOT NULL DEFAULT 0,
  violation_count INTEGER NOT NULL DEFAULT 0,
  quarantine_reason_json TEXT,
  quarantined_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_plugin_installations_scope
  ON plugin_installations(
    plugin_id,
    scope_kind,
    ifnull(workspace_id, ''),
    ifnull(session_id, '')
  );

CREATE INDEX IF NOT EXISTS idx_plugin_installations_restore
  ON plugin_installations(scope_kind, workspace_id, enabled, current_revision_id);

CREATE TABLE IF NOT EXISTS plugin_grants (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL REFERENCES plugin_definitions(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES plugin_revisions(id) ON DELETE CASCADE,
  installation_id TEXT REFERENCES plugin_installations(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL,
  workspace_id TEXT,
  session_id TEXT,
  grants_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_plugin_grants_revision_status
  ON plugin_grants(revision_id, status);
CREATE INDEX IF NOT EXISTS idx_plugin_grants_installation_status
  ON plugin_grants(installation_id, status);

CREATE TABLE IF NOT EXISTS plugin_runs (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL REFERENCES plugin_definitions(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES plugin_revisions(id) ON DELETE CASCADE,
  installation_id TEXT REFERENCES plugin_installations(id) ON DELETE SET NULL,
  grant_set_id TEXT NOT NULL REFERENCES plugin_grants(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL,
  workspace_id TEXT,
  session_id TEXT,
  epoch INTEGER,
  status TEXT NOT NULL,
  error_json TEXT,
  started_at TEXT NOT NULL,
  ready_at TEXT,
  stopped_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_runs_plugin_started
  ON plugin_runs(plugin_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_plugin_runs_status
  ON plugin_runs(status);

CREATE TABLE IF NOT EXISTS plugin_state (
  plugin_id TEXT NOT NULL REFERENCES plugin_definitions(id) ON DELETE CASCADE,
  scope_key TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (plugin_id, scope_key)
);

CREATE TABLE IF NOT EXISTS plugin_state_snapshots (
  id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL REFERENCES plugin_installations(id) ON DELETE CASCADE,
  from_revision_id TEXT NOT NULL REFERENCES plugin_revisions(id) ON DELETE CASCADE,
  to_revision_id TEXT NOT NULL REFERENCES plugin_revisions(id) ON DELETE CASCADE,
  schema_version INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_state_snapshots_rollback
  ON plugin_state_snapshots(installation_id, from_revision_id, created_at DESC);

CREATE TABLE IF NOT EXISTS plugin_logs (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL REFERENCES plugin_definitions(id) ON DELETE CASCADE,
  revision_id TEXT REFERENCES plugin_revisions(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES plugin_runs(id) ON DELETE SET NULL,
  level TEXT NOT NULL,
  event TEXT NOT NULL,
  message TEXT NOT NULL,
  data_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_logs_plugin_created
  ON plugin_logs(plugin_id, created_at DESC);

CREATE TABLE IF NOT EXISTS system_plugin_install_requests (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  publisher TEXT NOT NULL,
  artifact_sha256 TEXT NOT NULL,
  system_permissions_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL,
  restart_required INTEGER NOT NULL DEFAULT 1,
  staged_artifact_path TEXT,
  computed_artifact_sha256 TEXT,
  manifest_snapshot_json TEXT,
  dependency_plan_json TEXT,
  confirmation_version INTEGER,
  installation_id TEXT,
  error_json TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_system_plugin_install_status
  ON system_plugin_install_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS system_plugin_packages (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  version TEXT NOT NULL,
  publisher TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  artifact_path TEXT NOT NULL,
  manifest_snapshot_json TEXT NOT NULL,
  file_manifest_json TEXT NOT NULL,
  runtime_fingerprint_json TEXT,
  status TEXT NOT NULL,
  source_request_id TEXT REFERENCES system_plugin_install_requests(id) ON DELETE SET NULL,
  error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  UNIQUE(plugin_id, content_hash)
);

CREATE INDEX IF NOT EXISTS idx_system_plugin_packages_plugin_created
  ON system_plugin_packages(plugin_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_plugin_packages_status
  ON system_plugin_packages(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS system_plugin_installations (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 0,
  auto_start INTEGER NOT NULL DEFAULT 0,
  safe_mode_disabled INTEGER NOT NULL DEFAULT 0,
  preserve_data_on_uninstall INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  current_package_id TEXT REFERENCES system_plugin_packages(id) ON DELETE RESTRICT,
  pending_package_id TEXT REFERENCES system_plugin_packages(id) ON DELETE RESTRICT,
  last_error_json TEXT,
  backup_path TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_plugin_installations_restore
  ON system_plugin_installations(enabled, safe_mode_disabled, auto_start, status);

CREATE TABLE IF NOT EXISTS system_plugin_runs (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  installation_id TEXT NOT NULL REFERENCES system_plugin_installations(id) ON DELETE CASCADE,
  package_id TEXT NOT NULL REFERENCES system_plugin_packages(id) ON DELETE RESTRICT,
  component TEXT NOT NULL,
  status TEXT NOT NULL,
  pid INTEGER,
  exit_code INTEGER,
  exit_signal TEXT,
  restart_count INTEGER NOT NULL DEFAULT 0,
  health_json TEXT,
  error_json TEXT,
  log_path TEXT,
  started_at TEXT NOT NULL,
  ready_at TEXT,
  last_heartbeat_at TEXT,
  stopped_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_plugin_runs_installation_started
  ON system_plugin_runs(installation_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_plugin_runs_status
  ON system_plugin_runs(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS system_plugin_audit (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  installation_id TEXT REFERENCES system_plugin_installations(id) ON DELETE SET NULL,
  package_id TEXT REFERENCES system_plugin_packages(id) ON DELETE SET NULL,
  request_id TEXT REFERENCES system_plugin_install_requests(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES system_plugin_runs(id) ON DELETE SET NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL,
  details_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_plugin_audit_plugin_created
  ON system_plugin_audit(plugin_id, created_at DESC);

CREATE TABLE IF NOT EXISTS system_plugin_dependency_jobs (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  package_id TEXT NOT NULL REFERENCES system_plugin_packages(id) ON DELETE CASCADE,
  installation_id TEXT REFERENCES system_plugin_installations(id) ON DELETE SET NULL,
  request_id TEXT REFERENCES system_plugin_install_requests(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  package_manager TEXT NOT NULL,
  command_json TEXT NOT NULL,
  status TEXT NOT NULL,
  pid INTEGER,
  exit_code INTEGER,
  log_path TEXT,
  error_json TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_plugin_dependency_jobs_package_created
  ON system_plugin_dependency_jobs(package_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_system_plugin_dependency_jobs_status
  ON system_plugin_dependency_jobs(status, updated_at ASC);

CREATE TABLE IF NOT EXISTS system_plugin_crash_markers (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  installation_id TEXT NOT NULL REFERENCES system_plugin_installations(id) ON DELETE CASCADE,
  package_id TEXT NOT NULL REFERENCES system_plugin_packages(id) ON DELETE RESTRICT,
  run_id TEXT REFERENCES system_plugin_runs(id) ON DELETE SET NULL,
  phase TEXT NOT NULL,
  state TEXT NOT NULL,
  error_json TEXT,
  recovery_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  cleared_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_system_plugin_crash_markers_installation_created
  ON system_plugin_crash_markers(installation_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_system_plugin_crash_markers_active_phase
  ON system_plugin_crash_markers(installation_id, phase)
  WHERE cleared_at IS NULL;

CREATE TABLE IF NOT EXISTS system_plugin_os_persistence (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL UNIQUE,
  installation_id TEXT NOT NULL UNIQUE REFERENCES system_plugin_installations(id) ON DELETE CASCADE,
  package_id TEXT NOT NULL REFERENCES system_plugin_packages(id) ON DELETE RESTRICT,
  revision_hash TEXT NOT NULL,
  service_id TEXT NOT NULL,
  method TEXT NOT NULL,
  command_json TEXT NOT NULL,
  descriptor_json TEXT NOT NULL,
  status TEXT NOT NULL,
  error_json TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_plugin_os_persistence_status
  ON system_plugin_os_persistence(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS assistant_sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  title TEXT NOT NULL,
  active_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  model_config_json TEXT NOT NULL,
  status TEXT NOT NULL,
  active_turn_id TEXT,
  next_seq INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assistant_sessions_updated
  ON assistant_sessions(updated_at DESC);

CREATE TABLE IF NOT EXISTS assistant_events (
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  surface TEXT NOT NULL,
  turn_id TEXT,
  step_id TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (session_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_assistant_events_session_type
  ON assistant_events(session_id, type, seq);
`
