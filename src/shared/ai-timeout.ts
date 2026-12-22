export const DEFAULT_AI_TIMEOUT_SECONDS = 300
export const MAX_AI_TIMEOUT_SECONDS = 86_400

export function isValidAiTimeoutSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_AI_TIMEOUT_SECONDS
}

export function parseAiTimeoutSeconds(value: string | null): number | undefined {
  const seconds = value && /^\d+$/.test(value) ? Number(value) : undefined
  return isValidAiTimeoutSeconds(seconds) ? seconds : undefined
}

export function aiTimeoutMilliseconds(seconds?: number): number {
  return (isValidAiTimeoutSeconds(seconds) ? seconds : DEFAULT_AI_TIMEOUT_SECONDS) * 1_000
}
