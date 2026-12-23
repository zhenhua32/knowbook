import type { DocumentBlockAiEditMode } from '@shared/contracts'
import type { UiText } from '../i18n'

type DocumentSelectionAiPanelProps = {
  aiEnabled: boolean
  canApplyPreview: boolean
  canGeneratePreview: boolean
  customInstruction: string
  hasApiKey: boolean
  hasSyncedBlock?: boolean
  isPreviewStale: boolean
  mode: DocumentBlockAiEditMode
  onApplyPreview: () => void
  onCancelPreview: () => void
  onClearPreview: () => void
  onCustomInstructionChange: (value: string) => void
  onGeneratePreview: () => void
  onModeChange: (mode: DocumentBlockAiEditMode) => void
  previewBusy: boolean
  previewError: string
  previewText: string
  replacesBlockIds?: boolean
  selectedBlockActionCount: number
  selectedBlockCount: number
  ui: UiText
}

const MODE_ORDER: DocumentBlockAiEditMode[] = ['summarize', 'rewrite', 'table', 'custom']

export function DocumentSelectionAiPanel({
  aiEnabled,
  canApplyPreview,
  canGeneratePreview,
  customInstruction,
  hasApiKey,
  hasSyncedBlock,
  isPreviewStale,
  mode,
  onApplyPreview,
  onCancelPreview,
  onClearPreview,
  onCustomInstructionChange,
  onGeneratePreview,
  onModeChange,
  previewBusy,
  previewError,
  previewText,
  replacesBlockIds,
  selectedBlockActionCount,
  selectedBlockCount,
  ui
}: DocumentSelectionAiPanelProps) {
  const modeLabels: Record<DocumentBlockAiEditMode, string> = {
    summarize: ui.aiSelectionModeSummarize,
    rewrite: ui.aiSelectionModeRewrite,
    table: ui.aiSelectionModeTable,
    custom: ui.aiSelectionModeCustom
  }

  const statusText = !aiEnabled
    ? ui.aiSelectionDisabledHint
    : !hasApiKey
      ? ui.aiSelectionMissingApiKeyHint
      : hasSyncedBlock
        ? ui.language === 'zh-CN'
          ? '选区含同步块。可以预览并复制结果，不能直接替换同步内容。'
          : 'This selection contains synced blocks. You can preview and copy the result, but cannot replace shared content directly.'
      : isPreviewStale
        ? ui.aiSelectionPreviewStale
        : ui.aiSelectionHint(selectedBlockActionCount)

  return (
    <div className="preview-section">
      <p className="panel-label">{ui.aiSelectionLabel}</p>
      <div className="ai-panel ai-selection-panel" role="group" aria-label={ui.aiSelectionLabel}>
        <div className="ai-selection-summary">
          <strong>{ui.aiSelectionSummary(selectedBlockCount, selectedBlockActionCount)}</strong>
        </div>

        <div className="toolbar-inline ai-actions ai-selection-mode-grid">
          {MODE_ORDER.map((candidateMode) => (
            <button
              className={candidateMode === mode ? 'primary-button' : 'secondary-button'}
              key={candidateMode}
              onClick={() => onModeChange(candidateMode)}
              type="button"
            >
              {modeLabels[candidateMode]}
            </button>
          ))}
        </div>

        {mode === 'custom' ? (
          <textarea
            className="editor-textarea"
            onChange={(event) => onCustomInstructionChange(event.target.value)}
            placeholder={ui.aiSelectionCustomPlaceholder}
            rows={3}
            value={customInstruction}
          />
        ) : null}

        <div className="toolbar-inline ai-actions">
          <button className="secondary-button" disabled={!previewBusy && !canGeneratePreview}
            onClick={previewBusy ? onCancelPreview : onGeneratePreview} type="button">
            {previewBusy ? ui.cancelAiRequest : ui.aiSelectionGeneratePreview}
          </button>
          {previewText && !previewBusy ? (
            <button className="secondary-button" onClick={onClearPreview} type="button">
              {ui.aiSelectionDiscardPreview}
            </button>
          ) : null}
        </div>

        <p className="mini-hint" role="status">{previewBusy ? ui.aiSelectionGeneratingPreview : statusText}</p>
        {previewError ? <p className="mini-hint ai-context-error">{previewError}</p> : null}

        {previewText && !previewBusy ? (
          <>
            <p className="panel-label">{ui.aiSelectionPreviewLabel}</p>
            <pre className="ai-answer ai-selection-preview">{previewText}</pre>
            {replacesBlockIds && (
              <p className="mini-hint ai-selection-identity-warning" role="status">{ui.language === 'zh-CN'
                ? '此次替换会生成新的块 ID。原有块引用可能失效，标签和高亮也可能丢失。'
                : 'This replacement creates new block IDs. Existing block references may break, and tags or highlights may be lost.'}</p>
            )}
            <div className="toolbar-inline ai-actions">
              <button className="primary-button" disabled={!canApplyPreview} onClick={onApplyPreview} type="button">
                {ui.aiSelectionApplyPreview}
              </button>
              <button className="secondary-button" onClick={onClearPreview} type="button">
                {ui.common.cancel}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  )
}
