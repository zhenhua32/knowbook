import type Database from 'better-sqlite3'
import type { DocumentSuggestion } from '@shared/contracts'

type Query = { query: string; exclude: string | null; prefix: string }
type RankedQuery = Query & { remaining: number }

/** Reuse compiled statements per Store, with fresh rows for each keystroke. */
export function prepareDocumentSuggestions(db: Database.Database) {
  const empty = db.prepare<{ exclude: string | null }, DocumentSuggestion>(`
    SELECT id, title, path FROM documents
    WHERE @exclude IS NULL OR id != @exclude
    ORDER BY length(path), path LIMIT 8
  `)
  const phrase = db.prepare<Query & { match: string }, DocumentSuggestion>(`
    SELECT document_id AS id, title, path FROM document_search
    WHERE document_search MATCH @match AND (@exclude IS NULL OR document_id != @exclude)
    ORDER BY CASE WHEN title = @query THEN 0 WHEN path = @query THEN 1
      WHEN title LIKE @prefix ESCAPE '\\' THEN 2 ELSE 3 END, length(path), path
    LIMIT 8
  `)
  const exact = db.prepare<Query, DocumentSuggestion>(`
    SELECT id, title, path FROM documents
    WHERE (title = @query OR path = @query) AND (@exclude IS NULL OR id != @exclude)
    ORDER BY title = @query DESC, length(path), path LIMIT 8
  `)
  // Probe the title index for a miss. For hits, unary + keeps SQLite on
  // the display-order index so it need not sort every title in the range.
  const hasPrefix = db.prepare<Query>(`SELECT 1 FROM documents WHERE title LIKE @prefix ESCAPE '\\' LIMIT 1`)
  const prefix = db.prepare<RankedQuery, DocumentSuggestion>(`
    SELECT id, title, path FROM documents
    WHERE +title LIKE @prefix ESCAPE '\\' AND title != @query AND path != @query
      AND (@exclude IS NULL OR id != @exclude)
    ORDER BY length(path), path LIMIT @remaining
  `)
  const other = db.prepare<RankedQuery & { contains: string }, DocumentSuggestion>(`
    SELECT id, title, path FROM documents
    WHERE (title LIKE @contains ESCAPE '\\' OR path LIKE @contains ESCAPE '\\')
      AND title NOT LIKE @prefix ESCAPE '\\' AND path != @query
      AND (@exclude IS NULL OR id != @exclude)
    ORDER BY length(path), path LIMIT @remaining
  `)
  // Trigram FTS cannot narrow a short query. Fill each rank in the same
  // snapshot, stopping as soon as the eight highest ranked hits are known.
  const short = db.transaction((params: Query) => {
    const entries = exact.all(params)
    if (entries.length < 8 && hasPrefix.get(params)) {
      entries.push(...prefix.all({ ...params, remaining: 8 - entries.length }))
    }
    if (entries.length < 8) {
      entries.push(...other.all({ ...params, contains: '%' + params.prefix, remaining: 8 - entries.length }))
    }
    return entries
  })
  return (query: string, exclude: string | null, match: string | null, prefix: string) => {
    if (!query) return empty.all({ exclude })
    if (match) return phrase.all({ query, exclude, match, prefix })
    return short({ query, exclude, prefix })
  }
}
