import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { listenOnFetchSafePort } from './helpers/http-server'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AssistantAgentService } from '../src/main/assistant/agent-service.ts'
import { deriveAssistantModelMessages, projectAssistantSession } from '../src/main/assistant/projection.ts'
import {
  OpenAiCompatibleAssistantModelAdapter,
  type AssistantModelAdapter,
  type AssistantModelCompletionInput
} from '../src/main/assistant/model-adapter.ts'
import { KnowbookStore } from '../src/main/database/store.ts'
import type { PluginPlatformV2Service } from '../src/main/plugin-platform/platform-service.ts'
import { assistantToolCallId, assistantTurnId } from '../src/shared/assistant-session.ts'

test('switching providers never sends a new credential to the old endpoint or old history to the new one', async () => {
  const requests: Array<{ url: string; auth: string; body: string }> = []
  const servers = ['A', 'B'].map(name => createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ url: name + req.url, auth: req.headers.authorization!, body })
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }))
  }))
  try {
    const [a, b] = await Promise.all(servers.map(async server => 'http://127.0.0.1:' + await listenOnFetchSafePort(server) + '/v1'))
    await withStore(async store => {
      const config = { enabled: true, apiKey: 'key-A', baseUrl: a, model: 'model-A' }
      const service = new AssistantAgentService(store.assistantSessions, {} as PluginPlatformV2Service,
        { workspaceId: 'workspace-1', getAiConfig: () => config })
      try {
        const old = service.createSession()
        const send = (text: string) => service.sendMessage({ sessionId: old.id, text })
        assert.equal((await send('private-A')).status, 'completed')
        const before = service.listEvents(old.id)
        Object.assign(config, { apiKey: 'key-B', baseUrl: b, model: 'model-B' })
        assert.equal(service.listSessions(b)[0].providerChanged, true)
        await assert.rejects(send('private-B'), /provider|服务商/i)
        assert.equal(requests.length, 1)
        assert.deepEqual(service.listEvents(old.id), before)
        const fresh = service.createSession()
        assert.equal((await service.sendMessage({ sessionId: fresh.id, text: 'private-B' })).status, 'completed')
        assert.ok(!requests[1].body.includes('private-A'))
        assert.equal(JSON.parse(requests[1].body).model, 'model-B')
        config.baseUrl = a + '/other'
        await assert.rejects(send('different tenant'), /provider|服务商/i)
        config.baseUrl = a + '/chat/completions/'
        config.apiKey = 'key-A-rotated'
        assert.ok(!service.listSessions(config.baseUrl).find(session => session.id === old.id)?.providerChanged)
        assert.equal((await send('back on A')).status, 'completed')
        assert.deepEqual(requests.map(({ url, auth }) => [url, auth]), [
          ['A/v1/chat/completions', 'Bearer key-A'], ['B/v1/chat/completions', 'Bearer key-B'],
          ['A/v1/chat/completions', 'Bearer key-A-rotated']
        ])
        assert.ok(!requests[2].body.includes('private-B'))
      } finally { await service.destroy() }
    })
  } finally {
    for (const server of servers) { server.closeAllConnections(); server.close() }
  }
})

test('a provider switch during a turn stops the next tool and leaves queued history unconsumed', async () => {
  await withStore(async store => {
    const config = { enabled: true, apiKey: 'key-A', baseUrl: 'https://a.invalid/v1', model: 'model' }
    let reads = 0, calls = 0
    let release!: () => void
    const waiting = new Promise<void>(resolve => { release = resolve })
    const service = new AssistantAgentService(store.assistantSessions, {
      getSessionScope: () => ({ kind: 'session', workspaceId: 'workspace-1', sessionId: 'test' }),
      listWorkspaceDocuments: () => { reads++; return [] }
    } as unknown as PluginPlatformV2Service, {
      workspaceId: 'workspace-1', getAiConfig: () => config,
      modelAdapter: {
        capabilities: { streaming: false, nativeToolCalling: true, jsonSchema: true, multimodal: false },
        complete: async () => {
          if (++calls > 1) return { content: 'unexpected', toolCalls: [] }
          await waiting
          return { content: '', toolCalls: [{ name: 'documents.list', arguments: {} }] }
        }
      }
    })
    try {
      const { id: sessionId } = service.createSession()
      const first = service.sendMessage({ sessionId, text: 'list documents' })
      await service.sendMessage({ sessionId, text: 'queued', mode: 'next-turn' })
      Object.assign(config, { baseUrl: 'https://b.invalid/v1', apiKey: 'key-B' })
      release()
      await first
      await new Promise<void>(resolve => setImmediate(resolve))
      assert.equal(reads, 0)
      assert.equal(calls, 1)
      assert.equal(service.getSession(sessionId)?.activeTurnId, null)
      assert.ok(!service.listEvents(sessionId).some(event => event.type === 'inbox.message.consumed'))
    } finally { release(); await service.destroy() }
  })
})

