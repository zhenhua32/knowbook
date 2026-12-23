import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import type { AiConfig, ElectronApi, HomeData, DocumentDetail, UpdateAiConfigInput } from '../src/shared/contracts'
import { getUiText } from '../src/renderer/src/i18n'
import { useAiState } from '../src/renderer/src/hooks/useAiState'
import * as actions from '../src/renderer/src/hooks/aiStateActions'

// Real React hook + real actions. Only the local renderer IPC endpoints and
// chunk delivery timing are fixtures; this is not a Main/network oracle.
type Actions = typeof actions
type State = ReturnType<typeof useAiState>
type Loader = () => Promise<Actions>
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const configuration: AiConfig = { enabled: true, hasApiKey: true, baseUrl: 'https://local.example/v1', model: 'saved',
  autoSummaryOnSave: false, relatedNotesEnabled: true }

async function withAi(load: Loader, api: Partial<ElectronApi>, run: (context: {
  state: () => State; messages: unknown[][]; configChanges: AiConfig[]; document: Document;
  edit: (change: (state: State) => void) => Promise<void>;
  select: (id: string) => Promise<void>; unmount: () => Promise<void>;
  begin: (invoke: (state: State) => Promise<void>) => Promise<{ completion: Promise<void> }>;
  settle: (change: () => void, completion?: Promise<void>) => Promise<void>
}) => Promise<void>, editor?: actions.AiEditor) {
  const dom = new JSDOM('<div id="mount"></div>', { url: 'http://localhost', pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  Object.defineProperty(dom.window, 'knowbook', { value: api })
  const { createRoot } = await import('react-dom/client'), root = createRoot(dom.window.document.getElementById('mount')!)
  const messages: unknown[][] = [], configChanges: AiConfig[] = []
  let selected = 'source', mounted = true, state!: State
  function Harness() {
    state = useAiState({ editor, aiConfig: configuration, selectedDocumentId: selected, ui: getUiText('en-US'),
      onHomeDataChange: () => {}, onAiConfigChange: value => configChanges.push(value), onSelectedDocumentChange: () => {},
      onDraftSummaryChange: value => { if (editor) editor.summary.current = value }, onMessage: (...values) => messages.push(values) }, load)
    return null
  }
  const unmount = async () => { if (mounted) { mounted = false; await act(async () => root.unmount()) } }
  try {
    await act(async () => root.render(createElement(Harness)))
    await act(async () => state.setAiPromptDraft('original question'))
    await run({ state: () => state, messages, configChanges, document: dom.window.document,
      edit: async change => { await act(async () => change(state)) },
      select: async id => { selected = id; await act(async () => root.render(createElement(Harness))) }, unmount,
      begin: async invoke => { let completion!: Promise<void>; await act(async () => { completion = invoke(state); await Promise.resolve() }); return { completion } },
      settle: async (change, completion) => { await act(async () => { change(); if (completion) await completion; else await Promise.resolve() }) } })
  } finally {
    await unmount(); dom.window.close()
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key) }
  }
}

test('AI settings remain cold at mount and reserve the real save lock and busy state before loading', async () => {
  const chunk = deferred<Actions>(), ipc = deferred<AiConfig>(), requests: UpdateAiConfigInput[] = []
  let loads = 0
  await withAi(() => { loads++; return chunk.promise }, { updateAiConfig: input => { requests.push(input); return ipc.promise } }, async context => {
    assert.equal(loads, 0)
    await context.edit(state => { state.setAiModelDraft('submitted'); state.setAiApiKeyDraft('local secret') })
    const pending = await context.begin(state => state.saveAiConfig())
    assert.equal(context.state().aiSaving, true); assert.equal(loads, 1); assert.equal(requests.length, 0)
    await context.edit(state => { state.setAiModelDraft('blocked replacement'); state.setAiApiKeyDraft('blocked secret') })
    assert.equal(context.state().aiModelDraft, 'submitted'); assert.equal(context.state().aiApiKeyDraft, 'local secret')
    await context.begin(state => state.saveAiConfig()); await context.begin(state => state.clearAiApiKey())
    assert.equal(loads, 1, 'the original settings lock must deduplicate before the chunk arrives')
    await context.settle(() => chunk.resolve(actions))
    assert.equal(requests.length, 1); assert.equal(requests[0].model, 'submitted'); assert.equal(requests[0].apiKey, 'local secret')
    const saved = { ...configuration, model: 'submitted' }
    await context.settle(() => ipc.resolve(saved), pending.completion)
    assert.equal(context.state().aiSaving, false); assert.equal(context.state().aiApiKeyDraft, '')
    assert.deepEqual(context.configChanges, [saved])
  })
})

