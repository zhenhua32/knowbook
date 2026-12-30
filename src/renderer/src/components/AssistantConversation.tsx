import { Component, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { isImeKeyboardEvent } from '../utils/imeKeyboard'
import { AiAnswerContent } from './AiAnswerContent'
import { PluginTrialButton } from './PluginTrialButton'
import { withoutLegacyAssistantErrors, type AssistantFailure } from '@shared/assistant-session'
import type { PluginJsonValue } from '@shared/plugin-platform'
import type {
  AssistantApprovalId,
  AssistantPermissionReview,
  AssistantEvent,
  AssistantPluginTarget,
  AssistantSessionId,
  AssistantSessionSummary
} from '@shared/assistant-session'

type AssistantEventSnapshot = {
  sessionId: AssistantSessionId
  selectionVersion: number
  lastSeq: number
  events: AssistantEvent[]
}

type AssistantEventRead = {
  sessionId: AssistantSessionId
  selectionVersion: number
  targetSeq: number
  promise: Promise<void>
}

type AssistantConversationProps = {
  activeDocumentId: string | null
  aiEnabled: boolean
  hasApiKey: boolean
  isZh: boolean
  initialDraft?: string
  pluginTarget?: AssistantPluginTarget
  draftExamples?: { label: string; prompt: string }[]
  /** Omitted on the general assistant. Null opens a fresh, uncreated conversation. */
  initialSessionId?: AssistantSessionId | null
  onSessionCreated?: (id: AssistantSessionId) => void
  newSessionTitle?: string
  onDraftChange?: (draft: string) => void
  showConfigurationHint?: boolean
  isVisible?: boolean
  transcriptBefore?: ReactNode
  transcriptAfter?: ReactNode
}

export function AssistantConversation({
  activeDocumentId,
  aiEnabled,
  hasApiKey,
  isZh,
  initialDraft = '',
  pluginTarget,
  draftExamples,
  initialSessionId,
  onSessionCreated,
  newSessionTitle,
  onDraftChange,
  showConfigurationHint = true,
  isVisible = true,
  transcriptBefore,
  transcriptAfter
}: AssistantConversationProps) {
  const promptHintId = useId()
  const [sessions, setSessions] = useState<AssistantSessionSummary[]>([])
  const useRecentSession = initialSessionId === undefined && !pluginTarget
  const targetPluginId = pluginTarget?.pluginId
  const [draftBase, setDraftBase] = useState(pluginTarget?.baseRevisionId)
  const [selectedId, setSelectedId] = useState<AssistantSessionId | null>(initialSessionId ?? null)
  const [events, setEvents] = useState<AssistantEvent[]>([])
  const [draft, setDraft] = useState(initialDraft)
  const [previewBeforeActivation, setPreviewBeforeActivation] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [eventLoadError, setEventLoadError] = useState('')
  const [transcriptNavigation, setTranscriptNavigation] = useState({ pinned: true, hasNewContent: false })
  const mountedRef = useRef(false)
  const sessionsRef = useRef<AssistantSessionSummary[]>([])
  const eventSnapshotRef = useRef<AssistantEventSnapshot | null>(null)
  const eventReadRef = useRef<AssistantEventRead | null>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const keepTranscriptPinnedRef = useRef(true)
  const transcriptScrollTopRef = useRef(0)
  const transcriptWasVisibleRef = useRef(isVisible)
  const layoutScrollRef = useRef<{ selectionVersion: number; scrollTop: number } | null>(null)
  const readingPositionRef = useRef<ReadingPosition | null>(null)
  const transcriptContentRef = useRef({ selectionVersion: 0, lastRenderedSeq: 0, lastReadSeq: 0 })
  const draftRef = useRef(initialDraft)
  const onDraftChangeRef = useRef(onDraftChange)
  const selectedIdRef = useRef(selectedId)
  const eventsRequestId = useRef(0)
  const sessionsRequestId = useRef(0)
  const selectionVersion = useRef(0)
  const composingRef = useRef(false)
  if (selectedIdRef.current !== selectedId) {
    selectedIdRef.current = selectedId
    selectionVersion.current += 1
  }

  useEffect(() => {
    onDraftChangeRef.current = onDraftChange
  }, [onDraftChange])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      eventsRequestId.current += 1
      sessionsRequestId.current += 1
      eventReadRef.current = null
      eventSnapshotRef.current = null
    }
  }, [])

  const commitDraft = useCallback((next: string) => {
    draftRef.current = next
    setDraft(next)
    onDraftChangeRef.current?.(next)
  }, [])

  const updateTranscriptNavigation = useCallback((pinned: boolean, readLatest = false) => {
    if (pinned) {
      layoutScrollRef.current = null
      readingPositionRef.current = null
    }
    keepTranscriptPinnedRef.current = pinned
    const content = transcriptContentRef.current
    if (readLatest) content.lastReadSeq = content.lastRenderedSeq
    const hasNewContent = !pinned && content.lastRenderedSeq > content.lastReadSeq
    setTranscriptNavigation(current => current.pinned === pinned && current.hasNewContent === hasNewContent
      ? current : { pinned, hasNewContent })
  }, [])

  const refreshSessions = useCallback(async () => {
    if (!mountedRef.current) return
    const requestId = ++sessionsRequestId.current
    try {
      const all = await window.knowbook.listAssistantSessions()
      if (!mountedRef.current || sessionsRequestId.current !== requestId) return
      // The general assistant keeps all history. A plugin dialog can only
      // resume sessions in its scope, including unbound sessions for creation.
      const next = useRecentSession ? all : all.filter(session => session.pluginTarget?.pluginId === targetPluginId)
      sessionsRef.current = next
      setSessions(next)
      setSelectedId((current) => current && next.some((session) => session.id === current)
        ? current
        : useRecentSession ? next[0]?.id ?? null : null)
    } catch (reason) {
      if (mountedRef.current && sessionsRequestId.current === requestId) throw reason
    }
  }, [useRecentSession, targetPluginId])

  const refreshEvents = useCallback((sessionId: AssistantSessionId, throughSeq?: number): Promise<void> => {
    if (!mountedRef.current || selectedIdRef.current !== sessionId) return Promise.resolve()
    const version = selectionVersion.current
    const targetSeq = throughSeq ?? sessionsRef.current.find(session => session.id === sessionId)?.lastSeq ?? 0
    const active = eventReadRef.current
    if (active?.sessionId === sessionId && active.selectionVersion === version) {
      active.targetSeq = Math.max(active.targetSeq, targetSeq)
      return active.promise
    }
    const snapshot = eventSnapshotRef.current
    if (snapshot?.sessionId === sessionId && snapshot.selectionVersion === version && snapshot.lastSeq >= targetSeq) {
      return Promise.resolve()
    }
    const requestId = ++eventsRequestId.current
    const read: AssistantEventRead = { sessionId, selectionVersion: version, targetSeq, promise: Promise.resolve() }
    const isCurrent = () => mountedRef.current && selectedIdRef.current === sessionId
      && selectionVersion.current === version && eventsRequestId.current === requestId
    const finish = () => { if (eventReadRef.current === read) eventReadRef.current = null }
    eventReadRef.current = read
    read.promise = Promise.resolve().then(async () => {
      try {
        // Notifications extend the next finite snapshot instead of interrupting
        // every page of an active stream. Publish only complete snapshots.
        while (isCurrent()) {
          const through = read.targetSeq
          const saved = eventSnapshotRef.current
          const base = saved?.sessionId === sessionId && saved.selectionVersion === version ? saved : null
          const next = [...(base?.events ?? [])]
          let afterSeq = base?.lastSeq ?? 0
          while (afterSeq < through) {
            const page = await window.knowbook.getAssistantSessionEvents(sessionId, afterSeq, 1_000)
            if (!isCurrent()) return
            const included = page.filter(event => event.seq <= through)
            const lastSeq = included.at(-1)?.seq ?? afterSeq
            if (lastSeq <= afterSeq) throw new Error('Assistant event history could not be read completely.')
            next.push(...included)
            afterSeq = lastSeq
          }
          if (!isCurrent()) return
          eventSnapshotRef.current = { sessionId, selectionVersion: version, lastSeq: afterSeq, events: next }
          setEvents(next)
          setEventLoadError('')
          if (read.targetSeq <= afterSeq) return
        }
      } catch (reason) {
        if (isCurrent()) setEventLoadError(errorMessage(reason))
      } finally {
        finish()
      }
    })
    return read.promise
  }, [])

  useEffect(() => {
    let cancelled = false
    void refreshSessions()
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [refreshSessions])

  useEffect(() => {
    updateTranscriptNavigation(true)
    const saved = eventSnapshotRef.current
    setEvents(saved?.sessionId === selectedId && saved.selectionVersion === selectionVersion.current ? saved.events : [])
    setError('')
    setEventLoadError('')
    if (!selectedId) {
      return
    }
    void refreshEvents(selectedId)
  }, [refreshEvents, selectedId, updateTranscriptNavigation])

  useEffect(() => window.knowbook.onAssistantSessionChanged((change) => {
    void refreshSessions().catch((reason) => setError(errorMessage(reason)))
    if (change.sessionId === selectedIdRef.current) {
      void refreshEvents(change.sessionId, change.lastSeq)
    }
  }), [refreshEvents, refreshSessions])

  const projection = useMemo(() => projectEvents(events), [events])
  const latestContentSeq = useMemo(() => lastTranscriptContentSeq(events), [events])
  const selected = sessions.find((session) => session.id === selectedId) ?? null
  const canUseAi = aiEnabled && hasApiKey
  const providerChanged = selected?.providerChanged === true
  const targetChanged = pluginTarget && (selected
    ? selected.pluginTarget?.pluginId !== pluginTarget.pluginId || selected.pluginTarget.baseRevisionId !== pluginTarget.baseRevisionId
    : draftBase !== pluginTarget.baseRevisionId)
  const canSubmit = canUseAi && !providerChanged && !targetChanged && (!selectedId || !!selected)
  const boundTarget = pluginTarget ?? selected?.pluginTarget
  const pluginRetry = !boundTarget || (projection.pluginRetry?.pluginId === boundTarget.pluginId
    && projection.pluginRetry.revisionId === boundTarget.baseRevisionId) ? projection.pluginRetry : undefined

  useEffect(() => {
    if (selected) void refreshEvents(selected.id, selected.lastSeq)
  }, [refreshEvents, selected?.id, selected?.lastSeq])

  const jumpToLatest = useCallback(() => {
    const transcript = transcriptRef.current
    if (!isVisible || !transcript || transcript.clientHeight === 0) return
    updateTranscriptNavigation(true, true)
    transcript.scrollTop = transcript.scrollHeight
    transcriptScrollTopRef.current = transcript.scrollTop
    transcript.focus({ preventScroll: true })
  }, [isVisible, updateTranscriptNavigation])

  const captureReadingPosition = useCallback((): ReadingPosition | null => {
    const transcript = transcriptRef.current
    if (!isVisible || !transcript || !transcript.clientHeight) return null
    const focusedSummary = transcript.querySelector<HTMLElement>('.assistant-activity-group > summary:focus')
    if (keepTranscriptPinnedRef.current) return focusedSummary
      ? { selectionVersion: selectionVersion.current, anchors: [], scrollTop: transcript.scrollTop, focusedSummary } : null
    const bounds = transcript.getBoundingClientRect()
    const candidates = [...transcript.querySelectorAll<HTMLElement>(
      '.assistant-message, .assistant-activity-group > summary, .assistant-tool-event, .assistant-lifecycle-event, .assistant-approval'
    )].filter(node => {
      const group = node.closest<HTMLDetailsElement>('details.assistant-activity-group')
      return !group || node.tagName === 'SUMMARY' || group.open
    })
    // Locate the visible slice without measuring every earlier message on each
    // streaming update. Cards and disclosure summaries remain in document order.
    let first = 0
    let end = candidates.length
    while (first < end) {
      const middle = (first + end) >>> 1
      if (candidates[middle].getBoundingClientRect().bottom <= bounds.top) first = middle + 1
      else end = middle
    }
    const anchors: ReadingPosition['anchors'] = []
    for (let index = first; index < candidates.length; index += 1) {
      const node = candidates[index]
      const rect = node.getBoundingClientRect()
      if (rect.top >= bounds.bottom) break
      if (rect.height && rect.bottom > bounds.top) anchors.push({ node, offset: rect.top - bounds.top })
    }
    // Preserve the content being read, rather than an earlier status row that
    // survives while an operation between it and the content collapses.
    const center = bounds.height / 2
    const distance = (anchor: ReadingPosition['anchors'][number]) => {
      const rect = anchor.node.getBoundingClientRect()
      return Math.max(anchor.offset - center, center - anchor.offset - rect.height, 0)
    }
    anchors.sort((a, b) => Number(!a.node.matches('.assistant-message, .assistant-approval'))
      - Number(!b.node.matches('.assistant-message, .assistant-approval')) || distance(a) - distance(b))
    const position = { selectionVersion: selectionVersion.current, anchors, scrollTop: transcript.scrollTop, focusedSummary }
    readingPositionRef.current = position
    return position
  }, [isVisible])

  const restoreReadingPosition = useCallback((position: ReadingPosition | null) => {
    const transcript = transcriptRef.current
    if (!position || !isVisible || !transcript?.clientHeight
      || position.selectionVersion !== selectionVersion.current) return
    if (position.focusedSummary && !position.focusedSummary.isConnected && document.activeElement === document.body) {
      transcript.focus({ preventScroll: true })
    }
    if (keepTranscriptPinnedRef.current) return
    const anchor = position.anchors.find(({ node }) => node.isConnected && node.getBoundingClientRect().height > 0)
    if (anchor) {
      transcript.scrollTop += anchor.node.getBoundingClientRect().top - transcript.getBoundingClientRect().top - anchor.offset
    } else transcript.scrollTop = position.scrollTop
    transcriptScrollTopRef.current = transcript.scrollTop
    layoutScrollRef.current = { selectionVersion: selectionVersion.current, scrollTop: transcript.scrollTop }
  }, [isVisible])

  const onActivityToggle = useCallback((event: SyntheticEvent<HTMLDetailsElement>) => {
    const transcript = transcriptRef.current
    if (!isVisible || !transcript?.clientHeight) return
    transcriptScrollTopRef.current = transcript.scrollTop
    if (event.currentTarget.contains(document.activeElement)) updateTranscriptNavigation(false)
  }, [isVisible, updateTranscriptNavigation])

  useLayoutEffect(() => {
    const transcript = transcriptRef.current
    const becameVisible = isVisible && !transcriptWasVisibleRef.current
    transcriptWasVisibleRef.current = isVisible
    const content = transcriptContentRef.current
    if (content.selectionVersion !== selectionVersion.current) {
      content.selectionVersion = selectionVersion.current
      content.lastRenderedSeq = 0
      content.lastReadSeq = 0
      keepTranscriptPinnedRef.current = true
      readingPositionRef.current = null
    }
    const snapshot = eventSnapshotRef.current
    if (snapshot?.sessionId === selectedId && snapshot.selectionVersion === content.selectionVersion
      && (events.length === 0 || events[0].sessionId === selectedId)) {
      // The cache can already contain the next batch. Only this committed
      // render may become the read baseline, including streaming updates.
      content.lastRenderedSeq = latestContentSeq
    }
    // Hidden task panels have no scroll geometry. Apply the existing pin or
    // reading anchor after the panel is laid out, without resetting intent.
    if (!isVisible || !transcript || transcript.clientHeight === 0) {
      updateTranscriptNavigation(keepTranscriptPinnedRef.current)
      return
    }
    if (keepTranscriptPinnedRef.current) {
      transcript.scrollTop = transcript.scrollHeight
    } else if (becameVisible) {
      if (readingPositionRef.current) restoreReadingPosition(readingPositionRef.current)
      else transcript.scrollTop = transcriptScrollTopRef.current
    }
    transcriptScrollTopRef.current = transcript.scrollTop
    updateTranscriptNavigation(keepTranscriptPinnedRef.current, keepTranscriptPinnedRef.current)
  }, [projection, latestContentSeq, selectedId, selected?.activeTurnId, error, eventLoadError,
    isVisible, transcriptNavigation.pinned, restoreReadingPosition, updateTranscriptNavigation])

  const createSession = useCallback(async (): Promise<AssistantSessionSummary> => {
    updateTranscriptNavigation(true)
    // An initial list request must not replace a newly created session.
    sessionsRequestId.current += 1
    const created = await window.knowbook.createAssistantSession({
      activeDocumentId,
      ...(pluginTarget ? { pluginTarget } : {}),
      ...(newSessionTitle ? { title: newSessionTitle } : {})
    })
    if (created.pluginTarget?.pluginId !== pluginTarget?.pluginId
      || created.pluginTarget?.baseRevisionId !== pluginTarget?.baseRevisionId) {
      throw new Error(isZh ? '无法确认定制目标，请重新打开插件。' : 'Could not verify the customization target. Reopen the plugin.')
    }
    sessionsRequestId.current += 1
    selectedIdRef.current = created.id
    selectionVersion.current += 1
    setSelectedId(created.id)
    onSessionCreated?.(created.id)
    sessionsRef.current = [created, ...sessionsRef.current.filter(session => session.id !== created.id)]
    setSessions(sessionsRef.current)
    setLoading(false)
    setEvents([])
    return created
  }, [activeDocumentId, pluginTarget, isZh, newSessionTitle, onSessionCreated, updateTranscriptNavigation])

  async function preparePluginRetry(retry: PluginRetry) {
    const version = selectionVersion.current
    const isCurrent = () => mountedRef.current && selectionVersion.current === version && selectedIdRef.current === retry.sessionId
    if (!isCurrent() || busy || selected?.activeTurnId || !canSubmit) return
    setBusy(true)
    setError('')
    try {
      // A historical failure can outlive the installation, or a different
      // conversation may already have activated a newer revision.
      const details = await window.knowbook.getPluginV2Details({ pluginId: retry.pluginId })
      if (!isCurrent()) return
      if (details.pluginId !== retry.pluginId || (retry.firstDraft
        ? details.currentRevisionId || details.pendingRevisionId !== retry.revisionId
        : details.currentRevisionId !== retry.revisionId)) {
        setError(isZh ? '插件版本已变化，请从插件中心选择最新版本继续定制。'
          : 'This plugin has changed. Select the latest version in the plugin center to continue.')
        return
      }
      const instruction = retry.firstDraft
        ? isZh ? `修复插件 ${retry.pluginId} 的首次生成草稿 ${retry.revisionId}，预览并修正失败代码，不新建插件。验证后启用。\n原始需求\n`
          : `Repair draft ${retry.revisionId} of plugin ${retry.pluginId}. Fix this plugin in place and activate after validation.\nOriginal request\n`
        : isZh
        ? `只修改插件 ${retry.pluginId}。基于上次可用版本 ${retry.revisionId} 做最小修改，忽略校验失败的草稿。保留其他行为和权限，校验通过后再启用新版本。\n原始需求\n`
        : `Edit only plugin ${retry.pluginId}. Make minimal changes to the last working revision ${retry.revisionId}, ignoring the invalid draft. Preserve other behavior and permissions. Activate the new revision only after validation passes.\nOriginal request\n`
      const prompt = retry.request.startsWith(instruction) ? retry.request : instruction + retry.request
      const existing = draftRef.current
      if (!existing.includes(prompt)) commitDraft(existing ? `${prompt}\n\n${existing}` : prompt)
      composerRef.current?.focus()
    } catch {
      if (isCurrent()) setError(isZh ? '无法确认插件版本，请在插件中心检查安装状态。'
        : 'Could not verify the plugin version. Check its installation in the plugin center.')
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const send = useCallback(async () => {
    const text = draft.trim()
    if (!text || busy || !canSubmit) return
    updateTranscriptNavigation(true)
    setBusy(true)
    setError('')
    commitDraft('')
    let sessionId = selected?.id ?? null
    let version = selectionVersion.current
    const isCurrent = () => selectedIdRef.current === sessionId && selectionVersion.current === version
    try {
      const session = selected ?? await createSession()
      sessionId = session.id
      version = selectionVersion.current
      const request = window.knowbook.sendAssistantMessage({
        sessionId: session.id, text, mode: 'auto', ...(previewBeforeActivation ? { previewBeforeActivation } : {})
      })
      setBusy(false)
      void request
        .then(async () => { await refreshSessions(); await refreshEvents(session.id) })
        .catch((reason) => {
          if (!isCurrent()) return
          if (!draftRef.current) commitDraft(text)
          setError(errorMessage(reason))
        })
    } catch (reason) {
      if (!isCurrent()) return
      if (!draftRef.current) commitDraft(text)
      setError(errorMessage(reason))
      setBusy(false)
    }
  }, [busy, canSubmit, commitDraft, createSession, draft, previewBeforeActivation, refreshEvents, refreshSessions, selected, updateTranscriptNavigation])

  const resolveApproval = useCallback(async (
    approvalId: AssistantApprovalId,
    decision: 'allowed-once' | 'rejected' | 'cancelled'
  ) => {
    if (!selectedId || busy) return
    setBusy(true)
    setError('')
    const version = selectionVersion.current
    const isCurrent = () => selectedIdRef.current === selectedId && selectionVersion.current === version
    try {
      const request = window.knowbook.resolveAssistantApproval({ sessionId: selectedId, approvalId, decision })
      setBusy(false)
      void request
        .then(async () => { await refreshSessions(); await refreshEvents(selectedId) })
        .catch((reason) => { if (isCurrent()) setError(errorMessage(reason)) })
    } catch (reason) {
      if (!isCurrent()) return
      setError(errorMessage(reason))
      setBusy(false)
    }
  }, [busy, refreshEvents, refreshSessions, selectedId])

  const cancelTurn = useCallback(async () => {
    if (!selectedId || busy) return
    setBusy(true)
    setError('')
    const version = selectionVersion.current
    const isCurrent = () => selectedIdRef.current === selectedId && selectionVersion.current === version
    try {
      await window.knowbook.cancelAssistantTurn(selectedId)
      await refreshSessions()
      await refreshEvents(selectedId)
    } catch (reason) {
      if (isCurrent()) setError(errorMessage(reason))
    } finally {
      if (isCurrent()) setBusy(false)
    }
  }, [busy, refreshEvents, refreshSessions, selectedId])

  return (
    <div className="assistant-workbench">
      <div className="assistant-session-toolbar">
        <select
          aria-label={isZh ? '助手对话' : 'Assistant session'}
          className="editor-select assistant-session-select"
          disabled={busy || loading}
          onChange={(event) => {
            updateTranscriptNavigation(true)
            const next = (event.target.value || null) as AssistantSessionId | null
            if (!next) setDraftBase(pluginTarget?.baseRevisionId)
            if (selectedIdRef.current !== next) selectionVersion.current += 1
            selectedIdRef.current = next
            setSelectedId(next)
          }}
          value={selectedId ?? ''}
        >
          {!useRecentSession
            ? <option value="">{isZh ? '新对话' : 'New session'}</option>
            : sessions.length === 0 ? <option value="">{isZh ? '尚无对话' : 'No sessions yet'}</option> : null}
          {sessions.map((session) => (
            <option key={session.id} value={session.id}>{assistantSessionLabel(session)}</option>
          ))}
        </select>
        <button
          className="secondary-button"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            setError('')
            void createSession().catch((reason) => setError(errorMessage(reason))).finally(() => setBusy(false))
          }}
          type="button"
        >
          {isZh ? '新对话' : 'New session'}
        </button>
        {selected?.activeTurnId ? (
          <button className="danger-button" disabled={busy} onClick={() => void cancelTurn()} type="button">
            {isZh ? '取消当前任务' : 'Cancel turn'}
          </button>
        ) : null}
      </div>

      {!pluginTarget && selected?.pluginTarget && (
        <p className="mini-hint" role="status">
          {isZh ? '已锁定定制目标' : 'Customization target locked'} · {selected.pluginTarget.pluginId} · {shortRevision(selected.pluginTarget.baseRevisionId)}
        </p>
      )}
      <div className="assistant-transcript-region">
        {!transcriptNavigation.pinned ? (
          <button className="assistant-latest-button" onClick={jumpToLatest} type="button">
            <span aria-hidden="true">↓</span>
            {transcriptNavigation.hasNewContent ? (isZh ? '有新内容 · ' : 'New content · ') : ''}
            {isZh ? '回到最新' : 'Jump to latest'}
          </button>
        ) : null}
        <span className="assistant-latest-status" role="status">
          {transcriptNavigation.hasNewContent ? (isZh ? '有新内容' : 'New content') : ''}
        </span>
        <div
          aria-live="polite"
          aria-label={isZh ? '扩展助手对话' : 'Extension assistant conversation'}
          className={`assistant-transcript${projection.items.length === 0 ? ' is-empty' : ''}`}
          onScroll={(event) => {
            if (!isVisible || event.currentTarget.clientHeight === 0) return
            transcriptScrollTopRef.current = event.currentTarget.scrollTop
            const layoutScroll = layoutScrollRef.current
            layoutScrollRef.current = null
            if (layoutScroll?.selectionVersion === selectionVersion.current
              && Math.abs(layoutScroll.scrollTop - event.currentTarget.scrollTop) < 1) return
            const pinned = isTranscriptNearBottom(event.currentTarget)
            updateTranscriptNavigation(pinned, pinned)
          }}
          ref={transcriptRef}
          tabIndex={0}
        >
          {transcriptBefore}
          {projection.items.length === 0 ? (
            <p className="mini-hint">
              {isZh
                ? '描述你想添加的功能，例如整理文档或生成首页卡片。启用 v2 插件前，助手会请你确认新增的敏感权限。'
                : 'Describe a feature such as organizing notes or adding a dashboard card. The assistant asks before granting new sensitive permissions to v2 plugins.'}
            </p>
          ) : <AssistantTranscriptItems
            captureReadingPosition={captureReadingPosition}
            isVisible={isVisible}
            isZh={isZh}
            items={projection.items}
            key={`${selectedId}:${selectionVersion.current}`}
            onActivityToggle={onActivityToggle}
            restoreReadingPosition={restoreReadingPosition}
          />}
          {projection.pluginGuide && !selected?.activeTurnId && !pluginRetry && (
            <p className="mini-hint assistant-plugin-guide">
              {projection.pluginGuide === 'stopped'
                ? (isZh ? '恢复使用时，打开「插件中心」里该插件的开关。若提示重新授权，请核对权限后点击「授权并启用」。'
                  : 'To resume, turn the plugin on in Plugins. If prompted, review access and select Allow and enable.')
                : (isZh ? '在「插件中心」打开该插件的「详情」，可在「版本历史」试用、对比版本，或回滚到曾启用的版本。'
                  : 'Open Plugins → Details → Revision history to try or compare versions, or roll back to a previously active version.')}
            </p>
          )}
          {pluginRetry && selected?.id === pluginRetry.sessionId && !selected.activeTurnId && (
            <div className="toolbar-inline">
              <button type="button" className="secondary-button" disabled={busy || !canSubmit}
                onClick={() => void preparePluginRetry(pluginRetry)}>
                {pluginRetry.firstDraft ? (isZh ? '修复首次草稿' : 'Repair first draft') : isZh ? '基于上次可用版本重试' : 'Retry from the last working version'}
              </button>
              <small className="mini-hint">{isZh ? '将准备可编辑的重试草稿，确认后再发送。'
                : 'Review the retry draft before sending.'}</small>
            </div>
          )}
          {selected?.activeTurnId ? <p className="mini-hint">{isZh ? '助手任务进行中；继续发送会转向当前任务，审批等待时会排入下一轮。' : 'The turn is active. New messages steer it, or queue behind an approval.'}</p> : null}
        {projection.approvals.map((approval) => (
          <div className={`assistant-approval assistant-approval-${approval.payload.risk}`} key={approval.payload.approvalId}>
            <div>
              <strong>{isZh ? '插件激活审批' : 'Plugin activation approval'}</strong>
              <p>{approval.payload.summary}</p>
              <code>{approval.payload.pluginId} · {shortRevision(approval.payload.revisionId)}</code>
              {approval.payload.permissionReview
                ? <PluginPermissionChanges review={approval.payload.permissionReview} isZh={isZh} />
                : <code>{isZh ? '权限' : 'Permissions'}: {JSON.stringify(approval.payload.permissions)}</code>}
              {approval.payload.revisionPreview !== undefined ? (
                <details className="assistant-revision-preview">
                  <summary>{isZh ? '查看代码、权限与贡献差异' : 'Review code, permission, and contribution diff'}</summary>
                  <pre>{JSON.stringify(approval.payload.revisionPreview, null, 2)}</pre>
                </details>
              ) : null}
            </div>
            <div className="toolbar-inline">
              {approval.payload.permissionReview && (
                <PluginTrialButton pluginId={approval.payload.pluginId} revisionId={approval.payload.revisionId} isZh={isZh} />
              )}
              <button className="primary-button" disabled={busy || !canSubmit} onClick={() => void resolveApproval(approval.payload.approvalId, 'allowed-once')} type="button">
                {approval.payload.permissionReview ? (isZh ? '授权并启用' : 'Allow and enable') : (isZh ? '仅本次允许' : 'Allow once')}
              </button>
              <button className="secondary-button" disabled={busy} onClick={() => void resolveApproval(approval.payload.approvalId, 'rejected')} type="button">
                {isZh ? '拒绝' : 'Reject'}
              </button>
            </div>
          </div>
        ))}

        {!canUseAi && showConfigurationHint ? (
          <p className="mini-hint ai-context-error" role="status">
            {isZh ? '请先在设置中启用 AI 并保存 API Key。' : 'Enable AI and save an API key in Settings first.'}
          </p>
        ) : null}
        {error || eventLoadError ? <p className="mini-hint ai-context-error" role="alert">{error || eventLoadError}</p> : null}
        {transcriptAfter}
        </div>
      </div>
      {draftExamples && !draft && !busy && !selectedId && (
        <div className="plugin-recipe-examples">
          {draftExamples.map(example => <button key={example.label} type="button" className="secondary-button"
            disabled={!canUseAi || providerChanged}
            onClick={event => {
              const input = event.currentTarget.parentElement?.nextElementSibling?.querySelector('textarea')
              commitDraft(example.prompt)
              input?.focus()
            }}>{example.label}</button>)}
        </div>
      )}
      <div className="assistant-composer">
        <textarea
          ref={composerRef}
          aria-label={isZh ? '扩展需求' : 'Extension request'}
          aria-describedby={promptHintId}
          className="editor-textarea"
          disabled={!canUseAi || providerChanged}
          onChange={(event) => commitDraft(event.target.value)}
          onCompositionStart={() => { composingRef.current = true }}
          onCompositionEnd={() => { composingRef.current = false }}
          onBlur={() => { composingRef.current = false }}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !isImeKeyboardEvent(event.nativeEvent, composingRef.current)) {
              event.preventDefault()
              void send()
            }
          }}
          placeholder={isZh ? '例如：做一个首页卡片，显示最近编辑的文档…' : 'For example: add a dashboard card for recently edited notes…'}
          rows={3}
          value={draft}
        />
        <button className="primary-button" disabled={busy || !canSubmit || !draft.trim()} onClick={() => void send()} type="button" aria-keyshortcuts="Control+Enter Meta+Enter">
          {busy ? (isZh ? '执行中' : 'Working') : (isZh ? '发送' : 'Send')}
        </button>
      </div>
      <p className="assistant-composer-options">
        <label className="assistant-preview-choice">
          <input type="checkbox" checked={previewBeforeActivation} disabled={busy || !canSubmit}
            onChange={event => setPreviewBeforeActivation(event.currentTarget.checked)} />
          {isZh ? '先预览，确认后再启用插件' : 'Preview plugins before enabling'}
        </label>
        <span className="assistant-composer-hint" id={promptHintId}>
          {targetChanged
            ? (isZh ? '插件版本已变化。请点击「新对话」，基于当前版本继续定制。'
              : 'The plugin version has changed. Start a new session to customize the current version.')
            : providerChanged
              ? (isZh ? 'AI 服务商已切换。请点击「新对话」，或切回原服务商继续此对话。'
                : 'AI provider changed. Start a new session or switch back to the original provider to continue.')
              : (isZh ? 'Enter 换行 · Ctrl / ⌘ + Enter 发送' : 'Enter for a new line · Ctrl / ⌘ + Enter to send')}
        </span>
      </p>
    </div>
  )
}

