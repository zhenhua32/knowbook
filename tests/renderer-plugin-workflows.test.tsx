import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { PluginWorkflows } from '../src/renderer/src/sections/PluginWorkflows.tsx'
import type {
  PluginWorkflow, PluginWorkflowAction, PluginWorkflowApi, PluginWorkflowProgress, RunPluginWorkflowInput
} from '../src/shared/plugin-workflow'

test('workflow editor saves a chain, explicitly reviews data sharing and blocks stale actions', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true })
  const { document, HTMLDialogElement, HTMLInputElement, Event } = dom.window
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const previous = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const k of keys) Object.defineProperty(globalThis, k, {
    configurable: true, writable: true, value: k === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[k]
  })
  const workflows: PluginWorkflow[] = []
  const actions: PluginWorkflowAction[] = ['counter', 'writer'].map(id => ({
    id, pluginId: id, pluginName: id, version: '1', revisionId: 'sha256:' + id, label: 'Go',
    permissions: ['ui.notify@1'], needsDocument: false
  }))
  const runs: RunPluginWorkflowInput[] = []
  let update: ((step: PluginWorkflowProgress) => void) | undefined
  let enabled = false
  const decisions: string[] = []
  const api: PluginWorkflowApi = {
    getWorkflowAutomation: async () => ({ enabled, paused: false, history: enabled
      ? [{ time: Date.now(), source: 'document.created', status: 'success' }] : [],
      trigger: enabled ? { type: 'document.created' } : undefined }),
    onWorkflowAutomationChanged: () => () => {},
    prepareWorkflowAuthorization: async input => ({ ...input, actions, steps: workflows[0].steps, requestId: 'review' }),
    resolveWorkflowAuthorization: async input => {
      assert.equal(input.requestId, 'review')
      decisions.push(input.decision)
      enabled = input.decision === 'confirm'
    },
    revokeWorkflowAuthorization: async () => { enabled = false },
    getPluginWorkflows: async () => ({ actions: [...actions], workflows: [...workflows] }),
    savePluginWorkflow: async input => {
      const saved = { name: input.name, id: 'one', version: 'v1', steps: input.steps.map(s => ({ ...s, label: s.actionId })) }
      workflows.push(saved)
      return saved
    },
    removePluginWorkflow: async () => { workflows.pop() },
    onPluginWorkflowProgress: listener => { update = listener; return () => { update = undefined } },
    runPluginWorkflow: async input => {
      runs.push(input)
      const steps: PluginWorkflowProgress[] = [0, 1].map(index => ({ ...input, index, state: 'success', preview: '<img src=x>' }))
      steps.forEach(item => update!(item))
      return steps
    }
  }
  Object.defineProperty(dom.window, 'knowbook', { value: api })
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.getElementById('root')!)
  const get = (selector: string) => document.querySelector<HTMLElement>(selector)!
  const click = (selector: string) => act(async () => { get(selector).click() })
  const select = (selector: string, value: string, index = 0) => act(async () => {
    const element = document.querySelectorAll<HTMLSelectElement>(selector)[index]
    element.value = value
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const render = (enabled: boolean) => act(async () => {
    root.render(<PluginWorkflows zh inventory={enabled ? [] : [{
      pluginId: 'writer', enabled: false, activeRunId: null, quarantined: false
    }]} />)
  })
  try {
    await render(true)
    await act(async () => {
      get('.plugin-workflows > summary').click()
      await new Promise(resolve => setTimeout(resolve, 15))
    })
    await act(async () => {
      const name = get('.plugin-workflow-name')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, '双步骤')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await select('.plugin-workflow-action', 'counter')
    await click('.plugin-workflow-add')
    await select('.plugin-workflow-action', 'writer', 1)
    await select('.plugin-workflow-condition', 'hasResult')
    await click('.plugin-workflow-pass input')
    await click('.plugin-workflow-save')
    assert.equal(workflows[0].name, '双步骤')
    assert.match(get('.plugin-workflow-body').textContent!, /工作流已保存/)
    assert.equal(workflows[0].steps[1].when, 'hasResult')
    assert.equal(workflows[0].steps[1].passResult, true)
    await click('.plugin-workflow-authorize')
    assert.match(get('dialog').textContent!, /所有文档.*ui\.notify@1.*私人内容/)
    assert.match(get('dialog').textContent!, /sha256:writer.*上一步有返回值.*失败后停止/)
    await click('dialog .secondary-button')
    assert.equal(enabled, false)
    await click('.plugin-workflow-authorize')
    await click('dialog .primary-button')
    assert.deepEqual(decisions, ['cancel', 'confirm'])
    assert.match(get('.plugin-workflow-authorization').textContent!, /已授权/)
    assert.match(get('.plugin-workflow-history').textContent!, /新建文档.*成功/)
    await click('.plugin-workflow-revoke')
    assert.equal(enabled, false)
    await select('.plugin-workflow-trigger', 'interval')
    assert.equal((get('.plugin-workflow-minutes') as HTMLInputElement).min, '1')
    await click('.plugin-workflow-run')
    assert.match(get('dialog').textContent!, /不会自动撤销.*ui\.notify@1.*可能包含私人内容/)
    await click('dialog .secondary-button')
    assert.equal(runs.length, 0)
    await click('.plugin-workflow-run')
    await click('dialog .primary-button')
    assert.deepEqual(runs, [{ id: 'one', version: 'v1', confirmed: true }])
    assert.equal(update, undefined)
    assert.equal(document.querySelectorAll('.plugin-workflow-progress[data-state="success"]').length, 2)
    assert.equal(document.querySelector('.plugin-workflow-progress img'), null)
    actions.pop()
    await render(false)
    assert.equal((get('.plugin-workflow-run') as HTMLButtonElement).disabled, true)
    assert.match(get('.plugin-workflow-body').textContent!, /不可用.*writer/)
    await click('.plugin-workflow-remove')
    await click('dialog .danger-button')
    assert.equal(workflows.length, 0)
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