for (const change of ['disable', 'clear key']) {
  test(`assistant stops in-flight calls and queued work on ${change}, even after immediate re-enable`, async () => {
    await withStore(async store => {
      const config = { enabled: true, apiKey: 'test-key', baseUrl: 'https://assistant.invalid/v1', model: 'model' }
      const calls: AssistantModelCompletionInput[] = []
      let resolve!: () => void
      const promise = new Promise<void>(done => { resolve = done })
      let reads = 0
      const service = new AssistantAgentService(store.assistantSessions, {
        getSessionScope: () => ({ kind: 'session', workspaceId: 'workspace-1', sessionId: 'test' }),
        listWorkspaceDocuments: () => { reads++; return [] }
      } as unknown as PluginPlatformV2Service, {
        workspaceId: 'workspace-1', getAiConfig: () => config,
        modelAdapter: {
          capabilities: { streaming: true, nativeToolCalling: true, jsonSchema: true, multimodal: false },
          complete: async input => {
            calls.push(input)
            if (calls.length > 1) return { content: 'unexpected', toolCalls: [] }
            await promise
            await input.onChunk?.('late response')
            return { content: '', toolCalls: [{ name: 'documents.list', arguments: {} }] }
          }
        }
      })
      try {
        const { id: sessionId } = service.createSession()
        const first = service.sendMessage({ sessionId, text: 'read notes' })
        await service.sendMessage({ sessionId, text: 'queued', mode: 'next-turn' })
        if (change === 'disable') config.enabled = false
        else config.apiKey = ''
        service.onAiConfigChanged({ ...config, hasApiKey: !!config.apiKey })
        assert.equal(calls[0].signal?.aborted, true)
        await assert.rejects(service.sendMessage({ sessionId, text: 'blocked' }), /disabled|missing/i)
        Object.assign(config, { enabled: true, apiKey: 'test-key' })
        service.onAiConfigChanged({ ...config, hasApiKey: true })
        resolve()
        assert.equal((await first).status, 'cancelled')
        await new Promise<void>(done => setImmediate(done))
        assert.equal(calls.length, 1)
        assert.equal(reads, 0)
        assert.ok(!service.listEvents(sessionId).some(event =>
          ['tool.call', 'assistant.chunk', 'inbox.message.consumed'].includes(event.type)))
      } finally { resolve(); await service.destroy() }
    })
  })
}

test('assistant loop exposes only closed plugin tools and persists calls/results before continuing', async () => {
  await withStore(async (store) => {
    const calls: AssistantModelCompletionInput[] = []
    let timeoutSeconds: number | undefined
    const model: AssistantModelAdapter = {
      capabilities: {
        streaming: false,
        nativeToolCalling: true,
        jsonSchema: true,
        multimodal: false
      },
      complete: async (input) => {
        calls.push(input)
        if (calls.length === 1) {
          timeoutSeconds = 42
          return {
            content: '',
            reasoningContent: '需要先检查平台能力。',
            toolCalls: [{ name: 'plugins.inspect_capabilities', arguments: {} }]
          }
        }
        return { content: '平台能力已检查。', toolCalls: [] }
      }
    }
    const platform = {
      authoring: {
        inspectCapabilities: () => [{
          id: 'documents.read',
          version: 1,
          scopes: ['workspace', 'session'],
          timeoutMs: 10_000,
          maxResultBytes: 1_000_000
        }]
      },
      getSessionScope: (sessionId: string) => ({
        kind: 'session', workspaceId: 'workspace-1', sessionId
      })
    } as unknown as PluginPlatformV2Service
    const service = new AssistantAgentService(store.assistantSessions, platform, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({
        enabled: true,
        apiKey: 'not-persisted',
        baseUrl: 'https://example.invalid/v1',
        timeoutSeconds,
        model: 'test-model'
      }),
      modelAdapter: model
    })

    try {
      const session = service.createSession({ title: '插件会话' })
      const result = await service.sendMessage({
        sessionId: session.id,
        text: '检查插件能力。第二句话不应进入标题'
      })
      assert.equal(result.status, 'completed')
      assert.equal(calls.length, 2)
      assert.deepEqual(calls.map(call => call.timeoutMilliseconds), [300_000, 42_000])
      assert.deepEqual(calls[0].tools.map((tool) => tool.eventName), [
        'knowbook.inspect_capabilities',
        'knowbook.inspect_ui_slots',
        'workspace.search',
        'documents.list',
        'documents.get',
        'documents.create',
        'documents.update',
        'plugins.inspect_capabilities',
        'plugins.inspect_standard_modules',
        'plugins.list',
        'plugins.inspect',
        'plugins.define_recipe',
        'plugins.define_revision',
        'plugins.validate_revision',
        'plugins.preview_revision',
        'plugins.activate_revision',
        'plugins.stop',
        'plugins.install_workspace',
        'plugins.rollback',
        'plugins.read_diagnostics'
      ])
      assert.equal(calls[0].systemPrompt.includes('npm'), true)
      assert.equal(calls[0].systemPrompt.includes('Button actions never use handlerId'), true)
      assert.equal(calls[0].systemPrompt.includes("action: { handler, arguments? }"), true)
      assert.equal(JSON.stringify(service.getSession(session.id)?.modelConfig).includes('not-persisted'), false)
      assert.equal(service.getSession(session.id)?.title, '检查插件能力。')

      const events = service.listEvents(session.id, 0, 100)
      assert.deepEqual(events.map((event) => event.type), [
        'session.created',
        'session.title.updated',
        'turn.started',
        'user.message',
        'step.started',
        'tool.call',
        'tool.result',
        'step.ended',
        'step.started',
        'assistant.message',
        'step.ended',
        'turn.ended'
      ])
      const toolResult = events.find((event) => event.type === 'tool.result')
      assert.equal(toolResult?.payload.status, 'succeeded')
      assert.equal(calls[1].messages.some((message) => message.role === 'tool'), true)
      assert.equal(
        calls[1].messages.find((message) => message.tool)?.reasoningContent,
        '需要先检查平台能力。'
      )
      await service.sendMessage({ sessionId: session.id, text: '继续检查' })
      assert.equal(service.getSession(session.id)?.title, '检查插件能力。')
      assert.equal(
        service.listEvents(session.id).filter((event) => event.type === 'session.title.updated').length,
        1
      )
    } finally {
      await service.destroy()
    }
  })
})