export function isTranscriptNearBottom(
  transcript: Pick<HTMLElement, 'clientHeight' | 'scrollHeight' | 'scrollTop'>,
  threshold = 48
): boolean {
  return transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop <= threshold
}

function lastTranscriptContentSeq(events: readonly AssistantEvent[]): number {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type === 'user.message' || event.type === 'assistant.chunk' || event.type === 'assistant.message'
      || event.type === 'tool.call' || event.type === 'tool.result' || event.type === 'approval.requested'
      || event.type === 'approval.resolved' || lifecycleProjection(event)) return event.seq
  }
  return 0
}

export function assistantSessionLabel(session: Pick<AssistantSessionSummary, 'createdAt' | 'title'>): string {
  const createdAt = new Date(session.createdAt)
  if (Number.isNaN(createdAt.getTime())) return session.title
  const pad = (value: number) => String(value).padStart(2, '0')
  const timestamp = [
    createdAt.getFullYear(),
    pad(createdAt.getMonth() + 1),
    pad(createdAt.getDate())
  ].join('-')
  const time = `${pad(createdAt.getHours())}:${pad(createdAt.getMinutes())}`
  return `${timestamp} ${time} · ${session.title}`
}

const permissionEffects = new Map<string, [string, string]>([
  ['documents.read@1', ['读取笔记正文', 'Read note contents']],
  ['documents.query@1', ['搜索笔记标题、路径和摘要', 'Search note titles, paths and summaries']],
  ['documents.create@1', ['创建笔记', 'Create notes']],
  ['documents.update@1', ['修改已有笔记', 'Edit existing notes']],
  ['ui.theme.write@1', ['修改应用主题', 'Change the app theme']],
  ['ai.automation.summarize-document@1', ['调用 AI 生成文档摘要', 'Request AI document summaries']],
  ['plugin.storage.read@1', ['读取插件专属数据', 'Read plugin data']],
  ['plugin.storage.write@1', ['写入插件专属数据', 'Write plugin data']]
])