for (const operation of ['ask', 'related', 'automation'] as const) test(`cold AI ${operation} never sends an old request after navigating away and back`, async () => {
  const chunk = deferred<Actions>(); let requests = 0
  const api: Partial<ElectronApi> = {
    askAiAboutDocument: async () => { requests++; return { answer: 'obsolete', references: [] } },
    searchSemanticNotes: async () => { requests++; return [] },
    runDocumentAiAutomations: async () => { requests++; return { summaryGenerated: false } },
    getHomeData: async () => ({}) as HomeData, getDocumentDetail: async id => ({ id, summary: '' }) as DocumentDetail
  }
  await withAi(() => chunk.promise, api, async context => {
    const pending = await context.begin(state => operation === 'ask' ? state.askAiOnSelectedDocument()
      : operation === 'related' ? state.findRelatedNotesForPrompt() : state.runEnabledAiAutomationsOnSelectedDocument())
    assert.equal(operation === 'ask' ? context.state().aiAsking : operation === 'related' ? context.state().aiContextSearching : context.state().aiAutomationsRunning, true)
    assert.equal(requests, 0)
    await context.select('destination'); await context.select('source')
    await context.settle(() => chunk.resolve(actions), pending.completion)
    assert.equal(requests, 0); assert.equal(context.state().aiAnswer, '')
    assert.deepEqual(context.state().aiContextResults, []); assert.deepEqual(context.messages, [])
    assert.equal(context.state().aiAsking, false); assert.equal(context.state().aiContextSearching, false); assert.equal(context.state().aiAutomationsRunning, false)
  })
})

test('asking waits for the active editor save and never sends an old note after failure, cancellation or navigation', async () => {
  for (const scenario of ['success', 'failed', 'cancel', 'navigation']) {
    const save = deferred<boolean>()
    const editor = { detail: { current: { id: 'source' } as DocumentDetail }, summary: { current: '' },
      version: { current: 0 }, flush: () => save.promise }
    const sent: string[] = []
    await withAi(async () => actions, {
      askAiAboutDocument: async input => { sent.push(input.prompt); return { answer: 'latest', references: [] } },
      cancelAiRequest: async () => false
    }, async context => {
      const { completion } = await context.begin(state => state.askAiOnSelectedDocument())
      assert.deepEqual(sent, [])
      if (scenario === 'cancel') await context.edit(state => state.cancelAiQuestion())
      if (scenario === 'navigation') { await context.select('other'); await context.select('source') }
      await context.settle(() => save.resolve(scenario !== 'failed'), completion)
      assert.deepEqual(sent, scenario === 'success' ? ['original question'] : [])
      if (scenario === 'failed') {
        assert.match(context.state().aiAnswerError, /save/i)
        assert.equal(context.state().aiFailedPrompt, 'original question')
        editor.flush = async () => true
        const retry = await context.begin(state => state.retryFailedAiRequest())
        await context.settle(() => {}, retry.completion)
        assert.deepEqual(sent, ['original question'])
      }
    }, editor)
  }
})