test('assistant buffers whitespace-only streaming deltas without persisting blank chunks', async () => {
  await withStore(async (store) => {
    const model: AssistantModelAdapter = {
      capabilities: {
        streaming: true,
        nativeToolCalling: true,
        jsonSchema: true,
        multimodal: false
      },
      complete: async (input) => {
        await input.onChunk?.(' '.repeat(512))
        await input.onChunk?.('正文')
        await input.onChunk?.('\n'.repeat(512))
        return { content: '正文', toolCalls: [] }
      }
    }
    const service = new AssistantAgentService(
      store.assistantSessions,
      {} as PluginPlatformV2Service,
      {
        workspaceId: 'workspace-1',
        getAiConfig: () => ({
          enabled: true,
          apiKey: 'secret',
          baseUrl: 'https://example.invalid/v1',
          model: 'test-model'
        }),
        modelAdapter: model
      }
    )

    try {
      const session = service.createSession()
      const result = await service.sendMessage({ sessionId: session.id, text: '测试空白流式分片' })
      const events = service.listEvents(session.id, 0, 100)
      const chunks = events.filter((event) => event.type === 'assistant.chunk')

      assert.equal(result.status, 'completed')
      assert.equal(service.getSession(session.id)?.activeTurnId, null)
      assert.equal(chunks.length, 1)
      assert.equal(chunks[0]?.payload.text.trim(), '正文')
      assert.equal(chunks.every((event) => Boolean(event.payload.text.trim())), true)
    } finally {
      await service.destroy()
    }
  })
})

test('an invalid plugin draft ends the turn before another model request or activation', async () => {
  await withStore(async store => {
    let calls = 0
    const platform = {
      authoring: {
        defineRevision: () => ({
          revision: { id: 'bad', pluginId: 'weekly', staticCheckStatus: 'failed', staticCheckDiagnostics: [{ message: 'Unexpected token' }] },
          lastGoodRevisionId: 'good', lastGoodRunning: true
        })
      },
      getSessionScope: (sessionId: string) => ({ kind: 'session', workspaceId: 'workspace-1', sessionId })
    } as unknown as PluginPlatformV2Service
    const service = new AssistantAgentService(store.assistantSessions, platform, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({ enabled: true, apiKey: 'test', baseUrl: 'https://example.invalid/v1', model: 'test' }),
      modelAdapter: {
        capabilities: { streaming: false, nativeToolCalling: true, jsonSchema: true, multimodal: false },
        complete: async (): ReturnType<AssistantModelAdapter['complete']> => {
          calls++
          return { content: '', toolCalls: [
            { name: 'plugins.define_revision', arguments: { manifest: { id: 'weekly' }, workerSource: 'bad)' } },
            { name: 'plugins.activate_revision', arguments: { pluginId: 'weekly', revisionId: 'bad' } }
          ] }
        }
      }
    })
    try {
      const { id: sessionId } = service.createSession()
      assert.equal((await service.sendMessage({ sessionId, text: '修改周报' })).status, 'failed')
      assert.equal(calls, 1)
      const events = service.listEvents(sessionId, 0, 100)
      const results = events.filter(event => event.type === 'tool.result')
      assert.equal(results.length, 1)
      assert.equal(results[0]?.payload.status, 'failed')
      assert.match(JSON.stringify(results[0]?.payload.result), /Unexpected token.*lastGoodRevisionId.*good/)
      const end = events.at(-1)
      assert.ok(end?.type === 'turn.ended' && end.payload.failure === 'plugin-validation')
    } finally { await service.destroy() }
  })
})

test('unchanged alternating plugin queries end the turn and retain the last usage', async () => {
  await withStore(async store => {
    let calls = 0
    const platform = {
      authoring: { inspectCapabilities: () => [{ id: 'documents.statistics' }] },
      getSessionScope: (sessionId: string) => ({ kind: 'session', workspaceId: 'workspace-1', sessionId })
    } as unknown as PluginPlatformV2Service
    const service = new AssistantAgentService(store.assistantSessions, platform, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({ enabled: true, apiKey: 'test', baseUrl: 'https://example.invalid/v1', model: 'test' }),
      modelAdapter: {
        capabilities: { streaming: false, nativeToolCalling: true, jsonSchema: true, multimodal: false },
        complete: async () => {
          const name = ++calls % 2 ? 'plugins.inspect_capabilities' : 'plugins.inspect_standard_modules'
          return { content: '', toolCalls: [{ name, arguments: {} }], usage: { input: calls } }
        }
      }
    })
    try {
      const { id: sessionId } = service.createSession()
      assert.equal((await service.sendMessage({ sessionId, text: '修改当前插件' })).status, 'failed')
      assert.equal(calls, 5)
      const events = service.listEvents(sessionId, 0, 100)
      const results = events.filter(e => e.type === 'tool.result')
      assert.equal(results.length, calls)
      assert.match(JSON.stringify(results.at(-1)?.payload.result), /unchanged/)
      assert.deepEqual(events.filter(e => e.type === 'step.ended').at(-1)?.payload.usage, { input: 5 })
      const end = events.at(-1)
      assert.ok(end?.type === 'turn.ended' && end.payload.failure === 'repeated-query')
      assert.equal(service.getSession(sessionId)?.activeTurnId, null)
    } finally { await service.destroy() }
  })
})

test('assistant plugin repair loop can continue beyond the old twelve-step limit', async () => {
  await withStore(async (store) => {
    let calls = 0
    const model: AssistantModelAdapter = {
      capabilities: {
        streaming: false,
        nativeToolCalling: true,
        jsonSchema: true,
        multimodal: false
      },
      complete: async () => {
        calls += 1
        return calls <= 13
          ? {
              content: '',
              toolCalls: [{ name: 'plugins.preview_revision', arguments: { pluginId: 'long', revisionId: 'v1', sourceOffset: calls - 1 } }]
            }
          : { content: '修复完成。', toolCalls: [] }
      }
    }
    const platform = {
      authoring: { previewRevision: () => ({ code: 'page' }) },
      getSessionScope: (sessionId: string) => ({
        kind: 'session', workspaceId: 'workspace-1', sessionId
      })
    } as unknown as PluginPlatformV2Service
    const service = new AssistantAgentService(store.assistantSessions, platform, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({
        enabled: true,
        apiKey: 'secret',
        baseUrl: 'https://example.invalid/v1',
        model: 'test-model'
      }),
      modelAdapter: model
    })

    try {
      const session = service.createSession({ title: '长插件修复' })
      const result = await service.sendMessage({ sessionId: session.id, text: '持续修复插件直到运行' })
      assert.equal(result.status, 'completed')
      assert.equal(calls, 14)
      const events = service.listEvents(session.id, 0, 200)
      assert.equal(events.filter((event) => event.type === 'tool.result').length, 13)
      assert.equal(events.some((event) => event.type === 'session.error'), false)
    } finally {
      await service.destroy()
    }
  })
})

