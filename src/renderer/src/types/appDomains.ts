import type { useAiDomain } from '../hooks/useAiDomain'
import type { useDatabaseDomainState } from '../hooks/useDatabaseDomainState'
import type { useDocumentsDomainState } from '../hooks/useDocumentsDomainState'
import type { usePluginsDomain } from '../hooks/usePluginsDomain'
import type { useWorkspaceDocumentManagement } from '../hooks/useWorkspaceDocumentManagement'

type DatabaseCellCacheRefs = 'databaseTextDraftCache' | 'databaseMultiSelectCellCache'
export type DatabaseDomainState = Omit<ReturnType<typeof useDatabaseDomainState>, DatabaseCellCacheRefs>
  & Partial<Pick<ReturnType<typeof useDatabaseDomainState>, DatabaseCellCacheRefs>>
export type DocumentsDomainState = ReturnType<typeof useDocumentsDomainState>
export type AiDomainState = ReturnType<typeof useAiDomain>
export type PluginsDomainState = ReturnType<typeof usePluginsDomain>

type WorkspaceDocumentManagementState = ReturnType<typeof useWorkspaceDocumentManagement>

export type DocumentsSidebarState = Pick<DocumentsDomainState,
  'detailLoading'
  | 'isSaving'
  | 'navCanGoBack'
  | 'navCanGoForward'
  | 'navBack'
  | 'navForward'
  | 'openDocumentInDocumentsPage'
  | 'openGlobalSearch'
  | 'pinnedDocumentIds'
  | 'saveDocument'
  | 'selectedDocument'
  | 'selectedDocumentId'
  | 'togglePinDocument'
>

export type DocumentsKeyboardState = Pick<DocumentsDomainState,
  'closeBlockSearch'
  | 'closeGlobalSearch'
  | 'isBlockSearchOpen'
  | 'isEditing'
  | 'isReadingMode'
  | 'isGlobalSearchOpen'
  | 'globalSearchQuery'
  | 'navBack'
  | 'navForward'
  | 'openBlockSearch'
  | 'openGlobalSearch'
  | 'redoEdit'
  | 'saveDocument'
  | 'detailLoading'
  | 'documentLoadError'
  | 'selectedDocument'
  | 'selectedDocumentId'
  | 'selectedBlockRange'
  | 'undoEdit'
>

export type DocumentsWorkspaceState = Pick<DocumentsDomainState,
  'cancelPendingAutoSave'
  | 'getDraftMarkdownSource'
  | 'clearEditorSession'
  | 'flushPendingChanges'
  | 'moveTargetId'
  | 'selectedDocument'
  | 'selectedDocumentId'
  | 'setDetailLoading'
  | 'setMoveTargetId'
  | 'setSelectedDocument'
  | 'setSelectedDocumentId'
>

export type DocumentsFeatureState = Pick<DocumentsDomainState,
  'openDocumentInDocumentsPage'
  | 'flushPendingChanges'
  | 'aiEditor'
  | 'selectDocumentContext'
  | 'detailLoading'
  | 'selectedDocument'
  | 'selectedDocumentId'
  | 'setDraftSummary'
  | 'setSelectedDocument'
>

export type WorkspaceSidebarActions = Pick<WorkspaceDocumentManagementState,
  'beginDrag'
  | 'copyDocumentMarkdown'
  | 'deleteDocumentById'
  | 'draggingDocumentId'
  | 'dragOverDocumentId'
  | 'dragOverRoot'
  | 'dropOnDocument'
  | 'dropToRoot'
  | 'endDrag'
  | 'exportDocumentMarkdown'
  | 'handleCreateDocument'
  | 'handleRootDragLeave'
  | 'handleRootDragOver'
  | 'handleTreeNodeDragOver'
  | 'handleTreeNodeDragLeave'
>

export type DatabaseWorkspaceBoardState = Pick<WorkspaceDocumentManagementState,
  'beginDrag'
  | 'dragOverBoardColumnId'
  | 'draggingDocumentId'
  | 'dropOnBoardTarget'
  | 'endDrag'
  | 'handleBoardColumnDragOver'
>
