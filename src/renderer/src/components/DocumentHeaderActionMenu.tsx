import type { UiText } from '../i18n'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useViewportMenuPosition } from '../hooks/useViewportMenuPosition'
import { usePopupKeyboard } from '../hooks/usePopupKeyboard'
import { WorkspaceIcon } from './WorkspaceIcon'
import { openSaveDocumentTemplate } from '../documentCapture'

type MoveOption = {
  id: string
  label: string
}

type DocumentHeaderActionMenuProps = {
  x: number
  y: number
  ui: UiText
  isZh: boolean
  canUndo: boolean
  canRedo: boolean
  documentsAuxPanelOpen: boolean
  documentsWideMode: boolean
  moveTargetId: string
  moveOptions: MoveOption[]
  onClose: () => void
  onRename?: () => void
  onCopyMarkdown: () => void
  onSaveMarkdown: () => void
  onCheckLinks?: () => void
  onEditMarkdownSource?: () => void
  onInsertSyncedBlock?: () => void
  onOpenHistory?: () => void
  onUndo: () => void
  onRedo: () => void
  onMoveTargetChange: (value: string) => void
  onMove: () => void
  onToggleAuxPanel: () => void
  onToggleWideMode: () => void
  onDelete: () => void
  pluginMenuContent?: ReactNode
}

export function DocumentHeaderActionMenu(props: DocumentHeaderActionMenuProps) {
  const {
    x,
    y,
    ui,
    isZh,
    canUndo,
    canRedo,
    documentsAuxPanelOpen,
    documentsWideMode,
    moveTargetId,
    moveOptions,
    onClose,
    onCopyMarkdown,
    onSaveMarkdown,
    onCheckLinks,
    onEditMarkdownSource,
    onUndo,
    onRedo,
    onMoveTargetChange,
    onMove,
    onToggleAuxPanel,
    onToggleWideMode,
    onDelete,
    pluginMenuContent
  } = props

  const auxLabel = documentsAuxPanelOpen
    ? (isZh ? '收起辅助区' : 'Hide auxiliary')
    : (isZh ? '展开辅助区' : 'Show auxiliary')
  const wideModeLabel = documentsWideMode ? ui.wideModeDisable : ui.wideModeEnable

  const runAndClose = (action: () => void) => {
    onClose()
    action()
  }

  const { menuRef, menuStyle } = useViewportMenuPosition<HTMLDivElement>(x, y)
  usePopupKeyboard(menuRef, onClose)

  return createPortal((
    <>
      <div
        className="context-menu-overlay"
        onClick={onClose}
        onContextMenu={(event) => event.preventDefault()}
      />

      <div
        className="block-context-menu document-header-action-menu"
        role="dialog"
        aria-modal="true"
        data-block-shortcuts
        aria-label={isZh ? '文档操作' : 'Document actions'}
        tabIndex={-1}
        ref={menuRef}
        onContextMenu={(event) => event.preventDefault()}
        style={menuStyle}
      >
        <div className="context-menu-section">
          <div className="context-menu-group">
            {props.onRename && <button className="context-menu-item" onClick={() => runAndClose(props.onRename!)} type="button">
              <WorkspaceIcon name="pen" />{isZh ? '重命名文档' : 'Rename document'}
            </button>}
            <button className="context-menu-item" onClick={() => runAndClose(openSaveDocumentTemplate)} type="button">
              <WorkspaceIcon name="bookmark" />{isZh ? '保存为模板' : 'Save as template'}
            </button>
            {props.onOpenHistory && <button className="context-menu-item" onClick={() => runAndClose(props.onOpenHistory!)} type="button">
              <WorkspaceIcon name="restore" />{isZh ? '文档历史' : 'Document history'}
            </button>}
            {props.onInsertSyncedBlock && <button className="context-menu-item" onClick={() => runAndClose(props.onInsertSyncedBlock!)} type="button">
              <WorkspaceIcon name="sync" />{isZh ? '插入同步块…' : 'Insert synced block…'}
            </button>}
          </div>
          <div className="context-menu-group">
            {onEditMarkdownSource && <button className="context-menu-item" onClick={() => runAndClose(onEditMarkdownSource)} type="button">
              <WorkspaceIcon name="code" />{isZh ? '编辑 Markdown 源码' : 'Edit Markdown source'}
            </button>}
            <button className="context-menu-item" onClick={() => runAndClose(onCopyMarkdown)} type="button">
              <WorkspaceIcon name="copy" />{ui.copyMarkdown}
            </button>
            <button className="context-menu-item" onClick={() => runAndClose(onSaveMarkdown)} type="button">
              <WorkspaceIcon name="download" />{ui.saveMarkdown}
            </button>
            {onCheckLinks && <button className="context-menu-item" onClick={() => runAndClose(onCheckLinks)} type="button">
              <WorkspaceIcon name="link" />{isZh ? '检查链接' : 'Check links'}
            </button>}
          </div>
          <div className="context-menu-group">
            <button
              className="context-menu-item"
              disabled={!canUndo}
              onClick={() => runAndClose(onUndo)}
              title={isZh ? '撤销 (Ctrl+Z)' : 'Undo (Ctrl+Z)'}
              type="button"
            >
              <WorkspaceIcon name="undo" />{isZh ? '撤销' : 'Undo'}
            </button>
            <button
              className="context-menu-item"
              disabled={!canRedo}
              onClick={() => runAndClose(onRedo)}
              title={isZh ? '重做 (Ctrl+Y)' : 'Redo (Ctrl+Y)'}
              type="button"
            >
              <WorkspaceIcon name="redo" />{isZh ? '重做' : 'Redo'}
            </button>
            <button className="context-menu-item" onClick={() => runAndClose(onToggleAuxPanel)} type="button">
              <WorkspaceIcon name="panel" />{auxLabel}
            </button>
            <button className="context-menu-item" onClick={() => runAndClose(onToggleWideMode)} type="button">
              <WorkspaceIcon name="wide" />{wideModeLabel}
            </button>
          </div>
        </div>

        <div onClick={(event) => {
          if ((event.target as Element).closest('button.context-menu-item:not(:disabled)')) onClose()
        }}>
          {pluginMenuContent}
        </div>

        <div className="context-menu-section">
          <p className="context-menu-label">{ui.common.move}</p>
          <div className="document-header-menu-move">
            <select
              aria-label={ui.common.move}
              className="editor-select compact-select document-header-menu-select"
              onChange={(event) => onMoveTargetChange(event.target.value)}
              value={moveTargetId}
            >
              <option value="">{ui.moveToPlaceholder}</option>
              <option value="__root__">{ui.rootOption}</option>
              {moveOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <button
              className="secondary-button document-header-menu-move-button"
              disabled={!moveTargetId}
              onClick={() => runAndClose(onMove)}
              type="button"
            >
              {ui.common.move}
            </button>
          </div>
        </div>

        <div className="context-menu-section">
          <button
            className="context-menu-item context-menu-item-danger"
            onClick={() => runAndClose(onDelete)}
            type="button"
          >
            <WorkspaceIcon name="trash" />{ui.common.delete}
          </button>
        </div>
      </div>
    </>
  ), document.body)
}