test('OpenAI-compatible adapter maps canonical tool facts without trusting provider call ids', async () => {
  let requestBody: unknown = null
  const adapter = new OpenAiCompatibleAssistantModelAdapter({
    fetchImplementation: async (_url, init) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: null,
            reasoning_content: 'inspect before acting',
            tool_calls: [{
              id: 'provider-controlled-id',
              type: 'function',
              function: { name: 'plugins_inspect_capabilities', arguments: '{}' }
            }]
          }
        }],
        usage: { total_tokens: 12 }
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
  })
  const tool = {
    name: 'plugins_inspect_capabilities',
    eventName: 'plugins.inspect_capabilities',
    description: 'Inspect',
    parameters: { type: 'object' } as const
  }
  const result = await adapter.complete({
    apiKey: 'secret',
    baseUrl: 'https://example.invalid/v1',
    model: 'test-model',
    systemPrompt: 'system',
    messages: [{
      role: 'assistant',
      content: '',
      reasoningContent: 'provider replay context',
      tool: {
        id: assistantToolCallId('host-call-id'),
        name: tool.eventName,
        version: 1,
        arguments: {}
      }
    }, {
      role: 'tool',
      toolCallId: assistantToolCallId('host-call-id'),
      content: '{}'
    }],
    tools: [tool]
  })

  assert.deepEqual(result.toolCalls, [{ name: 'plugins.inspect_capabilities', arguments: {} }])
  assert.equal(result.reasoningContent, 'inspect before acting')
  assert.deepEqual(result.usage, { total_tokens: 12 })
  const messages = (requestBody as Record<string, unknown>).messages as Array<Record<string, unknown>>
  assert.equal(Object.hasOwn(requestBody as Record<string, unknown>, 'tool_choice'), false)
  assert.equal((messages[1].tool_calls as Array<{ id: string }>)[0].id, 'host-call-id')
  assert.equal(messages[1].content, '')
  assert.equal(messages[1].reasoning_content, 'provider replay context')
  assert.equal(messages[2].tool_call_id, 'host-call-id')
  assert.equal(JSON.stringify(requestBody).includes('secret'), false)
})

test('assistant times out during fetch, JSON, error and streaming reads, and can still cancel manually', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const stage of ['fetch', 'json', 'http-error', 'stream', 'cancel'] as const) {
    const controller = new AbortController()
    let requestSignal!: AbortSignal
    let readerCancelled = false
    let response: Response | undefined
    const adapter = new OpenAiCompatibleAssistantModelAdapter({
      fetchImplementation: async (_url, init) => {
        requestSignal = init!.signal!
        if (stage === 'fetch') return new Promise<Response>(() => {})
        const stream = new ReadableStream<Uint8Array>({ cancel() { readerCancelled = true } })
        response = new Response(stream, {
          status: stage === 'http-error' ? 503 : 200,
          headers: { 'content-type': stage === 'stream' || stage === 'cancel' ? 'text/event-stream' : 'application/json' }
        })
        return response
      }
    })
    const pending = adapter.complete({
      apiKey: 'secret', baseUrl: 'https://example.invalid/v1', model: 'test', systemPrompt: 'test',
      messages: [], tools: [], signal: controller.signal,
      ...(stage === 'fetch' ? {} : { timeoutMilliseconds: 7_000 })
    })
    if (stage !== 'fetch') await waitUntil(() => response?.body?.locked === true)
    const duration = stage === 'fetch' ? 300_000 : 7_000
    t.mock.timers.tick(duration - 1)
    assert.equal(requestSignal.aborted, false, stage)
    if (stage === 'cancel') controller.abort()
    else t.mock.timers.tick(1)
    assert.equal(requestSignal.aborted, true, stage)
    await assert.rejects(pending, stage === 'cancel' ? /was cancelled/ : new RegExp(`timed out after ${duration} ms`))
    if (stage === 'stream' || stage === 'cancel') assert.equal(readerCancelled, true)
  }
})

test('provider diagnostics never persist echoed credentials or enter subsequent model history', async () => {
  await withStore(async store => {
    const secret = 'DEMO-echo-credential'
    const requests: string[] = []
    const adapter = new OpenAiCompatibleAssistantModelAdapter({
      fetchImplementation: async (_url, init) => {
        requests.push(String(init?.body))
        if (requests.length === 1) return new Response('Invalid key: ' + secret, { status: 401 })
        if (requests.length === 2) throw new Error('upstream diagnostic ' + secret)
        return Response.json({ choices: [{ message: { content: 'ok' } }] })
      }
    })
    const service = new AssistantAgentService(store.assistantSessions, {} as PluginPlatformV2Service, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({ enabled: true, apiKey: secret, baseUrl: 'https://example.invalid', model: 'test' }),
      modelAdapter: adapter
    })
    try {
      const { id: sessionId } = service.createSession()
      const send = (text: string) => service.sendMessage({ sessionId, text })
      assert.equal((await send('first')).status, 'failed')
      assert.equal((await send('second')).status, 'failed')
      assert.equal((await send('retry')).status, 'completed')
      const events = store.assistantSessions.listEvents(sessionId)
      assert.doesNotMatch(JSON.stringify([events, requests]), /DEMO-echo-credential|upstream diagnostic|Invalid key|执行失败/)
      assert.deepEqual(events.filter(event => event.type === 'turn.ended').map(event => event.payload.failure),
        ['authentication', 'network', undefined])
      assert.equal(events.filter(event => event.type === 'assistant.message').length, 1)
      assert.ok(!JSON.parse(requests[2]).messages.some((message: {role: string}) => message.role === 'assistant'))
    } finally { await service.destroy() }
  })
})