function PluginPermissionChanges({ review, isZh }: { review: AssistantPermissionReview; isZh: boolean }) {
  const other = review.added.filter(id => !review.sensitiveAdded.includes(id))
  return <>
    <strong>{isZh ? '新增敏感权限' : 'New sensitive permissions'}</strong>
    {review.sensitiveAdded.map(id => <div key={id}>
      {permissionEffects.get(id)?.[isZh ? 0 : 1] ?? (isZh ? '新增能力' : 'New capability')} · <code>{id}</code>
    </div>)}
    {other.length > 0 && <div>{isZh ? '其他新增' : 'Also added'} · {other.join(', ')}</div>}
    {review.retained.length > 0 && <div>{isZh ? '保留权限' : 'Kept'} · {review.retained.join(', ')}</div>}
    {review.removed.length > 0 && <div>{isZh ? '移除权限' : 'Removed'} · {review.removed.join(', ')}</div>}
    <small>{isZh ? '确认后启用所示版本。拒绝将保留当前状态并结束本轮。'
      : 'Approval enables this revision. Reject to keep the current state and end this turn.'}</small>
  </>
}

type LifecycleRecord = { eventType: AssistantEvent['type']; status: string; detail: string }
type RevisionChange = { summary: string; diff: Record<string, PluginJsonValue> }
type PluginRetry = { firstDraft?: boolean; sessionId: AssistantSessionId; pluginId: string; revisionId: string; request: string }
type FailedDraft = { lastGoodRevisionId?: string; lastGoodRunning?: boolean }

