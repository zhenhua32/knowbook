import type { AiConfig, AskAiResult, DocumentDetail, HomeData, SemanticSearchResult } from '@shared/contracts'
import type { AppMessageHandler } from '../notify'
import type { UiText } from '../i18n'
import { confirmAction } from '../confirmAction'
import { getErrorMessage } from '../utils/errorMessage'

type SettingsDraft = Omit<AiConfig, 'hasApiKey'> & { apiKey: string }
type Ref<T> = { current: T }
type Set<T> = (value: T) => void
export type AiReview = { prompt: string; notes: (SemanticSearchResult & { excluded?: boolean })[] }
export type AiReply = AskAiResult & { prompt: string }
export type AiFailure = { prompt: string; review: AiReview | null; message: string }
export type AiSources = {
  enabled: boolean
  review: AiReview | null
  setReview: Set<AiReview>
  reply: AiReply | null
}
export type AiEditor = {
  detail: Ref<DocumentDetail | null>
  summary: Ref<string>
  version: Ref<number>
  flush: () => Promise<boolean>
}
export interface AiStateActionContext {
  editor?: AiEditor
  savedConfigRef: Ref<AiConfig>; settingsUiRef: Ref<UiText>
  settingsLockedRef: Ref<boolean>; selectedDocumentIdRef: Ref<string | null>
  applyAiConfig: (config: AiConfig, mode: 'save' | 'clear' | 'external') => void
  onAiConfigChange: (config: AiConfig) => void; onMessage: AppMessageHandler
  onHomeDataChange: (home: HomeData) => void; onSelectedDocumentChange: (detail: DocumentDetail | null) => void
  onDraftSummaryChange: (summary: string) => void
  setAiSaveError: Set<string>; setAiSaving: Set<boolean>; setAiClearingApiKey: Set<boolean>
  setReview: Set<AiReview>
  setAiContextError: Set<string>; setAiContextSearching: Set<boolean>
  setReply: Set<AiReply>; setFailure: Set<AiFailure>
  setAiAsking: Set<boolean>; setAiAutomationsRunning: Set<boolean>
  ui: UiText
}
type CurrentRequest = { isCurrentRequest: () => boolean }
export type AiStateActionRequest = CurrentRequest & (
  | { kind: 'save'; submittedDraft: SettingsDraft }
  | { kind: 'clear' }
  | { kind: 'related'; requestedDocumentId: string; requestedPrompt: string }
  | { kind: 'ask'; requestId: string; requestedDocumentId: string; requestedPrompt: string; review: AiReview | null }
  | { kind: 'automation'; requestedDocumentId: string }
)

async function completeSaveAiConfig(context: AiStateActionContext, prepared: CurrentRequest & { submittedDraft: SettingsDraft }): Promise<void> {
  const { settingsUiRef, settingsLockedRef, applyAiConfig, onAiConfigChange, onMessage, setAiSaveError, setAiSaving, ui } = context
  const { isCurrentRequest , submittedDraft } = prepared
  try {
      const savedConfig = await window.knowbook.updateAiConfig(submittedDraft)
      if (isCurrentRequest()) {
        applyAiConfig(savedConfig, 'save')
        onAiConfigChange(savedConfig)
        onMessage(ui.aiSettingsSaved)
      }
    } catch (error) {
      if (isCurrentRequest()) {
        const message = getErrorMessage(error, settingsUiRef.current.aiSettingsSaveFailed)
        setAiSaveError(message)
        onMessage(message, 'error')
      }
    } finally {
      if (isCurrentRequest()) {
        settingsLockedRef.current = false
        setAiSaving(false)
      }
    }
}

async function completeClearAiApiKey(context: AiStateActionContext, prepared: CurrentRequest): Promise<void> {
  const { savedConfigRef, settingsLockedRef, applyAiConfig, onAiConfigChange, onMessage, setAiSaveError, setAiSaving, setAiClearingApiKey, ui } = context
  const { isCurrentRequest } = prepared
  try {
      await confirmAction({ title: ui.clearAiApiKey, description: ui.confirmClearAiApiKey,
        note: ui.language === 'zh-CN' ? '仅清除已保存的 API Key，其他未保存的修改会保留。清除后，AI 请求需要重新配置 API Key。' : 'Only the saved API key will be cleared. Other unsaved changes will be kept. AI requests will require a new API key.',
        onConfirm: async () => {
          if (!isCurrentRequest()) return
          setAiSaveError('')
          setAiSaving(true)
          setAiClearingApiKey(true)
          try {
            const { hasApiKey: _hasApiKey, ...savedSettings } = savedConfigRef.current
            const savedConfig = await window.knowbook.updateAiConfig({ ...savedSettings, clearApiKey: true })
            if (isCurrentRequest()) {
              applyAiConfig(savedConfig, 'clear')
              onAiConfigChange(savedConfig)
              onMessage(ui.aiApiKeyCleared)
            }
          } catch (error) {
            if (isCurrentRequest()) throw error
          } finally {
            if (isCurrentRequest()) {
              setAiSaving(false)
              setAiClearingApiKey(false)
            }
          }
        }
      })
    } catch (error) {
      if (isCurrentRequest()) onMessage(getErrorMessage(error, ui.aiRequestFailed), 'error')
    } finally {
      if (isCurrentRequest()) settingsLockedRef.current = false
    }
}

