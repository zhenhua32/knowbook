export function parseV2DocumentAction(value: Record<string, unknown>): {
  label: string
  description: string | null
  handlerId: string
} {
  const description = value.description === undefined
    ? null
    : requireV2ContributionText(value.description, 'v2 document action description', 2_000)
  const handlerId = requireV2ContributionText(value.handlerId, 'v2 document action handler id', 200)
  if (!/^[a-z0-9][a-z0-9._:/-]*$/i.test(handlerId)) {
    throw new Error('v2 document action handler id is invalid.')
  }
  return {
    label: requireV2ContributionText(value.label, 'v2 document action label', 500),
    description,
    handlerId
  }
}

export function requireV2ContributionText(value: unknown, label: string, maxLength: number): string {
  const normalized = typeof value === 'string' ? value.trim() : ''
  if (!normalized || normalized.length > maxLength) {
    throw new Error(`${label} is invalid.`)
  }
  return normalized
}

export function parseV2DocumentActionResult(rawResult: unknown) {
  if (!rawResult || typeof rawResult !== 'object' || Array.isArray(rawResult)) {
    throw new Error('v2 document action returned an invalid result.')
  }
  const result = rawResult as Record<string, unknown>
  if (typeof result.refreshDocument !== 'boolean') {
    throw new Error('v2 document action refreshDocument must be a boolean.')
  }
  return {
    message: requireV2ContributionText(result.message, 'v2 document action message', 2_000),
    refreshDocument: result.refreshDocument
  }
}
