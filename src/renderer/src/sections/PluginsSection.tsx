import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AssistantPluginTarget, AssistantSessionId } from '@shared/assistant-session'
import type {
  PluginV2Details,
  PluginV2InstallationSummary,
  SystemPluginInstallRequest,
  SystemPluginSummary
} from '@shared/contracts'
import type { UiText } from '../i18n'
import { shortPluginId, sourceLabel } from '../plugin-identity'
import { WorkspaceIcon } from '../components/WorkspaceIcon'
import { AssistantConversation } from '../components/AssistantConversation'
import '../components/AiAnswerContent.css'
import { PluginV2TechnicalDetails } from '../components/PluginV2TechnicalDetails'
import { SystemPluginResources } from '../components/SystemPluginResources'
import { SystemPluginRuntimeStatus } from '../components/SystemPluginRuntimeStatus'
import { getSystemPluginFailureStages } from '@shared/system-plugin-state'
import { hasModalChild } from '../hooks/useDialogCloseFocus'
import { trapFocusWithinDialog } from '../utils/dialogFocus'
import { ConfirmationDialog } from '../components/ConfirmationDialog'
import { usePluginSharing } from './PluginSharing'
import { PluginWorkflows } from './PluginWorkflows'
import '../components/confirmation-dialog.css'
import './plugins-section.css'
import './plugin-workflows.css'

type PluginFilter = 'all' | 'running' | 'disabled' | 'attention'
// A colon is invalid in a real v2 plugin id, keeping creation drafts separate.
const CREATE_PLUGIN = ':new'

function creationExamples(zh: boolean) {
  return zh ? [
    { label: '写作周报', prompt: '帮我创建一个写作周报插件，在总览页点按钮时显示近 7 天的新建、修改篇数和全库缺少摘要的数量。只需统计权限和应用内通知。' },
    { label: '会议笔记', prompt: '帮我做一个会议笔记模板插件。从总览点击后创建包含「议题」「决定」「行动项」三个小节的笔记。' },
    { label: '阅读与待办', prompt: '请创建一个只读的文档操作插件，按每分钟 300 字词估算当前笔记的阅读时间，并显示未完成的待办数量。' }
  ] : [
    { label: 'Weekly writing', prompt: 'Create a dashboard plugin with a button showing new and edited notes in the last 7 days and missing summaries across my workspace. Use only statistics and notifications.' },
    { label: 'Meeting notes', prompt: 'Create a meeting note template plugin. Clicking its dashboard button should create a note with Agenda, Decisions, and Actions sections.' },
    { label: 'Reading and tasks', prompt: 'Create a read-only document action to estimate reading time at 300 words per minute and count open tasks.' }
  ]
}

type InventoryPlugin = { key: string; plugin: PluginV2InstallationSummary }

type PluginsSectionProps = {
  ui: UiText
  initialPluginId?: string
  aiEnabled: boolean
  hasApiKey: boolean
  pluginV2Installations: PluginV2InstallationSummary[]
  systemPluginInstallRequests: SystemPluginInstallRequest[]
  systemPlugins: SystemPluginSummary[]
  pluginBusyId: string | null
  pluginInventoryBusy: boolean
  onInstallSystemPluginFromFolder: (onPrepared: (id: string) => void) => void
  onSetPluginV2Enabled: (plugin: PluginV2InstallationSummary, enabled: boolean) => void
  onRemovePluginV2: (plugin: PluginV2InstallationSummary) => void
  onRecoverPluginV2Installation: (pluginId: string) => void
  onSetSystemPluginEnabled: (plugin: SystemPluginSummary, enabled: boolean) => void
  onRecoverSystemPlugin: (plugin: SystemPluginSummary) => void
  onUninstallSystemPlugin: (plugin: SystemPluginSummary, preserveData: boolean) => void | Promise<void>
  onRollbackSystemPlugin: (plugin: SystemPluginSummary, packageId: string) => void
  onStartSystemPluginService: (plugin: SystemPluginSummary) => void
  onStopSystemPluginService: (plugin: SystemPluginSummary) => void
  onRequestSystemPluginOsPersistence: (plugin: SystemPluginSummary) => void
  onResolveSystemPluginOsPersistence: (
    plugin: SystemPluginSummary,
    decision: 'confirm' | 'cancel',
    acknowledgeSystemStartup: boolean
  ) => void
  onRemoveSystemPluginOsPersistence: (plugin: SystemPluginSummary) => void
  onOpenSystemPluginDirectory: (plugin: SystemPluginSummary, target: 'data' | 'logs') => void
  onRestartInSystemPluginSafeMode: () => void
  onResolveSystemPluginInstallRequest: (
    requestId: string,
    pluginId: string,
    artifactSha256: string,
    decision: 'confirm' | 'cancel',
    acknowledgeSystemAccess: boolean
  ) => void
}

function getInventoryStatus(item: InventoryPlugin): 'running' | 'disabled' | 'attention' | 'stopped' {
  if (item.plugin.failedDraft || item.plugin.quarantined || item.plugin.lastError) return 'attention'
  if (!item.plugin.enabled) return 'disabled'
  return item.plugin.activeRunId ? 'running' : 'stopped'
}

function getSystemInventoryStatus(plugin: SystemPluginSummary): ReturnType<typeof getInventoryStatus> {
  if (plugin.safeModeDisabled || plugin.lastError || plugin.status === 'failed' || plugin.status === 'safe-mode-disabled') return 'attention'
  if (!plugin.enabled || plugin.status === 'disabled' || plugin.status === 'uninstall-pending') return 'disabled'
  return plugin.status === 'active' ? 'running' : 'stopped'
}

function matchesInventoryFilter(status: ReturnType<typeof getInventoryStatus>, filter: PluginFilter): boolean {
  return filter === 'all' || status === filter
}

function systemStatusLabel(plugin: SystemPluginSummary, isZh: boolean): string {
  if (plugin.safeModeDisabled) return isZh ? '安全停用' : 'Safe mode disabled'
  const labels: Record<SystemPluginSummary['status'], [string, string]> = {
    disabled: ['已停用', 'Disabled'],
    'pending-restart': ['待重启', 'Pending restart'],
    starting: ['启动中', 'Starting'],
    active: ['运行中', 'Running'],
    failed: ['运行失败', 'Failed'],
    'safe-mode-disabled': ['安全停用', 'Safe mode disabled'],
    'uninstall-pending': ['待卸载', 'Uninstall pending']
  }
  return labels[plugin.status][isZh ? 0 : 1]
}

function installResultLabel(request: SystemPluginInstallRequest, plugin: SystemPluginSummary | undefined, isZh: boolean): string {
  if (request.error) return isZh ? '安装失败' : 'Install failed'
  if (request.status === 'cancelled') return isZh ? '已取消' : 'Cancelled'
  if (!plugin) return request.installationId
    ? (isZh ? '已卸载' : 'Uninstalled')
    : (isZh ? '未安装' : 'Not installed')
  if (plugin.pendingArtifactSha256 === request.artifactSha256) return systemStatusLabel(plugin, isZh)
  if (plugin.currentArtifactSha256 === request.artifactSha256) {
    if (plugin.status === 'pending-restart' && plugin.pendingArtifactSha256) return isZh ? '当前版本' : 'Current version'
    return systemStatusLabel(plugin, isZh)
  }
  const artifact = plugin.availablePackages.find(item => item.artifactSha256 === request.artifactSha256)
  if (artifact?.status === 'failed') return isZh ? '安装失败' : 'Install failed'
  return isZh ? '非当前版本' : 'Not current'
}