async function completeFindRelatedNotes(context: AiStateActionContext, prepared: CurrentRequest & { requestedDocumentId: string; requestedPrompt: string }): Promise<void> {
  const { setReview, setAiContextError, setAiContextSearching, ui } = context
  const { isCurrentRequest, requestedDocumentId, requestedPrompt } = prepared
  try {
      const results = await window.knowbook.searchSemanticNotes({
        query: requestedPrompt,
        excludeDocumentId: requestedDocumentId,
        limit: 4
      })
      if (isCurrentRequest()) {
        setReview({ prompt: requestedPrompt, notes: results })
      }
    } catch (error) {
      if (isCurrentRequest()) {
        const message = getErrorMessage(error, ui.semanticSearchFailed)
        setReview({ prompt: requestedPrompt, notes: [] })
        setAiContextError(message)
      }
    } finally {
      if (isCurrentRequest()) {
        setAiContextSearching(false)
      }
    }
}

async function completeAskAi(context: AiStateActionContext, prepared: Extract<AiStateActionRequest, { kind: 'ask' }>): Promise<void> {
  const { setReply, setFailure, setAiAsking, ui } = context
  const { isCurrentRequest, requestedDocumentId, requestedPrompt, review } = prepared
  try {
      // Main reads the persisted document. Use the editor's existing writer,
      // including its pending save and synced-block guards, before requesting it.
      const editor = context.editor
      if (editor) {
        const saved = editor.detail.current?.id === requestedDocumentId && await editor.flush()
        if (!isCurrentRequest()) return
        if (!saved || editor.detail.current?.id !== requestedDocumentId) {
          throw new Error(ui.language === 'zh-CN'
            ? '当前编辑尚未保存，问题未发送。请先完成编辑并保存，再重试。'
            : 'Your edits could not be saved. The question was not sent. Save the document and retry.')
        }
      }
      // An explicit review is an allowlist. A changed question, an empty
      // selection or a preview without a matching digest cannot add new notes.
      const reviewedNotes = review?.notes.flatMap(({ documentId, contentHash, excluded }) =>
        review.prompt === requestedPrompt && contentHash && !excluded ? [{ documentId, contentHash }] : [])
      const result = await window.knowbook.askAiAboutDocument({
        documentId: requestedDocumentId,
        prompt: requestedPrompt,
        ...(reviewedNotes ? { reviewedNotes } : {})
      }, prepared.requestId)
      if (isCurrentRequest()) setReply({ ...result, prompt: requestedPrompt })
    } catch (error) {
      if (isCurrentRequest()) {
        setFailure({ prompt: requestedPrompt, review, message: getErrorMessage(error, ui.aiRequestFailed) })
      }
    } finally {
      if (isCurrentRequest()) {
        setAiAsking(false)
      }
    }
}

async function completeRunAutomations(context: AiStateActionContext, prepared: Extract<AiStateActionRequest, { kind: 'automation' }>): Promise<void> {
  const { editor, onMessage, onHomeDataChange, onSelectedDocumentChange, onDraftSummaryChange, setAiAutomationsRunning, ui } = context
  const { requestedDocumentId, isCurrentRequest } = prepared
  const source = editor?.detail.current
  const version = editor?.version.current
  const zh = ui.language === 'zh-CN'
  try {
      if (editor && (source?.id !== requestedDocumentId || editor.summary.current !== source.summary)) {
        onMessage(zh ? '已保留未保存的摘要。' : 'Kept your unsaved summary.', 'info')
        return
      }
      const result = await window.knowbook.runDocumentAiAutomations(requestedDocumentId)
      if (!isCurrentRequest() || result.cancelled) return
      if (!result.summaryGenerated) {
        onMessage(ui.aiAutomationResult(result))
        return
      }
      const [refreshedHome, refreshedDetail] = await Promise.all([
        window.knowbook.getHomeData(),
        window.knowbook.getDocumentDetail(requestedDocumentId)
      ])

      if (!isCurrentRequest() || refreshedDetail?.id !== requestedDocumentId) return
      if (editor && editor.detail.current?.updatedAt !== source?.updatedAt) return
      onHomeDataChange(refreshedHome)
      // Advance the persisted revision for the editor's next conditional save.
      // A response must never acknowledge, discard or replace a later draft.
      if (editor) editor.detail.current = refreshedDetail
      onSelectedDocumentChange(refreshedDetail)
      if (editor && (editor.version.current !== version || editor.summary.current !== source?.summary)) {
        onMessage((zh ? '已保留你的编辑。AI 摘要建议如下。' : 'Kept your edits. Suggested summary follows.') + '\n' + refreshedDetail.summary, 'info')
        return
      }
      onDraftSummaryChange(refreshedDetail.summary)
      onMessage(ui.aiAutomationResult(result))
    } catch (error) {
      if (!isCurrentRequest()) return
      const message = getErrorMessage(error, ui.aiAutomationFailed)
      onMessage(message, 'error')
    } finally {
      setAiAutomationsRunning(false)
    }
}

export async function completeAiAction(context: AiStateActionContext, request: AiStateActionRequest): Promise<void> {
  switch (request.kind) {
    case 'save': return completeSaveAiConfig(context, request)
    case 'clear': return completeClearAiApiKey(context, request)
    case 'related': return completeFindRelatedNotes(context, request)
    case 'ask': return completeAskAi(context, request)
    case 'automation': return completeRunAutomations(context, request)
  }
}
