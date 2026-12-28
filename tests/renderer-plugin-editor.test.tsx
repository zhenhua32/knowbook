import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'
import { act, createElement as h } from 'react'
import { JSDOM } from 'jsdom'
import type { DocumentDetail } from '../src/shared/contracts'
import { getUiText } from '../src/renderer/src/i18n'
import { useDocumentEditorState } from '../src/renderer/src/hooks/useDocumentEditorState'
import { getRichTextHistoryBridge } from '../src/renderer/src/rich-text/history'

register(`data:text/javascript,${encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  }
`)}`, import.meta.url)

const doc: DocumentDetail = {
  id: 'doc', title: 'Demo', path: 'Demo', updatedAt: '2026-01-01', summary: '',
  blocks: ['A good day', 'Another line'].map((content, i) => ({ id: 'body-' + i, type: 'paragraph',
    content, depth: 0, checked: false, sortOrder: i, parentBlockId: null })),
  children: [], backlinks: [], outgoingLinks: []
}

test('plugin editor applies one-shot inline Markdown, respects editor ownership and shares Undo across modes', async () => {
  const dom = new JSDOM('<div id="mount"></div>', { pretendToBeVisual: true })
  const originals = new Map<string, PropertyDescriptor | undefined>()
  Object.defineProperty(dom.window, 'knowbook', { value: {} })
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator, Node: dom.window.Node,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    CustomEvent: dom.window.CustomEvent, MutationObserver: dom.window.MutationObserver,
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, getComputedStyle: dom.window.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: true
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  const rect = { top: 0, bottom: 20, left: 0, right: 60, x: 0, y: 0, width: 60, height: 20, toJSON: () => ({}) }
  dom.window.Range.prototype.getBoundingClientRect = () => rect
  dom.window.Range.prototype.getClientRects = () => [rect] as unknown as DOMRectList
  dom.window.scrollBy = () => {}
  const { createRoot } = await import('react-dom/client')
  const { createPluginEditor } = await import('../src/renderer/src/hooks/usePluginEditor')
  const { DocumentRichTextEditor } = await import('../src/renderer/src/rich-text/DocumentRichTextEditor')
  const root = createRoot(document.getElementById('mount')!)
  const noop = () => {}
  let history!: ReturnType<typeof useDocumentEditorState>
  let mounted = true, reading = false
  const refs = { current: [] as Array<HTMLTextAreaElement | null> }
  const getHost = () => mounted ? {
    ...history, selectedDocument: doc, selectedDocumentId: doc.id, detailLoading: false,
    documentLoadError: null, isReadingMode: reading, selectedBlockRange: null,
    blockTextareaRefs: refs, setActiveCursorPosition: noop
  } : null
  const api = createPluginEditor(getHost)
  function Harness({ rich }: { rich: boolean }) {
    history = useDocumentEditorState({ selectedDocumentId: doc.id, selectedDocument: doc, ui: getUiText('en-US'),
      onHomeDataChange: noop, onSelectedDocumentChange: noop, onMessage: noop })
    return h('div', { className: 'block-editor-list' }, rich
      ? h(DocumentRichTextEditor, { documentId: doc.id, blocks: history.draftBlocks, isZh: false, visibleIndices: [0,1],
        onChange: history.setDraftBlocks, checkpoint: history.checkpointDraft, onUndo: history.undoEdit,
        onRedo: history.redoEdit, onEditSource: noop, onRevealBlock: noop })
      : history.draftBlocks.map((b, i) => h('div', { key: b.id, className: 'block-editor-row', 'data-block-index': i },
        h('textarea', { className: 'block-inline-textarea', value: b.content, onChange: noop,
          ref: (element: HTMLTextAreaElement | null) => { refs.current[i] = element } }))))
  }
  try {
    await act(async () => root.render(h(Harness, { rich: false })))
    await act(async () => history.loadDocumentIntoEditor(doc))
    const field = refs.current[0]!
    await act(async () => { field.focus(); field.setSelectionRange(2, 6) })
    const selected = api.getSelection()!
    assert.deepEqual(selected, { documentId: 'doc', blockId: 'body-0', mode: 'markdown', text: 'good' })
    assert.equal(api.replaceSelection({ ...selected }, 'bad'), false)
    assert.equal(createPluginEditor(getHost).replaceSelection(selected, 'bad'), false)
    await act(async () => { assert.equal(api.replaceSelection(selected, '**good**'), true) })
    assert.equal(field.value, 'A **good** day')
    assert.equal(field.selectionStart, 10)
    assert.equal(api.replaceSelection(selected, 'bad'), false)
    await act(async () => history.undoEdit())
    assert.equal(field.value, 'A good day')
    assert.deepEqual([field.selectionStart, field.selectionEnd], [2, 6])
    const moved = api.getSelection()!
    field.setSelectionRange(1, 1)
    assert.equal(api.replaceSelection(moved, 'bad'), false)
    const caret = api.getSelection()!
    assert.equal(caret.text, '')
    assert.equal(api.replaceSelection(caret, 'two\nlines'), false)
    const oldSession = api.getSelection()!
    await act(async () => history.loadDocumentIntoEditor(doc))
    assert.equal(api.replaceSelection(oldSession, 'bad'), false)
    reading = true
    assert.equal(api.getSelection(), null)
    reading = false
    field.dataset.editorIsland = 'synced-group'
    assert.equal(api.getSelection(), null)
    delete field.dataset.editorIsland
    await act(async () => root.render(h(Harness, { rich: true })))
    const rich = document.querySelector<HTMLElement>('.knowbook-rich-text-editor')!
    const bridge = getRichTextHistoryBridge(rich)!
    const select = (index: number) => bridge.restore({ index: 0, start: 2, end: 6, direction: 'forward',
      richText: { anchor: { index: 0, offset: 2 }, head: { index, offset: 6 } } })
    await act(async () => select(1))
    assert.equal(api.getSelection(), null)
    await act(async () => select(0))
    const inline = api.getSelection()!
    assert.equal(inline.mode, 'rich-text')
    assert.equal(inline.text, 'good')
    await act(async () => { assert.equal(api.replaceSelection(inline, '**good**'), true) })
    assert.equal(rich.querySelector('strong')?.textContent, 'good')
    assert.equal(history.draftBlocks[0].content, 'A **good** day')
    await act(async () => history.undoEdit())
    assert.equal(history.draftBlocks[0].content, 'A good day')
    const before = api.getSelection()!
    mounted = false
    assert.equal(api.replaceSelection(before, 'bad'), false)
    assert.equal(api.getSelection(), null)
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
