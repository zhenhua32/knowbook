import { useCallback } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { DocumentBlockDraft } from '@shared/contracts'
import { isContainerBlockType } from '@shared/blockTypes'
import { getMarkdownShortcut, parsePastedMarkdown } from '../utils/markdownInput'
import { materializePastedDraftFragment, planDraftBlockPaste, planDraftContainerTitlePaste } from '../utils/draftTreePaste'

type BlockSelectionRange = {
  start: number
  end: number
}

type UseBlockInputActionsParams = {
  buildBlockTypePatch: (
    type: DocumentBlockDraft['type'],
    content: string,
    checked?: boolean,
    depth?: number,
    parentBlockId?: string | null
  ) => DocumentBlockDraft
  clearBlockSelection: () => void
  detectCodeLanguage: (content: string) => string | undefined | null
  draftBlocks: DocumentBlockDraft[]
  getDraftBlocks?: () => DocumentBlockDraft[]
  selectedDocumentId?: string | null
  endBlockDrag: () => void
  getMultiBlockOperationRange: (range: BlockSelectionRange) => BlockSelectionRange
  normalizeCodeLanguage: (language: string | undefined | null) => string | undefined | null
  pushToHistory: (blocks: DocumentBlockDraft[]) => void
  selectedBlockRange: BlockSelectionRange | null
  setActiveBlockIndex: Dispatch<SetStateAction<number | null>>
  setActiveCursorPosition: Dispatch<SetStateAction<number>>
  setDraftBlocks: Dispatch<SetStateAction<DocumentBlockDraft[]>>
  setPendingFocusBlockIndex: (index: number | null, cursorPosition?: number) => void
  updateDraftBlock: (index: number, patch: Partial<DocumentBlockDraft>) => void
}

