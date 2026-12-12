import type Database from 'better-sqlite3'
import { createHash } from 'node:crypto'

/** One cached digest per open Store. Any local write (including triggers),
 * schema change or commit from another connection forces a full read.
 * Never publish a digest from a caller's transaction: total_changes() does
 * not rewind on ROLLBACK, so it cannot distinguish that snapshot afterwards. */
export function createBackupRevisionReader(db: Database.Database): () => string {
  const changes = db.prepare('SELECT total_changes()').safeIntegers().pluck()
  let last: { changes: bigint; schema: number; data: number; digest: string } | undefined
  const readCommitted = db.transaction(() => {
    // Read all tokens and, on a miss, the original bytes in one snapshot.
    const schema = db.pragma('main.schema_version', { simple: true }) as number
    const data = db.pragma('main.data_version', { simple: true }) as number
    const count = changes.get() as bigint
    if (last && last.changes === count && last.schema === schema && last.data === data) return last.digest
    const digest = readCanonicalBackupRevision(db)
    last = { changes: count, schema, data, digest }
    return digest
  })
  return () => db.inTransaction ? readCanonicalBackupRevision(db) : readCommitted()
}

/** Full original SQL business/history/effective-owner revision. Only this
 * producer's own publication state is excluded: backup must not self-trigger. */
export function readCanonicalBackupRevision(db: Database.Database): string {
  if (!db.open) throw new Error('Backup revision requires the actual open database.')
  if (!db.inTransaction) return db.transaction(() => readCanonicalBackupRevision(db))()
  const hash = createHash('sha256').update('knowbook.canonical-backup-content-revision.v1\0')
  function rows(table: string, condition = '', columns?: string[]): void {
    const names = columns ?? (db.prepare('PRAGMA main.table_info(' + table + ')').all() as Array<{name:string}>).map(row => row.name)
    // Send each value across the native boundary only once. TEXT needs the
    // exact bytes, including non-UTF8 data. Keep INTEGER and REAL numeric.
    const query = names.flatMap(name => [`typeof(${name})`,
      `CASE WHEN typeof(${name}) = 'text' THEN CAST(${name} AS BLOB) ELSE ${name} END`]).join(',')
    hash.update(JSON.stringify([table, names]) + '\0')
    const statement = db.prepare('SELECT ' + query + ' FROM main.' + table + condition + ' ORDER BY rowid').safeIntegers().raw()
    for (const row of statement.iterate() as Iterable<unknown[]>) {
      const values = names.map((_, index) => {
        const type = row[2 * index], value = row[2 * index + 1]
        if (type === 'null') return [type]
        if (type === 'text' || type === 'blob') {
          if (!Buffer.isBuffer(value)) throw new Error('Backup revision original bytes unavailable.')
          return [type, value.toString('base64')]
        }
        if (type === 'integer' && typeof value === 'bigint' || type === 'real' && typeof value === 'number') return [type, value.toString()]
        throw new Error('Backup revision encountered an unexpected SQL storage class.')
      })
      hash.update(JSON.stringify(values) + '\0')
    }
  }
  for (const table of ['documents','blocks','databases','document_database_columns','database_saved_views','database_entities','database_entity_values','document_database_values',
    'synced_workspace_state','synced_groups','synced_group_blocks','synced_instances','block_identities','synced_operations','synced_group_history',
    'synced_host_history','synced_host_history_documents','synced_host_history_state','synced_group_pins','synced_group_retirements']) rows(table)
  // Claim/confirmation change only exposure_state/state_version/updated_at.
  rows('synced_group_lifecycle', '', ['group_id','creation_id','state','create_history_id','activation_revision','activation_topology_revision','activation_hash','activation_instances_json','created_at'])
  rows('synced_exposure_attempts', " WHERE channel <> 'backup-v3'")
  rows('synced_group_exposure_members', " WHERE attempt_id IN (SELECT id FROM main.synced_exposure_attempts WHERE channel <> 'backup-v3')")
  rows('app_settings', " WHERE key='database.defaultId' OR (substr(key,1,7)='synced.' AND substr(key,1,17)<>'synced.backup.v3.' )")
  return hash.digest('hex')
}