function InstallRequestInfo({ request, isZh, status }: {
  request: SystemPluginInstallRequest
  isZh: boolean
  status: string
}) {
  const date = request.resolvedAt ?? request.createdAt
  const pending = request.status === 'awaiting-confirmation'
  return (
    <>
      <div className="plugin-item-head">
        <div>
          <strong>{request.name}</strong>
          <p>{request.publisher} · {request.pluginId} · {request.version}</p>
          <time dateTime={date}>{formatUpdatedAt(date, isZh)}</time>
        </div>
        <span className={`plugin-status ${pending || request.error ? 'plugin-status-error' : 'plugin-status-disabled'}`}>{status}</span>
      </div>
      <p>{request.reason}</p>
      <code>SHA-256: {request.artifactSha256}</code>
      <code>{request.systemPermissions.join(' · ')}</code>
      {request.dependencyPlan ? <code>{isZh ? '依赖计划' : 'Dependency plan'} · {JSON.stringify(request.dependencyPlan)}</code> : null}
      {request.error ? <p className="plugin-error">{errorDetail(request.error)}</p> : null}
    </>
  )
}

function statusLabel(status: ReturnType<typeof getInventoryStatus>, isZh: boolean): string {
  const labels = {
    running: isZh ? '运行中' : 'Running',
    disabled: isZh ? '已停用' : 'Disabled',
    attention: isZh ? '需要处理' : 'Needs attention',
    stopped: isZh ? '已停止' : 'Stopped'
  }
  return labels[status]
}

function revisionCountLabel(count: number, isZh: boolean): string {
  return isZh ? `${count} 个版本` : `${count} ${count === 1 ? 'revision' : 'revisions'}`
}

function pluginInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return (words.length > 1 ? `${words[0][0]}${words[1][0]}` : name.slice(0, 2)).toLocaleUpperCase()
}

function compactRevision(revisionId: string | null): string {
  if (!revisionId) return '—'
  return revisionId.length > 22 ? `${revisionId.slice(0, 19)}…` : revisionId
}

function customizationTarget(plugin: PluginV2InstallationSummary): AssistantPluginTarget | undefined {
  const baseRevisionId = plugin.currentRevisionId ?? plugin.pendingRevisionId
  return plugin.source === 'dynamic' && baseRevisionId ? { pluginId: plugin.pluginId, baseRevisionId } : undefined
}

function errorDetail(error: unknown): string {
  if (!error) return ''
  if (typeof error === 'string') return error
  if (typeof error === 'object' && !Array.isArray(error)) {
    const message = (error as Record<string, unknown>).message
    if (typeof message === 'string') return message
  }
  return JSON.stringify(error)
}

