import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DocumentBlockAiEditMode, DocumentBlockDraft, PreviewDocumentBlockAiEditInput } from '@shared/contracts'
import type { UiText } from '../i18n'
import { getErrorMessage } from '../utils/errorMessage'
import { canAiEditBlockText } from '@shared/blockAiEligibility'
import { isListBlockType } from '@shared/blockTypes'
import { parsePastedMarkdown } from '../utils/markdownInput'

type BlockRange = {
  start: number
  end: number
}

type UseDocumentSelectionAiStateParams = {
  aiEnabled: boolean
  documentsAuxPanelOpen: boolean
  draftBlocks: DocumentBlockDraft[]
  draftSummary: string
  draftTitle: string
  getMultiBlockOperationRange: (range: BlockRange) => BlockRange
  handleBlockPaste: (index: number, pastedText: string, selectionStart: number, selectionEnd: number,
    clipboardHtml?: string, singleReplacement?: DocumentBlockDraft) => boolean
  hasApiKey: boolean
  onOpenAuxPanel: () => void
  selectedBlockRange: BlockRange | null
  selectedDocument: { id: string; title: string; path: string } | null
  ui: UiText
}

function cloneDraftBlock(block: DocumentBlockDraft): DocumentBlockDraft {
  return {
    id: block.id,
    type: block.type,
    content: block.content,
    checked: Boolean(block.checked),
    depth: block.depth,
    parentBlockId: block.parentBlockId ?? null,
    tags: block.tags ? [...block.tags] : undefined,
    language: block.language,
    listStart: block.listStart,
    markdownFormat: block.markdownFormat ? { ...block.markdownFormat } : undefined,
    highlight: block.highlight
  }
}