test('OpenAI-compatible adapter rejects invalid API keys before invoking fetch', async () => {
  let fetchCalled = false
  const adapter = new OpenAiCompatibleAssistantModelAdapter({
    fetchImplementation: async () => {
      fetchCalled = true
      return Response.json({})
    }
  })

  await assert.rejects(adapter.complete({
    apiKey: '继续使用已保存的密钥',
    baseUrl: 'https://example.invalid/v1',
    model: 'test-model',
    systemPrompt: 'system',
    messages: [],
    tools: []
  }), /AI API Key contains unsupported non-ASCII or whitespace characters/)
  assert.equal(fetchCalled, false)
})

test('OpenAI-compatible adapter accepts null tool calls and preserves reasoning content verbatim', async () => {
  const adapter = new OpenAiCompatibleAssistantModelAdapter({
    fetchImplementation: async () => Response.json({
      choices: [{
        message: {
          content: 'done',
          reasoning_content: '  provider reasoning  ',
          tool_calls: null
        }
      }]
    })
  })

  const result = await adapter.complete({
    apiKey: 'secret',
    baseUrl: 'https://example.invalid/v1',
    model: 'test-model',
    systemPrompt: 'system',
    messages: [],
    tools: []
  })

  assert.equal(result.content, 'done')
  assert.equal(result.reasoningContent, '  provider reasoning  ')
  assert.deepEqual(result.toolCalls, [])
})

test('OpenAI-compatible adapter normalizes SSE text, incremental tool arguments, and usage', async () => {
  const chunks: string[] = []
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of [
        { choices: [{ delta: { reasoning_content: '先检查', content: '你', tool_calls: null } }] },
        { choices: [{ delta: { reasoning_content: '能力', content: '好', tool_calls: [{ index: 0, function: { name: 'plugins_inspect_capabilities', arguments: '{' } }] } }] },
        { choices: [{ delta: { reasoning_content: null, tool_calls: [{ index: 0, function: { name: null, arguments: '}' } }] } }], usage: { total_tokens: 9 } },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: null, arguments: null } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: null }] } }] },
        { choices: [{ delta: { tool_calls: null } }] }
      ]) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    }
  })
  const adapter = new OpenAiCompatibleAssistantModelAdapter({
    fetchImplementation: async () => new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' }
    })
  })
  const result = await adapter.complete({
    apiKey: 'secret',
    baseUrl: 'https://example.invalid/v1',
    model: 'test-model',
    systemPrompt: 'system',
    messages: [],
    tools: [{
      name: 'plugins_inspect_capabilities',
      eventName: 'plugins.inspect_capabilities',
      description: 'Inspect',
      parameters: { type: 'object' }
    }],
    onChunk: (text) => { chunks.push(text) }
  })
  assert.equal(result.content, '你好')
  assert.equal(result.reasoningContent, '先检查能力')
  assert.deepEqual(chunks, ['你', '好'])
  assert.deepEqual(result.toolCalls, [{ name: 'plugins.inspect_capabilities', arguments: {} }])
  assert.deepEqual(result.usage, { total_tokens: 9 })
})

test('streamed tool argument fragments are lossless even for braces and repeated boundaries', async () => {
  const complete = async (parts: string[]) => {
    const adapter = new OpenAiCompatibleAssistantModelAdapter({
      fetchImplementation: async () => sseResponse(parts.map((part, index) => ({
        choices: [{ delta: { tool_calls: [{ index: 0, function: { name: index ? null : 'documents_create', arguments: part } }] } }]
      })))
    })
    const result = await adapter.complete({ apiKey: 'test', baseUrl: 'https://example.invalid', model: 'test',
      systemPrompt: 'system', messages: [], tools: [{ name: 'documents_create', eventName: 'documents.create',
        description: 'create', parameters: { type: 'object' } }] })
    return result.toolCalls[0]
  }
  const texts = ['公式{x+y}', '1234567812345678', '“abc” 😃 \\n \"quote\"']
  for (const title of texts) {
    const json = JSON.stringify({ title })
    const splits = Array.from({ length: json.length }, (_, i) => [json.slice(0, i), json.slice(i)])
    for (const parts of [Array.from(json), ...splits]) {
      const call = await complete(parts)
      assert.deepEqual(call.arguments, { title }, JSON.stringify(parts))
    }
  }
  const ambiguous = await complete(['{"title":"first"}', '{"title":"other"}'])
  assert.ok(ambiguous.argumentsError)
  assert.deepEqual(ambiguous.arguments, {})
})

test('OpenAI-compatible adapter tolerates cumulative tool-argument snapshots', async () => {
  const completeArguments = JSON.stringify({
    pluginId: 'appearance-theme-toggle',
    workerSource: 'export default {}'
  })
  const response = sseResponse([
    {
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: {
              name: 'plugins_define_revision',
              arguments: completeArguments.slice(0, 18)
            }
          }]
        }
      }]
    },
    {
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { name: null, arguments: completeArguments }
          }]
        },
        finish_reason: 'tool_calls'
      }]
    },
    {
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { name: null, arguments: completeArguments }
          }]
        }
      }]
    }
  ])
  const adapter = new OpenAiCompatibleAssistantModelAdapter({
    fetchImplementation: async () => response
  })

  const result = await adapter.complete({
    apiKey: 'secret',
    baseUrl: 'https://example.invalid/v1',
    model: 'test-model',
    systemPrompt: 'system',
    messages: [],
    tools: [{
      name: 'plugins_define_revision',
      eventName: 'plugins.define_revision',
      description: 'Define',
      parameters: { type: 'object' }
    }]
  })

  assert.deepEqual(result.toolCalls, [{
    name: 'plugins.define_revision',
    arguments: JSON.parse(completeArguments)
  }])
})

