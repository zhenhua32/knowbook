import { randomUUID } from 'node:crypto'
import { Agent } from 'undici'
import { MAX_AI_TIMEOUT_SECONDS } from '../shared/ai-timeout'

let longRequestAgent: Agent | undefined

// Undici normally stops waiting for headers or body data after five minutes.
// Keep the normal dispatcher for short requests and let the per-call signal
// set the actual deadline for longer ones without changing global fetch.
export function aiFetchForTimeout(timeoutMilliseconds: number): typeof fetch {
  if (timeoutMilliseconds <= 300_000) return fetch
  const limit = MAX_AI_TIMEOUT_SECONDS * 1_000
  const dispatcher = longRequestAgent ??= new Agent({ headersTimeout: limit, bodyTimeout: limit })
  return (input, init) => fetch(input, { ...init, dispatcher } as RequestInit)
}

/** Also settle reads from transports that don't reject immediately on abort. */
export function waitForAiResponse<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    if (signal.aborted) cancel()
    else signal.addEventListener('abort', cancel, { once: true })
    task.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

/** Renderer requests share one trusted main frame. IDs never go to the model. */
export class AiRequestRegistry {
  private readonly pending = new Map<string, AbortController>()

  async run<T>(requestId: string | undefined, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const id = requestId ?? randomUUID()
    if (typeof id !== 'string' || !id || id.length > 128 || this.pending.has(id)) {
      throw new Error('Invalid or duplicate AI request ID.')
    }
    const controller = new AbortController()
    this.pending.set(id, controller)
    try {
      const result = await work(controller.signal)
      controller.signal.throwIfAborted()
      return result
    } finally {
      if (this.pending.get(id) === controller) this.pending.delete(id)
    }
  }

  cancel(id: string): boolean {
    const controller = this.pending.get(id)
    if (!controller) return false
    this.pending.delete(id)
    controller.abort()
    return true
  }

  cancelAll(): void {
    for (const id of this.pending.keys()) this.cancel(id)
  }
}
