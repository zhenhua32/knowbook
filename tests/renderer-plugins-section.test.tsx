import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import React, { act, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import type { PluginV2InstallationSummary, SystemPluginSummary } from '../src/shared/contracts.ts'
import type { PluginUiContribution } from '../src/shared/plugin-ui.ts'
import type { AssistantPluginTarget, CreateAssistantSessionRequest, SendAssistantMessageRequest } from '../src/shared/assistant-session.ts'
import { getUiText } from '../src/renderer/src/i18n.ts'

// Styles remain owned by the production section; the DOM tests only need its markup.
register(`data:text/javascript,${encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  }
`)}`, import.meta.url)
const { PluginsSection } = await import('../src/renderer/src/sections/PluginsSection.tsx')

const dynamicPlugin: PluginV2InstallationSummary = {
  pluginId: 'dynamic-notes', name: 'Dynamic notes', version: '1.0.0', description: 'Organize notes',
  author: null, source: 'dynamic', scope: 'workspace', enabled: true,
  currentRevisionId: 'revision-1', activeRunId: 'run-1', revisionCount: 2,
  updatedAt: '2026-09-12T00:00:00Z', lastError: null, quarantined: false,
  violationCount: 0, quarantineReason: null, quarantinedAt: null
}

function systemPlugin(overrides: Partial<SystemPluginSummary> = {}): SystemPluginSummary {
  return {
    source: 'installed',
    pluginId: 'activity-pulse', name: 'Activity Pulse', description: 'Workspace activity',
    publisher: 'KnowBook', enabled: true, safeModeDisabled: false, status: 'active',
    currentVersion: '3.0.0', currentArtifactSha256: 'artifact-1', pendingVersion: null,
    pendingArtifactSha256: null, riskDeclarations: ['local-database'], lastError: null,
    restartRequired: false, updatedAt: '2026-09-12T00:00:00Z', runtimeStatus: 'ready',
    backupPath: null, availablePackages: [], dependencyJobs: [], lastRun: null,
    recentRuns: [], managedResources: [], osPersistence: null, dataPath: '/data', logPath: '/logs',
    ...overrides
  }
}

function installRequest(overrides: Partial<ComponentProps<typeof PluginsSection>['systemPluginInstallRequests'][number]> = {}) {
  return {
    id: 'request', pluginId: 'activity-pulse', name: 'Activity Pulse', publisher: 'Test', version: '1.0.0',
    requestedBy: 'user' as const, reason: 'Review', artifactSha256: 'a'.repeat(64), systemPermissions: ['files'],
    status: 'awaiting-confirmation' as const, restartRequired: true as const,
    stagedArtifactPath: '/stage', computedArtifactSha256: 'a'.repeat(64), manifestSnapshot: null,
    dependencyPlan: null, confirmationVersion: 1, installationId: null, error: null,
    createdAt: '2026-12-23T12:00:00Z', resolvedAt: null, ...overrides
  }
}

function props(overrides: Partial<ComponentProps<typeof PluginsSection>> = {}): ComponentProps<typeof PluginsSection> {
  const noop = () => undefined
  return {
    ui: getUiText('en-US'), aiEnabled: true, hasApiKey: true,
    pluginV2Installations: [], systemPlugins: [], systemPluginInstallRequests: [],
    pluginBusyId: null, pluginInventoryBusy: false,
    onInstallSystemPluginFromFolder: noop, onSetPluginV2Enabled: noop,
    onRemovePluginV2: noop, onRecoverPluginV2Installation: noop,
    onSetSystemPluginEnabled: noop, onRecoverSystemPlugin: noop,
    onUninstallSystemPlugin: noop, onRollbackSystemPlugin: noop,
    onStartSystemPluginService: noop, onStopSystemPluginService: noop,
    onRequestSystemPluginOsPersistence: noop, onResolveSystemPluginOsPersistence: noop,
    onRemoveSystemPluginOsPersistence: noop, onOpenSystemPluginDirectory: noop,
    onRestartInSystemPluginSafeMode: noop, onResolveSystemPluginInstallRequest: noop,
    ...overrides
  }
}

test('plugin overview counts v3 installations and failures alongside dynamic plugins', () => {
  const dom = new JSDOM(renderToStaticMarkup(<PluginsSection {...props({
    pluginV2Installations: [dynamicPlugin],
    systemPlugins: [systemPlugin(), systemPlugin({
      pluginId: 'failed-system', name: 'Failed system plugin', status: 'failed',
      lastError: { message: 'Startup failed' }, runtimeStatus: 'failed'
    })]
  })} />))
  try {
    const document = dom.window.document
    const counts = [...document.querySelectorAll('.plugin-overview-card strong')].map((element) => element.textContent)
    assert.deepEqual(counts, ['3', '2', '1', '1'])
    assert.deepEqual([...document.querySelectorAll('.plugin-toolbar button')].map(button => button.textContent),
      ['Create with AI', 'Import plugin', '⚠Install Full Trust'])
    assert.match(document.querySelector('.plugin-inventory-head')!.textContent!, /Workspace plugins/)
    assert.equal(document.querySelector('.plugin-inspector'), null)
    assert.equal(document.querySelector('.plugin-details-toggle')?.getAttribute('aria-expanded'), 'false')
    assert.match(document.querySelector('.plugin-card-meta')!.textContent!, /Source: AI created/)
    assert.match(document.body.textContent!, /Installed Full Trust plugins.*Activity Pulse/)
    assert.doesNotMatch(document.body.textContent!, /Legacy v1|Install Folder|Plugin roots/)
  } finally {
    dom.window.close()
  }
})

test('pending installs are separate from dated history and results follow the exact package', () => {
  const resolvedAt = '2026-12-23T15:00:00Z'
  const confirmed = { status: 'confirmed-restart-required' as const, installationId: 'installed', resolvedAt }
  const dom = new JSDOM(renderToStaticMarkup(<PluginsSection {...props({
    ui: getUiText('zh-CN'),
    systemPlugins: [
      systemPlugin({ currentArtifactSha256: 'a'.repeat(64) }),
      systemPlugin({ pluginId: 'next', status: 'pending-restart', pendingArtifactSha256: 'b'.repeat(64) })
    ],
    systemPluginInstallRequests: [
      installRequest({ id: 'todo' }),
      installRequest({ id: 'live', ...confirmed }),
      installRequest({ id: 'old', ...confirmed, artifactSha256: 'c'.repeat(64) }),
      installRequest({ id: 'next', ...confirmed, pluginId: 'next', artifactSha256: 'b'.repeat(64) }),
      installRequest({ id: 'gone', ...confirmed, pluginId: 'gone' }),
      installRequest({ id: 'cancel', status: 'cancelled', resolvedAt }),
      installRequest({ id: 'error', status: 'cancelled', resolvedAt, error: { message: 'invalid package' } })
    ]
  })} />))
  try {
    const { document } = dom.window
    assert.equal(document.querySelectorAll('.plugin-security-requests [data-request-id]').length, 1)
    assert.equal(document.querySelector('[data-request-id="todo"] .plugin-status')?.textContent, '待确认')
    const history = document.querySelector('details.plugin-install-history')!
    assert.equal(history.hasAttribute('open'), false)
    assert.equal(history.querySelectorAll('input,button').length, 0)
    assert.deepEqual([...history.querySelectorAll('.plugin-status')].map(status => status.textContent),
      ['运行中', '非当前版本', '待重启', '已卸载', '已取消', '安装失败'])
    assert.equal(history.querySelector('time')?.dateTime, resolvedAt)
    assert.match(history.textContent!, /invalid package/)
    assert.doesNotMatch(document.body.textContent!, /confirmed-restart-required|awaiting-confirmation|cancelled/i)
  } finally {
    dom.window.close()
  }
})

test('built-in v3 displays its source and disable control without uninstall or rollback', () => {
  const dom = new JSDOM(renderToStaticMarkup(<PluginsSection {...props({
    ui: getUiText('zh-CN'), systemPlugins: [systemPlugin({ source: 'builtin',
      pluginId: 'theme-switcher', name: '主题切换', availablePackages: [{
        packageId: 'older', version: '0.9.0', artifactSha256: 'old-hash', status: 'ready', createdAt: '2026-01-01'
      }] })]
  })} />))
  try {
    const card = dom.window.document.querySelector('.system-plugin-request')!
    assert.match(card.textContent!, /来源：内置/)
    assert.match(card.textContent!, /随 KnowBook 提供和更新/)
    const buttons = [...card.querySelectorAll('button')].map(button => button.textContent)
    assert.ok(buttons.includes('停用'))
    assert.ok(buttons.every(label => !/卸载|回滚/.test(label ?? '')))
  } finally { dom.window.close() }
})

test('v3-only installation does not display a misleading empty workspace message', () => {
  const dom = new JSDOM(renderToStaticMarkup(<PluginsSection {...props({ systemPlugins: [systemPlugin()] })} />))
  try {
    assert.equal(dom.window.document.querySelector('.plugin-overview-card strong')?.textContent, '1')
    assert.equal(dom.window.document.querySelector('.plugin-inspector'), null)
    assert.equal(dom.window.document.querySelector('.plugin-inventory-panel'), null)
    assert.equal(dom.window.document.querySelector('.plugin-empty-state'), null)
    assert.match(dom.window.document.body.textContent!, /Activity Pulse/)
  } finally {
    dom.window.close()
  }
})

test('dashboard labels same-name originals and copies and opens the exact installation by ID', async () => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true })
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const key of keys) Object.defineProperty(globalThis, key, {
    configurable: true, writable: true, value: key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key]
  })
  const { document } = dom.window
  const inspected: string[] = [], scrolled: string[] = []
  dom.window.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.id) }
  Object.defineProperty(dom.window, 'knowbook', { value: {
    getPluginV2Details: async ({ pluginId }: { pluginId: string }) => { inspected.push(pluginId); return null }
  } })
  const { createRoot } = await import('react-dom/client')
  const { PluginSlot } = await import('../src/renderer/src/components/PluginSlot')
  const { WorkspaceDashboardSection } = await import('../src/renderer/src/sections/WorkspaceDashboardSection')
  const root = createRoot(document.getElementById('root')!)
  const installations: PluginV2InstallationSummary[] = [
    dynamicPlugin,
    { ...dynamicPlugin, pluginId: 'shared.1abcdef12', activeRunId: 'run-2', sharedCopy: true },
    { ...dynamicPlugin, pluginId: 'shared.2abcdef12', activeRunId: 'run-3', sharedCopy: true },
    { ...dynamicPlugin, pluginId: 'builtin', activeRunId: 'run-4', source: 'builtin' }
  ]
  const contributions = installations.map(({ pluginId, activeRunId }): PluginUiContribution => ({
    owner: { pluginId, revisionId: 'revision-1', runId: activeRunId!, grantSetId: 'g', epoch: 1,
      scope: { kind: 'workspace', workspaceId: 'workspace' } },
    slot: 'workspace.dashboard', id: 'same', order: 1,
    value: { kind: 'view', view: { version: 1, root: { type: 'text', text: 'Same card' } } }
  }))
  const openDetails = (initialPluginId: string) => root.render(
    <PluginsSection {...props({ pluginV2Installations: installations })} initialPluginId={initialPluginId} />)
  const dashboard = { installations, isZh: true, openDetails }
  try {
    const wrongSlot = renderToStaticMarkup(<PluginSlot dashboard={dashboard} slot="settings.sections"
      contributions={contributions.map(entry => ({ ...entry, slot: 'settings.sections' }))} />)
    assert.doesNotMatch(wrongSlot, /plugin-dashboard-origin/)
    const stale = renderToStaticMarkup(<PluginSlot dashboard={dashboard} slot="workspace.dashboard"
      contributions={contributions.map(entry => ({ ...entry, owner: { ...entry.owner, runId: entry.owner.runId + '-stale' } }))} />)
    assert.doesNotMatch(stale, /plugin-dashboard-origin/)
    const english = renderToStaticMarkup(<PluginSlot dashboard={{ ...dashboard, isZh: false }}
      slot="workspace.dashboard" contributions={contributions} />)
    assert.match(english, /AI created.*Local import copy.*Manage plugin/)
    const cardTargets: string[] = []
    await act(async () => root.render(<WorkspaceDashboardSection ui={getUiText('zh-CN')} isAiEnabled={false} hasAiApiKey={false}
      onBackupNow={() => {}} onRestoreBackup={() => {}} onOpenDocument={() => {}} recentEvents={[]}
      summary={{ databasePath: '', backupRoot: '', documents: 0, blocks: 0, links: 0, lastBackupAt: null }}
      dashboard={{ ...dashboard, openDetails: id => cardTargets.push(id) }}
      pluginDashboardCards={installations.map(({ pluginId }) => ({ pluginId, id: 'card', title: 'Same', body: 'Stats' }))} />))
    const cards = document.querySelectorAll<HTMLButtonElement>('.plugin-dashboard-card .plugin-dashboard-origin')
    assert.equal(cards.length, 3)
    assert.match(cards[1].textContent!, /本地导入副本.*#1abcdef12/)
    cards[1].click()
    assert.deepEqual(cardTargets, ['shared.1abcdef12'])
    assert.equal(document.querySelector('.plugin-dashboard-card .pill')?.textContent, 'builtin')
    await act(async () => root.render(<PluginSlot dashboard={dashboard} slot="workspace.dashboard" contributions={contributions} />))
    const buttons = document.querySelectorAll<HTMLButtonElement>('.plugin-dashboard-origin')
    assert.equal(buttons.length, 3)
    assert.equal(document.querySelectorAll('.plugin-view').length, 4)
    assert.match(buttons[0].textContent!, /AI 创建/)
    assert.match(buttons[1].textContent!, /本地导入副本.*#1abcdef12/)
    assert.match(buttons[2].textContent!, /本地导入副本.*#2abcdef12/)
    await act(async () => buttons[2].click())
    const details = document.querySelector('.plugin-inline-details')!
    assert.equal(document.activeElement, details)
    assert.deepEqual(scrolled, [details.id])
    assert.deepEqual(inspected, ['shared.2abcdef12'])
    const selected = document.querySelector<HTMLElement>('.plugin-inventory-item.selected')!
    assert.equal(selected.dataset.pluginId, 'shared.2abcdef12')
    assert.match(selected.querySelector('.plugin-card-meta')!.textContent!, /#2abcdef12/)
    await act(async () => selected.querySelector<HTMLButtonElement>('.plugin-details-toggle')!.click())
    assert.equal(document.querySelector('.plugin-inline-details'), null)
    assert.equal(scrolled.length, 1)
  } finally {
    await act(async () => root.unmount())
    for (const key of keys) {
      const descriptor = previous.get(key)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})

test('workspace plugins expand one inline detail at a time and retain independent lifecycle controls', async () => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true })
  const globalKeys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const previous = new Map(globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const key of globalKeys) Object.defineProperty(globalThis, key, {
    configurable: true, writable: true, value: key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key]
  })
  const created: CreateAssistantSessionRequest[] = []
  const sent: SendAssistantMessageRequest[] = []
  const session = (id: string, pluginTarget?: AssistantPluginTarget) => ({
    id, title: id, pluginTarget, activeTurnId: null, lastSeq: 0, createdAt: '2026-12-23T12:00:00Z'
  })
  const sessions = [
    session('unbound'),
    session('another-plugin', { pluginId: 'other', baseRevisionId: 'revision-1' }),
    session('same-plugin', { pluginId: dynamicPlugin.pluginId, baseRevisionId: 'revision-1' })
  ]
  Object.defineProperty(dom.window, 'knowbook', {
    value: {
      getPluginV2Details: async () => null,
      prepareSharedPlugin: async () => ({
        requestId: 'import', revisionId: 'revision-1', originalPluginId: 'original', originalRevisionId: 'original-v1',
        sourceKey: 'source', upgrades: [{ pluginId: 'shared.copy', name: 'My copy', fromRevisionId: 'old', baseRevisionId: 'base' }],
        manualUpgrades: [{ pluginId: 'shared.legacy', name: 'Legacy', fromRevisionId: 'legacy', baseRevisionId: null, manual: true }],
        manifest: { id: dynamicPlugin.pluginId, name: dynamicPlugin.name, version: '1.0.0', permissions: [] },
        sizeBytes: 10, assetPaths: [], warnings: [], workerSource: 'export {}'
      }),
      previewSharedPluginUpgrade: async (input: { manual?: boolean; choices: Record<string, string> }) => ({
        ...(input.manual && { associationId: 'manual-token' }),
        retained: ['recipe/buttonLabel'], incoming: [], addedPermissions: ['documents.read@1'], removedPermissions: [],
        conflicts: [{ path: 'recipe/days', base: '7', local: '14', incoming: '30' }],
        ...(input.choices['recipe/days'] === 'incoming' ? { candidate: {
          revisionId: 'merged', manifest: { id: 'shared.copy', name: 'Merged', permissions: [] },
          sizeBytes: 10, assetPaths: [], warnings: [], workerSource: 'export {}'
        } } : {})
      }),
      resolveSharedPlugin: async (input: unknown) => { transfers.push(input); return dynamicPlugin.pluginId },
      listAssistantSessions: async () => [...sessions],
      createAssistantSession: async (request: CreateAssistantSessionRequest) => {
        created.push(request)
        const summary = session(`new-${created.length}`, request.pluginTarget)
        sessions.push(summary)
        return summary
      },
      sendAssistantMessage: async (request: SendAssistantMessageRequest) => { sent.push(request) },
      getAssistantSessionEvents: async () => [],
      onAssistantSessionChanged: () => () => {}
    }, configurable: true
  })
  const transfers: unknown[] = []
  const calls: unknown[] = []
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  let sectionProps = props()
  const renderSection = (changes: Partial<ComponentProps<typeof PluginsSection>>) => {
    sectionProps = { ...sectionProps, ...changes }
    root.render(<PluginsSection {...sectionProps} />)
  }
  try {
    await act(async () => renderSection({
      pluginV2Installations: [dynamicPlugin, {
        ...dynamicPlugin, pluginId: 'builtin-notes', name: 'Built-in notes', source: 'builtin',
        enabled: false, activeRunId: null
      }],
      systemPlugins: [
        systemPlugin({ pluginId: 'theme-switcher', name: 'Theme switcher', source: 'builtin' }),
        systemPlugin({ pluginId: 'translator', name: 'Translator', enabled: false, status: 'disabled' }),
        systemPlugin({ pluginId: 'pending-plugin', name: 'Pending plugin', status: 'pending-restart' }),
        systemPlugin({ pluginId: 'failed-plugin', name: 'Failed plugin', status: 'failed', lastError: 'Startup failed' })
      ],
      onInstallSystemPluginFromFolder: prepared => {
        calls.push('install-system')
        renderSection({ systemPluginInstallRequests: [installRequest()] })
        prepared('request')
      },
      onSetPluginV2Enabled: (plugin, enabled) => { calls.push([plugin.pluginId, enabled]) },
      onRemovePluginV2: (plugin) => { calls.push(['remove', plugin.pluginId]) }
    }))
    const button = (label: string) => [...dom.window.document.querySelectorAll('button')]
      .find((element) => element.textContent?.includes(label))!
    const document = dom.window.document
    const toggle = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button.plugin-details-toggle')]
      .find((element) => element.getAttribute('aria-label')?.includes(name))!
    const inspector = () => document.querySelector('.plugin-inspector')
    const setQuery = async (value: string) => act(async () => {
      const input = document.querySelector<HTMLInputElement>('input[type="search"]')!
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new dom.window.InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }))
    })

    assert.equal(inspector(), null)
    assert.equal(toggle('Dynamic notes').getAttribute('aria-expanded'), 'false')
    await act(async () => document.querySelector<HTMLInputElement>('input[aria-label="Enable Dynamic notes"]')!.click())
    assert.equal(inspector(), null, 'The enable switch must not open details')
    assert.deepEqual(calls, [['dynamic-notes', false]])
    calls.length = 0

    await act(async () => toggle('Dynamic notes').click())
    assert.equal(toggle('Dynamic notes').getAttribute('aria-expanded'), 'true')
    assert.equal(toggle('Dynamic notes').getAttribute('aria-label'), 'Hide details for Dynamic notes')
    assert.equal(inspector()?.id, toggle('Dynamic notes').getAttribute('aria-controls'))
    assert.equal(inspector()?.tagName, 'SECTION')
    assert.ok(inspector()?.matches('.plugin-item .plugin-inline-details'))
    assert.match(inspector()!.textContent!, /Continue with AI/)

    await act(async () => toggle('Built-in notes').click())
    assert.equal(document.querySelectorAll('.plugin-inspector').length, 1)
    assert.equal(toggle('Dynamic notes').getAttribute('aria-expanded'), 'false')
    assert.match(inspector()!.textContent!, /Plugin details · Source: Built in/)
    assert.match(inspector()!.closest('.plugin-item')!.textContent!, /Built-in notes/)
    await act(async () => toggle('Built-in notes').click())
    assert.equal(inspector(), null)

    await act(async () => toggle('Dynamic notes').click())
    await act(async () => button('Disabled').click())
    assert.equal(inspector(), null, 'Filtering out an expanded plugin must close its details')
    assert.equal(document.querySelectorAll('.plugin-item').length, 1)
    await act(async () => button('All').click())
    assert.equal(inspector(), null, 'Clearing a filter must not reopen stale details')
    await act(async () => toggle('Dynamic notes').click())
    await setQuery('Built-in notes')
    assert.equal(inspector(), null, 'Searching out an expanded plugin must close its details')
    assert.equal(document.querySelectorAll('.plugin-item').length, 1)
    await setQuery('')
    assert.equal(inspector(), null, 'Clearing search must not reopen stale details')
    assert.equal(document.querySelectorAll('.plugin-item').length, 2)

    await setQuery('theme-switcher')
    assert.equal(document.querySelector('.plugin-inventory-panel'), null, 'Search must not leave an empty sandbox panel ahead of matching v3 plugins')
    assert.equal(document.querySelectorAll('.system-plugin-installation').length, 1)
    assert.match(document.querySelector('.system-plugin-installation')!.textContent!, /Theme switcher/)
    await setQuery('')
    assert.equal(document.querySelectorAll('.system-plugin-installation').length, 4)
    const pending = document.querySelector('.system-plugin-installation [title="pending-restart"]')!
    assert.equal(pending.textContent, 'Pending restart')
    assert.ok(pending.classList.contains('plugin-status-loading'), 'Pending restart must not appear to be running')
    await act(async () => button('Disabled').click())
    assert.equal(document.querySelectorAll('.plugin-item').length, 1)
    assert.equal(document.querySelectorAll('.system-plugin-installation').length, 1)
    assert.match(document.querySelector('.system-plugin-installation')!.textContent!, /Translator/)
    await act(async () => button('Running').click())
    assert.equal(document.querySelectorAll('.plugin-item').length, 1)
    assert.equal(document.querySelectorAll('.system-plugin-installation').length, 1)
    assert.match(document.querySelector('.system-plugin-installation')!.textContent!, /Theme switcher/)
    await act(async () => button('Attention').click())
    assert.equal(document.querySelectorAll('.plugin-item').length, 0)
    assert.equal(document.querySelectorAll('.system-plugin-installation').length, 1)
    assert.match(document.querySelector('.system-plugin-installation')!.textContent!, /Failed plugin/)
    await setQuery('no-match')
    assert.match(document.querySelector('.plugin-empty-state')!.textContent!, /No matching plugins/)
    assert.equal(document.querySelectorAll('.system-plugin-installation').length, 0)
    await setQuery('')
    await act(async () => button('All').click())

    await act(async () => button('Install Full Trust').click())
    const review = document.querySelector('.system-plugin-request[role="group"]')
    assert.ok(review)
    assert.equal(document.activeElement, review)
    assert.ok(button('Pending installs · 1'))
    assert.match(document.querySelector('.plugin-overview-attention')!.textContent!, /Runtime issues1/)
    button('Pending installs').focus()
    await act(async () => button('Pending installs').click())
    assert.equal(document.activeElement, review)
    await act(async () => toggle('Dynamic notes').click())
    await act(async () => button('Disable plugin').click())
    await act(async () => button('Uninstall plugin').click())
    assert.deepEqual(calls, ['install-system', ['dynamic-notes', false], ['remove', 'dynamic-notes']])

    await act(async () => button('Disabled').click())
    const enable = [...document.querySelectorAll<HTMLButtonElement>('.system-plugin-installation button')]
      .find(item => item.textContent === 'Enable after restart')!
    await act(async () => { enable.focus(); enable.click(); renderSection({ pluginBusyId: 'translator' }) })
    // Match Chromium's loss of focus when the initiating button is disabled.
    enable.disabled = false; enable.blur(); enable.disabled = true
    assert.equal(document.activeElement, document.body)
    await act(async () => renderSection({ pluginBusyId: null, systemPlugins: sectionProps.systemPlugins.map(item => item.pluginId === 'translator'
      ? { ...item, enabled: true, status: 'pending-restart' } : item) }))
    const disabledFilter = button('Disabled')
    assert.equal(document.activeElement, disabledFilter, 'Removing the focused v3 card after an enable action must return focus to its active filter')

    const sandboxEnable = document.querySelector<HTMLInputElement>('input[aria-label="Enable Built-in notes"]')!
    await act(async () => { sandboxEnable.focus(); sandboxEnable.click(); renderSection({ pluginBusyId: 'builtin-notes' }) })
    const search = document.querySelector<HTMLInputElement>('input[type="search"]')!
    search.focus()
    await act(async () => renderSection({ pluginBusyId: null, pluginV2Installations: sectionProps.pluginV2Installations.map(item => item.pluginId === 'builtin-notes'
      ? { ...item, enabled: true, activeRunId: 'started-run' } : item) }))
    assert.equal(document.activeElement, search, 'An async mutation must not steal focus after the user moves to search')

    search.blur()
    await act(async () => renderSection({ systemPlugins: sectionProps.systemPlugins.slice(1) }))
    assert.equal(document.activeElement, document.body, 'A later background refresh must not reuse an old action focus request')

    await act(async () => button('All').click())
    await act(async () => button('Create with AI').click())
    const sessionOptions = () => [...document.querySelectorAll<HTMLOptionElement>('.plugin-customizer select option')].map(option => option.value)
    assert.deepEqual(sessionOptions(), ['', 'unbound'], 'creation must never resume a plugin-bound session')
    const createDraft = document.querySelector<HTMLTextAreaElement>('.plugin-customizer textarea')!
    assert.equal(createDraft.value, '')
    await act(async () => button('Weekly writing').click())
    assert.match(createDraft.value, /last 7 days/)
    assert.equal(document.activeElement, createDraft)
    await act(async () => document.querySelector<HTMLButtonElement>('.plugin-customizer-close')!.click())
    await act(async () => renderSection({ pluginV2Installations: [{ ...dynamicPlugin, sharedCopy: true, pendingRevisionId: 'failed-draft' }] }))
    await act(async () => button('Import plugin').click())
    await act(async () => button('Grant and install copy').click())
    assert.deepEqual(transfers, [{ requestId: 'import', revisionId: 'revision-1', decision: 'confirm' }])
    await act(async () => button('Import plugin').click())
    const target = document.querySelector<HTMLSelectElement>('select[name=upgradeTarget]')!
    assert.equal(target.value, '')
    await act(async () => {
      target.value = 'shared.copy'
      target.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
    const upgrade = () => button('Grant and update copy')
    assert.ok(upgrade().disabled)
    await act(async () => document.querySelector<HTMLInputElement>('.plugin-share-upgrade input[value=incoming]')!.click())
    assert.ok(upgrade().disabled)
    await act(async () => document.querySelector<HTMLInputElement>('.plugin-share-accept input')!.click())
    await act(async () => upgrade().click())
    assert.deepEqual(transfers[1], { requestId: 'import', revisionId: 'merged', decision: 'confirm',
      upgrade: { pluginId: 'shared.copy', fromRevisionId: 'old', addedPermissions: ['documents.read@1'] } })
    await act(async () => button('Import plugin').click())
    const legacy = document.querySelector<HTMLSelectElement>('select[name=upgradeTarget]')!
    assert.equal(legacy.value, '')
    await act(async () => {
      legacy.value = 'shared.legacy'
      legacy.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
    const link = () => button('Link and update copy')
    assert.match(document.querySelector('.plugin-share-upgrade')!.textContent!, /No common base/)
    assert.ok(link().disabled)
    await act(async () => document.querySelector<HTMLInputElement>('.plugin-share-upgrade input[value=incoming]')!.click())
    await act(async () => document.querySelector<HTMLInputElement>('.plugin-share-accept input')!.click())
    assert.ok(link().disabled)
    await act(async () => document.querySelector<HTMLInputElement>('input[name=confirmAssociation]')!.click())
    assert.equal(link().disabled, false)
    await act(async () => link().click())
    assert.deepEqual(transfers[2], { requestId: 'import', revisionId: 'merged', decision: 'confirm',
      upgrade: { pluginId: 'shared.legacy', fromRevisionId: 'legacy', addedPermissions: ['documents.read@1'], associationId: 'manual-token' } })
    const feedback = () => document.querySelector('.plugin-share-feedback span')?.textContent ?? ''
    assert.match(feedback(), /Dynamic notes/)
    await act(async () => button('Customize with AI').click())
    const context = () => document.querySelector('.plugin-customizer-context')?.textContent ?? ''
    const composer = document.querySelector<HTMLTextAreaElement>('.plugin-customizer textarea')!
    assert.ok(composer)
    assert.deepEqual(sessionOptions(), ['', 'same-plugin'])
    assert.match(context(), /target locked.*Imported copy.*Current 1\.0\.0.*revision-1.*2 revisions/)
    assert.match(document.querySelector('.plugin-customizer-intro')!.textContent!, /immediately/)
    const editRequest = async (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(composer, value)
      composer.dispatchEvent(new dom.window.InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }))
    })
    const send = document.querySelector<HTMLButtonElement>('.plugin-customizer .assistant-composer button')!
    assert.ok(composer.value.includes(dynamicPlugin.pluginId))
    await editRequest('Count 30 days')
    await act(async () => send.click())
    assert.deepEqual(created[0].pluginTarget, { pluginId: 'dynamic-notes', baseRevisionId: 'revision-1' })
    assert.deepEqual(sent, [{ sessionId: 'new-1', mode: 'auto', text: 'Count 30 days' }])
    await editRequest('Change the title')
    await act(async () => renderSection({ pluginV2Installations: [
      { ...dynamicPlugin, pluginId: 'other', version: '9.0.0' },
      { ...dynamicPlugin, sharedCopy: true, name: 'Renamed copy', version: '1.1.0', currentRevisionId: 'updated', revisionCount: 3 }
    ] }))
    assert.match(feedback(), /Renamed copy/)
    assert.doesNotMatch(feedback(), /Dynamic notes/)
    assert.equal(document.querySelector('.plugin-customizer h3')?.textContent, 'Renamed copy')
    assert.match(context(), /Current 1\.1\.0.*3 revisions/)
    assert.equal(document.querySelector('.plugin-customizer textarea'), composer)
    assert.equal(send.disabled, true)
    assert.match(document.querySelector('.assistant-composer-hint')!.textContent!, /version has changed/)
    await act(async () => {
      composer.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, key: 'Enter', ctrlKey: true }))
    })
    assert.equal(sent.length, 1)
    await act(async () => document.querySelector<HTMLButtonElement>('.plugin-customizer .assistant-session-toolbar button')!.click())
    assert.deepEqual(created[1].pluginTarget, { pluginId: 'dynamic-notes', baseRevisionId: 'updated' })
    assert.equal(composer.value, 'Change the title')
    assert.equal(send.disabled, false)
    await act(async () => renderSection({ pluginV2Installations: [] }))
    assert.equal(document.querySelector('.plugin-customizer'), null)
    await act(async () => renderSection({ pluginV2Installations: [dynamicPlugin] }))
    assert.equal(document.querySelector('.plugin-customizer'), null)
    await act(async () => renderSection({ pluginV2Installations: [
      { ...dynamicPlugin, pluginId: 'pending', activeRunId: null, currentRevisionId: null, pendingRevisionId: 'first-draft' }
    ] }))
    await act(async () => button('Customize with AI').click())
    assert.match(context(), /Pending draft.*first-draft/)
    await act(async () => document.querySelector<HTMLButtonElement>('.plugin-customizer .assistant-session-toolbar button')!.click())
    assert.deepEqual(created[2].pluginTarget, { pluginId: 'pending', baseRevisionId: 'first-draft' })
  } finally {
    await act(async () => root.unmount())
    for (const key of globalKeys) {
      const descriptor = previous.get(key)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