type ProjectionItem =
  | { kind: 'failure'; key: string; failure: AssistantFailure }
  | { kind: 'message'; key: string; role: 'user' | 'assistant'; text: string; streaming?: boolean; incomplete?: boolean }
  | { kind: 'tool'; key: string; toolCallId: string; tool: string; status: string; detail?: string; denial?: 'rejected' | 'unavailable' }
  | ({ kind: 'lifecycle'; key: string; runId?: string; history?: LifecycleRecord[]; change?: RevisionChange; failedDraft?: FailedDraft; trial?: Trial } & LifecycleRecord)

type ReadingPosition = {
  selectionVersion: number
  anchors: Array<{ node: HTMLElement; offset: number }>
  scrollTop: number
  focusedSummary: HTMLElement | null
}

type ActivityGroup = { kind: 'completed'; key: string; items: ProjectionItem[] }
type ActivityGrouping = {
  items: readonly ProjectionItem[]
  rows: Array<ProjectionItem | ActivityGroup>
  assignments: Map<string, string>
}

function completedActivity(item: ProjectionItem): boolean {
  if (item.kind === 'lifecycle' && (item.change || item.trial)) return false
  return item.kind !== 'message' && item.kind !== 'failure' && (item.status === 'succeeded' || item.status === 'passed')
    && !(item.kind === 'lifecycle' && item.history?.some(step => ['failed', 'warning', 'cancelled'].includes(step.status)))
}

