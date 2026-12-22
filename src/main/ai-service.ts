import type {
  DocumentDetail,
  PreviewDocumentBlockAiEditInput
} from '@shared/contracts'
import { buildAiAuthorizationHeader } from './ai-auth'
import { aiFetchForTimeout, waitForAiResponse } from './ai-request'
import { aiTimeoutMilliseconds } from '../shared/ai-timeout'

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

export function getDocumentSummarySourceVersion(detail: DocumentDetail): string {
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
    ])
  ])
}

export function normalizeGeneratedDocumentSummary(summary: string): string | null {
  const normalizedSummary = summary
    .replace(/[\r\n]+/g, ' ')
    .replace(/[“”"'`]/g, '')
    .replace(/^[-*\d.\s]+/, '')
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

export function buildAiChatCompletionsEndpoint(baseUrl: string): string {
  const trimmedBaseUrl = baseUrl.trim()
  if (!trimmedBaseUrl) {
    throw new Error('Missing AI Base URL. Save a Base URL in AI settings.')
  }

  let endpointUrl: URL
  try {
    endpointUrl = new URL(trimmedBaseUrl)
  } catch {
    throw new Error(`Invalid AI Base URL "${trimmedBaseUrl}". Include http:// or https://.`)
  }

  if (endpointUrl.protocol !== 'http:' && endpointUrl.protocol !== 'https:') {
    throw new Error(`Invalid AI Base URL protocol "${endpointUrl.protocol}". Use http:// or https://.`)
  }

  endpointUrl.search = ''
  endpointUrl.hash = ''
  const normalizedPath = endpointUrl.pathname.replace(/\/+$/, '')
  endpointUrl.pathname = /\/chat\/completions$/i.test(normalizedPath)
    ? normalizedPath
    : `${normalizedPath}/chat/completions`.replace(/\/{2,}/g, '/')
  return endpointUrl.toString()
}

/** Compare actual request destinations, including the tenant path and port. */
export function sameAiEndpoint(previous: unknown, current: string): boolean {
  if (typeof previous !== 'string') return false
  try {
    return buildAiChatCompletionsEndpoint(previous) === buildAiChatCompletionsEndpoint(current)
  } catch {
    return false
  }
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
  if (!payload || typeof payload !== 'object' || !('choices' in payload)) {
    return null
  }

  const choices = (payload as { choices?: unknown }).choices
  if (!Array.isArray(choices)) {
    return null
  }

  const firstChoice = choices[0]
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
