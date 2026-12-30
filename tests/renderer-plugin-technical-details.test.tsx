import assert from 'node:assert/strict'
import test from 'node:test'
import React, { act } from 'react'
import { JSDOM } from 'jsdom'
import type { PluginV2Details, PreparePluginV2RollbackInput, ResolvePluginV2RollbackInput } from '../src/shared/contracts'
import type { ComparePluginV2RevisionsInput } from '../src/shared/contracts'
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
    canCompare: true,
    revisions: ['current', 'older', 'draft', 'failed'].map((name) => ({
      name: '<i>' + name + '</i>',
      id: 'sha256:' + name, version: '1.0.0', current: name === 'current', activated: name !== 'draft',
      permissionCount: 1, previousRevisionId: null, createdAt: '2026-10-01T00:00:00Z',
      staticCheckStatus: name === 'failed' ? 'failed' : 'passed'
    }))
  }
  const target = { pluginId: 'reader', fromRevisionId: 'sha256:current', targetRevisionId: 'sha256:older' }
  const decisions: ResolvePluginV2RollbackInput[] = []
  const comparisons: ComparePluginV2RevisionsInput[] = []
  const trials: string[] = [], closed: string[] = []
  let counter = 0, reloads = 0
  Object.defineProperty(dom.window, 'knowbook', { value: {
    previewPluginV2: async ({ revisionId }: import('../src/shared/contracts').PreviewPluginV2Input) => {
      trials.push(revisionId)
      return {
        sessionId: revisionId + '/' + trials.length, revisionId, currentRevisionId: 'sha256:current', version: '1.0', name: 'Sample',
        views: [{ slot: 'workspace.dashboard', id: 'card', root: {
          type: 'button', action: { handler: 'run' }, label: 'Try ' + revisionId
        } }],
        documents: [], skipped: []
      }
    },
    closePluginV2Preview: async (id: string) => { closed.push(id) },
    runPluginV2Preview: async (input: import('../src/shared/contracts').RunPluginV2PreviewInput) => {
      assert.equal(input.action.handler, 'run')
      assert.equal('actions' in input, false)
      return {
        sequence: input.sequence + 1, skipped: [],
        outcome: {
          notifications: ['<img src="unsafe">'], created: [{ title: 'Meeting', headings: ['A'] }],
          updated: [], themes: [], capabilities: ['documents.create'], result: null
        }
      }
    },
    comparePluginV2Revisions: async (input: ComparePluginV2RevisionsInput) => {
      comparisons.push(input)
      return {
        ...input,
        permissions: { added: ['ui.notify@1'], removed: ['documents.read@1'], retained: [] },
        worker: { truncated: true, lines: [{ kind: 'added', number: 1, text: '<img src="unsafe">' }] },
        manifest: { truncated: false, lines: [] },
        settings: { truncated: false, lines: [{ kind: 'removed', number: 2, text: '"days": 10' }] },
        changedAssets: []
      }
    },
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
  const button = '.plugin-revision-list button[aria-label^="回滚到"]'
  const select = (side: string, name: string) => act(async () => {
    const element = document.querySelector<HTMLSelectElement>('.plugin-compare-' + side)!
    element.value = 'sha256:' + name
    element.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  try {
    await render(false)
    assert.equal(document.querySelector(button), null)
    assert.equal(document.querySelectorAll('.plugin-trial-trigger').length, 3)
    await click('.plugin-trial-trigger[aria-label$="sha256:draft"]')
    assert.deepEqual(trials, ['sha256:draft', 'sha256:current'])
    assert.match(document.querySelector('.plugin-trial')!.textContent!, /Try sha256:draft.*Try sha256:current/)
    await click('.plugin-trial .plugin-view button')
    assert.match(document.querySelector('.plugin-trial-outcome')!.textContent!, /unsafe.*Meeting.*A.*documents\.create/)
    assert.equal(document.querySelector('.plugin-trial img'), null)
    for (let i = 1; i < 12; i++) await click('.plugin-trial .plugin-view button')
    assert.match(document.querySelector('.plugin-trial-count')!.textContent!, /12/)
    assert.equal(trials.length, 2)
    await click('.plugin-trial-columns section header button')
    assert.equal(trials.length, 3)
    assert.deepEqual(closed, ['sha256:draft/1'])
    assert.match(document.querySelector('.plugin-trial-count')!.textContent!, /0/)
    await click('.plugin-trial > header button')
    assert.deepEqual(closed.sort(), ['sha256:current/2', 'sha256:draft/1', 'sha256:draft/3'])
    assert.equal(document.querySelector('.plugin-trial'), null)
    assert.deepEqual(decisions, [])
    assert.match(document.querySelector('.plugin-revision-list')!.textContent!, /<i>current.*2026.*未启用草稿.*校验失败/)
    assert.equal(comparisons.length, 0)
    await select('from', 'draft')
    await select('to', 'older')
    await click('.plugin-compare-button')
    assert.deepEqual(comparisons, [{ pluginId: 'reader', fromRevisionId: 'sha256:draft', toRevisionId: 'sha256:older' }])
    const result = document.querySelector('.plugin-compare-result')!
    assert.match(result.textContent!, /新增权限.*ui\.notify@1.*移除权限.*documents\.read@1.*配置.*days.*源码.*部分差异.*img/)
    assert.equal(result.querySelector('img'), null)
    await select('from', 'older')
    assert.equal(document.querySelector('.plugin-compare-result'), null)
    assert.ok(document.querySelector<HTMLButtonElement>('.plugin-compare-button')!.disabled)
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