function groupCompletedActivities(items: readonly ProjectionItem[], previous: ReadonlyMap<string, string>): ActivityGrouping {
  const rows: ActivityGrouping['rows'] = []
  const assignments = new Map<string, string>()
  const usedGroups = new Set<string>()
  let current: ActivityGroup | null = null
  for (const item of items) {
    if (!completedActivity(item)) {
      rows.push(item)
      current = null
      continue
    }
    const assigned = previous.get(item.key)
    // Keep existing disclosures separate when an intervening operation finishes.
    // Merging them would remove the reader's open state and keyboard focus.
    const key: string = assigned && (!usedGroups.has(assigned) || current?.key === assigned)
      ? assigned : current?.key ?? `completed-${item.key}`
    if (!current || current.key !== key) {
      current = { kind: 'completed', key, items: [] }
      rows.push(current)
      usedGroups.add(key)
    }
    current.items.push(item)
    assignments.set(item.key, key)
  }
  return { items, rows, assignments }
}

type TranscriptItemsProps = {
  items: readonly ProjectionItem[]
  isVisible: boolean
  isZh: boolean
  onActivityToggle: (event: SyntheticEvent<HTMLDetailsElement>) => void
  captureReadingPosition: () => ReadingPosition | null
  restoreReadingPosition: (position: ReadingPosition | null) => void
}

class AssistantTranscriptItems extends Component<TranscriptItemsProps, ActivityGrouping, ReadingPosition | null> {
  state = groupCompletedActivities(this.props.items, new Map())

  static getDerivedStateFromProps(props: TranscriptItemsProps, state: ActivityGrouping): ActivityGrouping | null {
    return props.items === state.items ? null : groupCompletedActivities(props.items, state.assignments)
  }

  getSnapshotBeforeUpdate(previous: TranscriptItemsProps): ReadingPosition | null {
    // React captures this before DOM mutations, while the reading anchor still
    // has its old geometry. Scroll anchoring alone cannot cover every regrouping.
    return previous.items !== this.props.items || previous.isZh !== this.props.isZh || previous.isVisible !== this.props.isVisible
      ? previous.captureReadingPosition() : null
  }