export function useBlockInputActions({
  buildBlockTypePatch,
  clearBlockSelection,
  detectCodeLanguage,
  draftBlocks,
  getDraftBlocks,
  selectedDocumentId,
  endBlockDrag,
  getMultiBlockOperationRange,
  normalizeCodeLanguage,
  pushToHistory,
  selectedBlockRange,
  setActiveBlockIndex,
  setActiveCursorPosition,
  setDraftBlocks,
  setPendingFocusBlockIndex,
  updateDraftBlock
}: UseBlockInputActionsParams) {
  const handleBlockContentChange = useCallback((index: number, content: string) => {
    const currentBlock = draftBlocks[index] ?? buildBlockTypePatch('paragraph', '')
    const shortcut = getMarkdownShortcut(currentBlock, content)
    if (shortcut) {
      updateDraftBlock(index, { ...shortcut,
        language: shortcut.type === 'code' ? normalizeCodeLanguage(shortcut.language) ?? detectCodeLanguage(shortcut.content) ?? undefined : undefined
      })
      setActiveBlockIndex(index)
      setActiveCursorPosition(shortcut.content.length)
      setPendingFocusBlockIndex(index, shortcut.content.length)
      return
    }

    updateDraftBlock(index, {
      content,
      ...(currentBlock.type === 'code' && !normalizeCodeLanguage(currentBlock.language)
        ? { language: detectCodeLanguage(content) ?? undefined }
        : {})
    })
  }, [
    buildBlockTypePatch,
    detectCodeLanguage,
    draftBlocks,
    normalizeCodeLanguage,
    setActiveBlockIndex,
    setActiveCursorPosition,
    setPendingFocusBlockIndex,
    updateDraftBlock
  ])

  const handleBlockPaste = useCallback((index: number, pastedText: string, selectionStart: number, selectionEnd: number,
    clipboardHtml?: string, singleReplacement?: DocumentBlockDraft) => {
    const current = draftBlocks[index]
    if (!current) return false
    const activeRange = selectedBlockRange && index >= selectedBlockRange.start && index <= selectedBlockRange.end
      ? getMultiBlockOperationRange(selectedBlockRange) : null
    // Source editors own their newlines. Pasting code must never invoke shortcuts.
    if (!activeRange && ['code', 'math', 'table', 'frontmatter', 'html'].includes(current.type)) return false
    if (clipboardHtml?.includes('data-knowbook-synced-clipboard') && selectedDocumentId && getDraftBlocks) {
      void import('../features/synced-blocks/blockClipboard').then(({ pasteSyncedBlocks }) => pasteSyncedBlocks(
        { blocks: draftBlocks, documentId: selectedDocumentId, getDraftBlocks }, pastedText, clipboardHtml, index, activeRange,
        () => { handleBlockPaste(index, pastedText, selectionStart, selectionEnd) },
        [clearBlockSelection, endBlockDrag, setActiveBlockIndex, setActiveCursorPosition, setPendingFocusBlockIndex])).catch(console.error)
      return true
    }
    const text = pastedText.replace(/\r\n?/g, '\n')
    if (!activeRange && !text.includes('\n')) return false
    const start = activeRange?.start ?? index
    const template = draftBlocks[start]
    const before = activeRange ? '' : current.content.slice(0, selectionStart)
    const after = activeRange ? '' : current.content.slice(selectionEnd)
    if (!activeRange && isContainerBlockType(current.type)) {
      const parsed = parsePastedMarkdown(text)
      const plan = planDraftContainerTitlePaste(draftBlocks, index, parsed, before, after)
      if (!plan) return false
      pushToHistory(draftBlocks)
      clearBlockSelection()
      setDraftBlocks(previous => planDraftContainerTitlePaste(previous, index, parsed, before, after)?.blocks ?? previous)
      setActiveBlockIndex(plan.focusIndex)
      setActiveCursorPosition(plan.cursorPosition)
      setPendingFocusBlockIndex(plan.focusIndex, plan.cursorPosition)
      endBlockDrag()
      return true
    }
    if (singleReplacement && (!activeRange || activeRange.start !== activeRange.end)) return false
    let parsed = singleReplacement ? [singleReplacement] : parsePastedMarkdown(before + text + after)
    if (!parsed.length) return false
    // A plain multiline paste inside an existing block retains that block's type.
    if (!activeRange && parsed.length === 1 && parsed[0].type === 'paragraph') {
      parsed = [{ ...current, content: before + text + after }]
    }
    let nextBlocks = materializePastedDraftFragment(parsed.map((block) => ({
      ...block,
      language: block.type === 'code' ? normalizeCodeLanguage(block.language) ?? detectCodeLanguage(block.content) ?? undefined : undefined
    })), template, draftBlocks)
    if (!nextBlocks) {
      // The editor represents six nested levels. Preserve deeper Markdown
      // verbatim inside one block, so paste never discards its hierarchy.
      nextBlocks = materializePastedDraftFragment([activeRange
        ? buildBlockTypePatch('paragraph', text) : { ...current, content: before + text + after }], template, draftBlocks)
    }
    if (!nextBlocks) return false
    const range = activeRange ?? { start, end: start }
    const preserve = !activeRange || !!singleReplacement
    const plan = planDraftBlockPaste(draftBlocks, range, nextBlocks, preserve)
    if (!plan) return false
    pushToHistory(draftBlocks)
    clearBlockSelection()
    const fragment = nextBlocks
    setDraftBlocks(previous => planDraftBlockPaste(previous, range, fragment, preserve)?.blocks ?? previous)
    const cursor = Math.max(0, nextBlocks.at(-1)!.content.length - after.length)
    setActiveBlockIndex(plan.focusIndex)
    setActiveCursorPosition(cursor)
    setPendingFocusBlockIndex(plan.focusIndex, cursor)
    endBlockDrag()
    return true
  }, [buildBlockTypePatch, draftBlocks, getDraftBlocks, selectedDocumentId, selectedBlockRange, getMultiBlockOperationRange, normalizeCodeLanguage, detectCodeLanguage,
    pushToHistory, clearBlockSelection, setDraftBlocks, setActiveBlockIndex, setActiveCursorPosition,
    setPendingFocusBlockIndex, endBlockDrag])

  return { handleBlockContentChange, handleBlockPaste }
}
