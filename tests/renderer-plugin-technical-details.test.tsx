import assert from 'node:assert/strict'
import test from 'node:test'
import React, { act } from 'react'
import { JSDOM } from 'jsdom'
import type { PluginV2Details, PreparePluginV2RollbackInput, ResolvePluginV2RollbackInput } from '../src/shared/contracts'
import { renderToStaticMarkup } from 'react-dom/server'
import { PluginV2TechnicalDetails } from '../src/renderer/src/components/PluginV2TechnicalDetails.tsx'

test('plugin inspector renders permissions, revision status, and recent runtime logs', () => {
  const html = renderToStaticMarkup(
    <PluginV2TechnicalDetails
      details={{
        pluginId: 'detail-plugin',
        currentRevisionId: 'sha256:current',
        permissions: [{ capability: 'documents.read', version: 1 }],
        revisions: [{
          id: 'sha256:current',
          version: '2.0.0',
          previousRevisionId: 'sha256:previous',
          createdAt: '2026-09-01T00:00:00.000Z',
          staticCheckStatus: 'passed',
          permissionCount: 1,
          activated: true,
          current: true
        }],
        recentLogs: [{
          id: 'log-1',
          revisionId: 'sha256:current',
          runId: 'run-1',
          level: 'warning',
          event: 'capability.audit',
          message: 'Quota is close to the configured limit.',
          createdAt: '2026-09-01T00:01:00.000Z'
        }]
      }}
      error={null}
      isZh
      loading={false}
      onReload={() => undefined}
    />
  )

  assert.match(html, /当前权限/)
  assert.match(html, /documents\.read@1/)
  assert.match(html, /版本历史/)
  assert.match(html, /2\.0\.0/)
  assert.match(html, /最近运行日志/)
  assert.match(html, /capability\.audit/)
  assert.match(html, /Quota is close/)
})

test('plugin inspector details expose loading and retry states', () => {
  const loading = renderToStaticMarkup(
    <PluginV2TechnicalDetails details={null} error={null} isZh loading onReload={() => undefined} />
  )
  assert.match(loading, /正在读取权限/)

  const failed = renderToStaticMarkup(
    <PluginV2TechnicalDetails details={null} error="details failed" isZh={false} loading={false} onReload={() => undefined} />
  )
  assert.match(failed, /details failed/)
  assert.match(failed, /Retry/)
})

test('revision history reviews one exact successful target, shows access changes, and supports cancellation', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true })
  const { document, HTMLDialogElement } = dom.window
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const previous = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const k of keys) Object.defineProperty(globalThis, k, {
    configurable: true, writable: true, value: k === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[k]
  })
  const details: PluginV2Details = {
    pluginId: 'reader', currentRevisionId: 'sha256:current', permissions: [], recentLogs: [],
    revisions: ['current', 'older', 'draft', 'failed'].map((name) => ({
      id: 'sha256:' + name, version: '1.0.0', current: name === 'current', activated: name !== 'draft',
      permissionCount: 1, previousRevisionId: null, createdAt: '2026-10-01T00:00:00Z',
      staticCheckStatus: name === 'failed' ? 'failed' : 'passed'
    }))
  }
  const target = { pluginId: 'reader', fromRevisionId: 'sha256:current', targetRevisionId: 'sha256:older' }
  const decisions: ResolvePluginV2RollbackInput[] = []
  let counter = 0, reloads = 0
  Object.defineProperty(dom.window, 'knowbook', { value: {
    preparePluginV2Rollback: async (input: PreparePluginV2RollbackInput) => {
      assert.deepEqual(input, target)
      return { ...target, requestId: String(++counter), fromName: 'New', targetName: 'Old',
        fromVersion: '1.0.0', targetVersion: '1.0.0', stateSchemaChanged: true,
        added: ['documents.read@1'], removed: ['documents.statistics@1'], retained: ['ui.notify@1'] }
    },
    resolvePluginV2Rollback: async (input: ResolvePluginV2RollbackInput) => { decisions.push(input) }
  } })
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.getElementById('root')!)
  const render = (allowRollback: boolean) => act(async () => {
    root.render(<PluginV2TechnicalDetails details={details} error={null} isZh loading={false}
      allowRollback={allowRollback} onReload={() => { reloads++ }} />)
  })
  const click = (query: string) => act(async () => { document.querySelector<HTMLButtonElement>(query)!.click() })
  const button = '.plugin-revision-list button'
  try {
    await render(false)
    assert.equal(document.querySelector(button), null)
    await render(true)
    assert.equal(document.querySelectorAll(button).length, 1)
    await click(button)
    const dialog = document.querySelector('dialog')!.textContent!
    assert.match(dialog, /sha256:current.*sha256:older/)
    assert.match(dialog, /新增权限.*documents\.read@1.*移除权限.*documents\.statistics@1.*保留权限.*ui\.notify@1/)
    assert.match(dialog, /历史快照/)
    await click('dialog .secondary-button')
    assert.equal(reloads, 0)
    assert.deepEqual(decisions, [{ ...target, requestId: '1', decision: 'cancel' }])
    await click(button)
    await click('dialog .primary-button')
    assert.equal(document.querySelector('dialog'), null)
    assert.deepEqual(decisions[1], { ...target, requestId: '2', decision: 'confirm' })
    assert.equal(reloads, 1)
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
