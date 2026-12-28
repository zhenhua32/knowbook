import { InlineSyncedProvider } from '../features/synced-blocks/InlineSyncedContext'
import { getCanonicalInlineRuntime } from '../features/synced-blocks/inlineRuntime'
import { flushCanonicalInlinePendingChanges, canonicalInlineInputLocked } from '../features/synced-blocks/inlineBridge'
import { Suspense, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { lazyWithRetry as lazy } from '../utils/lazyWithRetry'
import { RecoveryState } from '../components/RecoveryState'
import '../document-experience.css'
import '../components/AiAnswerContent.css'
import '../components/AiRequestError.css'
import '../components/documents-aux-ai.css'
import '../components/link-suggestions.css'
import type { ClipWebPageInput, HomeData } from '@shared/contracts'
import type { UiText } from '../i18n'
import { DocumentSelectionAiPanel } from '../components/DocumentSelectionAiPanel'
import { useDocumentSelectionAiState } from '../hooks/useDocumentSelectionAiState'
import { usePluginEditor, type PluginEditorFactory } from '../hooks/usePluginEditor'
import { useDocumentsBlockEditorPresentation } from '../hooks/useDocumentsBlockEditorPresentation'
import { MarkdownNavigationContext } from '../components/MarkdownNavigationContext'
import { useDocumentsDetailPresentation } from '../hooks/useDocumentsDetailPresentation'
import type { AiDomainState, DocumentsDomainState, PluginsDomainState } from '../types/appDomains'
import { DocumentsSection } from '../sections/DocumentsSection'
import { useDocumentAttachments } from '../hooks/useDocumentAttachments'
import { useDocumentBlockActions } from '../hooks/useDocumentBlockActions'
import type { BlockContextMenuProps } from '../components/BlockContextMenu'
import { useDocumentRenameOpening } from './documentRenameOpening'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { DatabaseEmbedProvider } from '../features/database/DatabaseEmbedContext'
import { useDocumentDatabaseViewInsertion } from '../hooks/useDocumentDatabaseViewInsertion'

const BLOCK_INDENT_SIZE = 24
const DocumentLinkCheckDialog = lazy(() => import('../components/DocumentLinkCheckDialog'))
const DocumentRenameDialog = lazy(() => import('../components/DocumentRenameDialog'))
const BlockContextMenu = lazy<BlockContextMenuProps>(() => import('../components/BlockContextMenu').then(module => ({ default: module.BlockContextMenu })))
const DocumentBlockMoveDialog = lazy(() => import('../components/DocumentBlockMoveDialog'))

type DocumentsPageProps = {
  onOpenHistory?: () => void
  ai: AiDomainState
  aiConfig: HomeData['aiConfig']
  documentTree: HomeData['documentTree']
  documents: DocumentsDomainState
  isZh: boolean
  onClipWebPage: (input: ClipWebPageInput) => Promise<boolean>
  onCreateDocument: (parentId: string | null) => Promise<unknown> | void
  onDeleteSelectedDocument: () => Promise<unknown> | void
  onMoveSelectedDocument: () => Promise<unknown> | void
  plugins: PluginsDomainState
  pluginMenuContent?: ReactNode
  renderPluginActions?: (createEditor: PluginEditorFactory) => ReactNode
  ui: UiText
}

export function DocumentsPage({
  onOpenHistory,
  ai,
  aiConfig,
  documentTree,
  documents,
  isZh,
  onClipWebPage,
  onCreateDocument,
  onDeleteSelectedDocument,
  onMoveSelectedDocument,
  plugins,
  pluginMenuContent,
  renderPluginActions,
  ui
}: DocumentsPageProps) {
  const createEditor = usePluginEditor(documents)
  const runtime = getCanonicalInlineRuntime(), currentHost = documents.getSyncedHostEditorState()
  const openHostSource = () => { void runtime.openHostSource(document.activeElement instanceof HTMLElement ? document.activeElement : null) }
  const openCreateSyncedBlock = (ids: string[]) => {
    const target = documents.getBlockActionTarget(ids)
    if (!target) { documents.notifyBlockAction(isZh ? '请选择当前完整内容块。' : 'Select complete blocks in the current body.'); return }
    runtime.commands.openCreate(target.blockIds, () => documents.isBlockActionTargetCurrent(target),
      document.activeElement instanceof HTMLElement ? document.activeElement : null)
  }
  const openInsertSyncedBlock = (anchorId: string | null) => {
    const original = documents.getRenameTarget()
    if (!original) return
    runtime.commands.openInsert(anchorId, () => { const current = documents.getRenameTarget()
      return current?.documentId === original.documentId && current.session === original.session },
    document.activeElement instanceof HTMLElement ? document.activeElement : null)
  }
  const [webClipBusy, setWebClipBusy] = useState(false)
  const webClipInFlight = useRef(false)
  const [webClipUrlDraft, setWebClipUrlDraft] = useState('')
  const [linkCheckDocumentId, setLinkCheckDocumentId] = useState<string | null>(null)
  const attachments = useDocumentAttachments(documents, isZh)
  const rename = useDocumentRenameOpening(documents.getRenameTarget)
  const databaseViews = useDocumentDatabaseViewInsertion(documents, ui, isZh)


  const selectionAi = useDocumentSelectionAiState({
    aiEnabled: aiConfig.enabled,
    documentsAuxPanelOpen: documents.documentsAuxPanelOpen,
    draftBlocks: documents.draftBlocks,
    draftSummary: documents.draftSummary,
    draftTitle: documents.draftTitle,
    getMultiBlockOperationRange: documents.getMultiBlockOperationRange,
    handleBlockPaste: documents.handleBlockPaste,
    hasApiKey: aiConfig.hasApiKey,
    onOpenAuxPanel: documents.toggleDocumentsAuxPanel,
    selectedBlockRange: documents.selectedBlockRange,
    selectedDocument: !documents.detailLoading && !documents.isReadingMode && documents.selectedDocument?.id === documents.selectedDocumentId
      ? documents.selectedDocument : null,
    ui
  })

  const blockActions = useDocumentBlockActions({ documents, documentTree, isZh, ui, onOpenAiEdit: selectionAi.openSelectionAiEditor,
    onInsertDatabaseView: id => databaseViews.insert(id), onCreateSyncedBlock: openCreateSyncedBlock, onInsertSyncedBlock: openInsertSyncedBlock })

  const handleClipWebPage = async () => {
    if (!documents.selectedDocument || documents.detailLoading
      || documents.selectedDocument.id !== documents.selectedDocumentId || !webClipUrlDraft.trim() || webClipInFlight.current) {
      return
    }

    const requestedUrl = webClipUrlDraft
    webClipInFlight.current = true
    setWebClipBusy(true)
    try {
      const completed = await onClipWebPage({
        url: requestedUrl,
        parentId: documents.selectedDocument.id
      })
      if (completed) setWebClipUrlDraft(current => current === requestedUrl ? '' : current)
    } catch {
      // The workspace action reports failures; keep the URL available for retry.
    } finally {
      webClipInFlight.current = false
      setWebClipBusy(false)
    }
  }

  const {
    blockEditorRowSharedProps,
    floatingSlashCommandPanelProps,
    linkSuggestionPanelProps,
    outlinePanelProps,
    selectionToolbarProps,
    visibleEditorRows
  } = useDocumentsBlockEditorPresentation({
    onInsertDatabaseView: () => databaseViews.insert(undefined, true),
    isBlockMoveBusy: documents.isBlockMoveBusy,
    selectedMoveDisabledReason: blockActions.selectedMoveDisabledReason,
    onOpenBlockActions: blockActions.openBlockActions,
    getSelectedBlockActionIds: blockActions.selectedBlockActionIds,
    onCopySelectedBlockLinks: blockActions.copySelectedBlockLinks,
    onOpenSelectedBlocksMove: blockActions.openSelectedBlocksMove,
    blockHasChildren: documents.blockHasChildren,
    focusedHeadingId: documents.focusedHeadingId,
    collapseAllSections: documents.collapseAllSections,
    expandAllSections: documents.expandAllSections,
    focusSection: documents.focusSection,
    exitSectionFocus: documents.exitSectionFocus,
    activeBlockIndex: documents.activeBlockIndex,
    activeLinkContext: documents.activeLinkContext,
    activeSlashCommand: documents.activeSlashCommand,
    activeSlashContext: documents.activeSlashContext,
    adjustBlockDepth: documents.adjustBlockDepth,
    adjustSelectedBlocksDepth: documents.adjustSelectedBlocksDepth,
    applySlashCommand: documents.applySlashCommand,
    beginBlockDrag: documents.beginBlockDrag,
    blockSearchQuery: documents.blockSearchQuery,
    blockSuggestions: documents.blockSuggestions,
    blockTextareaRefs: documents.blockTextareaRefs,
    BLOCK_INDENT_SIZE,
    canMoveSelectedRange: documents.canMoveSelectedRange,
    canMoveSelectionDown: documents.canMoveSelectionDown,
    canMoveSelectionUp: documents.canMoveSelectionUp,
    captureBlockCursor: documents.captureBlockCursor,
    checkpointDraft: documents.checkpointDraft,
    collapsedBlockIds: documents.collapsedBlockIds,
    clearBlockSelection: documents.clearBlockSelection,
    continueBlockAt: documents.continueBlockAt,
    convertSelectedBlocks: blockActions.convertSelectedBlocks,
    copySelectedBlocks: documents.copySelectedBlocks,
    copySelectedBlocksAsPlainText: documents.copySelectedBlocksAsPlainText,
    cutSelectedBlocks: documents.cutSelectedBlocks,
    onOpenSelectionAiEditor: selectionAi.openSelectionAiEditor,
    deleteSelectedBlocks: documents.deleteSelectedBlocks,
    dismissSlashCommand: documents.dismissSlashCommand,
    draftBlocks: documents.draftBlocks,
    dragOverBlockDepth: documents.dragOverBlockDepth,
    dragOverBlockIndex: documents.dragOverBlockIndex,
    draggingBlockIndex: documents.draggingBlockIndex,
    downgradeBlockAt: documents.downgradeBlockAt,
    dropBlockAt: documents.dropBlockAt,
    duplicateDraftBlock: documents.duplicateDraftBlock,
    duplicateSelectedBlocks: blockActions.duplicateSelectedBlocks,
    endBlockDrag: documents.endBlockDrag,
    endBlockRangeSelection: documents.endBlockRangeSelection,
    filteredSlashCommands: documents.filteredSlashCommands,
    slashCommandsUnavailable: documents.slashCommandsLoading || documents.slashCommandsError !== null,
    slashCommandsLoading: documents.slashCommandsLoading,
    slashCommandsError: documents.slashCommandsError,
    retrySlashCommands: documents.retrySlashCommands,
    getDraggedBlockDepthPreview: documents.getDraggedBlockDepthPreview,
    getBlockSelectionFocusIndex: documents.getBlockSelectionFocusIndex,
    getMultiBlockOperationRange: documents.getMultiBlockOperationRange,
    getDraftBlocks: documents.getDraftBlocks,
    getVisibleBlockEntries: documents.getVisibleBlockEntries,
    highlightedBlockId: documents.highlightedBlockId,
    getVisibleBlockCountInRange: documents.getVisibleBlockCountInRange,
    handleBlockContentChange: documents.handleBlockContentChange,
    handleBlockMouseEnter: documents.handleBlockMouseEnter,
    handleBlockPaste: documents.handleBlockPaste,
    insertDraftBlockAt: documents.insertDraftBlockAt,
    insertChildDraftBlock: (index, content, type) => {
      const id = documents.getDraftBlocks()[index]?.id
      if (id) documents.revealBlockAncestors(id)
      if (id && documents.collapsedBlockIds.has(id)) documents.toggleBlockCollapse(id)
      documents.insertChildDraftBlock(index, content, type)
    },
    insertBlockSuggestion: documents.insertBlockSuggestion,
    insertLinkSuggestion: documents.insertLinkSuggestion,
    isBlockRangeSelecting: documents.isBlockRangeSelecting,
    isBlockSelected: documents.isBlockSelected,
    isSelectionCoherent: documents.isSelectionCoherent,
    isZh,
    linkSuggestions: documents.linkSuggestions,
    linkSuggestionContextKey: documents.linkSuggestionContextKey,
    linkSuggestionsLoading: documents.linkSuggestionsLoading,
    linkSuggestionsError: documents.linkSuggestionsError,
    retryLinkSuggestions: documents.retryLinkSuggestions,
    mergeWithPreviousBlock: documents.mergeWithPreviousBlock,
    mergeWithNextBlock: documents.mergeWithNextBlock,
    moveDraftBlockBySibling: documents.moveDraftBlockBySibling,
    moveSelectedBlocks: documents.moveSelectedBlocks,
    navigateInlineReferenceAtCursor: documents.navigateInlineReferenceAtCursor,
    notifyBlockMouseDown: documents.notifyBlockMouseDown,
    onSelectOutlineBlock: documents.navigateToBlock,
    removeSelectedBlockRange: documents.removeSelectedBlockRange,
    selectAllBlocks: documents.selectAllBlocks,
    selectBlockRange: documents.selectBlockRange,
    selectedBlockActionCount: documents.selectedBlockActionCount,
    selectedBlockCount: documents.selectedBlockCount,
    selectedBlockConversionType: documents.selectedBlockConversionType,
    selectedBlockHasHiddenCollapsedContent: documents.selectedBlockHasHiddenCollapsedContent,
    selectedBlockInteractionIssue: documents.selectedBlockInteractionIssue,
    selectedBlockRange: documents.selectedBlockRange,
    selectedDocument: documents.selectedDocument,
    selectedVisibleBlockCount: documents.selectedVisibleBlockCount,
    selectedVisibleSiblingSlice: documents.selectedVisibleSiblingSlice,
    setDragOverBlockDepth: documents.setDragOverBlockDepth,
    setDragOverBlockIndex: documents.setDragOverBlockIndex,
    setSelectedBlockConversionType: documents.setSelectedBlockConversionType,
    setSelectedSlashCommandIndex: documents.setSelectedSlashCommandIndex,
    slashPanelPos: documents.slashPanelPos,
    splitDraftBlock: documents.splitDraftBlock,
    toggleBlockCollapse: documents.toggleBlockCollapse,
    ui,
    updateBlockHighlight: documents.updateBlockHighlight,
    updateDraftBlock: documents.updateDraftBlock
  })

  const {
    auxPanelProps,
    previewHeaderProps,
    relationGroups,
    statsBarProps,
    summaryCardProps
  } = useDocumentsDetailPresentation({
    aiAnswer: ai.aiAnswer,
    aiSources: ai.aiSources,
    aiAnsweredPrompt: ai.aiAnsweredPrompt,
    aiAnswerError: ai.aiAnswerError,
    aiFailedPrompt: ai.aiFailedPrompt,
    aiAsking: ai.aiAsking,
    aiAutomationsRunning: ai.aiAutomationsRunning,
    aiContextError: ai.aiContextError,
    aiContextResults: ai.aiContextResults,
    aiContextSearching: ai.aiContextSearching,
    aiContextHasSearched: ai.aiContextHasSearched,
    aiEnabled: aiConfig.enabled,
    aiPromptDraft: ai.aiPromptDraft,
    canRedo: documents.canRedo,
    canUndo: documents.canUndo,
    detailLoading: documents.detailLoading,
    documentTree,
    documentsAuxPanelOpen: documents.documentsAuxPanelOpen,
    documentsWideMode: documents.documentsWideMode,
    draftBlocks: documents.draftBlocks,
    draftSummary: documents.draftSummary,
    draftTitle: documents.draftTitle,
    hasApiKey: aiConfig.hasApiKey,
    isZh,
    isSaving: documents.isSaving,
    saveStatus: documents.saveStatus,
    mdCopyFlash: documents.mdCopyFlash,
    moveTargetId: documents.moveTargetId,
    onClipWebPage: () => {
      void handleClipWebPage()
    },
    onAddChild: () => {
      if (documents.selectedDocument) {
        void onCreateDocument(documents.selectedDocument.id)
      }
    },
    onAiPromptChange: ai.setAiPromptDraft,
    onCancelAiQuestion: ai.cancelAiQuestion,
    onAskAi: () => {
      void ai.askAiOnSelectedDocument()
    },
    onRetryAi: () => { void ai.retryFailedAiRequest() },
    onOpenAiSettings: ai.sectionProps.onOpenAiSettings,
    onCopyMarkdown: () => {
      void documents.copyDocumentAsMarkdown()
    },
    onDelete: () => {
      void onDeleteSelectedDocument()
    },
    onFindRelatedNotes: () => {
      void ai.findRelatedNotesForPrompt()
    },
    onMove: () => {
      void onMoveSelectedDocument()
    },
    onMoveTargetChange: documents.setMoveTargetId,
    onOpenDocument: documents.openDocumentInDocumentsPage,
    onRedo: documents.redoEdit,
    onRunEnabledAutomations: () => {
      void ai.runEnabledAiAutomationsOnSelectedDocument()
    },
    onRunPluginAction: (action) => {
      void plugins.runPluginDocumentAction(action)
    },
    onSave: () => {
      void documents.saveDocument()
    },
    onSaveMarkdown: () => {
      void documents.saveDocumentAsMarkdown()
    },
    onSummaryChange: documents.setDraftSummary,
    onToggleAuxPanel: documents.toggleDocumentsAuxPanel,
    onToggleWideMode: documents.toggleDocumentsWideMode,
    onTogglePin: () => {
      if (documents.selectedDocument) {
        documents.togglePinDocument(documents.selectedDocument.id)
      }
    },
    onTitleChange: documents.setDraftTitle,
    onUndo: documents.undoEdit,
    pinnedDocumentIds: documents.pinnedDocumentIds,
    pluginActionBusyKey: plugins.pluginActionBusyKey,
    pluginDocumentActions: plugins.pluginDocumentActions,
    selectedDocument: documents.selectedDocument,
    selectedDocumentId: documents.selectedDocumentId,
    ui,
    webClipBusy,
    webClipUrlDraft,
    onWebClipUrlChange: setWebClipUrlDraft
  })

  const selectionAiContent = documents.selectedBlockRange && selectionAi.selectedBlocksAvailable
    ? (
        <DocumentSelectionAiPanel
          aiEnabled={aiConfig.enabled}
          canApplyPreview={selectionAi.canApplyPreview}
          canGeneratePreview={selectionAi.canGeneratePreview}
          customInstruction={selectionAi.customInstruction}
          hasApiKey={aiConfig.hasApiKey}
          isPreviewStale={selectionAi.isPreviewStale}
          mode={selectionAi.mode}
          onApplyPreview={() => {
            selectionAi.applyPreview()
          }}
          onCancelPreview={selectionAi.cancelPreview}
          onClearPreview={selectionAi.clearPreview}
          onCustomInstructionChange={selectionAi.setCustomInstruction}
          onGeneratePreview={() => {
            void selectionAi.generatePreview()
          }}
          onModeChange={selectionAi.setMode}
          previewBusy={selectionAi.previewBusy}
          previewError={selectionAi.previewError}
          previewText={selectionAi.previewText}
          replacesBlockIds={selectionAi.replacesBlockIds}
          hasSyncedBlock={selectionAi.hasSyncedBlock}
          selectedBlockActionCount={selectionAi.selectedBlockActionCount}
          selectedBlockCount={selectionAi.selectedBlockCount}
          ui={ui}
        />
      )
    : null

  const expectedInlineInstances = visibleEditorRows.flatMap(row => row.block.type === 'synced-block' && row.block.id ? [row.block.id] : [])
  const expectedInlineKey = JSON.stringify(expectedInlineInstances)
  useLayoutEffect(() => {
    if (!currentHost) return
    return runtime.registerHostSurface(currentHost.hostSession, Object.freeze({}), expectedInlineInstances)
  }, [runtime, currentHost?.hostSession, expectedInlineKey])
  return (
    <InlineSyncedProvider value={currentHost ? { documentId: currentHost.host.documentId, hostSession: currentHost.hostSession,
      getCurrent: documents.getSyncedHostEditorState, runtime, ui, isZh,
      onOpenDocument: documents.openDocumentInDocumentsPage, onOpenBlock: documents.openDocumentBlockInDocumentsPage,
      onOpenAnchor: documents.openDocumentAnchorInDocumentsPage } : null}>
    <DatabaseEmbedProvider value={databaseViews.context}>
    {renderPluginActions?.(createEditor)}
    <div {...attachments.surfaceProps}>
      <MarkdownNavigationContext.Provider value={documents.navigateMarkdownLink}>
      {documents.documentLoadError ? <RecoveryState
        title={documents.documentLoadError.missing ? (isZh ? '文档不存在' : 'Document not found') : (isZh ? '无法加载文档' : 'Unable to load document')}
        description={isZh ? '可以重试，或从左侧选择其他文档。' : 'Retry or select another document from the sidebar.'}
        error={documents.documentLoadError.message} onRetry={documents.retryDocumentLoad} busy={documents.detailLoading} /> : <DocumentsSection
        isBlockMoveBusy={documents.isBlockMoveBusy}
        isReadingMode={documents.isReadingMode}
        navigationRequest={documents.blockNavigationRequest}
        onRevealBlock={documents.revealBlockAncestors}
        highlightedBlockId={documents.highlightedBlockId}
        onToggleReadingMode={() => {
          if (canonicalInlineInputLocked()) return
          const opening = currentHost?.hostSession
          void flushCanonicalInlinePendingChanges().then(ready => {
            if (!ready || documents.getSyncedHostEditorState()?.hostSession !== opening) return
            documents.clearBlockSelection(); documents.dismissSlashCommand(); documents.setPendingFocusBlockIndex(null)
            documents.setIsReadingMode(!documents.isReadingMode)
          })
        }}
        onOpenBlockSearch={documents.openBlockSearch}
        addBlockLabel={ui.addBlock}
        auxPanelWidth={documents.documentsAuxPanelWidth}
        blockEditorRowSharedProps={blockEditorRowSharedProps}
        blockSearchPanelProps={{
          isZh,
          isOpen: documents.isBlockSearchOpen,
          items: documents.blockSearchItems,
          noMatchText: ui.noBlocksMatchSearch,
          onClose: documents.closeBlockSearch,
          onQueryChange: documents.setBlockSearchQuery,
          onSelect: documents.navigateToBlock,
          placeholder: ui.searchBlocksPlaceholder,
          query: documents.blockSearchQuery
        }}
        blocksPanelLabel={ui.blocksPanelLabel}
        documentStatsBarProps={statsBarProps}
        documentsAuxPanelProps={auxPanelProps}
        emptyDocumentStateText={ui.emptyDocumentState}
        floatingSlashCommandPanelProps={floatingSlashCommandPanelProps}
        isWideMode={documents.documentsWideMode}
        linkSuggestionPanelProps={linkSuggestionPanelProps}
        onAddBlock={() => {
          const section = documents.focusedSection
          if (section) documents.insertDraftBlockAt(section.end)
          else documents.addDraftBlock()
        }}
        onInsertDatabaseView={() => databaseViews.insert()}
        onAuxPanelWidthChange={documents.setDocumentsAuxPanelWidth}
        onEditorKeyDown={() => {}}
        outlinePanelProps={outlinePanelProps}
        richEditorProps={{ blocks: documents.draftBlocks, onChange: documents.setDraftBlocks, checkpoint: documents.checkpointDraft,
          collapsedBlockIds: documents.collapsedBlockIds, onToggleCollapse: documents.toggleBlockCollapse,
          onAddContainerChild: (id, type) => {
            const index = documents.getDraftBlocks().findIndex(block => block.id === id)
            if (index < 0) return
            documents.revealBlockAncestors(id)
            if (documents.collapsedBlockIds.has(id)) documents.toggleBlockCollapse(id)
            return documents.insertChildDraftBlock(index, undefined, type)
          },
          onUndo: documents.undoEdit, onRedo: documents.redoEdit, onOpenBlockActions: blockActions.openBlockActions,
          onEditSource: openHostSource }}
        previewHeaderProps={{ ...previewHeaderProps, pluginMenuContent, onOpenHistory, onRename: rename.open, onOpenAttachments: attachments.openAttachments, onCheckLinks: () => setLinkCheckDocumentId(documents.selectedDocumentId),
          onEditMarkdownSource: openHostSource, onInsertSyncedBlock: () => openInsertSyncedBlock(null) }}
        relationGroups={relationGroups}
        selectedDocument={documents.selectedDocument}
        selectionAiContent={selectionAiContent}
        selectionToolbarProps={selectionToolbarProps ? { ...selectionToolbarProps, onWrapInColumns: blockActions.wrapSelectedInColumns,
          wrapInColumnsLabel: isZh ? '放入两列分栏' : 'Wrap in two columns',
          onCreateSyncedBlock: () => openCreateSyncedBlock(blockActions.selectedBlockActionIds()), createSyncedBlockLabel: isZh ? '创建同步块…' : 'Create synced block…' } : null}
        summaryCardProps={summaryCardProps}
        visibleEditorRows={visibleEditorRows}
      />}
      </MarkdownNavigationContext.Provider>

      {rename.opening && <ErrorBoundary onNavigate={rename.opening.invalidate} navigateLabel={isZh ? '关闭' : 'Close'}>
        <Suspense fallback={null}><DocumentRenameDialog key={rename.opening.key}
          opening={rename.opening} isZh={isZh} onRename={name => documents.renameTitle(rename.opening!.target, name)} /></Suspense>
      </ErrorBoundary>}

      {linkCheckDocumentId && linkCheckDocumentId === documents.selectedDocumentId && <Suspense fallback={null}>
        <DocumentLinkCheckDialog documentId={linkCheckDocumentId} isZh={isZh} onFlush={documents.flushPendingChanges}
          onClose={() => setLinkCheckDocumentId(null)} onLocate={(blockId) => {
            const index = documents.draftBlocks.findIndex((block) => block.id === blockId)
            if (index >= 0) documents.navigateToBlock(index)
          }} />
      </Suspense>}

      {blockActions.contextMenuProps && <Suspense fallback={null}>
        <BlockContextMenu {...blockActions.contextMenuProps} />
      </Suspense>}
      {blockActions.moveDialogProps && <ErrorBoundary onNavigate={blockActions.moveDialogProps.onClose} navigateLabel={isZh ? '关闭' : 'Close'}>
        <Suspense fallback={null}><DocumentBlockMoveDialog {...blockActions.moveDialogProps} /></Suspense>
      </ErrorBoundary>}
      {attachments.dialog}
      {databaseViews.picker}
    </div>
    </DatabaseEmbedProvider>
    </InlineSyncedProvider>
  )
}