function formatUpdatedAt(value: string, isZh: boolean): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(isZh ? 'zh-CN' : 'en', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

export function PluginsSection({
  ui,
  initialPluginId,
  aiEnabled,
  hasApiKey,
  pluginV2Installations,
  systemPluginInstallRequests,
  systemPlugins,
  pluginBusyId,
  pluginInventoryBusy,
  onInstallSystemPluginFromFolder,
  onSetPluginV2Enabled,
  onRemovePluginV2,
  onRecoverPluginV2Installation,
  onSetSystemPluginEnabled,
  onRecoverSystemPlugin,
  onUninstallSystemPlugin,
  onRollbackSystemPlugin,
  onStartSystemPluginService,
  onStopSystemPluginService,
  onRequestSystemPluginOsPersistence,
  onResolveSystemPluginOsPersistence,
  onRemoveSystemPluginOsPersistence,
  onOpenSystemPluginDirectory,
  onRestartInSystemPluginSafeMode,
  onResolveSystemPluginInstallRequest
}: PluginsSectionProps) {
  const isZh = ui.language === 'zh-CN'
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<PluginFilter>('all')
  const sharing = usePluginSharing(isZh, pluginInventoryBusy, () => { setFilter('all'); setQuery('') })
  const importedPlugin = pluginV2Installations.find(item => item.pluginId === sharing.result?.pluginId)
  const [selectedKey, setSelectedKey] = useState<string | null>(initialPluginId ?? null)
  const inspector = useRef<HTMLElement>(null)
  const initialSelection = useRef(initialPluginId)
  const [customizingPluginId, setCustomizingPluginId] = useState<string | null>(null)
  const [uninstallTarget, setUninstallTarget] = useState<SystemPluginSummary | null>(null)
  const [preserveUninstallData, setPreserveUninstallData] = useState(true)
  const uninstallReturnFocusRef = useRef<HTMLElement | null>(null)
  const [customizerDrafts, setCustomizerDrafts] = useState<Record<string, string>>({})
  const customizerSessions = useRef(new Map<string, AssistantSessionId>())
  const [systemAcknowledgements, setSystemAcknowledgements] = useState<Record<string, boolean>>({})
  const [systemPluginIdConfirmations, setSystemPluginIdConfirmations] = useState<Record<string, string>>({})
  const pendingInstalls = systemPluginInstallRequests.filter(request => request.status === 'awaiting-confirmation')
  const installHistory = systemPluginInstallRequests.filter(request => request.status !== 'awaiting-confirmation')
  const [reviewId, setReviewId] = useState<string | null>(null)
  const reviewRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!reviewId || !reviewRef.current) return
    reviewRef.current.focus({ preventScroll: true })
    reviewRef.current.scrollIntoView?.({ block: 'center' })
    setReviewId(null)
  }, [reviewId, systemPluginInstallRequests])
  const [osPersistenceAcknowledgements, setOsPersistenceAcknowledgements] = useState<Record<string, boolean>>({})
  const [osPersistenceIdConfirmations, setOsPersistenceIdConfirmations] = useState<Record<string, string>>({})
  const [pluginV2Details, setPluginV2Details] = useState<PluginV2Details | null>(null)
  const [pluginV2DetailsLoading, setPluginV2DetailsLoading] = useState(false)
  const [pluginV2DetailsError, setPluginV2DetailsError] = useState<string | null>(null)
  const [pluginV2DetailsReload, setPluginV2DetailsReload] = useState(0)
  const customizerDialogRef = useRef<HTMLElement>(null)
  const customizerReturnFocusRef = useRef<HTMLElement | null>(null)
  const filterButtonRefs = useRef<Partial<Record<PluginFilter, HTMLButtonElement>>>({})
  const inventoryActionFocusRef = useRef<{ trigger: HTMLElement; wasDisabled: boolean } | null>(null)

  const runInventoryAction = (action: () => void, trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null) => {
    inventoryActionFocusRef.current = trigger && document.activeElement === trigger
      ? { trigger, wasDisabled: false } : null
    action()
  }

  useEffect(() => {
    const abandon = () => { inventoryActionFocusRef.current = null }
    const focusMoved = (event: FocusEvent) => {
      const request = inventoryActionFocusRef.current
      if (request && event.target !== request.trigger && event.target !== document.body) abandon()
    }
    document.addEventListener('focusin', focusMoved, true)
    document.addEventListener('pointerdown', abandon, true)
    document.addEventListener('keydown', abandon, true)
    window.addEventListener('blur', abandon)
    return () => {
      document.removeEventListener('focusin', focusMoved, true)
      document.removeEventListener('pointerdown', abandon, true)
      document.removeEventListener('keydown', abandon, true)
      window.removeEventListener('blur', abandon)
    }
  }, [])

  useLayoutEffect(() => {
    const request = inventoryActionFocusRef.current
    if (!request) return
    const active = document.activeElement
    if (active && active !== document.body && active !== request.trigger) {
      inventoryActionFocusRef.current = null
      return
    }
    if (!request.trigger.isConnected) {
      inventoryActionFocusRef.current = null
      filterButtonRefs.current[filter]?.focus({ preventScroll: true })
    } else if (request.trigger.matches(':disabled')) {
      request.wasDisabled = true
    } else if (request.wasDisabled) {
      inventoryActionFocusRef.current = null
    }
  })

  const inventory = useMemo<InventoryPlugin[]>(() => pluginV2Installations.map((plugin) => ({
    key: plugin.pluginId,
    plugin
  })), [pluginV2Installations])

  const normalizedQuery = query.trim().toLocaleLowerCase()
  const filteredInventory = inventory.filter((item) => {
    const status = getInventoryStatus(item)
    const matchesFilter = matchesInventoryFilter(status, filter)
    const name = item.plugin.name.toLocaleLowerCase()
    const id = item.plugin.pluginId.toLocaleLowerCase()
    const description = item.plugin.description.toLocaleLowerCase()
    return matchesFilter && (!normalizedQuery || `${name} ${id} ${description}`.includes(normalizedQuery))
  })
  const filteredSystemPlugins = systemPlugins.filter((plugin) => (
    matchesInventoryFilter(getSystemInventoryStatus(plugin), filter)
      && (!normalizedQuery || `${plugin.name} ${plugin.pluginId} ${plugin.description}`.toLocaleLowerCase().includes(normalizedQuery))
  ))
  const selected = filteredInventory.find((item) => item.key === selectedKey) ?? null
  useLayoutEffect(() => {
    if (!initialSelection.current || selected?.key !== initialSelection.current || !inspector.current) return
    initialSelection.current = undefined
    inspector.current.focus({ preventScroll: true })
    inspector.current.scrollIntoView({ block: 'start', inline: 'nearest' })
  }, [selected?.key])
  const runningCount = inventory.filter((item) => getInventoryStatus(item) === 'running').length
    + systemPlugins.filter((plugin) => getSystemInventoryStatus(plugin) === 'running').length
  const attentionCount = inventory.filter((item) => getInventoryStatus(item) === 'attention').length
    + systemPlugins.filter((plugin) => getSystemInventoryStatus(plugin) === 'attention').length
  const aiCreatedCount = pluginV2Installations.filter((plugin) => plugin.source === 'dynamic' && !plugin.sharedCopy).length

  useEffect(() => {
    if (selectedKey && !selected) setSelectedKey(null)
  }, [selected, selectedKey])

  const selectedV2DetailsKey = selected
    ? [
        selected.plugin.pluginId,
        selected.plugin.updatedAt,
        selected.plugin.currentRevisionId,
        selected.plugin.activeRunId,
        selected.plugin.revisionCount
      ].join(':')
    : null

  useEffect(() => {
    if (!selectedV2DetailsKey || !selected) {
      setPluginV2Details(null)
      setPluginV2DetailsError(null)
      setPluginV2DetailsLoading(false)
      return undefined
    }
    const pluginId = selected.plugin.pluginId
    let cancelled = false
    setPluginV2DetailsLoading(true)
    setPluginV2DetailsError(null)
    void window.knowbook.getPluginV2Details({ pluginId }).then((details) => {
      if (!cancelled) setPluginV2Details(details)
    }).catch((error: unknown) => {
      if (!cancelled) {
        setPluginV2Details(null)
        setPluginV2DetailsError(error instanceof Error ? error.message : 'Plugin details could not be loaded.')
      }
    }).finally(() => {
      if (!cancelled) setPluginV2DetailsLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [pluginV2DetailsReload, selectedV2DetailsKey])

  const creating = customizingPluginId === CREATE_PLUGIN
  const customizingPlugin = pluginV2Installations.find(plugin => plugin.pluginId === customizingPluginId)
  const pluginTarget = customizingPlugin && customizationTarget(customizingPlugin)
  const customizerName = customizingPlugin?.name ?? (isZh ? '创建新插件' : 'Create a plugin')
  useEffect(() => {
    if (customizingPluginId && !creating && !pluginTarget?.pluginId) setCustomizingPluginId(null)
  }, [customizingPluginId, creating, pluginTarget?.pluginId])
  const customizerDraft = customizingPluginId
    ? customizerDrafts[customizingPluginId] ?? (customizingPlugin ? pluginCustomizationDraft(customizingPlugin, isZh) : '') : ''

  useEffect(() => {
    if (!customizingPluginId) return undefined
    const dialog = customizerDialogRef.current
    if (!dialog) return undefined
    const returnFocus = customizerReturnFocusRef.current
    const focusFrame = window.requestAnimationFrame(() => {
      const textarea = dialog.querySelector<HTMLTextAreaElement>('.assistant-composer textarea:not(:disabled)')
      const initialFocus = textarea ?? dialog.querySelector<HTMLElement>('.plugin-customizer-close') ?? dialog
      initialFocus.focus()
      if (textarea) textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    })
    const handleDialogKeyDown = (event: KeyboardEvent) => {
      // A disabled preview action may move focus to body while its modal stays open.
      if (hasModalChild(dialog)) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setCustomizingPluginId(null)
        return
      }
      trapFocusWithinDialog(event, dialog)
    }
    window.addEventListener('keydown', handleDialogKeyDown)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      window.removeEventListener('keydown', handleDialogKeyDown)
      window.requestAnimationFrame(() => {
        if (returnFocus?.isConnected) returnFocus.focus()
      })
    }
  }, [customizingPluginId])

  const openPluginCustomizer = (plugin: PluginV2InstallationSummary) => {
    customizerReturnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    setCustomizingPluginId(plugin.pluginId)
  }

  return (
    <section className="plugins-page">
      <header className="plugin-page-hero">
        <div className="plugin-page-heading">
          <h3>{ui.pluginsTitle}</h3>
          <p>{isZh
            ? '管理已安装插件、运行状态与权限。'
            : 'Manage installed plugins, runtime status, and permissions.'}</p>
        </div>
        <div className="plugin-toolbar">
          <button className="primary-button" disabled={pluginInventoryBusy} type="button" onClick={event => {
            customizerReturnFocusRef.current = event.currentTarget
            customizerSessions.current.delete(CREATE_PLUGIN)
            setCustomizingPluginId(CREATE_PLUGIN)
          }}><WorkspaceIcon name="sparkles" />{isZh ? 'AI 创建插件' : 'Create with AI'}</button>
          {sharing.importButton}
          {pendingInstalls.length > 0 && (
            <button className="secondary-button" type="button" onClick={() => setReviewId(pendingInstalls[0].id)}>
              {isZh ? '待确认安装' : 'Pending installs'} · {pendingInstalls.length}
            </button>
          )}
          <button className="danger-button" disabled={pluginInventoryBusy} onClick={() => onInstallSystemPluginFromFolder(setReviewId)} type="button">
            <span aria-hidden="true">⚠</span>
            {isZh ? '安装 Full Trust' : 'Install Full Trust'}
          </button>
        </div>
      </header>

      <PluginWorkflows zh={isZh} inventory={pluginV2Installations} />
      {sharing.modal}
      {sharing.result && <div className="plugin-share-feedback" role={sharing.result.error ? 'alert' : 'status'}>
        <span>{sharing.result.message}{importedPlugin && (isZh ? `「${importedPlugin.name}」` : ` “${importedPlugin.name}”`)}</span>
        {importedPlugin && customizationTarget(importedPlugin) && <button className="secondary-button" type="button" onClick={() => openPluginCustomizer(importedPlugin)}>
          {isZh ? '定制此副本' : 'Customize this copy'}
        </button>}
        <button type="button" className="secondary-button" onClick={sharing.dismiss} aria-label={isZh ? '关闭分享提示' : 'Dismiss transfer message'}>×</button>
      </div>}
      <div className="plugin-overview-grid" aria-label={isZh ? '插件概览' : 'Plugin overview'}>
        <div className="plugin-overview-card">
          <span><WorkspaceIcon name="blocks" size={17} />{isZh ? '已安装' : 'Installed'}</span>
          <strong>{inventory.length + systemPlugins.length}</strong>
        </div>
        <div className="plugin-overview-card plugin-overview-running">
          <span><WorkspaceIcon name="check" size={17} />{isZh ? '正在运行' : 'Active now'}</span>
          <strong>{runningCount}</strong>
        </div>
        <div className="plugin-overview-card plugin-overview-ai">
          <span><WorkspaceIcon name="sparkles" size={17} />{isZh ? 'AI 创建' : 'AI created'}</span>
          <strong>{aiCreatedCount}</strong>
        </div>
        <div className={`plugin-overview-card ${attentionCount > 0 ? 'plugin-overview-attention' : ''}`}>
          <span><WorkspaceIcon name="warning" size={17} />{isZh ? '运行异常' : 'Runtime issues'}</span>
          <strong>{attentionCount}</strong>
        </div>
      </div>

      <div className="plugin-inventory-toolbar">
        <label className="plugin-search">
          <WorkspaceIcon name="search" size={17} />
          <input aria-label={isZh ? '搜索插件' : 'Search plugins'} onChange={(event) => setQuery(event.target.value)}
            placeholder={isZh ? '搜索所有插件' : 'Search all plugins'} type="search" value={query} />
        </label>
        <div className="plugin-filter-tabs" role="group" aria-label={isZh ? '插件筛选' : 'Plugin filters'}>
          {(['all', 'running', 'disabled', 'attention'] as const).map((item) => {
            const labels: Record<PluginFilter, string> = {
              all: isZh ? '全部' : 'All', running: isZh ? '运行中' : 'Running',
              disabled: isZh ? '已停用' : 'Disabled', attention: isZh ? '需处理' : 'Attention'
            }
            return <button aria-pressed={filter === item} className={filter === item ? 'active' : ''} key={item}
              ref={(element) => { if (element) filterButtonRefs.current[item] = element }}
              onClick={() => setFilter(item)} type="button">{labels[item]}</button>
          })}
        </div>
      </div>

      {filteredInventory.length > 0 ? <div className="plugin-management-layout">
        <article className="panel plugin-inventory-panel">
          <div className="plugin-inventory-head">
            <div>
              <h4>{isZh ? '工作区插件' : 'Workspace plugins'}</h4>
              <p>{isZh ? '展开查看插件功能、权限和运行详情。' : 'Expand a plugin to view its features, permissions, and runtime details.'}</p>
            </div>
          </div>
          <details className="plugin-kind-note" aria-label={isZh ? '工作区插件说明' : 'About workspace plugins'}>
            <summary>{isZh ? '沙箱运行 · 按权限访问' : 'Sandboxed · Permission-based access'}</summary>
            <p>{isZh
              ? '在隔离环境中运行，只能通过已授权接口使用应用功能，适合文档整理、摘要和活动统计。'
              : 'Runs in an isolated environment and uses application features through authorized APIs. Suited to document organization, summaries, and activity tracking.'}</p>
            <p>{isZh
              ? '“内置”表示插件来源；沙箱插件和完全信任插件都可以随应用内置。'
              : '“Built-in” describes the source. Both sandboxed and Full Trust plugins can be included with the app.'}</p>
          </details>

            <div className="plugin-list">
              {filteredInventory.map((item) => {
                const isSelected = selected?.key === item.key
                const status = getInventoryStatus(item)
                const pluginId = item.plugin.pluginId
                const detailsId = `plugin-details-${encodeURIComponent(pluginId)}`
                const busy = pluginBusyId === pluginId || pluginInventoryBusy
                const canCustomize = !!customizationTarget(item.plugin)
                return (
                  <div
                    className={`plugin-item plugin-inventory-item${isSelected ? ' selected' : ''}`}
                    data-plugin-id={pluginId}
                    key={item.key}
                  >
                    <div className="plugin-card-main">
                      <span className="plugin-avatar plugin-avatar-v2">{pluginInitials(item.plugin.name)}</span>
                      <div className="plugin-card-copy">
                        <div className="plugin-card-title-row">
                          <strong title={item.plugin.name}>{item.plugin.name}</strong>
                          {item.plugin.source === 'dynamic' && !item.plugin.sharedCopy ? (
                            <span className="plugin-ai-badge"><WorkspaceIcon name="sparkles" size={13} /> {isZh ? 'AI 创建' : 'AI created'}</span>
                          ) : null}
                        </div>
                        <p title={item.plugin.description}>{item.plugin.description || (isZh ? '暂无插件说明' : 'No description provided')}</p>
                        <div className="plugin-card-meta">
                          <span>{item.plugin.version}</span>
                          <span>{isZh ? '来源：' : 'Source: '}{sourceLabel(item.plugin, isZh)}</span>
                          {item.plugin.source === 'dynamic' && (
                            <span title={pluginId}>#{shortPluginId(pluginId, pluginV2Installations)}</span>
                          )}
                          <span>{revisionCountLabel(item.plugin.revisionCount, isZh)}</span>
                        </div>
                      </div>
                      <div className="plugin-card-state">
                        <span className={`plugin-status plugin-status-${status === 'attention' ? 'error' : status}`}>
                          <i aria-hidden="true" />{item.plugin.failedDraft ? (isZh ? '待修复草稿' : 'Failed draft') : statusLabel(status, isZh)}
                        </span>
                        <label className="plugin-switch plugin-toggle-row">
                          <input
                            aria-label={isZh ? `启用 ${item.plugin.name}` : `Enable ${item.plugin.name}`}
                            checked={item.plugin.enabled}
                            disabled={busy || item.plugin.quarantined || !item.plugin.currentRevisionId}
                            onChange={(event) => runInventoryAction(() => onSetPluginV2Enabled(item.plugin, event.target.checked), event.currentTarget)}
                            type="checkbox"
                          />
                          <span aria-hidden="true" />
                        </label>
                        <button
                          aria-controls={detailsId}
                          aria-expanded={isSelected}
                          aria-label={isZh
                            ? `${isSelected ? '收起' : '查看'} ${item.plugin.name} 详情`
                            : `${isSelected ? 'Hide' : 'View'} details for ${item.plugin.name}`}
                          className="plugin-details-toggle"
                          onClick={() => setSelectedKey(isSelected ? null : item.key)}
                          type="button"
                        >
                          {isZh ? (isSelected ? '收起' : '详情') : (isSelected ? 'Hide' : 'Details')}
                          <span className="plugin-details-chevron" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="plugin-item-actions">
                      {sharing.exportButton(item.plugin, busy)}
                      {canCustomize ? (
                        <button className="plugin-ai-action" disabled={busy} onClick={() => openPluginCustomizer(item.plugin)} type="button">
                          <WorkspaceIcon name="sparkles" />{item.plugin.failedDraft ? (isZh ? '用 AI 修复草稿' : 'Repair draft with AI') : isZh ? '通过 AI 继续定制' : 'Customize with AI'}
                        </button>
                      ) : null}
                      {item.plugin.quarantined ? (
                        <button className="plugin-text-action" disabled={busy} onClick={() => runInventoryAction(() => onRecoverPluginV2Installation(item.plugin.pluginId))} type="button">
                          {isZh ? '解除隔离' : 'Clear quarantine'}
                        </button>
                      ) : null}
                      {item.plugin.enabled && !item.plugin.activeRunId && !item.plugin.quarantined ? (
                        <button className="plugin-text-action" disabled={busy} onClick={() => runInventoryAction(() => onSetPluginV2Enabled(item.plugin, true))} type="button">
                          {isZh ? '重新启动' : 'Restart'}
                        </button>
                      ) : null}
                    </div>

                    {status === 'attention' ? (
                      <p className="plugin-error">{item.plugin.failedDraft
                        ? item.plugin.failedDraft.message || (isZh ? '首次生成未通过校验，草稿已保存。' : 'Validation failed. Draft saved.')
                        : errorDetail(item.plugin.quarantineReason ?? item.plugin.lastError)}</p>
                    ) : null}
                    {isSelected ? (
                      <section className="plugin-inspector plugin-inline-details" id={detailsId} ref={inspector} tabIndex={-1}
                        aria-label={isZh ? `${item.plugin.name} 详情` : `Details for ${item.plugin.name}`}>
                        <V2PluginInspector
                          busy={busy}
                          details={pluginV2Details?.pluginId === pluginId ? pluginV2Details : null}
                          detailsError={pluginV2DetailsError}
                          detailsLoading={pluginV2DetailsLoading}
                          isZh={isZh}
                          onCustomize={() => openPluginCustomizer(item.plugin)}
                          onReloadDetails={() => setPluginV2DetailsReload((current) => current + 1)}
                          onRecover={() => runInventoryAction(() => onRecoverPluginV2Installation(pluginId))}
                          onRemove={() => runInventoryAction(() => onRemovePluginV2(item.plugin))}
                          onSetEnabled={(enabled) => runInventoryAction(() => onSetPluginV2Enabled(item.plugin, enabled))}
                          plugin={item.plugin}
                        />
                      </section>
                    ) : null}
                  </div>
                )
              })}
            </div>
        </article>
      </div> : null}

      {filteredSystemPlugins.length > 0 ? (
        <section className="panel plugin-security-requests">
          <div className="plugin-section-title">
            <div><span>System Plugin v3</span><h4>{isZh ? '已安装的 Full Trust 插件' : 'Installed Full Trust plugins'}</h4></div>
            <div className="plugin-item-actions">
              <button className="secondary-button" onClick={onRestartInSystemPluginSafeMode} type="button">{isZh ? '安全模式重启' : 'Restart in safe mode'}</button>
              <strong>{filteredSystemPlugins.length}</strong>
            </div>
          </div>
          <details className="plugin-kind-note" aria-label={isZh ? 'Full Trust 插件说明' : 'About Full Trust plugins'}>
            <summary>{isZh ? '完全信任 · 完整本机访问' : 'Full Trust · Full local access'}</summary>
            <p>{isZh
              ? '直接在应用和本机环境中运行，可访问文件、数据库和网络，并修改应用界面，适合全局主题、系统集成和后台服务。'
              : 'Runs directly in the application and local environment, with access to files, databases, the network, and the app interface. Suited to global themes, system integrations, and background services.'}</p>
            <p>{isZh
              ? '仅安装你信任的外部插件；风险声明用于告知，不会像沙箱权限一样限制插件能力。'
              : 'Only install external plugins you trust. Risk declarations describe access; they do not restrict capabilities like sandbox permissions.'}</p>
          </details>
          <div className="system-plugin-request-list">
            {filteredSystemPlugins.map((plugin) => {
              const builtin = plugin.source === 'builtin'
              const busy = pluginBusyId === plugin.pluginId || pluginInventoryBusy
              const failureStages = getSystemPluginFailureStages(plugin.lastError)
              const serviceRun = plugin.recentRuns.find((run) => (
                run.component === 'service' || run.component === 'detached'
              ))
              const mainRun = plugin.recentRuns.find((run) => run.component === 'main')
              const mainRunPackage = plugin.availablePackages.find((candidate) => candidate.packageId === mainRun?.packageId)
              const serviceRunning = serviceRun?.status === 'starting'
                || serviceRun?.status === 'ready'
                || serviceRun?.status === 'stopping'
              const osPersistence = plugin.osPersistence
              // The database record id survives removal and a new request.
              // A fresh review must start with empty acknowledgement controls.
              const osPersistenceReviewKey = osPersistence
                ? JSON.stringify([osPersistence.id, osPersistence.revisionHash, osPersistence.updatedAt])
                : ''
              const canRequestOsPersistence = plugin.status === 'active'
                && serviceRun?.component === 'detached'
                && plugin.riskDeclarations.includes('os-persistence')
                && (!osPersistence
                  || osPersistence.status === 'removed'
                  || osPersistence.status === 'cancelled')
              const rollbackTarget = plugin.availablePackages.find((candidate) => (
                candidate.status === 'ready'
                && candidate.artifactSha256 !== plugin.currentArtifactSha256
                && candidate.artifactSha256 !== plugin.pendingArtifactSha256
              ))
              return (
                <div className="system-plugin-request system-plugin-installation" key={`full-trust:${plugin.pluginId}`}>
                  <div className="system-plugin-summary">
                    <div className="system-plugin-summary-main">
                      <div className="plugin-item-head">
                        <div><strong>{plugin.name}</strong><p>{plugin.publisher} · {plugin.pluginId} · {isZh ? '来源：' : 'Source: '}{builtin ? (isZh ? '内置' : 'Built-in') : (isZh ? '用户安装' : 'Installed')} · {isZh ? '版本：' : 'Version: '}{plugin.currentVersion ?? plugin.pendingVersion ?? '—'}</p></div>
                        <span className={`plugin-status plugin-status-${getSystemInventoryStatus(plugin) === 'attention' ? 'error' : plugin.status === 'starting' || plugin.status === 'pending-restart' ? 'loading' : getSystemInventoryStatus(plugin)}`} title={plugin.status}>{systemStatusLabel(plugin, isZh)}</span>
                      </div>
                      {plugin.description ? <p>{plugin.description}</p> : null}
                      {builtin ? <p className="system-plugin-source-note">{isZh ? '随 KnowBook 提供和更新，可停用。' : 'Included and updated with KnowBook. Can be disabled.'}</p> : null}
                    </div>
                    <div className="plugin-item-actions system-plugin-primary-actions">
                      {serviceRun && plugin.status === 'active' ? (
                        serviceRunning
                          ? <button className="secondary-button" disabled={busy} onClick={() => onStopSystemPluginService(plugin)} type="button">{isZh ? '停止后台服务' : 'Stop service'}</button>
                          : <button className="secondary-button" disabled={busy} onClick={() => onStartSystemPluginService(plugin)} type="button">{isZh ? '启动后台服务' : 'Start service'}</button>
                      ) : null}
                      {canRequestOsPersistence ? (
                        <button className="secondary-button" disabled={busy} onClick={() => onRequestSystemPluginOsPersistence(plugin)} type="button">
                          {isZh ? '申请登录启动' : 'Request login startup'}
                        </button>
                      ) : null}
                      <button className="secondary-button" disabled={busy || plugin.status === 'uninstall-pending'} onClick={() => runInventoryAction(() => onSetSystemPluginEnabled(plugin, !plugin.enabled))} type="button">
                        {plugin.enabled ? (isZh ? '停用' : 'Disable') : (isZh ? '启用（重启后）' : 'Enable after restart')}
                      </button>
                      {plugin.safeModeDisabled ? <button className="secondary-button" disabled={busy} onClick={() => runInventoryAction(() => onRecoverSystemPlugin(plugin))} type="button">{isZh ? '解除安全停用' : 'Recover'}</button> : null}
                      {!builtin && rollbackTarget ? <button className="secondary-button" disabled={busy} onClick={() => onRollbackSystemPlugin(plugin, rollbackTarget.packageId)} type="button">{isZh ? `回滚到 ${rollbackTarget.version}` : `Roll back to ${rollbackTarget.version}`}</button> : null}
                      {!builtin ? <button className="danger-button" disabled={busy || plugin.status === 'uninstall-pending'} onClick={() => {
                        uninstallReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
                        setPreserveUninstallData(true)
                        setUninstallTarget(plugin)
                      }} type="button">{isZh ? '卸载' : 'Uninstall'}</button> : null}
                    </div>
                  </div>
                  {plugin.status === 'uninstall-pending' ? <p>{plugin.preserveDataOnUninstall
                    ? (isZh ? '重启后卸载，保留插件专属数据。' : 'Uninstall after restart; private data will be retained.')
                    : (isZh ? '重启后卸载并删除插件专属数据。' : 'Uninstall after restart and delete private data.')}</p> : null}
                  {plugin.restartRequired ? <p className="system-plugin-state-notice">{isZh ? '需要重启 KnowBook 才能完成此状态变更。' : 'Restart KnowBook to complete this state change.'}</p> : null}
                  {plugin.lastError ? <p className="plugin-error">{errorDetail(plugin.lastError)}</p> : null}
                  {failureStages.length > 0 ? <code>{isZh ? '失败阶段' : 'Failure stage'}: {failureStages.join(' · ')}</code> : null}
                  <details className="system-plugin-details">
                    <summary>{isZh ? '技术详情与运行日志' : 'Technical details and runtime logs'}</summary>
                    <div className="system-plugin-details-grid">
                      <div className="plugin-inspector-note">
                        <strong>{isZh ? '版本与访问声明' : 'Versions and access declarations'}</strong>
                        <code>{isZh ? '当前' : 'Current'}: {plugin.currentVersion ?? '—'} · {plugin.currentArtifactSha256 ?? '—'}</code>
                        {plugin.pendingVersion ? <code>{isZh ? '待生效' : 'Pending'}: {plugin.pendingVersion} · {plugin.pendingArtifactSha256}</code> : null}
                        <code>{plugin.riskDeclarations.join(' · ')}</code>
                        {plugin.lastRun ? <code>{isZh ? '最近运行' : 'Last run'}: {plugin.lastRun.component} · {plugin.lastRun.status} · PID {plugin.lastRun.pid ?? '—'}</code> : null}
                      </div>
                      <SystemPluginRuntimeStatus plugin={plugin} isZh={isZh} />
                      <div className="plugin-inspector-note" data-testid="system-plugin-main-log">
                        <strong>{isZh ? '日志与备份' : 'Logs and backups'}</strong>
                        {mainRun?.logPath ? <>
                          <code>{isZh ? '日志所属修订' : 'Log revision'}: {mainRunPackage ? `sha256:${mainRunPackage.artifactSha256}` : mainRun.packageId}</code>
                          <code>{mainRun.logPath}</code>
                        </> : null}
                        {plugin.backupPath ? <code>{isZh ? '安全备份' : 'Safety backup'}: {plugin.backupPath}</code> : null}
                        <div className="plugin-item-actions">
                          <button className="secondary-button" disabled={busy} onClick={() => onOpenSystemPluginDirectory(plugin, 'data')} type="button">{isZh ? '打开数据目录' : 'Open data'}</button>
                          <button className="secondary-button" disabled={busy} onClick={() => onOpenSystemPluginDirectory(plugin, 'logs')} type="button">{isZh ? '打开日志目录' : 'Open logs'}</button>
                        </div>
                      </div>
                      <SystemPluginResources resources={plugin.managedResources} isZh={isZh} />
                      {serviceRun ? (
                        <div className="plugin-inspector-note">
                          <strong>{serviceRun.component === 'detached' ? 'Detached service' : 'App-lifetime service'} · {serviceRun.status}</strong>
                          <code>PID {serviceRun.pid ?? '—'} · {isZh ? '重启' : 'restarts'} {serviceRun.restartCount}</code>
                          <code>{isZh ? '心跳' : 'heartbeat'}: {serviceRun.lastHeartbeatAt ?? '—'} · {isZh ? '退出' : 'exit'}: {serviceRun.exitCode ?? serviceRun.exitSignal ?? '—'}</code>
                          {serviceRun.logPath ? <code>{serviceRun.logPath}</code> : null}
                        </div>
                      ) : null}
                      {plugin.dependencyJobs.map((job) => (
                        <div className="plugin-inspector-note" key={job.id}>
                          <strong>{job.kind} · {job.status}</strong>
                          <code>{job.command.join(' ')}</code>
                          {job.logPath ? <code>{job.logPath}</code> : null}
                        </div>
                      ))}
                    </div>
                  </details>
                  {osPersistence ? (
                    <div className="plugin-inspector-note">
                      <strong>{isZh ? '系统登录启动' : 'OS login startup'} · {osPersistence.status}</strong>
                      <code>{osPersistence.method} · {osPersistence.serviceId}</code>
                      <code>{osPersistence.command.executable} {osPersistence.command.args.join(' ')}</code>
                      <code>{isZh ? '修订' : 'Revision'}: {osPersistence.revisionHash}</code>
                      {osPersistence.error ? <p className="plugin-error">{errorDetail(osPersistence.error)}</p> : null}
                      {osPersistence.status === 'awaiting-confirmation' ? (
                        <>
                          <label className="toggle-row system-plugin-acknowledgement">
                            <input
                              checked={Boolean(osPersistenceAcknowledgements[osPersistenceReviewKey])}
                              onChange={(event) => setOsPersistenceAcknowledgements((current) => ({
                                ...current,
                                [osPersistenceReviewKey]: event.target.checked
                              }))}
                              type="checkbox"
                            />
                            <span>{isZh
                              ? '我已核对上方精确可执行文件、参数和 service id，并同意 KnowBook 在系统登录时启动以恢复该 detached 服务。此确认独立于插件安装确认。'
                              : 'I reviewed the exact executable, arguments, and service id, and allow KnowBook to start at login to restore this detached service. This is separate from plugin installation approval.'}</span>
                          </label>
                          <label className="plugin-field">
                            <span>{isZh ? `再次输入插件 ID：${plugin.pluginId}` : `Type the plugin ID again: ${plugin.pluginId}`}</span>
                            <input
                              autoComplete="off"
                              onChange={(event) => setOsPersistenceIdConfirmations((current) => ({
                                ...current,
                                [osPersistenceReviewKey]: event.target.value
                              }))}
                              spellCheck={false}
                              value={osPersistenceIdConfirmations[osPersistenceReviewKey] ?? ''}
                            />
                          </label>
                          <div className="plugin-item-actions">
                            <button
                              className="danger-button"
                              disabled={busy
                                || !osPersistenceAcknowledgements[osPersistenceReviewKey]
                                || osPersistenceIdConfirmations[osPersistenceReviewKey] !== plugin.pluginId}
                              onClick={() => onResolveSystemPluginOsPersistence(plugin, 'confirm', true)}
                              type="button"
                            >
                              {isZh ? '确认登录启动' : 'Confirm login startup'}
                            </button>
                            <button
                              className="secondary-button"
                              disabled={busy}
                              onClick={() => onResolveSystemPluginOsPersistence(plugin, 'cancel', false)}
                              type="button"
                            >
                              {isZh ? '取消请求' : 'Cancel request'}
                            </button>
                          </div>
                        </>
                      ) : (
                        osPersistence.status !== 'removed' && osPersistence.status !== 'cancelled'
                          ? (
                              <button
                                className="secondary-button"
                                disabled={busy}
                                onClick={() => onRemoveSystemPluginOsPersistence(plugin)}
                                type="button"
                              >
                                {isZh ? '移除登录启动项' : 'Remove login startup'}
                              </button>
                            )
                          : null
                      )}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      {filteredInventory.length === 0 && filteredSystemPlugins.length === 0 ? (
        <div className="plugin-empty-state">
          <strong>{inventory.length + systemPlugins.length === 0
            ? (isZh ? '尚未安装插件' : 'No plugins installed yet')
            : (isZh ? '没有匹配的插件' : 'No matching plugins')}</strong>
          <p>{inventory.length + systemPlugins.length === 0
            ? (isZh ? '安装可信插件来扩展工作区。' : 'Install a trusted plugin to extend your workspace.')
            : (isZh ? '试试其他关键词或筛选条件。' : 'Try another keyword or filter.')}</p>
        </div>
      ) : null}

      {pendingInstalls.length > 0 && (
        <section className="panel plugin-security-requests">
          <div className="plugin-section-title">
            <div><span>{isZh ? '安全队列' : 'Security queue'}</span><h4>{isZh ? '待确认安装' : 'Pending installs'}</h4></div>
            <strong>{pendingInstalls.length}</strong>
          </div>
          <div className="system-plugin-request-list">
            {pendingInstalls.map(request => (
              <div className="system-plugin-request" key={request.id} data-request-id={request.id}
                ref={reviewId === request.id ? reviewRef : null} tabIndex={-1} aria-label={request.name} role="group">
                <InstallRequestInfo request={request} isZh={isZh} status={isZh ? '待确认' : 'Awaiting confirmation'} />
                <label className="toggle-row system-plugin-acknowledgement">
                  <input
                    checked={Boolean(systemAcknowledgements[request.id])}
                    onChange={(event) => setSystemAcknowledgements((current) => ({ ...current, [request.id]: event.target.checked }))}
                    type="checkbox"
                  />
                  <span>{isZh ? '我核对了上方精确 SHA-256，并理解 Full Trust 可读取密钥、泄露数据、损坏数据库、执行任意代码或导致主进程崩溃；此风险声明不是安全边界。' : 'I verified the exact SHA-256 and understand Full Trust can read secrets, exfiltrate data, corrupt the database, execute arbitrary code, or crash the main process; this disclosure is not a security boundary.'}</span>
                </label>
                <label className="plugin-field">
                  <span>{isZh ? `输入完整插件 ID 以确认：${request.pluginId}` : `Type the exact plugin ID to confirm: ${request.pluginId}`}</span>
                  <input
                    autoComplete="off"
                    onChange={(event) => setSystemPluginIdConfirmations((current) => ({ ...current, [request.id]: event.target.value }))}
                    spellCheck={false}
                    value={systemPluginIdConfirmations[request.id] ?? ''}
                  />
                </label>
                <div className="plugin-item-actions">
                  <button className="danger-button" disabled={!systemAcknowledgements[request.id] || systemPluginIdConfirmations[request.id] !== request.pluginId} onClick={() => onResolveSystemPluginInstallRequest(request.id, request.pluginId, request.artifactSha256, 'confirm', true)} type="button">
                    {isZh ? '确认系统安装' : 'Confirm system install'}
                  </button>
                  <button className="secondary-button" onClick={() => onResolveSystemPluginInstallRequest(request.id, request.pluginId, request.artifactSha256, 'cancel', false)} type="button">
                    {isZh ? '取消' : 'Cancel'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {installHistory.length > 0 && (
        <details className="panel plugin-install-history">
          <summary>{isZh ? '安装历史' : 'Installation history'} · {installHistory.length}</summary>
          <div className="system-plugin-request-list">
            {installHistory.map(request => (
              <div className="system-plugin-request" key={request.id} data-request-id={request.id}>
                <InstallRequestInfo request={request} isZh={isZh}
                  status={installResultLabel(request, systemPlugins.find(plugin => plugin.pluginId === request.pluginId), isZh)} />
              </div>
            ))}
          </div>
        </details>
      )}

      {uninstallTarget ? (
        <ConfirmationDialog title={isZh ? `卸载“${uninstallTarget.name}”` : `Uninstall "${uninstallTarget.name}"`}
          description={isZh ? '插件将立即停用，代码和日志在重启后清理。请选择如何处理插件专属数据。' : 'The plugin stops immediately; code and logs are removed after restart. Choose what happens to its private data.'}
          note={isZh ? '知识库文档、任意设置及插件写到其他目录的文件不会自动撤销；数据库安全备份会保留。' : 'Workspace documents, arbitrary settings and files written elsewhere are not reverted. Database safety backups are retained.'}
          confirmLabel={isZh ? '确认卸载' : 'Confirm uninstall'} returnFocus={uninstallReturnFocusRef.current}
          onCancel={() => setUninstallTarget(null)} onConfirm={() => onUninstallSystemPlugin(uninstallTarget, preserveUninstallData)}>
            <code>{uninstallTarget.dataPath}</code>
            <label><input type="radio" name="system-plugin-uninstall-data" checked={preserveUninstallData} onChange={() => setPreserveUninstallData(true)} />{isZh ? '保留数据，重新安装时继续使用' : 'Keep data for a future reinstall'}</label>
            <label><input type="radio" name="system-plugin-uninstall-data" checked={!preserveUninstallData} onChange={() => setPreserveUninstallData(false)} />{isZh ? '同时删除插件专属数据' : 'Also delete plugin data'}</label>
        </ConfirmationDialog>
      ) : null}

      {customizingPluginId && (pluginTarget || creating) ? (
        <div className="plugin-customizer-backdrop" onMouseDown={(event) => {
          if (event.currentTarget === event.target) setCustomizingPluginId(null)
        }}>
          <aside
            aria-label={creating ? customizerName : isZh ? 'AI 插件定制' : 'AI plugin customization'}
            aria-modal="true"
            className="plugin-customizer"
            ref={customizerDialogRef}
            role="dialog"
            tabIndex={-1}
          >
            <header>
              <div className="plugin-customizer-title">
                <span className="plugin-avatar plugin-avatar-v2">{pluginInitials(customizerName)}</span>
                <div><span>✦ {isZh ? 'AI 插件工作台' : 'AI plugin workbench'}</span><h3>{customizerName}</h3></div>
              </div>
              <button aria-label={isZh ? '关闭' : 'Close'} className="plugin-customizer-close" onClick={() => setCustomizingPluginId(null)} type="button">×</button>
            </header>
            {customizingPlugin && pluginTarget ? <div className="plugin-customizer-context">
              <span title={pluginTarget.pluginId}>
                {isZh ? '已锁定定制目标' : 'Customization target locked'}
                {customizingPlugin.sharedCopy && (isZh ? ' · 导入副本' : ' · Imported copy')}
              </span>
              <span title={pluginTarget.baseRevisionId}>
                {customizingPlugin.currentRevisionId
                  ? (isZh ? `当前 ${customizingPlugin.version}` : `Current ${customizingPlugin.version}`)
                  : (isZh ? '待修复草稿' : 'Pending draft')}
                {' · '}{compactRevision(pluginTarget.baseRevisionId)}
              </span>
              <span>{revisionCountLabel(customizingPlugin.revisionCount, isZh)}</span>
            </div> : <p className="plugin-customizer-intro">{isZh
              ? '用自己的话描述需要的功能，或点下方示例填入可修改的需求。生成的插件在 v2 沙箱中运行。'
              : 'Describe a feature or choose a starter prompt to edit. Generated plugins run in the v2 sandbox.'}</p>}
            <p className="plugin-customizer-intro">{isZh
              ? '未新增敏感权限时，新版本可以直接启用。新增读取或修改笔记等敏感权限时，请先在对话中核对并确认。'
              : 'Revisions without new sensitive permissions can run immediately. Review and confirm new sensitive access such as reading or editing notes here.'}</p>
            <AssistantConversation
              activeDocumentId={null}
              aiEnabled={aiEnabled}
              hasApiKey={hasApiKey}
              initialDraft={customizerDraft}
              pluginTarget={pluginTarget}
              draftExamples={creating ? creationExamples(isZh) : undefined}
              initialSessionId={customizerSessions.current.get(customizingPluginId) ?? null}
              onSessionCreated={id => { customizerSessions.current.set(customizingPluginId, id) }}
              isZh={isZh}
              key={customizingPluginId}
              newSessionTitle={creating ? customizerName : isZh ? `定制 · ${customizerName}` : `Customize · ${customizerName}`}
              onDraftChange={(draft) => {
                setCustomizerDrafts((current) => current[customizingPluginId] === draft
                  ? current
                  : { ...current, [customizingPluginId]: draft })
              }}
            />
          </aside>
        </div>
      ) : null}
    </section>
  )
}

function pluginCustomizationDraft(plugin: PluginV2InstallationSummary, isZh: boolean): string {
  if (plugin.failedDraft) return isZh
    ? `请修复插件 ${plugin.pluginId} 的首次生成草稿 ${plugin.failedDraft.revisionId}。预览该草稿并检查错误，保留原需求和权限。对同一插件用 plugins.define_revision 提交修正，验证通过后启用。`
    : `Repair the first draft ${plugin.failedDraft.revisionId} of plugin ${plugin.pluginId}. Preview the source and validation errors, preserve its intent and permissions, then use plugins.define_revision on this plugin and activate after validation.`
  return isZh
    ? `继续定制插件 ${plugin.pluginId}。仅修改我指定的内容，保留其他行为，验证新版本并说明变更和权限差异。我的要求是 `
    : `Customize plugin ${plugin.pluginId}. Preserve unrelated behavior, validate the new revision and explain permission changes. My request is `
}

function V2PluginInspector({
  plugin,
  busy,
  details,
  detailsError,
  detailsLoading,
  isZh,
  onCustomize,
  onReloadDetails,
  onRecover,
  onRemove,
  onSetEnabled
}: {
  plugin: PluginV2InstallationSummary
  busy: boolean
  details: PluginV2Details | null
  detailsError: string | null
  detailsLoading: boolean
  isZh: boolean
  onCustomize: () => void
  onReloadDetails: () => void
  onRecover: () => void
  onRemove: () => void
  onSetEnabled: (enabled: boolean) => void
}) {
  const canCustomize = !!customizationTarget(plugin)
  const canRemove = plugin.source !== 'builtin' && plugin.source !== 'system'
  return (
    <>
      <div className="plugin-inspector-head">
        <span className="plugin-avatar plugin-avatar-v2">{pluginInitials(plugin.name)}</span>
        <div><span>{isZh ? '插件详情 · 来源：' : 'Plugin details · Source: '}{sourceLabel(plugin, isZh)}</span><h4 title={plugin.name}>{plugin.name}</h4><code title={plugin.pluginId}>{plugin.pluginId}</code></div>
      </div>
      <p className="plugin-inspector-description">{plugin.description || (isZh ? '暂无插件说明。' : 'No description provided.')}</p>
      {canCustomize ? (
        <button className="primary-button plugin-inspector-ai" disabled={busy} onClick={onCustomize} type="button">
          <WorkspaceIcon name="sparkles" />{isZh ? '通过 AI 继续定制' : 'Continue with AI'}
        </button>
      ) : null}
      <div className="plugin-detail-grid">
        <div><span>{isZh ? '版本' : 'Version'}</span><strong title={plugin.version}>{plugin.version}</strong></div>
        <div><span>Revision</span><strong>{plugin.revisionCount}</strong></div>
        <div><span>{isZh ? '违规记录' : 'Violations'}</span><strong>{plugin.violationCount}</strong></div>
        <div><span>{isZh ? '最近更新' : 'Updated'}</span><strong>{formatUpdatedAt(plugin.updatedAt, isZh)}</strong></div>
      </div>
      <div className="plugin-lifecycle-card">
        <div className="plugin-lifecycle-head"><strong>{isZh ? '生命周期' : 'Lifecycle'}</strong><span>{plugin.enabled ? (isZh ? '已安装' : 'Installed') : (isZh ? '已停用' : 'Disabled')}</span></div>
        <ol>
          <li className="complete"><i /><div><strong>{isZh ? '已安装到工作区' : 'Installed in workspace'}</strong><span>{sourceLabel(plugin, isZh)}</span></div></li>
          <li className={plugin.currentRevisionId ? 'complete' : ''}><i /><div><strong>{isZh ? '当前 revision' : 'Current revision'}</strong><code>{compactRevision(plugin.currentRevisionId)}</code></div></li>
          <li className={plugin.activeRunId ? 'active' : plugin.quarantined || plugin.lastError ? 'error' : ''}><i /><div><strong>{plugin.activeRunId ? (isZh ? '运行实例健康' : 'Runtime healthy') : (isZh ? '当前没有运行实例' : 'No active runtime')}</strong><span>{plugin.quarantined ? (isZh ? '安全隔离中' : 'Security quarantine') : plugin.enabled ? (isZh ? '可重新启动' : 'Ready to restart') : (isZh ? '已由你停用' : 'Disabled by you')}</span></div></li>
        </ol>
      </div>
      <PluginV2TechnicalDetails
        details={details}
        error={detailsError}
        isZh={isZh}
        loading={detailsLoading}
        allowRollback={plugin.source === 'dynamic' && plugin.enabled && !plugin.quarantined && !busy
          && plugin.currentRevisionId === details?.currentRevisionId}
        onReload={onReloadDetails}
      />
      {plugin.quarantined || plugin.lastError ? <p className="plugin-inspector-error">{errorDetail(plugin.quarantineReason ?? plugin.lastError)}</p> : null}
      <div className="plugin-inspector-actions">
        {plugin.quarantined ? <button className="secondary-button" disabled={busy} onClick={onRecover} type="button">{isZh ? '解除安全隔离' : 'Clear quarantine'}</button> : null}
        <button className="secondary-button" disabled={busy || plugin.quarantined || !plugin.currentRevisionId} onClick={() => onSetEnabled(!plugin.enabled)} type="button">{plugin.enabled ? (isZh ? '停用插件' : 'Disable plugin') : (isZh ? '启用插件' : 'Enable plugin')}</button>
        {canRemove ? <button className="danger-button" disabled={busy} onClick={onRemove} type="button">{plugin.failedDraft ? (isZh ? '删除草稿' : 'Delete draft') : isZh ? '卸载插件' : 'Uninstall plugin'}</button> : null}
      </div>
      {!canRemove ? <p className="plugin-inspector-note">{isZh ? '内置或系统插件可以停用，但不能在这里卸载。' : 'Built-in and system plugins can be disabled, but not uninstalled here.'}</p> : null}
    </>
  )
}
