interface SearchTerm {
  term: string
  weight: number
  compact: boolean
}

const CJK_CHARACTER_RE = /[\u3400-\u9fff]/u

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

function buildCompactSearchText(value: string): string {
  return normalizeSearchText(value).replace(/[\s\p{P}\p{S}]+/gu, '')
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) {
    return 0
  }

  let count = 0
  let index = haystack.indexOf(needle)
  while (index !== -1) {
    count += 1
    index = haystack.indexOf(needle, index + needle.length)
  }
  return count
}

function upsertTerm(terms: Map<string, SearchTerm>, term: string, weight: number, compact: boolean): void {
  if (!term) {
    return
  }

  const key = `${compact ? 'compact' : 'plain'}:${term}`
  const existing = terms.get(key)
  if (!existing || existing.weight < weight) {
    terms.set(key, { term, weight, compact })
  }
}

function buildSearchTerms(query: string): SearchTerm[] {
  const normalizedQuery = normalizeSearchText(query)
  if (!normalizedQuery) {
    return []
  }

  const terms = new Map<string, SearchTerm>()
  normalizedQuery
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .forEach((word) => upsertTerm(terms, word, Math.min(word.length, 8), false))

  const compactQuery = buildCompactSearchText(normalizedQuery)
  if (compactQuery.length > 1 && CJK_CHARACTER_RE.test(compactQuery)) {
    upsertTerm(terms, compactQuery, Math.min(compactQuery.length * 1.25, 10), true)

    for (let index = 0; index < compactQuery.length - 1; index += 1) {
      upsertTerm(terms, compactQuery.slice(index, index + 2), 1.25, true)
    }
  }

  return [...terms.values()]
}

export function scoreKeywordSearchCandidate(query: string, text: string): number {
  const normalizedText = normalizeSearchText(text)
  if (!normalizedText) {
    return 0
  }

  const terms = buildSearchTerms(query)
  if (terms.length === 0) {
    return 0
  }

  const compactText = buildCompactSearchText(normalizedText)
  const totalWeight = terms.reduce((sum, term) => sum + term.weight, 0)
  let matchedWeight = 0
  let repetitionBonus = 0

  for (const term of terms) {
    const haystack = term.compact ? compactText : normalizedText
    const matches = countOccurrences(haystack, term.term)
    if (matches === 0) {
      continue
    }

    matchedWeight += term.weight
    repetitionBonus += Math.min(matches - 1, 2) * term.weight * 0.15
  }

  if (matchedWeight === 0 || totalWeight === 0) {
    return 0
  }

  return Number(Math.min((matchedWeight + repetitionBonus) / totalWeight, 1).toFixed(3))
}

const QUESTION_WORDS = /请问|请告诉我|请帮我|我想知道|查一下|是什么|是多少|为什么|什么时候|有哪些|什么|如何|怎么|多少|是否|哪个|哪里|的|吗|呢|[？?！，。；、：,:;!\s]+/u
const COMMON_ENGLISH = /^(?:a|an|the|what|when|where|why|which|how|who|please|is|are|do|does|can|will|of|for|to|in|and|my)$/u

/** The local index uses trigrams. Keep its OR expression bounded even for a
 * long pasted question and never pass user-supplied FTS syntax through. */
export function relatedNoteTerms(query: string): string[] {
  const words = normalizeSearchText(query.slice(0, 512)).split(QUESTION_WORDS)
    .filter(word => word && !COMMON_ENGLISH.test(word))
  const terms = new Set(words.slice(0, 12))
  for (const word of words) {
    if (!CJK_CHARACTER_RE.test(word)) continue
    for (let i = 0; i + 3 <= word.length && terms.size < 20; i += 2) {
      terms.add(word.slice(i, i + 3))
    }
    if (word.length > 3 && terms.size < 20) terms.add(word.slice(-3))
  }
  return Array.from(terms)
}

/** Score visible text only. Do not send a whole note just because its title
 * matches. Keep sentence boundaries even when several facts share a block. */
export function relatedNoteExcerpt(terms: readonly string[], title: string, path: string, text: string) {
  const weight = (term: string) => Math.min(term.length, 8)
  const total = terms.reduce((sum, term) => sum + weight(term), 0)
  if (!total) return null
  const seen = new Set<string>()
  const match = (value: string) => {
    const lower = value.toLowerCase()
    let compact: string | undefined
    let points = 0, position = -1
    for (const term of terms) {
      let at = lower.indexOf(term)
      if (at < 0 && /^[\u3400-\u9fff]+$/u.test(term)) {
        compact ??= buildCompactSearchText(lower)
        if (compact.includes(term)) at = lower.indexOf(term[0])
      }
      if (at < 0) continue
      seen.add(term)
      if (position < 0) position = at
      points += weight(term)
    }
    return { points, position }
  }
  match(title)
  match(path)
  const excerpts: { points: number; index: number; value: string }[] = []
  const lines = text.split(/\n+|(?<=[。！？；])|(?<=[.!?;])\s+/u)
  for (const [index, line] of lines.entries()) {
    const value = line.replace(/^\s*- \[[^\]]+\]\s*/u, '').trim()
    if (!value) continue
    const { points, position } = match(value)
    if (!points) continue
    const start = Math.max(0, position - 80)
    const clip = (start ? '…' : '') + value.slice(start, start + 280) + (value.length > start + 280 ? '…' : '')
    if (!excerpts.some(item => item.value === clip)) {
      excerpts.push({ points, index, value: clip })
      excerpts.sort((a, b) => b.points - a.points)
      if (excerpts.length > 3) excerpts.pop()
    }
  }
  const matched = Array.from(seen).reduce((sum, term) => sum + weight(term), 0)
  if (matched < total * 0.4) return null
  const snippet = excerpts.filter(item => item.points >= excerpts[0].points * 0.4)
    .sort((a, b) => a.index - b.index).map(item => item.value).join('\n')
  return { snippet, score: Number((matched / total).toFixed(3)) }
}