test('tool examples are ordinary assistant text in both JSON and SSE and survive history projection', async () => {
  const tag = '<tool_call><function=documents_list><parameter=limit>5</parameter></function></tool_call>'
  const examples = ['Here is an example:\n```xml\n' + tag + '\n```\nDo not run.', '> ' + tag, tag, tag + ' is only an example.']
  await withStore(async store => {
    for (const stream of [false, true]) {
      for (const example of examples) {
        let requests = 0
        let reads = 0
        const service = new AssistantAgentService(store.assistantSessions, {
          getSessionScope: () => ({ kind: 'session' }),
          listWorkspaceDocuments: () => { reads++; return [] }
        } as unknown as PluginPlatformV2Service, {
          workspaceId: 'workspace-1',
          getAiConfig: () => ({ enabled: true, apiKey: 'test', baseUrl: 'https://example.invalid', model: 'test' }),
          modelAdapter: new OpenAiCompatibleAssistantModelAdapter({
            fetchImplementation: async () => {
              const content = ++requests === 1 ? example : 'unexpected'
              return stream
                ? sseResponse([content.slice(0, 4), content.slice(4)].map(part => ({ choices: [{ delta: { content: part } }] })))
                : Response.json({ choices: [{ message: { content } }] })
            }
          })
        })
        try {
          const { id: sessionId } = service.createSession()
          assert.equal((await service.sendMessage({ sessionId, text: 'Show an example only' })).status, 'completed')
          assert.equal(reads, 0)
          assert.equal(requests, 1)
          const events = service.listEvents(sessionId)
          assert.equal(events.some(event => event.type === 'tool.call'), false)
          assert.equal(projectAssistantSession(events).messages.at(-1)?.text, example)
          assert.equal(deriveAssistantModelMessages(events).at(-1)?.content, example)
        } finally { await service.destroy() }
      }
    }
  })
})

test('even an opt-in tagged dialect cannot append calls or execute prose in place of malformed arguments', async () => {
  const tag = '<tool_call><function=documents_list><parameter=limit>5</parameter></function></tool_call>'
  for (const [optIn, content] of [[false, tag], [true, tag + tag], [true, 'Example: ' + tag], [true, tag + ' only']] as const) {
    const adapter = new OpenAiCompatibleAssistantModelAdapter({
      allowTaggedArgumentRepair: optIn,
      fetchImplementation: async () => Response.json({ choices: [{ message: {
        content, tool_calls: [{ function: { name: 'documents_list', arguments: '{' } }]
      } }] })
    })
    const result = await adapter.complete({
      apiKey: 'test', baseUrl: 'https://example.invalid', model: 'test', systemPrompt: 'system', messages: [],
      tools: [{ name: 'documents_list', eventName: 'documents.list', description: 'list',
        parameters: { type: 'object', properties: { limit: { type: 'integer' } } } }]
    })
    assert.equal(result.content, content)
    assert.equal(result.toolCalls.length, 1)
    assert.ok(result.toolCalls[0].argumentsError)
  }
})

test('OpenAI-compatible adapter recovers duplicated names and tagged arguments without leaking tool markup', async () => {
  const manifest = {
    schemaVersion: 2,
    id: 'theme-switcher',
    name: 'Theme Switcher',
    version: '1.0.0',
    apiVersion: '2',
    permissions: [],
    standardModules: []
  }
  const taggedCall = [
    '<tool_call>',
    '<function=plugins_define_revision>',
    `<parameter=manifest>${JSON.stringify(manifest)}</parameter>`,
    '<parameter=workerSource>export default {};\\n</parameter>',
    '<parameter=views>{}</parameter>',
    '<parameter=previousRevisionId>null</parameter>',
    '</function>',
    '</tool_call>'
  ].join('\n')
  const response = sseResponse([
    { choices: [{ delta: { content: '<tool_' } }] },
    {
      choices: [{
        delta: {
          content: taggedCall.slice('<tool_'.length),
          tool_calls: [{
            index: 0,
            function: {
              name: 'plugins_define_revision',
              arguments: '{"manifest":'
            }
          }]
        }
      }]
    },
    {
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { name: 'plugins_define_revision', arguments: '' }
          }]
        },
        finish_reason: 'tool_calls'
      }]
    }
  ])
  const chunks: string[] = []
  const adapter = new OpenAiCompatibleAssistantModelAdapter({
    allowTaggedArgumentRepair: true,
    fetchImplementation: async () => response
  })

  const result = await adapter.complete({
    apiKey: 'secret',
    baseUrl: 'https://example.invalid/v1',
    model: 'test-model',
    systemPrompt: 'system',
    messages: [],
    tools: [{
      name: 'plugins_define_revision',
      eventName: 'plugins.define_revision',
      description: 'Define',
      parameters: {
        type: 'object',
        properties: {
          manifest: { type: 'object' },
          workerSource: { type: 'string' },
          views: {},
          previousRevisionId: { type: ['string', 'null'] }
        },
        required: ['manifest', 'workerSource']
      }
    }],
    onChunk: (text) => { chunks.push(text) }
  })

  assert.equal(result.content, '')
  assert.deepEqual(chunks, [])
  assert.deepEqual(result.toolCalls, [{
    name: 'plugins.define_revision',
    arguments: {
      manifest,
      workerSource: 'export default {};\n',
      views: {},
      previousRevisionId: null
    }
  }])
})

test('OpenAI-compatible adapter treats a repeated complete tool name as a snapshot', async () => {
  const response = sseResponse([
    {
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { name: 'plugins_define_revision', arguments: '{"worker' }
          }]
        }
      }]
    },
    {
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: { name: 'plugins_define_revision', arguments: 'Source":"ok"}' }
          }]
        },
        finish_reason: 'tool_calls'
      }]
    }
  ])
  const adapter = new OpenAiCompatibleAssistantModelAdapter({
    fetchImplementation: async () => response
  })

  const result = await adapter.complete({
    apiKey: 'secret',
    baseUrl: 'https://example.invalid/v1',
    model: 'test-model',
    systemPrompt: 'system',
    messages: [],
    tools: [{
      name: 'plugins_define_revision',
      eventName: 'plugins.define_revision',
      description: 'Define',
      parameters: { type: 'object' }
    }]
  })

  assert.deepEqual(result.toolCalls, [{
    name: 'plugins.define_revision',
    arguments: { workerSource: 'ok' }
  }])
})

