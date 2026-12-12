import type Database from 'better-sqlite3'

// Probe the indexed siblings in one statement. Stop at the first gap, including
// a suffix currently occupied only by the document being renamed. Keep SQLite's
// ASCII NOCASE semantics for both root and nested documents.
export function nextSiblingTitle(db: Database.Database, parentId: string | null, baseTitle: string, excludeId: string | null = null): string {
  const suffix = db.prepare(`
    WITH RECURSIVE candidates(n, name) AS (
      VALUES (0, @baseTitle)
      UNION ALL
      SELECT n + 1, @baseTitle || ' ' || (n + 1)
      FROM candidates
      WHERE EXISTS (
        SELECT 1 FROM documents
        WHERE parent_id IS @parentId AND title = candidates.name COLLATE NOCASE
          AND (@excludeId IS NULL OR id != @excludeId)
      )
    )
    SELECT MAX(n) FROM candidates
  `).pluck().get({ baseTitle, parentId, excludeId }) as number
  return suffix ? `${baseTitle} ${suffix}` : baseTitle
}
