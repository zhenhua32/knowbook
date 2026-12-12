import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { KnowbookStore } from '../src/main/database/store'
import { writeSyncedBackupV3 } from '../src/main/backup/v3-export'
import { readCanonicalBackupRevision } from '../src/main/database/canonical-backup-revision'
import { readConfirmedSyncedBackupV3PublicationOwned } from '../src/main/database/synced-backup-v3-publication-read'
import { withV3Fixture, randomUUID, snapshot } from './helpers/synced-backup-v3-fixture'
import { editCreatedGroup } from './helpers/synced-host-command-create-fixture'

test('idle checks never reuse an uncommitted, externally changed or schema-stale backup revision', () => {
  const root = mkdtempSync(join(tmpdir(), 'knowbook-revision-'))
  const file = join(root, 'main.db')
  const store = KnowbookStore.openCanonicalRuntime(file, false)
  const other = new Database(file)
  try {
    const db = store.getUnsafeDatabaseHandle()
    const id = store.createDocument(null)
    const initial = store.getBackupRevision()
    assert.equal(store.getBackupRevision(), initial)
    assert.equal(initial, readCanonicalBackupRevision(other))
    // Keep both counts and timestamps identical. A rollback does not rewind
    // SQLite's change counter, even if a digest was requested inside it.
    assert.throws(() => store.runInTransaction(() => {
      db.prepare("UPDATE documents SET summary = 'draft' WHERE id = ?").run(id)
      const draft = store.getBackupRevision()
      assert.notEqual(draft, initial)
      assert.equal(draft, readCanonicalBackupRevision(db))
      throw new Error('undo draft')
    }), /undo draft/)
    assert.equal(store.getBackupRevision(), initial)
    other.prepare("UPDATE documents SET summary = 'external' WHERE id = ?").run(id)
    const external = store.getBackupRevision()
    assert.notEqual(external, initial)
    assert.equal(external, readCanonicalBackupRevision(other))
    db.prepare("UPDATE documents SET summary = 'local' WHERE id = ?").run(id)
    const local = store.getBackupRevision()
    assert.notEqual(local, external)
    assert.equal(local, readCanonicalBackupRevision(other))
    db.exec('ALTER TABLE documents ADD COLUMN extra TEXT')
    const extended = store.getBackupRevision()
    assert.notEqual(extended, local)
    assert.equal(extended, readCanonicalBackupRevision(other))
    // Distinct raw bytes that both decode to the same JS replacement character.
    db.exec("UPDATE documents SET extra = CAST(x'ff' AS TEXT)")
    const raw = store.getBackupRevision()
    db.exec("UPDATE documents SET extra = CAST(x'fe' AS TEXT)")
    assert.notEqual(store.getBackupRevision(), raw)
    assert.equal(store.getBackupRevision(), readCanonicalBackupRevision(other))
  } finally {
    other.close()
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  }
})

test('complete runtime backup revision sees true canonical-only edits and CAS while its own actual V3 publication does not self-invalidate', () => withV3Fixture(f => {
  const store = KnowbookStore.openCanonicalRuntime(f.file)
  try {
    const db = store.getUnsafeDatabaseHandle(), first = store.getBackupRevision()
    const ordinaryBefore = db.prepare('SELECT id,updated_at FROM documents ORDER BY id').all()
    const saved = editCreatedGroup(db, f.groupId)
    assert.equal(saved.status, 'saved')
    assert.deepEqual(db.prepare('SELECT id,updated_at FROM documents ORDER BY id').all(), ordinaryBefore, 'Only the canonical body/CAS/history changed')
    const second = store.getBackupRevision()
    assert.notEqual(second, first)
    assert.equal(second, readCanonicalBackupRevision(f.connect()), 'Independent native SQL snapshot reads the same complete revision')
    const snapshotId = randomUUID()
    writeSyncedBackupV3(db, {userDataRoot:f.userDataRoot,destination:f.destination,snapshotId})
    assert.equal(store.getBackupRevision(), second, 'Actual exposure/confirmed claim metadata does not start another identical backup')
    const hash = store.readConfirmedCanonicalBackup(snapshotId, f.destination)
    assert.match(hash, /^[a-f0-9]{64}$/)
    assert.throws(() => store.readConfirmedCanonicalBackup(snapshotId, f.destination + '-other'), /exact confirmed/)
    assert.throws(() => store.readConfirmedCanonicalBackup(randomUUID(), f.destination), /exact confirmed/)
    const connection = f.connect()
    assert.equal(connection.transaction(() => readConfirmedSyncedBackupV3PublicationOwned(connection, snapshotId, f.destination))(), hash)
    assert.equal(snapshot(db, f.groupId).revision, saved.snapshot.revision)
  } finally { store.destroy() }
}))