test('stream errors, missing terminators and length limits cannot complete a partial reply or execute a tool', async () => {
  const first = { choices: [{ delta: { content: '这是一句未完成的' } }] }
  const stream = (suffix: string) => new Response('data: ' + JSON.stringify(first) + '\n\n' + suffix,
    { headers: { 'content-type': 'text/event-stream' } })
  const responses = [
    sseResponse([first, { error: { message: 'private quota error' } }]),
    stream('event: error\ndata: {"message":"private quota error"}\n\n'),
    stream(''),
    sseResponse([first, { choices: [{ finish_reason: 'content_filter' }] }]),
    sseResponse([first, { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'documents_list', arguments: '{}' } }] },
      finish_reason: 'length' }] }]),
    Response.json({ choices: [{ message: { content: 'partial' }, finish_reason: 'length' }] })
  ]
  await withStore(async store => {
    for (const response of responses) {
      const service = new AssistantAgentService(store.assistantSessions, {} as PluginPlatformV2Service, {
        workspaceId: 'workspace-1', getAiConfig: () => ({ enabled: true, apiKey: 'fixture', baseUrl: 'https://example.invalid/v1', model: 'test' }),
        modelAdapter: new OpenAiCompatibleAssistantModelAdapter({ fetchImplementation: async () => response })
      })
      try {
        const { id: sessionId } = service.createSession()
        assert.equal((await service.sendMessage({ sessionId, text: 'question' })).status, 'failed')
        const events = service.listEvents(sessionId)
        assert.ok(!events.some(e => e.type === 'assistant.message' || e.type === 'tool.call'))
        assert.doesNotMatch(JSON.stringify(events), /private quota/)
        assert.deepEqual(deriveAssistantModelMessages(events), [{ role: 'user', content: 'question' }])
        assert.deepEqual(projectAssistantSession(events).streaming, [])
        if (response.headers.get('content-type')?.includes('event-stream')) {
          assert.ok(events.some(e => e.type === 'assistant.chunk' && e.payload.text === '这是一句未完成的'))
        }
      } finally { await service.destroy() }
    }
  })
})

test('malformed streamed tool arguments become a failed, non-executing tool result that the model can repair', async () => {
  const malformedResponse = sseResponse([
    {
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            function: {
              name: 'plugins_define_revision',
              arguments: '{"manifest":{"id":"broken"}'
            }
          }]
        },
        finish_reason: 'tool_calls'
      }]
    }
  ])
  const model = new OpenAiCompatibleAssistantModelAdapter({
    fetchImplementation: async () => malformedResponse
  })
  const firstCompletion = await model.complete({
    apiKey: 'secret',
    baseUrl: 'https://example.invalid/v1',
    model: 'test-model',
    systemPrompt: 'system',
    messages: [],
    tools: [{
      name: 'plugins_define_revision',
      eventName: 'plugins.define_revision',
      description: 'Define',
      parameters: { type: 'object' }
    }]
  })

  assert.equal(firstCompletion.toolCalls[0]?.name, 'plugins.define_revision')
  assert.deepEqual(firstCompletion.toolCalls[0]?.arguments, {})
  assert.match(firstCompletion.toolCalls[0]?.argumentsError ?? '', /invalid streaming arguments/)

  await withStore(async (store) => {
    const calls: AssistantModelCompletionInput[] = []
    const recoveringModel: AssistantModelAdapter = {
      capabilities: {
        streaming: false,
        nativeToolCalling: true,
        jsonSchema: true,
        multimodal: false
      },
      complete: async (input) => {
        calls.push(input)
        if (calls.length === 1) {
          return {
            content: '',
            toolCalls: [{
              name: 'plugins.define_revision',
              arguments: {},
              argumentsError: 'Assistant tool "plugins_define_revision" returned invalid streaming arguments.'
            }]
          }
        }
        return { content: '参数已重新生成。', toolCalls: [] }
      }
    }
    const service = new AssistantAgentService(store.assistantSessions, {} as PluginPlatformV2Service, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({
        enabled: true,
        apiKey: 'secret',
        baseUrl: 'https://example.invalid/v1',
        model: 'test-model'
      }),
      modelAdapter: recoveringModel
    })

    try {
      const session = service.createSession()
      const result = await service.sendMessage({ sessionId: session.id, text: '定义主题插件' })
      assert.equal(result.status, 'completed')
      assert.equal(calls.length, 2)
      assert.equal(calls[1]?.messages.some((message) => (
        message.role === 'tool'
        && message.content.includes('No operation was executed')
      )), true)
      const events = service.listEvents(session.id, 0, 100)
      assert.equal(events.some((event) => event.type === 'session.error'), false)
      assert.equal(events.find((event) => event.type === 'tool.result')?.payload.status, 'failed')
    } finally {
      await service.destroy()
    }
  })
})

test('assistant explicitly disables all tools for adapters without native tool calling', async () => {
  await withStore(async (store) => {
    const observed: AssistantModelCompletionInput[] = []
    const model: AssistantModelAdapter = {
      capabilities: { streaming: false, nativeToolCalling: false, jsonSchema: false, multimodal: false },
      complete: async (input) => {
        observed.push(input)
        return { content: '普通问答可用。', toolCalls: [] }
      }
    }
    const service = new AssistantAgentService(store.assistantSessions, {} as PluginPlatformV2Service, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({ enabled: true, apiKey: 'secret', baseUrl: 'https://example.invalid/v1', model: 'test' }),
      modelAdapter: model
    })
    try {
      const session = service.createSession()
      assert.equal((await service.sendMessage({ sessionId: session.id, text: '你好' })).status, 'completed')
      assert.deepEqual(observed[0]?.tools, [])
      assert.match(observed[0]?.systemPrompt ?? '', /tools are disabled/i)
      const step = service.listEvents(session.id).find((event) => event.type === 'step.started')
      assert.deepEqual(step?.type === 'step.started' ? step.payload.visibleTools : null, [])
    } finally {
      await service.destroy()
    }
  })
})