  componentDidUpdate(_props: TranscriptItemsProps, _state: ActivityGrouping, position: ReadingPosition | null): void {
    this.props.restoreReadingPosition(position)
  }

  render(): ReactNode {
    const { isZh, onActivityToggle } = this.props
    return this.state.rows.map(row => row.kind === 'completed' ? (
      <details className="assistant-activity-group" key={row.key} onToggle={onActivityToggle}>
        <summary className="mini-hint">
          {isZh ? `已完成 ${row.items.length} 项操作`
            : `${row.items.length} completed ${row.items.length === 1 ? 'action' : 'actions'}`}
        </summary>
        <div>{row.items.map(item => renderTranscriptItem(item, isZh))}</div>
      </details>
    ) : renderTranscriptItem(row, isZh))
  }
}

const assistantFailures: Record<AssistantFailure, [string, string]> = {
  'repeated-query': ['助手连续重复查询相同的插件信息，已停止本轮以避免继续消耗。请补充具体修改需求后重试。', 'The assistant kept repeating unchanged plugin queries. This turn was stopped to avoid further usage. Specify the change and try again.'],
  'plugin-validation': ['插件草稿未通过校验，本次生成已停止。请根据上方错误调整后重试。', 'Plugin generation stopped because the draft failed validation. Review the error above before retrying.'],
  incomplete: ['回复不完整，未执行本次回复中的工具调用。请重试或缩短请求。', 'Incomplete response. No tool calls from this response ran. Retry or shorten the request.'],
  authentication: ['服务商拒绝了请求，请检查 API Key 和模型权限。', 'The provider denied access. Check the API key and model permissions.'],
  'rate-limit': ['请求受限，请稍后重试或检查服务额度。', 'Request limit reached. Try again later or check the quota.'],
  network: ['无法连接 AI 服务，请检查网络和服务地址。', 'Cannot reach the AI service. Check the connection and endpoint.'],
  timeout: ['请求超时，可在配置中心延长超时时间。', 'Request timed out. You can increase the timeout in Settings.'],
  service: ['AI 服务请求失败，请检查服务配置或稍后重试。', 'AI request failed. Check the service settings or try again later.'],
  'invalid-response': ['AI 服务返回的内容无法解析。', 'The AI response could not be read.'],
  execution: ['助手未完成任务，请检查执行记录后再试。', 'The assistant could not finish. Review the activity before retrying.']
}

