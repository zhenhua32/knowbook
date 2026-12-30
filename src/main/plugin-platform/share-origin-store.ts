import type Database from 'better-sqlite3'

// Host-only metadata. Ordinary retained settings are already classified by the
// exact schema 26/27 backup reader and are not replayed as portable knowledge.
const prefix = 'plugins.shareOrigin.v1.'

export interface PluginShareOrigin {
  /** Null keeps a merge base only. An unsigned file cannot establish source continuity. */
  sourceKey: string | null
  sourcePluginId: string
  sourceRevisionId: string
  baselineJson: string
}

function decodeOrigin(raw: string): PluginShareOrigin | null {
  try {
    const data = JSON.parse(raw)
    if ((data?.sourceKey === null || (typeof data?.sourceKey === 'string' && /^[a-f0-9]{64}$/.test(data.sourceKey))) &&
        typeof data.sourcePluginId === 'string' && typeof data.sourceRevisionId === 'string' &&
        typeof data.baselineJson === 'string') return data
  } catch { /* A damaged entry cannot nominate an upgrade target. */ }
  return null
}

export function findSharedCopies(db: Database.Database, sourceKey: string, sourcePluginId: string) {
  const candidates = db.prepare(`
    SELECT d.id, s.value FROM plugin_definitions d JOIN app_settings s ON s.key = ? || d.id
    WHERE d.source = 'dynamic' AND d.id GLOB 'shared.*' ORDER BY d.id
  `).iterate(prefix) as Iterable<{ id: string; value: string }>
  const matches: { pluginId: string; baseRevisionId: string }[] = []
  for (const row of candidates) {
    const origin = decodeOrigin(row.value)
    if (origin && origin.sourceKey === sourceKey && origin.sourcePluginId === sourcePluginId) {
      matches.push({ pluginId: row.id, baseRevisionId: origin.sourceRevisionId })
    }
  }
  return matches
}

/** A missing record denotes a legacy import. Corrupt records are never treated as missing. */
export function findUnverifiedCopies(db: Database.Database, sourcePluginId: string) {
  const candidates = db.prepare(`
    SELECT d.id, s.key, s.value FROM plugin_definitions d LEFT JOIN app_settings s ON s.key = ? || d.id
    WHERE d.source = 'dynamic' AND d.id GLOB 'shared.*' AND d.created_session_id IS NULL
      AND d.persistence_scope = 'workspace' AND d.id <> ? ORDER BY d.id
  `).iterate(prefix, sourcePluginId) as Iterable<{ id: string; key: string | null; value: string | null }>
  const matches: { pluginId: string; baseRevisionId: string | null }[] = []
  for (const row of candidates) {
    if (row.key === null) {
      matches.push({ pluginId: row.id, baseRevisionId: null })
      continue
    }
    const origin = decodeOrigin(row.value ?? '')
    if (origin?.sourceKey === null && origin.sourcePluginId === sourcePluginId) {
      matches.push({ pluginId: row.id, baseRevisionId: origin.sourceRevisionId })
    }
  }
  return matches
}

export function getShareOrigin(db: Database.Database, pluginId: string) {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(prefix + pluginId) as { value: string } | undefined
  if (!row) return null
  const origin = decodeOrigin(row.value)
  if (!origin) throw new Error('副本的来源记录损坏，请改为安装独立副本。')
  return origin
}

export function removeShareOrigin(db: Database.Database, pluginId: string) {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(prefix + pluginId)
}

export function saveShareOrigin(db: Database.Database, pluginId: string, origin: PluginShareOrigin, now: string) {
  const previous = getShareOrigin(db, pluginId)
  if (previous && (previous.sourcePluginId !== origin.sourcePluginId ||
      (previous.sourceKey !== null && previous.sourceKey !== origin.sourceKey))) {
    throw new Error('不能更换已关联的插件 ID 或替换已验证的来源。')
  }
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(prefix + pluginId, JSON.stringify(origin), now)
}

// Only the short-lived desktop build with the dedicated table needs this.
// Run on normal writable startup, never during read-only recovery inspection.
export function migratePluginShareOrigins(db: Database.Database) {
  const table = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'plugin_share_origins'")
    .get() as { sql: string } | undefined
  if (!table) return
  const expected = `CREATE TABLE plugin_share_origins (
  plugin_id TEXT PRIMARY KEY REFERENCES plugin_definitions(id) ON DELETE CASCADE,
  source_key TEXT NOT NULL,
  source_plugin_id TEXT NOT NULL,
  source_revision_id TEXT NOT NULL,
  baseline_json TEXT NOT NULL
)`
  if (table.sql.replace(/\s+/g, ' ') !== expected.replace(/\s+/g, ' ')) {
    throw new Error('Unexpected plugin_share_origins schema. The original table was retained.')
  }
  db.transaction(() => {
    // No conflict overwrite. A conflicting destination must preserve both originals.
    db.prepare(`
      INSERT INTO app_settings (key, value, updated_at)
      SELECT ? || plugin_id, json_object('sourceKey', source_key, 'sourcePluginId', source_plugin_id,
        'sourceRevisionId', source_revision_id, 'baselineJson', baseline_json), ?
      FROM plugin_share_origins
    `).run(prefix, new Date().toISOString())
    db.exec('DROP TABLE plugin_share_origins')
  })()
}