test('a running turn can be steered by an inbox message without creating a second turn', async () => {
  await withStore(async (store) => {
    let calls = 0
    let signalStarted!: () => void
    const started = new Promise<void>((resolve) => { signalStarted = resolve })
    const model: AssistantModelAdapter = {
      capabilities: { streaming: false, nativeToolCalling: true, jsonSchema: true, multimodal: false },
      complete: async (input) => {
        calls += 1
        if (calls === 1) {
          signalStarted()
          return await new Promise((_resolve, reject) => {
            input.signal?.addEventListener('abort', () => reject(input.signal?.reason), { once: true })
          })
        }
        return { content: '已按新要求处理。', toolCalls: [] }
      }
    }
    const service = new AssistantAgentService(store.assistantSessions, {} as PluginPlatformV2Service, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({ enabled: true, apiKey: 'secret', baseUrl: 'https://example.invalid/v1', model: 'test' }),
      modelAdapter: model
    })
    try {
      const session = service.createSession()
      const first = service.sendMessage({ sessionId: session.id, text: '先做 A' })
      await started
      const steered = service.sendMessage({ sessionId: session.id, text: '改为做 B' })
      assert.equal((await first).status, 'cancelled')
      assert.equal((await steered).status, 'completed')
      const events = service.listEvents(session.id, 0, 100)
      assert.equal(events.filter((event) => event.type === 'turn.started').length, 1)
      assert.deepEqual(events.filter((event) => event.type === 'user.message').map((event) => (
        event.type === 'user.message' ? event.payload.text : ''
      )), ['先做 A', '改为做 B'])
      assert.equal(events.some((event) => event.type === 'inbox.message.consumed'), true)
    } finally {
      await service.destroy()
    }
  })
})

test('next-turn inbox messages run in order after the active turn commits', async () => {
  await withStore(async (store) => {
    let calls = 0
    let signalStarted!: () => void
    let finishFirst!: (value: { content: string; toolCalls: [] }) => void
    const started = new Promise<void>((resolve) => { signalStarted = resolve })
    const model: AssistantModelAdapter = {
      capabilities: { streaming: false, nativeToolCalling: true, jsonSchema: true, multimodal: false },
      complete: async () => {
        calls += 1
        if (calls === 1) {
          signalStarted()
          return await new Promise((resolve) => { finishFirst = resolve })
        }
        return { content: '第二轮完成。', toolCalls: [] }
      }
    }
    const service = new AssistantAgentService(store.assistantSessions, {} as PluginPlatformV2Service, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({ enabled: true, apiKey: 'secret', baseUrl: 'https://example.invalid/v1', model: 'test' }),
      modelAdapter: model
    })
    try {
      const session = service.createSession()
      const first = service.sendMessage({ sessionId: session.id, text: '第一轮' })
      await started
      const queued = await service.sendMessage({ sessionId: session.id, text: '第二轮', mode: 'next-turn' })
      assert.equal(queued.status, 'queued')
      finishFirst({ content: '第一轮完成。', toolCalls: [] })
      assert.equal((await first).status, 'completed')
      await waitUntil(() => service.listEvents(session.id, 0, 100).filter((event) => event.type === 'turn.ended').length === 2)
      const events = service.listEvents(session.id, 0, 100)
      assert.equal(events.filter((event) => event.type === 'turn.started').length, 2)
      assert.deepEqual(events.filter((event) => event.type === 'user.message').map((event) => (
        event.type === 'user.message' ? event.payload.text : ''
      )), ['第一轮', '第二轮'])
    } finally {
      await service.destroy()
    }
  })
})

test('assistant event reads reconcile a committed plugin run from kernel authority', async () => {
  await withStore(async (store) => {
    const session = store.assistantSessions.createSession({
      workspaceId: 'workspace-1',
      title: 'Recovery',
      modelConfig: { model: 'test' }
    })
    const turnId = assistantTurnId('recovery-turn')
    store.assistantSessions.append(session.id, { type: 'turn.started', payload: { turnId } })
    store.assistantSessions.append(session.id, {
      type: 'plugin.run.requested',
      payload: {
        turnId,
        toolCallId: assistantToolCallId('recovery-call'),
        pluginId: 'recovered-plugin',
        revisionId: 'sha256:recovered',
        runId: 'recovered-run'
      }
    })
    const platform = {
      getPluginRunReconciliationState: () => ({
        pluginId: 'recovered-plugin',
        revisionId: 'sha256:recovered',
        runId: 'recovered-run',
        status: 'active',
        epoch: 7,
        error: null
      })
    } as unknown as PluginPlatformV2Service
    const service = new AssistantAgentService(store.assistantSessions, platform, {
      workspaceId: 'workspace-1',
      getAiConfig: () => ({ enabled: false, apiKey: null, baseUrl: '', model: '' }),
      modelAdapter: {
        capabilities: { streaming: false, nativeToolCalling: false, jsonSchema: false, multimodal: false },
        complete: async () => ({ content: 'unused', toolCalls: [] })
      }
    })
    try {
      const reconciled = service.listEvents(session.id, 0, 100).find((event) => event.type === 'plugin.run.succeeded')
      assert.equal(reconciled?.type === 'plugin.run.succeeded' ? reconciled.payload.epoch : null, 7)
    } finally {
      await service.destroy()
    }
  })
})

async function waitUntil(predicate: () => boolean, attempts = 100): Promise<void> {
  for (let index = 0; index < attempts; index += 1) {
    if (predicate()) return
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  throw new Error('Timed out waiting for assistant state.')
}

function sseResponse(events: unknown[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    }
  })
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' }
  })
}

async function withStore(run: (store: KnowbookStore) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'knowbook-assistant-agent-test-'))
  const store = new KnowbookStore(join(root, 'knowbook.db'))
  try {
    await run(store)
  } finally {
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  }
}