function renderTranscriptItem(item: ProjectionItem, isZh: boolean): ReactNode {
  if (item.kind === 'failure') return (
    <p className="assistant-failure ai-context-error" role="alert" key={item.key}>
      {assistantFailures[item.failure][isZh ? 0 : 1]}
    </p>
  )
  if (item.kind === 'message') return (
    <div className={`assistant-message assistant-message-${item.role}`} key={item.key}>
      <span>{item.role === 'user' ? (isZh ? '你' : 'You') : 'KnowBook AI'}
        {item.incomplete ? (isZh ? '（未完成）' : ' (partial)') : null}
      </span>
      {item.role === 'assistant' ? <AiAnswerContent content={item.text} /> : <p>{item.text}</p>}
    </div>
  )
  if (item.kind === 'tool') return (
    <div className={`assistant-tool-event assistant-tool-${item.status}`} data-tool-call-id={item.toolCallId} key={item.key}>
      <code>{item.tool}</code>
      {item.denial === 'rejected'
        ? <small>{isZh ? '已拒绝授权，未启用此版本。' : 'Permission denied. Revision not enabled.'}</small>
        : item.denial === 'unavailable'
          ? <small>{isZh ? '审批已过期或插件状态已变化。请检查最新版本后重试。' : 'Approval expired or the plugin changed. Review the latest revision and retry.'}</small>
          : item.detail ? <small>{item.detail}</small> : null}
      <span>{toolStatusText(item.status, isZh)}</span>
    </div>
  )
  return (
    <div className={`assistant-lifecycle-event assistant-lifecycle-${item.status}`} data-run-id={item.runId} key={item.key}>
      <strong>{assistantEventTitle(item.eventType, isZh)}</strong>
      {item.detail ? <code>{item.detail}</code> : null}
      <span>{item.trial?.partial ? (isZh ? '部分验证' : 'Partial check') : toolStatusText(item.status, isZh)}</span>
      {item.trial && (
        <div className="assistant-run-history">
          {isZh ? '隔离试运行 · 使用示例数据' : 'Isolated trial · Sample data'}
          {' · '}{isZh ? '已执行' : 'Ran'} {item.trial.checked}
          {item.trial.total !== null && '/' + item.trial.total}
          {isZh ? ' 项操作' : ' actions'}
          {item.trial.summary && ' · ' + item.trial.summary[isZh ? 0 : 1]}
          {item.trial.gaps.length > 0 && <p>{isZh ? '未验证' : 'Not verified'} · {item.trial.gaps.map(gap => gap[isZh ? 0 : 1]).join(', ')}</p>}
        </div>
      )}
      {item.failedDraft && (
        <div className="assistant-run-history">
          {isZh ? '草稿未启用。' : 'Draft not activated. '}
          {item.failedDraft.lastGoodRevisionId && (
            <>
              {item.failedDraft.lastGoodRunning
                ? (isZh ? '校验失败时仍在运行的版本' : 'Version still running at validation failure')
                : (isZh ? '上次可用版本' : 'Last working version')}
              {' · '}{shortRevision(item.failedDraft.lastGoodRevisionId)}
            </>
          )}
        </div>
      )}
      {item.change && <PluginChangeSummary change={item.change} isZh={isZh} />}
      {item.history && item.history.length > 1 ? (
        <div className="assistant-run-history">
          {item.history.map((step, index) => (
            <p className="mini-hint" key={index}>
              {assistantEventTitle(step.eventType, isZh)} · {toolStatusText(step.status, isZh)} · {step.detail}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function PluginChangeSummary({ change, isZh }: { change: RevisionChange; isZh: boolean }) {
  const { diff, summary } = change
  const list = (key: string) => {
    const values = diff[key]
    return Array.isArray(values) ? values.filter(value => typeof value === 'string').join(', ') : ''
  }
  const added = list('permissionsAdded')
  const removed = list('permissionsRemoved')
  const changed = [
    diff.workerChanged && (isZh ? '插件代码' : 'Plugin code'),
    diff.viewsChanged && (isZh ? '界面' : 'Views'),
    (list('assetsAdded') || list('assetsChanged') || list('assetsRemoved')) && (isZh ? '资源文件' : 'Assets'),
    (list('standardModulesAdded') || list('standardModulesRemoved')) && (isZh ? '标准模块' : 'Standard modules')
  ].filter(Boolean)
  return (
    <div className="assistant-plugin-change">
      <strong>{isZh ? '已在工作区生效' : 'Applied to workspace'}</strong>
      <div>{summary}</div>
      {changed.length > 0 && <div>{isZh ? '变更内容' : 'Changed'} · {changed.join(isZh ? '、' : ', ')}</div>}
      {added && <strong>{isZh ? '新增权限' : 'Permissions added'} · {added}</strong>}
      {removed && <div>{isZh ? '移除权限' : 'Permissions removed'} · {removed}</div>}
      {!added && !removed && <div>{isZh ? '权限未变' : 'Permissions unchanged'}</div>}
    </div>
  )
}

export function projectEvents(events: readonly AssistantEvent[]): {
  items: ProjectionItem[]
  approvals: Array<Extract<AssistantEvent, { type: 'approval.requested' }>>
  pluginRetry?: PluginRetry
  pluginGuide?: 'enabled' | 'stopped'
} {
  let pluginGuide: 'enabled' | 'stopped' | undefined
  let pluginRetry: PluginRetry | undefined
  let request: AssistantEvent<'user.message'>['payload'] | undefined
  const items: ProjectionItem[] = []
  const toolNames = new Map<string, string>()
  const toolIndexes = new Map<string, number>()
  const streamingIndexes = new Map<string, number>()
  const pending = new Map<string, Extract<AssistantEvent, { type: 'approval.requested' }>>()
  const runIndexes = new Map<string, number>()
  const runRequests = new Map<string, Extract<AssistantEvent, { type: 'plugin.run.requested' }>['payload']>()
  const changes = new Map<string, RevisionChange>()
  const updateApprovalStatus = (request: Extract<AssistantEvent, { type: 'approval.requested' }>, status: string, decision?: string) => {
    const toolIndex = toolIndexes.get(request.payload.toolCallId)
    const tool = toolIndex === undefined ? undefined : items[toolIndex]
    if (tool?.kind === 'tool' && request.payload.permissionReview && (decision === 'rejected' || decision === 'unavailable')) {
      tool.denial = decision
    }
    if (tool?.kind === 'tool' && (tool.status === 'running' || tool.status === 'awaiting-approval')) tool.status = status
    const runId = runRequests.get(request.payload.toolCallId)?.runId
    const runIndex = runId === undefined ? undefined : runIndexes.get(runId)
    const run = runIndex === undefined ? undefined : items[runIndex]
    if (run?.kind === 'lifecycle' && run.eventType === 'plugin.run.requested') {
      run.status = status
      if (decision && decision !== 'allowed-once') run.detail += ` · ${decision}`
    }
  }
  for (const event of withoutLegacyAssistantErrors(events)) {
    if (event.type === 'turn.ended' && event.payload.status === 'failed') {
      items.push({ kind: 'failure', key: event.id, failure: event.payload.failure ?? 'execution' })
    } else if (event.type === 'user.message') {
      pluginRetry = undefined
      pluginGuide = undefined
      // Steering appends user messages to the same turn. Keep the initial
      // requirements along with any corrections when preparing a retry.
      request = request?.turnId === event.payload.turnId
        ? { ...event.payload, text: `${request.text}\n\n${event.payload.text}` }
        : event.payload
      items.push({
        kind: 'message',
        key: event.id,
        role: 'user',
        text: event.payload.text
      })
    } else if (event.type === 'assistant.chunk') {
      const index = streamingIndexes.get(event.payload.stepId)
      if (index === undefined) {
        streamingIndexes.set(event.payload.stepId, items.length)
        items.push({ kind: 'message', key: `stream-${event.payload.stepId}`, role: 'assistant', text: event.payload.text, streaming: true })
      } else {
        const item = items[index]
        if (item?.kind === 'message') item.text += event.payload.text
      }
    } else if (event.type === 'step.ended' && event.payload.status !== 'completed') {
      const index = streamingIndexes.get(event.payload.stepId)
      const item = index === undefined ? undefined : items[index]
      if (item?.kind === 'message') {
        item.streaming = false
        item.incomplete = true
      }
      streamingIndexes.delete(event.payload.stepId)
    } else if (event.type === 'assistant.message') {
      const index = streamingIndexes.get(event.payload.stepId)
      if (index === undefined) {
        items.push({ kind: 'message', key: event.id, role: 'assistant', text: event.payload.text })
      } else {
        items[index] = { kind: 'message', key: event.id, role: 'assistant', text: event.payload.text }
        streamingIndexes.delete(event.payload.stepId)
      }
    } else if (event.type === 'tool.call') {
      toolNames.set(event.payload.toolCallId, event.payload.tool)
      toolIndexes.set(event.payload.toolCallId, items.length)
      items.push({ kind: 'tool', key: event.id, toolCallId: event.payload.toolCallId, tool: event.payload.tool, status: 'running' })
    } else if (event.type === 'tool.result') {
      const index = toolIndexes.get(event.payload.toolCallId)
      const item = index === undefined ? undefined : items[index]
      if (item?.kind === 'tool') {
        Object.assign(item, toolResultStatus(item.tool, event))
      } else {
        items.push({
          kind: 'tool',
          key: event.id,
          toolCallId: event.payload.toolCallId,
          tool: toolNames.get(event.payload.toolCallId) ?? 'tool',
          ...toolResultStatus(toolNames.get(event.payload.toolCallId) ?? 'tool', event)
        })
      }
      if (toolNames.get(event.payload.toolCallId) === 'plugins.stop' && event.payload.status === 'succeeded') {
        pluginGuide = 'stopped'
      }
      const runId = runRequests.get(event.payload.toolCallId)?.runId
      const runIndex = runId === undefined ? undefined : runIndexes.get(runId)
      const run = runIndex === undefined ? undefined : items[runIndex]
      if (run?.kind === 'lifecycle' && (run.eventType === 'plugin.run.requested' || run.eventType === 'plugin.run.started')) {
        run.status = event.payload.status
        const detail = event.payload.status === 'failed' ? safeErrorDetail(event.payload.result) : ''
        if (detail) run.detail += ` · ${detail}`
        run.history = [...(run.history ?? []), { eventType: 'tool.result', status: event.payload.status, detail }]
      }
    } else if (event.type === 'approval.requested') {
      pending.set(event.payload.approvalId, event)
      updateApprovalStatus(event, 'awaiting-approval')
    } else if (event.type === 'approval.resolved') {
      const request = pending.get(event.payload.approvalId)
      if (request && event.payload.decision === 'allowed-once') {
        const { toolCallId, summary, revisionPreview } = request.payload
        const run = runRequests.get(toolCallId)
        const diff = revisionPreview && typeof revisionPreview === 'object' && !Array.isArray(revisionPreview)
          ? revisionPreview.diff : null
        if (run && run.operation !== 'rollback' && run.pluginId === request.payload.pluginId
          && run.revisionId === request.payload.revisionId && diff && typeof diff === 'object' && !Array.isArray(diff)) {
          const review = request.payload.permissionReview
          changes.set(run.runId, { summary, diff: review
            ? { ...diff, permissionsAdded: review.added, permissionsRemoved: review.removed } : diff })
        }
      }
      if (request) updateApprovalStatus(request, event.payload.decision === 'allowed-once' ? 'running'
        : event.payload.decision === 'cancelled' ? 'cancelled' : 'failed', event.payload.decision)
      pending.delete(event.payload.approvalId)
    } else {
      const lifecycle = lifecycleProjection(event)
      if (!lifecycle) continue
      if (event.type === 'plugin.run.succeeded' || event.type === 'plugin.rollback.completed') pluginGuide = 'enabled'
      if (event.type === 'plugin.validation.completed') {
        const { status, pluginId, lastGoodRevisionId, turnId } = event.payload
        const firstDraft = event.payload.firstDraft
        const revisionId = firstDraft ? event.payload.revisionId : lastGoodRevisionId
        pluginRetry = status === 'failed' && revisionId && request?.turnId === turnId
          ? { sessionId: event.sessionId, pluginId, revisionId, request: request.text, ...(firstDraft && { firstDraft }) }
          : undefined
      } else if ((event.type === 'plugin.run.succeeded' || event.type === 'plugin.run.stopped'
        || event.type === 'plugin.rollback.completed') && event.payload.pluginId === pluginRetry?.pluginId) {
        pluginRetry = undefined
      }
      if (event.type === 'plugin.run.requested') runRequests.set(event.payload.toolCallId, event.payload)
      if (event.type === 'plugin.run.requested' || event.type === 'plugin.run.started'
        || event.type === 'plugin.run.succeeded' || event.type === 'plugin.run.failed'
        || event.type === 'plugin.run.stopped' || event.type === 'plugin.rollback.completed') {
        const runId = event.payload.runId
        // A grant alone does not imply that the new revision activated successfully.
        if (event.type === 'plugin.run.succeeded' && changes.has(runId)) lifecycle.change = changes.get(runId)
        const index = runIndexes.get(runId)
        const previous = index === undefined ? undefined : items[index]
        const history = [...(previous?.kind === 'lifecycle' ? previous.history ?? [] : []), {
          eventType: lifecycle.eventType, status: lifecycle.status, detail: lifecycle.detail
        }]
        if (previous?.kind === 'lifecycle' && index !== undefined) {
          items[index] = { ...lifecycle, key: previous.key, runId, history }
        } else {
          runIndexes.set(runId, items.length)
          items.push({ ...lifecycle, runId, history })
        }
      } else items.push(lifecycle)
    }
  }
  const approvals = [...pending.values()].filter(event =>
    event.payload.previewBeforeActivation || !event.payload.permissionReview || event.payload.permissionReview.sensitiveAdded.length > 0)
  return { items, approvals, pluginRetry, ...(pluginGuide ? { pluginGuide } : {}) }
}

function toolResultStatus(tool: string, event: Extract<AssistantEvent, { type: 'tool.result' }>): { status: string; detail?: string } {
  let status: string = event.payload.status
  const result = event.payload.result
  let diagnostics = result
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    // Older sessions recorded successful transport even for invalid drafts.
    const revision = result.revision
    if (/^plugins[._]define_(recipe|revision)$/.test(tool) && revision && typeof revision === 'object' && !Array.isArray(revision)
      && (revision.staticCheckStatus === 'warning' || revision.staticCheckStatus === 'failed')) {
      if (status === 'succeeded') status = revision.staticCheckStatus
      diagnostics = revision.staticCheckDiagnostics ?? result
    } else if ((tool === 'plugins.validate_revision' || tool === 'plugins_validate_revision')
      && (result.status === 'warning' || result.status === 'failed')) {
      if (status === 'succeeded') status = result.status
      diagnostics = result.diagnostics ?? result
    }
  }
  const detail = status === 'failed' || status === 'warning' ? safeErrorDetail(diagnostics) : undefined
  return { status, detail: detail === 'error' && status === 'warning' ? undefined : detail }
}

type Trial = {
  checked: number; total: number | null; partial: boolean
  summary?: string[]; gaps: string[][]
}

function trialDisplay(diagnostics: PluginJsonValue): Trial | undefined {
  const entry = Array.isArray(diagnostics) ? diagnostics[0] : null
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
      !['acceptance-passed', 'acceptance-partial', 'acceptance-failed'].includes(String(entry.code))) return
  const summaries = new Map([
    ['writing-overview', ['统计数量与通知符合预期', 'Activity counts and notification matched']],
    ['note-template', ['新笔记标题和小节符合预期', 'Created note title and headings matched']],
    ['reading-check', ['阅读时长和待办数符合预期', 'Reading time and open task count matched']]
  ])
  const gaps = new Map([
    ['custom-intent', ['自定义业务结果', 'Custom behavior']],
    ['events', ['后台事件', 'Background events']],
    ['manual-input', ['需要输入或确认的操作', 'Input and confirmation flows']],
    ['iframe', ['嵌入页面', 'Embedded pages']],
    ['ai', ['实际模型返回值', 'Live model replies']],
    ['limit', ['超出试运行限额的操作', 'Actions beyond the trial budget']]
  ])
  return {
    checked: Number(entry.checked) || 0,
    total: typeof entry.total === 'number' ? entry.total : null,
    partial: entry.code === 'acceptance-partial',
    summary: summaries.get(String(entry.verified)),
    gaps: Array.isArray(entry.skipped) ? entry.skipped.map(code => gaps.get(String(code)) ?? ['其他行为', 'Other behavior']) : []
  }
}

function lifecycleProjection(event: AssistantEvent): Extract<ProjectionItem, { kind: 'lifecycle' }> | null {
  const base = { kind: 'lifecycle' as const, key: event.id, eventType: event.type }
  switch (event.type) {
    case 'inbox.message':
      return { ...base, status: event.payload.mode === 'next-turn' ? 'queued' : 'running', detail: event.payload.text.slice(0, 160) }
    case 'plugin.revision.defined':
      return { ...base, status: 'succeeded', detail: `${event.payload.pluginId} · ${shortRevision(event.payload.revisionId)}` }
    case 'plugin.validation.completed': {
      const { status, pluginId, revisionId, diagnostics, lastGoodRevisionId, lastGoodRunning } = event.payload
      const reason = status === 'passed' ? '' : safeErrorDetail(diagnostics)
      return {
        ...base, status,
        trial: trialDisplay(diagnostics),
        detail: `${pluginId} · ${shortRevision(revisionId)}${reason && reason !== 'error' ? ` · ${reason}` : ''}`,
        ...(status === 'failed' ? { failedDraft: { lastGoodRevisionId, lastGoodRunning } } : {})
      }
    }
    case 'plugin.run.requested':
    case 'plugin.run.started':
    case 'plugin.run.succeeded':
    case 'plugin.run.failed':
    case 'plugin.run.stopped':
      return {
        ...base,
        status: event.type === 'plugin.run.failed' ? 'failed'
          : event.type === 'plugin.run.stopped' ? 'cancelled'
            : event.type === 'plugin.run.succeeded' ? 'succeeded'
              : 'running',
        detail: `${event.payload.pluginId} · ${shortRevision(event.payload.revisionId)}${event.type === 'plugin.run.failed' ? ` · ${safeErrorDetail(event.payload.error)}` : ''}`
      }
    case 'plugin.rollback.completed':
      return { ...base, status: 'succeeded', detail: `${event.payload.pluginId} · ${shortRevision(event.payload.fromRevisionId)} → ${shortRevision(event.payload.toRevisionId)}` }
    case 'turn.ended':
      return event.payload.status === 'interrupted'
        ? { ...base, status: 'failed', detail: 'interrupted' }
        : null
    case 'session.error':
      return { ...base, status: 'failed', detail: safeErrorDetail(event.payload.error) }
    default:
      return null
  }
}

function assistantEventTitle(type: AssistantEvent['type'], isZh: boolean): string {
  const labels: Partial<Record<AssistantEvent['type'], [string, string]>> = {
    'inbox.message': ['消息队列', 'Message inbox'],
    'plugin.revision.defined': ['插件 revision 已定义', 'Plugin revision defined'],
    'plugin.validation.completed': ['插件验证', 'Plugin validation'],
    'plugin.run.requested': ['插件运行已请求', 'Plugin run requested'],
    'plugin.run.started': ['插件运行已启动', 'Plugin run started'],
    'plugin.run.succeeded': ['插件运行成功', 'Plugin run succeeded'],
    'plugin.run.failed': ['插件运行失败', 'Plugin run failed'],
    'plugin.run.stopped': ['插件已停止', 'Plugin stopped'],
    'plugin.rollback.completed': ['插件回滚完成', 'Plugin rollback completed'],
    'turn.ended': ['任务恢复诊断', 'Turn recovery diagnostic'],
    'session.error': ['会话错误', 'Session error'],
    'tool.result': ['操作结果', 'Operation result']
  }
  const label = labels[type] ?? [type, type]
  return isZh ? label[0] : label[1]
}

function safeErrorDetail(value: unknown): string {
  if (typeof value === 'string') return value.slice(0, 240)
  if (Array.isArray(value)) {
    const detail = value.map((entry) => safeErrorDetail(entry)).find((entry) => entry !== 'error')
    return detail ?? 'error'
  }
  if (!value || typeof value !== 'object') return 'error'
  const record = value as Record<string, unknown>
  const message = record.message
  if (typeof message === 'string') return message.slice(0, 240)
  for (const key of ['error', 'details', 'cause', 'result', 'value']) {
    const detail = safeErrorDetail(record[key])
    if (detail !== 'error') return detail
  }
  return 'error'
}

function toolStatusText(status: string, isZh: boolean): string {
  const zh: Record<string, string> = {
    running: '进行中',
    queued: '已排队',
    passed: '通过',
    warning: '有警告',
    succeeded: '已完成',
    failed: '失败',
    cancelled: '已取消',
    'awaiting-approval': '等待审批'
  }
  return isZh ? zh[status] ?? status : status.replaceAll('-', ' ')
}

function shortRevision(revisionId: string): string {
  return revisionId.length > 28 ? `${revisionId.slice(0, 25)}…` : revisionId
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}
