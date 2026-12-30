import assert from 'node:assert/strict'
import test from 'node:test'
import React, { act } from 'react'
import { JSDOM } from 'jsdom'
import type { PluginRecipeSettings, UpdatePluginV2RecipeInput } from '../src/shared/contracts'
import { PluginV2TechnicalDetails } from '../src/renderer/src/components/PluginV2TechnicalDetails.tsx'

test('local recipe settings submit one exact revision and require refresh on concurrent changes', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true })
  const { document } = dom.window
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const previous = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const k of keys) Object.defineProperty(globalThis, k, {
    configurable: true, writable: true, value: k === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[k]
  })
  let reloads = 0
  const saves: UpdatePluginV2RecipeInput[] = []
  Object.defineProperty(dom.window, 'knowbook', { value: {
    updatePluginV2Recipe: async (input: UpdatePluginV2RecipeInput) => { saves.push(input) }
  } })
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.getElementById('root')!)
  const render = (revision: string, recipeSettings: PluginRecipeSettings) => act(async () => {
    root.render(<PluginV2TechnicalDetails details={{
      pluginId: 'test', currentRevisionId: revision, permissions: [], recentLogs: [], revisions: [], recipeSettings
    }} isZh error={null} loading={false} allowRollback onReload={() => { reloads++ }} />)
  })
  const select = (name: string) => document.querySelector<HTMLInputElement>('[name="' + name + '"]')
  const change = (name: string, value: string) => act(async () => {
    const field = select(name)!
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value)
    field.dispatchEvent(new dom.window.Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  const submit = () => document.querySelector<HTMLButtonElement>('.plugin-recipe-settings button[type=submit]')!
  const common = { name: '周报', language: 'zh-CN' } as const
  const writing = { ...common, kind: 'writing-overview', days: 7 } as const
  try {
    await render('first', writing)
    assert.ok(submit().disabled)
    await change('days', '14')
    await change('buttonLabel', '查看双周报')
    await change('badgeTone', 'warning')
    assert.ok(document.querySelector('.plugin-recipe-sample .tone-warning'))
    await act(async () => submit().click())
    assert.deepEqual(saves, [{ pluginId: 'test', fromRevisionId: 'first', settings: {
      ...writing, days: 14, buttonLabel: '查看双周报', badgeTone: 'warning'
    } }])
    assert.equal(reloads, 1)
    await change('name', '未保存')
    await render('second', { ...writing, days: 30 })
    assert.ok(submit().disabled)
    assert.match(document.querySelector('[role=alert]')!.textContent!, /插件已更新/)
    await act(async () => document.querySelector<HTMLButtonElement>('.plugin-recipe-settings button[type=button]')!.click())
    assert.equal(select('days')!.value, '30')
    await render('third', { ...common, kind: 'note-template', headings: ['一', '二'] })
    assert.equal(select('headings')!.value, '一\n二')
    await change('headings', '   ')
    assert.ok(submit().disabled)
    await change('headings', '一\n二')
    await render('fourth', { ...common, kind: 'reading-check', wordsPerMinute: 300 })
    assert.equal(select('wordsPerMinute')!.value, '300')
    assert.equal(select('buttonLabel'), null)
    assert.equal(select('badgeTone'), null)
  } finally {
    await act(async () => root.unmount())
    for (const k of keys) {
      const descriptor = previous.get(k)
      if (descriptor) Object.defineProperty(globalThis, k, descriptor)
      else Reflect.deleteProperty(globalThis, k)
    }
    dom.window.close()
  }
})
