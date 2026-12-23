import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'
import React, { act, useState, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { getUiText } from '../src/renderer/src/i18n'
import { DEFAULT_WEBDAV_SYNC_CONFIG, type WebDavSyncStatus } from '../src/shared/webdav-sync'

register(`data:text/javascript,${encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  }
`)}`, import.meta.url)
const { DashboardSettingsSection } = await import('../src/renderer/src/sections/DashboardSettingsSection')
type SettingsProps = ComponentProps<typeof DashboardSettingsSection>

function settingsProps(isZh: boolean): SettingsProps {
  const noop = () => undefined
  return {
    ui: getUiText(isZh ? 'zh-CN' : 'en-US'), isZh, isSettingsPage: true, loading: false,
    summary: { databasePath: 'local/knowbook.db', backupRoot: 'local/backups', documents: 0, blocks: 0, links: 0, lastBackupAt: null },
    aiEndpoint: 'https://example.invalid/v1', recentDocuments: [], onOpenDocument: noop,
    uiLanguage: isZh ? 'zh-CN' : 'en-US', onUiLanguageChange: noop,
    aiEnabledDraft: false, onAiEnabledChange: noop,
    aiAutoSummaryOnSaveDraft: false, onAiAutoSummaryOnSaveChange: noop,
    aiRelatedNotesEnabledDraft: false, onAiRelatedNotesEnabledChange: noop,
    aiBaseUrlDraft: 'https://ai.example.invalid/v1', onAiBaseUrlChange: noop, aiModelDraft: 'test-model', onAiModelChange: noop,
    aiTimeoutSecondsDraft: '300', onAiTimeoutSecondsChange: noop,
    aiApiKeyDraft: '', onAiApiKeyChange: noop, onClearAiApiKey: noop, aiSaving: false, aiClearingApiKey: false,
    aiSaveError: '', aiSettingsDirty: false, onResetAiSettingsDraft: noop,
    onSaveAiConfig: noop, onOpenPlugins: noop, onRestoreBackup: noop, onBackupNow: noop,
    appUpdateState: null, appUpdateRefreshing: false, onCheckForAppUpdates: noop, onInstallAppUpdate: noop,
    appUpdateLoading: false, appUpdateLoadError: null, appUpdateCheckError: null, appUpdateCanCheck: false,
    onReloadAppUpdateState: async () => undefined,
    webClipBridgeStatus: { enabled: false, running: false, port: null, configuredPort: 3030, token: 'fixture-token', endpoint: null, lastError: null }, webClipBridgeEnabledDraft: false, onWebClipBridgeEnabledChange: noop,
    webClipBridgePortDraft: '3030', onWebClipBridgePortChange: noop, webClipBridgeSaving: false,
    webClipBridgePortError: null,
    webClipBridgeRegenerating: false,
    webClipBridgeActionError: null,
    webClipBridgeCopying: null,
    webClipBridgeLoading: false, webClipBridgeLoadError: null, onReloadWebClipBridgeStatus: noop,
    onSaveWebClipBridgeSettings: noop, onRegenerateWebClipBridgeToken: noop,
    onCopyWebClipBridgeEndpoint: noop, onCopyWebClipBridgeToken: noop,
    appearanceContent: <input aria-label="Theme draft" defaultValue="appearance draft" />,
    recoveryContent: <button type="button">Open recovery fixture</button>
  }
}

test('settings opens general preferences first, with accessible category panels in either language', () => {
  for (const isZh of [true, false]) {
    const dom = new JSDOM(renderToStaticMarkup(<DashboardSettingsSection {...settingsProps(isZh)} />))
    try {
      const tabs = [...dom.window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      const visiblePanels = [...dom.window.document.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter(panel => !panel.hidden)
      assert.equal(tabs.length, 7)
      assert.equal(tabs[0].textContent, isZh ? '通用' : 'General')
      assert.equal(tabs[0].getAttribute('aria-selected'), 'true')
      assert.equal(visiblePanels.length, 1)
      assert.ok(visiblePanels[0].querySelector('select'))
      assert.equal(visiblePanels[0].querySelector('select')!.getAttribute('aria-label'), settingsProps(isZh).ui.languageSwitchLabel)
      assert.equal(visiblePanels[0].querySelector('input'), null)
      for (const tab of tabs) {
        const panel = dom.window.document.getElementById(tab.getAttribute('aria-controls')!)!
        assert.equal(panel.getAttribute('aria-labelledby'), tab.id)
      }
    } finally { dom.window.close() }
  }
})

test('AI settings SSR exposes localized clean or unsaved status and keeps no-op Save and discard in the keyboard route', () => {
  for (const isZh of [true, false]) for (const dirty of [false, true]) {
    const dom = new JSDOM(renderToStaticMarkup(<DashboardSettingsSection {...settingsProps(isZh)} aiSettingsDirty={dirty} />))
    try {
      const panel = dom.window.document.querySelector('.settings-ai-panel')!
      const status = panel.querySelector('[role="status"]')!
      assert.ok(status)
      assert.equal(status.textContent, dirty
        ? (isZh ? '有未保存的修改，保存后生效。' : 'Unsaved changes. Save to apply.')
        : (isZh ? '没有未保存的修改。' : 'No unsaved changes.'))
      assert.equal(status.closest('[aria-busy="true"]'), null)
      const save = [...panel.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === settingsProps(isZh).ui.saveAiSettings)
      assert.ok(save)
      assert.equal(save.disabled, false, 'Save remains a focus stop after a successful acknowledgement makes the draft clean')
      assert.equal(save.getAttribute('aria-disabled'), String(!dirty))
      assert.equal(save.getAttribute('aria-busy'), 'false')
      assert.equal(save.type, 'button')
      const discard = [...panel.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent ===
        (isZh ? '撤销未保存修改' : 'Discard unsaved changes'))
      assert.ok(discard)
      assert.equal(discard.disabled, false, 'A clean form keeps the existing discard focus stop')
      assert.equal(discard.getAttribute('aria-disabled'), String(!dirty))
      assert.equal(discard.type, 'button')
    } finally { dom.window.close() }
  }
})

test('an invalid AI draft keeps Save in the tab order but only permits discarding', () => {
  for (const isZh of [true, false]) {
    const props = settingsProps(isZh)
    const dom = new JSDOM(renderToStaticMarkup(<DashboardSettingsSection {...props}
      aiSettingsDirty aiBaseUrlDraft="" aiModelDraft=" " />))
    try {
      const panel = dom.window.document.querySelector('.settings-ai-panel')!
      const save = panel.querySelector<HTMLButtonElement>('.settings-save-button')!
      assert.equal(save.disabled, false)
      assert.equal(save.getAttribute('aria-disabled'), 'true')
      assert.equal(panel.querySelector('.settings-discard-button')?.getAttribute('aria-disabled'), 'false')
      assert.equal(panel.querySelectorAll('input[aria-invalid="true"]').length, 2)
    } finally { dom.window.close() }
  }
})

test('category keyboard navigation and switching preserve controlled, sync, and appearance drafts', async () => {
  const dom = new JSDOM('<div id="mount"></div>', { url: 'http://localhost', pretendToBeVisual: true })
  const originals = new Map<string, PropertyDescriptor | undefined>()
  let syncReads = 0
  let compactNavigation = false
  let navigationMediaChanged: () => void = () => undefined
  let mediaListenerRemovals = 0
  const resizeObservers: NavigationResizeObserver[] = []
  class NavigationResizeObserver {
    readonly observed = new Set<Element>()
    disconnected = false
    constructor(private readonly callback: () => void) { resizeObservers.push(this) }
    observe(element: Element) { this.observed.add(element) }
    disconnect() { this.disconnected = true; this.observed.clear() }
    notify() { if (!this.disconnected) this.callback() }
  }
  const media = {
    get matches() { return compactNavigation },
    addEventListener: (_event: string, callback: () => void) => { navigationMediaChanged = callback },
    removeEventListener: () => { mediaListenerRemovals++; navigationMediaChanged = () => undefined }
  }
  Object.defineProperty(dom.window, 'matchMedia', { value: () => media })
  const status: WebDavSyncStatus = { config: { ...DEFAULT_WEBDAV_SYNC_CONFIG }, hasPassword: false,
    phase: 'idle', lastSyncAt: null, message: '', uploaded: 0, downloaded: 0, merged: 0, progress: null }
  Object.defineProperty(dom.window, 'knowbook', { value: { getWebDavSyncStatus: async () => { syncReads++; return status } } })
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement,
    ResizeObserver: NavigationResizeObserver, IS_REACT_ACT_ENVIRONMENT: true })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  const { createRoot } = await import('react-dom/client')
  const container = dom.window.document.getElementById('mount')!
  const root = createRoot(container)
  let rootMounted = true
  let isSettingsPage = true
  let requestedCategory: SettingsProps['requestedCategory'] = null
  let categoryRequestsHandled = 0
  const onCategoryRequestHandled = () => { categoryRequestsHandled++ }
  function Harness() {
    const [model, setModel] = useState('saved-model')
    const [port, setPort] = useState('3030')
    return <><button type="button" aria-label="Shell navigation fixture">Open settings fixture</button>
      <DashboardSettingsSection {...settingsProps(true)} isSettingsPage={isSettingsPage}
        aiModelDraft={model} onAiModelChange={setModel} webClipBridgePortDraft={port} onWebClipBridgePortChange={setPort}
        requestedCategory={requestedCategory} onCategoryRequestHandled={onCategoryRequestHandled} /></>
  }
  const tab = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(item => item.textContent === label)!
  const panel = (label: string) => dom.window.document.getElementById(tab(label).getAttribute('aria-controls')!)!
  const select = async (label: string) => { await act(async () => tab(label).click()) }
  const editInput = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  try {
    await act(async () => root.render(<Harness />))
    assert.equal(container.querySelector('[role="tablist"]')!.getAttribute('aria-orientation'), 'vertical')
    assert.equal(resizeObservers.length, 0, 'Wide vertical navigation does not need a resize observer')
    assert.equal(syncReads, 0, 'sync must not load until its category is opened')
    tab('通用').focus()
    await act(async () => tab('通用').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    assert.equal(dom.window.document.activeElement, tab('AI'))
    assert.equal(panel('AI').hidden, false)
    const model = panel('AI').querySelectorAll<HTMLInputElement>('input[type="text"]')[1]
    await editInput(model, 'unsaved-model')
    await select('网页剪藏')
    const port = panel('网页剪藏').querySelector<HTMLInputElement>('input[inputmode="numeric"]')!
    await editInput(port, '4040')
    await select('AI')
    assert.equal(model.value, 'unsaved-model')
    await select('网页剪藏')
    assert.equal(port.value, '4040')

    await select('同步')
    // React.lazy resolves the module separately from the tab click.
    for (let attempt = 0; attempt < 40 && !panel('同步').querySelector('input:not([type])'); attempt++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)) })
    }
    const username = panel('同步').querySelector<HTMLInputElement>('input:not([type])')!
    assert.ok(username)
    await editInput(username, 'unsaved-sync-user')
    await select('外观')
    const appearance = panel('外观').querySelector<HTMLInputElement>('input')!
    appearance.value = 'unsaved-appearance'
    await select('同步')
    assert.equal(panel('同步').querySelector('input:not([type])'), username, 'sync category must keep the same component mounted')
    assert.equal(username.value, 'unsaved-sync-user')
    await select('外观')
    assert.equal(appearance.value, 'unsaved-appearance')
    await act(async () => tab('外观').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true })))
    assert.equal(dom.window.document.activeElement, tab('通用'))
    assert.equal(container.querySelectorAll('[role="tabpanel"]:not([hidden])').length, 1)
    await select('存储与恢复')
    assert.match(panel('存储与恢复').textContent!, /local\/knowbook.db/)
    assert.match(panel('存储与恢复').textContent!, /Open recovery fixture/)
    const list = container.querySelector<HTMLElement>('[role="tablist"]')!
    let navigationWidth = 220
    const elementPrototype = dom.window.HTMLElement.prototype
    const originalClientWidth = Object.getOwnPropertyDescriptor(elementPrototype, 'clientWidth')
      ?? Object.getOwnPropertyDescriptor(dom.window.Element.prototype, 'clientWidth')!
    const originalBounds = elementPrototype.getBoundingClientRect
    Object.defineProperty(elementPrototype, 'clientWidth', { configurable: true, get() {
      return this.getAttribute('role') === 'tablist' ? navigationWidth : originalClientWidth.get!.call(this)
    } })
    elementPrototype.getBoundingClientRect = function () {
      if (this.getAttribute('role') === 'tablist') return new dom.window.DOMRect(0, 0, navigationWidth, 40)
      if (this.getAttribute('role') === 'tab') {
        const parent = this.parentElement!
        const index = [...parent.children].indexOf(this)
        return new dom.window.DOMRect(index * 100 - parent.scrollLeft, 0, 100, 40)
      }
      return originalBounds.call(this)
    }
    const activeObserver = (target: HTMLElement) => {
      const active = resizeObservers.filter(observer => !observer.disconnected)
      assert.equal(active.length, 1, 'Only the visible compact navigation may be observed')
      assert.ok(active[0].observed.has(target))
      return active[0]
    }
    const recovery = panel('存储与恢复').querySelector<HTMLButtonElement>('button')!
    recovery.focus()
    container.scrollTop = 150
    compactNavigation = true
    await act(async () => navigationMediaChanged())
    assert.equal(container.querySelector('[role="tablist"]')!.getAttribute('aria-orientation'), 'horizontal')
    assert.equal(list.scrollLeft, 180, 'Narrowing the window must reveal the selected category')
    assert.equal(dom.window.document.activeElement, recovery, 'Revealing a category must leave form focus alone')
    assert.equal(container.scrollTop, 150, 'Revealing a category must not scroll the settings page vertically')
    activeObserver(list)
    await act(async () => tab('存储与恢复').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
    assert.equal(dom.window.document.activeElement, tab('网页剪藏'))
    assert.equal(port.value, '4040', 'Responsive navigation must preserve the category draft')
    const focusBeforeRequest = dom.window.document.activeElement
    requestedCategory = 'appearance'
    await act(async () => root.render(<Harness />))
    assert.equal(tab('外观').getAttribute('aria-selected'), 'true')
    assert.equal(list.scrollLeft, 480, 'An external category request must also reveal its selected tab')
    assert.equal(dom.window.document.activeElement, focusBeforeRequest, 'An external request must not move focus while revealing its tab')
    assert.equal(categoryRequestsHandled, 1)
    const appearanceInput = panel('外观').querySelector<HTMLInputElement>('input')!
    appearanceInput.focus()
    navigationWidth = 180
    await act(async () => activeObserver(list).notify())
    assert.equal(list.scrollLeft, 520, 'Shrinking 800 to 760 within the compact breakpoint must reveal the selected category again')
    assert.equal(dom.window.document.activeElement, appearanceInput, 'A container resize must preserve form focus')
    assert.equal(container.scrollTop, 150, 'A container resize must preserve vertical scroll')
    assert.equal(categoryRequestsHandled, 1, 'A resize must not replay an already handled category request')

    requestedCategory = null
    await act(async () => root.render(<Harness />))
    list.scrollLeft = 0
    requestedCategory = 'appearance'
    await act(async () => root.render(<Harness />))
    assert.equal(list.scrollLeft, 520, 'Requesting the current category must reveal it even without a selection change')
    assert.equal(dom.window.document.activeElement, appearanceInput)
    assert.equal(container.scrollTop, 150)
    assert.equal(categoryRequestsHandled, 2, 'Each external request must be handled exactly once')
    requestedCategory = null
    await act(async () => root.render(<Harness />))

    const shellNavigation = container.querySelector<HTMLButtonElement>('[aria-label="Shell navigation fixture"]')!
    shellNavigation.focus()
    isSettingsPage = false
    await act(async () => root.render(<Harness />))
    assert.equal(container.querySelector('[role="tablist"]'), null)
    assert.ok(resizeObservers.every(observer => observer.disconnected), 'Leaving settings must disconnect its navigation observer')
    isSettingsPage = true
    await act(async () => root.render(<Harness />))
    const returnedList = container.querySelector<HTMLElement>('[role="tablist"]')!
    assert.notEqual(returnedList, list)
    assert.equal(tab('外观').getAttribute('aria-selected'), 'true')
    assert.equal(returnedList.scrollLeft, 520, 'Returning from dashboard must reveal the retained active category in the new navigation')
    assert.equal(dom.window.document.activeElement, shellNavigation, 'Returning to settings must not steal shell navigation focus')
    assert.equal(container.scrollTop, 150)
    activeObserver(returnedList)
    await select('AI')
    assert.equal(panel('AI').querySelectorAll<HTMLInputElement>('input[type="text"]')[1].value, 'unsaved-model')
    await select('网页剪藏')
    assert.equal(panel('网页剪藏').querySelector<HTMLInputElement>('input[inputmode="numeric"]')!.value, '4040')
    compactNavigation = false
    await act(async () => navigationMediaChanged())
    assert.equal(container.querySelector('[role="tablist"]')!.getAttribute('aria-orientation'), 'vertical')
    assert.ok(resizeObservers.every(observer => observer.disconnected), 'Wide navigation must disconnect its resize observer')
    compactNavigation = true
    await act(async () => navigationMediaChanged())
    activeObserver(returnedList)
    await act(async () => root.unmount())
    rootMounted = false
    assert.ok(resizeObservers.every(observer => observer.disconnected), 'Unmounting must disconnect the last navigation observer')
    assert.equal(mediaListenerRemovals, 1)
  } finally {
    if (rootMounted) await act(async () => root.unmount())
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})

test('switching categories reveals an obscured panel in its settings scroll port without resetting unrelated reading or focus', async () => {
  const dom = new JSDOM(`<!doctype html><html><head><style>
    .settings-layout { row-gap: 16px; }
    .settings-category-nav { position: sticky; top: 0; }
  </style></head><body><div id="outer" style="overflow-y:auto">
    <button id="shell" type="button">Shell navigation</button>
    <main id="settings-scroll" class="content page-settings" style="overflow-y:auto;padding-top:24px">
      <div id="mount"></div>
    </main>
  </div></body></html>`, { url: 'http://localhost', pretendToBeVisual: true })
  const document = dom.window.document
  const content = document.getElementById('settings-scroll')!
  const outer = document.getElementById('outer')!
  const shell = document.getElementById('shell')!
  const container = document.getElementById('mount')!
  const originals = new Map<string, PropertyDescriptor | undefined>()
  let compactNavigation = true
  let navigationMediaChanged: () => void = () => undefined
  let navigationWidth = 220
  let contentScrollTop = 0
  let isSettingsPage = true
  let aiSaving = false
  let requestedCategory: SettingsProps['requestedCategory'] = null
  let categoryRequestsHandled = 0
  const onCategoryRequestHandled = () => { categoryRequestsHandled++ }
  const observers: NavigationResizeObserver[] = []
  class NavigationResizeObserver {
    disconnected = false
    readonly observed = new Set<Element>()
    constructor(private readonly callback: () => void) { observers.push(this) }
    observe(element: Element) { this.observed.add(element) }
    disconnect() { this.disconnected = true; this.observed.clear() }
    notify() { if (!this.disconnected) this.callback() }
  }
  Object.defineProperty(dom.window, 'matchMedia', { value: () => ({
    get matches() { return compactNavigation },
    addEventListener: (_event: string, callback: () => void) => { navigationMediaChanged = callback },
    removeEventListener: () => { navigationMediaChanged = () => undefined }
  }) })
  Object.defineProperty(dom.window, 'knowbook', { value: { onAssistantSessionChanged: () => () => undefined } })
  for (const [key, value] of Object.entries({ window: dom.window, document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement,
    ResizeObserver: NavigationResizeObserver, IS_REACT_ACT_ENVIRONMENT: true })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }

  // Model viewport geometry rather than prescribing how the component scrolls:
  // the page header precedes the navigation, and panel positions move with the
  // actual .content scrollTop. The horizontal navigation stays pinned.
  Object.defineProperties(content, {
    clientTop: { configurable: true, value: 2 },
    clientHeight: { configurable: true, value: 396 },
    scrollHeight: { configurable: true, value: 1800 },
    scrollTop: { configurable: true, get: () => contentScrollTop,
      set: (value: number) => { contentScrollTop = Math.max(0, Math.min(value, 1404)) } }
  })
  const prototype = dom.window.HTMLElement.prototype
  const originalBounds = prototype.getBoundingClientRect
  const originalRects = prototype.getClientRects
  const originalClientWidth = Object.getOwnPropertyDescriptor(dom.window.Element.prototype, 'clientWidth')!
  const rect = (left: number, top: number, width: number, height: number) => new dom.window.DOMRect(left, top, width, height)
  const hidden = (element: HTMLElement) => Boolean(element.closest('[hidden]'))
  Object.defineProperty(prototype, 'clientWidth', { configurable: true, get() {
    return this.getAttribute('role') === 'tablist' ? navigationWidth : originalClientWidth.get!.call(this)
  } })
  prototype.getBoundingClientRect = function () {
    if (this === content) return rect(80, 40, 760, 400)
    if (hidden(this)) return rect(0, 0, 0, 0)
    const layoutTop = 148 - contentScrollTop
    const navigationTop = Math.max(42, layoutTop)
    if (this.classList.contains('settings-layout')) return rect(108, layoutTop, 704, 1462)
    if (this.classList.contains('settings-category-nav')) return rect(108, navigationTop, compactNavigation ? 704 : 190, compactNavigation ? 46 : 280)
    if (this.getAttribute('role') === 'tablist') return rect(108, navigationTop, navigationWidth, compactNavigation ? 40 : 280)
    if (this.getAttribute('role') === 'tab') {
      const list = this.parentElement!
      const index = [...list.children].indexOf(this)
      return compactNavigation ? rect(108 + index * 100 - list.scrollLeft, navigationTop, 100, 40)
        : rect(108, navigationTop + index * 40, 190, 40)
    }
    const panel = this.closest<HTMLElement>('[role="tabpanel"]')
    if (panel) {
      const left = compactNavigation ? 108 : 322, top = (compactNavigation ? 210 : 148) - contentScrollTop
      if (this === panel) return rect(left, top, compactNavigation ? 704 : 490, 1400)
      return rect(left + 20, top + (this.matches('.settings-group-heading, .settings-group-heading h3, .settings-group-heading h4, .settings-card-title') ? 20 : 90), 240, 28)
    }
    return originalBounds.call(this)
  }
  prototype.getClientRects = function () {
    if (hidden(this)) return [] as unknown as DOMRectList
    const bounds = this.getBoundingClientRect()
    return bounds.width > 0 && bounds.height > 0 ? [bounds] as unknown as DOMRectList : originalRects.call(this)
  }

  const { createRoot } = await import('react-dom/client')
  const root = createRoot(container)
  function Harness() {
    const [model, setModel] = useState('saved-model')
    const [port, setPort] = useState('3030')
    return <DashboardSettingsSection {...settingsProps(true)} isSettingsPage={isSettingsPage}
      aiSaving={aiSaving} aiModelDraft={model} onAiModelChange={setModel}
      webClipBridgePortDraft={port} onWebClipBridgePortChange={setPort}
      requestedCategory={requestedCategory} onCategoryRequestHandled={onCategoryRequestHandled} />
  }
  const render = async () => { await act(async () => root.render(<Harness />)) }
  const tab = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(element => element.textContent === label)!
  const panel = (label: string) => document.getElementById(tab(label).getAttribute('aria-controls')!)!
  const clickCategory = async (label: string) => { await act(async () => { tab(label).focus(); tab(label).click() }) }
  const edit = async (input: HTMLInputElement, value: string) => { await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  }) }
  const heading = (label: string) => {
    const element = panel(label).querySelector<HTMLElement>('h3, h4')
    assert.ok(element, `${label} must expose its actual category heading`)
    return element
  }
  const expectStartVisible = (label: string) => {
    const bounds = heading(label).getBoundingClientRect(), viewport = content.getBoundingClientRect()
    const navigation = container.querySelector<HTMLElement>('.settings-category-nav')!.getBoundingClientRect()
    assert.ok(bounds.top >= viewport.top + content.clientTop + 24, `${label} title must be inside the padded scroll viewport`)
    assert.ok(bounds.bottom <= viewport.top + content.clientTop + content.clientHeight, `${label} title must be fully visible`)
    if (compactNavigation) assert.ok(bounds.top >= navigation.bottom, `${label} title must not be covered by the pinned navigation`)
  }
  const readLater = (label: string) => {
    content.scrollTop = 650
    assert.ok(heading(label).getBoundingClientRect().bottom < content.getBoundingClientRect().top,
      'The previous panel header really is outside the reading viewport')
  }
  const expectRetained = (focus: Element, position: number) => {
    assert.equal(content.scrollTop, position, 'Unrelated updates must preserve the settings reading position')
    assert.equal(document.activeElement, focus, 'Unrelated updates must preserve the current focus owner')
    assert.equal(outer.scrollTop, 77, 'Only the settings scroll port may move')
  }
  try {
    await render()
    outer.scrollTop = 77
    await clickCategory('网页剪藏')
    expectStartVisible('网页剪藏')
    assert.equal(content.scrollTop, 0, 'Switching while the new panel start is already visible must not scroll')
    const port = panel('网页剪藏').querySelector<HTMLInputElement>('input[inputmode="numeric"]')!
    await edit(port, '4040')
    content.scrollTop = 150
    const coveredTitle = heading('网页剪藏').getBoundingClientRect()
    const pinnedNavigation = container.querySelector<HTMLElement>('.settings-category-nav')!.getBoundingClientRect()
    assert.ok(coveredTitle.top > content.getBoundingClientRect().top + content.clientTop,
      'The covered title is still inside the content viewport')
    assert.ok(coveredTitle.top < pinnedNavigation.bottom && coveredTitle.bottom > pinnedNavigation.bottom,
      'The pinned navigation really obscures the beginning of the title')
    await clickCategory('AI')
    expectStartVisible('AI')
    assert.equal(document.activeElement, tab('AI'), 'A pointer category change must retain the clicked tab focus')
    assert.equal(port.value, '4040')
    assert.equal(outer.scrollTop, 77)
    const model = panel('AI').querySelectorAll<HTMLInputElement>('input[type="text"]')[1]
    await edit(model, 'unsaved-model')
    const visiblePosition = content.scrollTop
    await clickCategory('通用')
    expectStartVisible('通用')
    assert.equal(content.scrollTop, visiblePosition, 'An already visible destination does not need a second vertical reveal')
    readLater('通用')
    await act(async () => tab('通用').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
    expectStartVisible('AI')
    assert.equal(document.activeElement, tab('AI'), 'Arrow navigation must leave focus on its newly selected tab')
    assert.equal(panel('AI').querySelectorAll<HTMLInputElement>('input[type="text"]')[1], model)
    assert.equal(model.value, 'unsaved-model')

    readLater('AI')
    shell.focus()
    requestedCategory = 'appearance'
    await render()
    expectStartVisible('外观')
    assert.equal(document.activeElement, shell, 'An external category change must reveal content without focusing it')
    assert.equal(categoryRequestsHandled, 1)
    assert.equal(outer.scrollTop, 77)
    requestedCategory = null
    await render()
    const appearance = panel('外观').querySelector<HTMLInputElement>('input')!
    appearance.focus()
    appearance.value = 'unsaved-appearance'
    readLater('外观')
    const readingPosition = content.scrollTop
    await render()
    expectRetained(appearance, readingPosition)
    aiSaving = true
    await render()
    expectRetained(appearance, readingPosition)
    aiSaving = false
    await render()
    expectRetained(appearance, readingPosition)
    navigationWidth = 180
    await act(async () => {
      const observer = observers.find(item => !item.disconnected)!
      assert.ok(observer.observed.has(container.querySelector('[role="tablist"]')!))
      observer.notify()
    })
    expectRetained(appearance, readingPosition)
    compactNavigation = false
    await act(async () => navigationMediaChanged())
    expectRetained(appearance, readingPosition)
    compactNavigation = true
    await act(async () => navigationMediaChanged())
    expectRetained(appearance, readingPosition)
    await clickCategory('外观')
    expectRetained(tab('外观'), readingPosition)
    appearance.focus()
    requestedCategory = 'appearance'
    await render()
    expectRetained(appearance, readingPosition)
    assert.equal(categoryRequestsHandled, 2)
    assert.equal(appearance.value, 'unsaved-appearance')
    assert.equal(port.value, '4040')
    assert.equal(model.value, 'unsaved-model')

    requestedCategory = null
    await render()
    shell.focus()
    isSettingsPage = false
    content.className = 'content page-dashboard'
    await render()
    assert.equal(container.querySelector('.settings-category-nav'), null)
    expectRetained(shell, readingPosition)
    assert.ok(observers.every(item => item.disconnected))
    isSettingsPage = true
    content.className = 'content page-settings'
    await render()
    assert.equal(tab('外观').getAttribute('aria-selected'), 'true')
    expectRetained(shell, readingPosition)
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
    assert.ok(observers.every(item => item.disconnected), 'Unmounting must release the compact navigation observer')
  }
})
