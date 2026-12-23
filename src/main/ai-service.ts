import type {
  DocumentDetail,
  PreviewDocumentBlockAiEditInput
} from '@shared/contracts'
import { buildAiAuthorizationHeader } from './ai-auth'
import { aiFetchForTimeout, waitForAiResponse } from './ai-request'
import { aiTimeoutMilliseconds } from '../shared/ai-timeout'
import { buildAiChatCompletionsEndpoint } from '../shared/ai-endpoint'
export { buildAiChatCompletionsEndpoint, sameAiEndpoint } from '../shared/ai-endpoint'

const MAX_AI_ERROR_BODY_LENGTH = 4_000

type FetchImplementation = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>

export type AiChatCompletionInput = {
  apiKey: string
  baseUrl: string
  emptyResponseMessage: string
  failureLabel: string
  model: string
  systemPrompt: string
  temperature: number
  userPrompt: string
  signal?: AbortSignal
}

type AiChatCompletionOptions = {
  fetchImplementation?: FetchImplementation
  timeoutMilliseconds?: number
}

export function shouldGenerateDocumentSummary(
  summary: string,
  blockContents: string[],
  defaultSummary: string
): boolean {
  const normalizedSummary = summary.trim()
  if (normalizedSummary && normalizedSummary !== defaultSummary) {
    return false
  }

  const contentLength = blockContents
    .map((content) => content.trim())
    .filter((content) => content.length > 0)
    .join(' ')
    .trim()
    .length

  return contentLength >= 40
}

export function getDocumentSummarySourceVersion(detail: DocumentDetail, renderedBlocks?: string[]): string {
  return JSON.stringify([
    detail.title,
    detail.path,
    detail.summary,
    detail.blocks.map((block) => [
      block.id,
      block.type,
      block.content,
      block.checked,
      block.depth,
      block.parentBlockId
    ]),
    renderedBlocks
  ])
}

export function normalizeGeneratedDocumentSummary(summary: string): string | null {
  const normalizedSummary = summary
    .replace(/[\r\n]+/g, ' ')
    .replace(/[“”"'`]/g, '')
    // A list marker needs a separator. Leading years, decimals, versions
    // and negative amounts are part of the summary.
    .replace(/^\s*(?:[-*+•]|\d{1,3}[.)、])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)

  return normalizedSummary || null
}

export function resolveDocumentBlockAiEditInstruction(
  input: PreviewDocumentBlockAiEditInput
): string {
  switch (input.mode) {
    case 'summarize':
      return 'Summarize the selected content into concise note content.'
    case 'rewrite':
      return 'Rewrite the selected content for clarity and readability while preserving meaning.'
    case 'table':
      return 'Convert the selected content into a single Markdown table.'
    case 'custom': {
      const instruction = input.instruction?.trim()
      if (!instruction) {
        throw new Error('Custom AI edit instruction is required.')
      }

      return instruction
    }
  }
}

export function normalizeDocumentBlockAiEditResponse(
  mode: PreviewDocumentBlockAiEditInput['mode'],
  responseText: string
): string {
  if (mode !== 'table') {
    return responseText
  }

  const fencedMatch = responseText.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i)
  return fencedMatch?.[1]?.trim() || responseText
}

export async function requestAiChatCompletion(
  input: AiChatCompletionInput,
  options: AiChatCompletionOptions = {}
): Promise<string> {
  const endpoint = buildAiChatCompletionsEndpoint(input.baseUrl)
  const authorization = buildAiAuthorizationHeader(input.apiKey)
  const timeoutMilliseconds = options.timeoutMilliseconds ?? aiTimeoutMilliseconds()
  const fetchImplementation = options.fetchImplementation ?? aiFetchForTimeout(timeoutMilliseconds)
  const timeoutController = new AbortController()
  const signal = input.signal ? AbortSignal.any([input.signal, timeoutController.signal]) : timeoutController.signal
  signal.throwIfAborted()
  // Node's AbortSignal.timeout() uses an unref'ed timer, so an otherwise idle
  // process can exit while an injected or mocked fetch is still pending.
  const timeout = setTimeout(() => {
    timeoutController.abort(new Error(`${input.failureLabel} timed out after ${timeoutMilliseconds} ms. Endpoint: ${endpoint}.`))
  }, timeoutMilliseconds)

  try {
    let response: Response
    try {
      response = await waitForAiResponse(fetchImplementation(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: authorization
        },
        body: JSON.stringify({
          model: input.model,
          messages: [
            {
              role: 'system',
              content: input.systemPrompt
            },
            {
              role: 'user',
              content: input.userPrompt
            }
          ],
          temperature: input.temperature
        }),
        signal
      }), signal)
    } catch (error) {
      signal.throwIfAborted()
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`${input.failureLabel} failed before the AI service responded. Check the AI Base URL, network connectivity, proxy, and TLS certificate. Endpoint: ${endpoint}. Reason: ${reason}`)
    }

    if (!response.ok) {
      let errorBody = ''
      try {
        errorBody = (await waitForAiResponse(response.text(), signal)).slice(0, MAX_AI_ERROR_BODY_LENGTH)
      } catch {
        signal.throwIfAborted()
        errorBody = response.statusText
      }
      throw new Error(`${input.failureLabel} failed (${response.status}): ${errorBody}`)
    }

    let payload: unknown
    try {
      payload = await waitForAiResponse(response.json(), signal)
    } catch (error) {
      signal.throwIfAborted()
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`${input.failureLabel} returned invalid JSON. Endpoint: ${endpoint}. Reason: ${reason}`)
    }

    signal.throwIfAborted()
    const content = getAiMessageContent(payload)
    if (!content) {
      throw new Error(input.emptyResponseMessage)
    }

    return content
  } finally {
    clearTimeout(timeout)
  }
}

function getAiMessageContent(payload: unknown): string | null {
  const incomplete = () => new Error('AI response is incomplete. Retry with a shorter request. AI 回复不完整，请缩短内容后重试。')
  if (payload && typeof payload === 'object' && 'error' in payload && payload.error != null) throw incomplete()
  if (!payload || typeof payload !== 'object' || !('choices' in payload)) {
    return null
  }

  const choices = (payload as { choices?: unknown }).choices
  if (!Array.isArray(choices)) {
    return null
  }

  const firstChoice = choices[0]
  if (firstChoice && typeof firstChoice === 'object'
    && (('finish_reason' in firstChoice && firstChoice.finish_reason != null && firstChoice.finish_reason !== 'stop')
      || ('error' in firstChoice && firstChoice.error != null))) throw incomplete()
  if (!firstChoice || typeof firstChoice !== 'object' || !('message' in firstChoice)) {
    return null
  }

  const message = (firstChoice as { message?: unknown }).message
  if (!message || typeof message !== 'object' || !('content' in message)) {
    return null
  }

  const content = (message as { content?: unknown }).content
  return typeof content === 'string' ? content.trim() || null : null
}