test('cancel ignores a cold question and a late reply without touching a newer question or draft', async () => {
  const chunk = deferred<Actions>()
  const requests: Array<{ id: string; result: ReturnType<typeof deferred<{ answer: string; references: [] }>> }> = []
  const cancelled: string[] = []
  await withAi(() => chunk.promise, {
    askAiAboutDocument: (_input, id) => {
      assert.ok(id)
      const result = deferred<{ answer: string; references: [] }>()
      requests.push({ id, result })
      return result.promise
    },
    cancelAiRequest: async id => { cancelled.push(id); return true }
  }, async context => {
    const cold = await context.begin(state => state.askAiOnSelectedDocument())
    await context.edit(state => state.cancelAiQuestion())
    await context.settle(() => chunk.resolve(actions), cold.completion)
    assert.equal(requests.length, 0)
    const pending = await context.begin(state => state.askAiOnSelectedDocument())
    await context.edit(state => { state.setAiPromptDraft('next question'); state.cancelAiQuestion() })
    assert.equal(cancelled.at(-1), requests[0].id)
    assert.equal(context.state().aiAsking, false)
    assert.equal(context.state().aiPromptDraft, 'next question')
    const next = await context.begin(state => state.askAiOnSelectedDocument())
    assert.notEqual(requests[1].id, requests[0].id)
    await context.settle(() => requests[0].result.reject(new Error('cancelled')), pending.completion)
    assert.equal(context.state().aiAsking, true)
    assert.equal(context.state().aiAnswerError, '')
    await context.settle(() => requests[1].result.resolve({ answer: 'fresh', references: [] }), next.completion)
    assert.equal(context.state().aiAnswer, 'fresh')
  })
})

test('reviewing notes freezes the exact excerpts across retries and isolates sent sources from later searches', async () => {
  const requests: Parameters<ElectronApi['askAiAboutDocument']>[0][] = []
  const note = (id: string) => ({ documentId: id, title: id, path: id, snippet: 'Excerpt ' + id, summary: '', score: 1, contentHash: 'hash-' + id })
  let count = 0
  await withAi(async () => actions, {
    searchSemanticNotes: async () => ++count === 1 ? [note('a'), note('b')] : [note('new')],
    askAiAboutDocument: async input => {
      requests.push(input)
      if (requests.length === 1) throw new Error('retry this')
      return { answer: 'answer', references: [note('a')] }
    }
  }, async context => {
    const search = await context.begin(state => state.findRelatedNotesForPrompt())
    await context.settle(() => {}, search.completion)
    await context.edit(state => state.aiSources.setReview({ ...state.aiSources.review!,
      notes: [note('a'), { ...note('b'), excluded: true }] }))
    const first = await context.begin(state => state.askAiOnSelectedDocument())
    await context.settle(() => {}, first.completion)
    assert.deepEqual(requests[0].reviewedNotes, [{ documentId: 'a', contentHash: 'hash-a' }])
    await context.edit(state => state.setAiPromptDraft('another question'))
    const retry = await context.begin(state => state.retryFailedAiRequest())
    await context.settle(() => {}, retry.completion)
    assert.deepEqual(requests[1], requests[0])
    const next = await context.begin(state => state.findRelatedNotesForPrompt())
    await context.settle(() => {}, next.completion)
    assert.deepEqual(context.state().aiSources.reply?.references, [note('a')])
    assert.deepEqual(context.state().aiContextResults, [note('new')])
    await context.select('other')
    assert.equal(context.state().aiSources.reply, null)
    assert.equal(context.state().aiSources.review, null)
  })
})

test('summary results respect edits, no-op results, document switches and the revision for the next save', async () => {
  for (const scenario of ['unchanged', 'existing draft', 'typed', 'edited then cleared', 'no result', 'switched']) {
    const response = deferred<{ summaryGenerated: boolean }>()
    const detail = { id: 'source', summary: '', updatedAt: 'old' } as DocumentDetail
    const editor = { detail: { current: detail }, summary: { current: scenario === 'existing draft' ? 'mine' : '' },
      version: { current: 0 }, flush: async () => true }
    let calls = 0, reads = 0
    await withAi(async () => actions, {
      runDocumentAiAutomations: async () => { calls++; return response.promise },
      getHomeData: async () => ({} as HomeData),
      getDocumentDetail: async () => { reads++; return { ...detail, summary: 'from AI', updatedAt: 'new' } }
    }, async context => {
      const pending = await context.begin(state => state.runEnabledAiAutomationsOnSelectedDocument())
      if (scenario === 'switched') { await context.select('other'); await context.select('source') }
      if (scenario === 'typed' || scenario === 'no result') editor.summary.current = 'mine'
      if (scenario === 'edited then cleared') editor.version.current += 2
      await context.settle(() => response.resolve({ summaryGenerated: scenario !== 'no result' }), pending.completion)
      const refreshed = ['unchanged', 'typed', 'edited then cleared'].includes(scenario)
      assert.equal(calls, scenario === 'existing draft' ? 0 : 1)
      assert.equal(reads, refreshed ? 1 : 0)
      assert.equal(editor.detail.current.updatedAt, refreshed ? 'new' : 'old')
      assert.equal(editor.summary.current, scenario === 'unchanged' ? 'from AI' :
        ['existing draft', 'typed', 'no result'].includes(scenario) ? 'mine' : '', scenario)
      if (scenario === 'typed') assert.match(String(context.messages.at(-1)?.[0]), /from AI/)
    }, editor)
  }
})