export function useDocumentSelectionAiState({
  aiEnabled,
  documentsAuxPanelOpen,
  draftBlocks,
  draftSummary,
  draftTitle,
  getMultiBlockOperationRange,
  handleBlockPaste,
  hasApiKey,
  onOpenAuxPanel,
  selectedBlockRange,
  selectedDocument,
  ui
}: UseDocumentSelectionAiStateParams) {
  const [mode, setModeState] = useState<DocumentBlockAiEditMode>('summarize')
  const [customInstruction, setCustomInstructionState] = useState('')
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [previewText, setPreviewText] = useState('')
  const [previewSourceSignature, setPreviewSourceSignature] = useState<string | null>(null)
  const activeRequest = useRef<string | null>(null)

  const cancelPreview = useCallback(() => {
    const requestId = activeRequest.current
    if (!requestId) return
    // Invalidate first. A reply may already be on its way, or a retry may start before Main acknowledges.
    activeRequest.current = null
    setPreviewBusy(false)
    void window.knowbook.cancelAiRequest(requestId).catch(error => console.warn('Failed to cancel AI preview.', error))
  }, [])

  const clearPreview = useCallback(() => {
    setPreviewText('')
    setPreviewError('')
    setPreviewSourceSignature(null)
  }, [])

  const selectedBlockCount = selectedBlockRange ? selectedBlockRange.end - selectedBlockRange.start + 1 : 0
  const operationRange = useMemo(() => {
    return selectedBlockRange ? getMultiBlockOperationRange(selectedBlockRange) : null
  }, [getMultiBlockOperationRange, selectedBlockRange])

  const selectedBlocks = useMemo(() => {
    if (!operationRange) {
      return [] as DocumentBlockDraft[]
    }

    return draftBlocks.slice(operationRange.start, operationRange.end + 1).map(cloneDraftBlock)
  }, [draftBlocks, operationRange])

  const previewInput = useMemo<PreviewDocumentBlockAiEditInput | null>(() => {
    if (!selectedDocument || !operationRange || !canAiEditBlockText(draftBlocks, operationRange)) {
      return null
    }

    return {
      documentId: selectedDocument.id,
      documentTitle: draftTitle.trim() || selectedDocument.title || 'Untitled',
      documentPath: selectedDocument.path,
      documentSummary: draftSummary.trim(),
      selectedBlocks,
      mode,
      instruction: mode === 'custom' ? customInstruction.trim() : undefined
    }
  }, [customInstruction, draftBlocks, draftSummary, draftTitle, mode, operationRange, selectedBlocks, selectedDocument])

  const previewSignature = useMemo(() => {
    return previewInput ? JSON.stringify(previewInput) : null
  }, [previewInput])

  const isPreviewStale = Boolean(previewSourceSignature && previewSourceSignature !== previewSignature)
  const previewBlocks = useMemo(() => previewText ? parsePastedMarkdown(previewText) : [], [previewText])
  const singleReplacement = selectedBlocks.length === 1 && previewBlocks.length === 1
  const canGeneratePreview = Boolean(previewInput && aiEnabled && hasApiKey && !previewBusy && (mode !== 'custom' || customInstruction.trim()))
  const hasSyncedBlock = selectedBlocks.some(block => block.type === 'synced-block')
  const canApplyPreview = Boolean(previewInput && previewBlocks.length && operationRange && !previewBusy && !isPreviewStale && !hasSyncedBlock)

  useLayoutEffect(() => {
    clearPreview()
    return cancelPreview
  }, [cancelPreview, clearPreview, selectedDocument?.id])

  const panelVisible = documentsAuxPanelOpen && selectedBlocks.length > 0
  useLayoutEffect(() => {
    if (!panelVisible) cancelPreview()
  }, [cancelPreview, panelVisible])

  const openSelectionAiEditor = useCallback(() => {
    if (operationRange && !canAiEditBlockText(draftBlocks, operationRange)) return
    if (!documentsAuxPanelOpen) {
      onOpenAuxPanel()
    }
  }, [documentsAuxPanelOpen, draftBlocks, onOpenAuxPanel, operationRange])

  const setMode = useCallback((nextMode: DocumentBlockAiEditMode) => {
    if (mode === nextMode) return
    cancelPreview()
    setModeState(nextMode)
    clearPreview()
  }, [cancelPreview, clearPreview, mode])

  const setCustomInstruction = useCallback((value: string) => {
    cancelPreview()
    setCustomInstructionState(value)
    clearPreview()
  }, [cancelPreview, clearPreview])

  const generatePreview = useCallback(async () => {
    if (activeRequest.current || !canGeneratePreview || !previewInput) {
      return
    }

    const requestId = crypto.randomUUID()
    activeRequest.current = requestId
    setPreviewBusy(true)
    setPreviewError('')

    try {
      const result = await window.knowbook.previewDocumentBlockAiEdit(previewInput, requestId)
      if (activeRequest.current !== requestId) return
      setPreviewText(result.replacementText)
      setPreviewSourceSignature(previewSignature)
    } catch (error) {
      if (activeRequest.current !== requestId) return
      setPreviewText('')
      setPreviewSourceSignature(null)
      setPreviewError(getErrorMessage(error, ui.aiRequestFailed))
    } finally {
      if (activeRequest.current === requestId) {
        activeRequest.current = null
        setPreviewBusy(false)
      }
    }
  }, [canGeneratePreview, previewInput, previewSignature, ui.aiRequestFailed])

  const applyPreview = useCallback(() => {
    if (activeRequest.current || !canApplyPreview || !operationRange) {
      return false
    }

    let replacement: DocumentBlockDraft | undefined
    if (singleReplacement) {
      const original = selectedBlocks[0]
      const next = previewBlocks[0]
      const plainRewrite = mode === 'rewrite' && next.type === 'paragraph'
        && (isListBlockType(original.type) || original.type.startsWith('heading-') || original.type === 'quote')
      replacement = plainRewrite || next.type === original.type
        ? { ...original, content: next.content } : next
    }
    const applied = handleBlockPaste(operationRange.start, previewText, 0, 0, undefined, replacement)
    if (applied) {
      clearPreview()
    }

    return applied
  }, [canApplyPreview, clearPreview, handleBlockPaste, mode, operationRange, previewBlocks, previewText, selectedBlocks, singleReplacement])

  return {
    applyPreview,
    cancelPreview,
    canApplyPreview,
    canGeneratePreview,
    clearPreview,
    customInstruction,
    generatePreview,
    isPreviewStale,
    mode,
    openSelectionAiEditor,
    previewBusy,
    previewError,
    hasSyncedBlock,
    replacesBlockIds: previewBlocks.length > 0 && !singleReplacement && !hasSyncedBlock,
    previewText,
    selectedBlockActionCount: selectedBlocks.length,
    selectedBlockCount,
    selectedBlocksAvailable: selectedBlocks.length > 0,
    setCustomInstruction,
    setMode
  }
}