test('cancelled manual summary never reloads or replaces a draft and never announces success', async () => {
  let reads = 0
  await withAi(async () => actions, {
    runDocumentAiAutomations: async () => ({ summaryGenerated: false, cancelled: true }),
    getHomeData: async () => { reads++; return {} as HomeData },
    getDocumentDetail: async () => { reads++; return null }
  }, async context => {
    const pending = await context.begin(state => state.runEnabledAiAutomationsOnSelectedDocument())
    await context.settle(() => {}, pending.completion)
    assert.equal(context.state().aiAutomationsRunning, false)
    assert.equal(reads, 0)
    assert.deepEqual(context.messages, [])
  })
})

test('unmount before the AI action chunk arrives cannot start a request or a clear-key confirmation', async () => {
  for (const operation of ['save', 'clear', 'ask', 'related', 'automation'] as const) {
    const chunk = deferred<Actions>(); let requests = 0
    const api: Partial<ElectronApi> = {
      updateAiConfig: async () => { requests++; return configuration },
      askAiAboutDocument: async () => { requests++; return { answer: '', references: [] } },
      searchSemanticNotes: async () => { requests++; return [] },
      runDocumentAiAutomations: async () => { requests++; return { summaryGenerated: false } }
    }
    await withAi(() => chunk.promise, api, async context => {
      if (operation === 'save') await context.edit(state => state.setAiModelDraft('pending'))
      const pending = await context.begin(state => operation === 'save' ? state.saveAiConfig() : operation === 'clear' ? state.clearAiApiKey()
        : operation === 'ask' ? state.askAiOnSelectedDocument() : operation === 'related' ? state.findRelatedNotesForPrompt() : state.runEnabledAiAutomationsOnSelectedDocument())
      await context.unmount()
      await context.settle(() => chunk.resolve(actions), pending.completion)
      assert.equal(requests, 0); assert.deepEqual(context.messages, []); assert.deepEqual(context.configChanges, [])
      assert.equal(context.document.querySelector('dialog'), null)
    })
  }
})

test('an AI chunk failure clears the original save lock, preserves the draft, and allows an explicit retry', async () => {
  const chunk = deferred<Actions>(); let loads = 0
  const requests: UpdateAiConfigInput[] = []
  await withAi(() => ++loads === 1 ? chunk.promise : Promise.resolve(actions), {
    updateAiConfig: async input => { requests.push(input); return { ...configuration, model: input.model } }
  }, async context => {
    await context.edit(state => { state.setAiModelDraft('pending'); state.setAiApiKeyDraft('retained secret') })
    const pending = await context.begin(state => state.saveAiConfig())
    await context.settle(() => chunk.reject(new Error('AI actions chunk unavailable')), pending.completion)
    assert.equal(context.state().aiSaving, false); assert.equal(requests.length, 0)
    assert.equal(context.state().aiModelDraft, 'pending'); assert.equal(context.state().aiApiKeyDraft, 'retained secret')
    assert.equal(context.state().aiSaveError, 'AI actions chunk unavailable'); assert.equal(context.state().aiSettingsDirty, true)
    assert.deepEqual(context.messages, [['AI actions chunk unavailable', 'error']])
    await context.edit(state => state.setAiModelDraft('retry model'))
    assert.equal(context.state().aiModelDraft, 'retry model', 'load failure must release the real synchronous lock')
    const retry = await context.begin(state => state.saveAiConfig())
    await context.settle(() => {}, retry.completion)
    assert.equal(loads, 2); assert.equal(requests.length, 1); assert.equal(requests[0].model, 'retry model')
    assert.equal(context.state().aiSaving, false)
  })
})
