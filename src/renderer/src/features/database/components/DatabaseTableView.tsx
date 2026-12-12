import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { WorkspaceIcon } from '../../../components/WorkspaceIcon'
import type { DatabaseField, DatabaseRecord, DatabaseSourceKind, DocumentCatalogEntry, DocumentDatabaseFieldValue } from '@shared/contracts'
import { DATABASE_SYSTEM_FIELD_IDS } from '@shared/database-workspace'
import { DatabaseValueEditor } from './DatabaseValueEditor'
import type { DatabaseWorkspaceText } from '../databaseText'
import { formatDatabaseValueDisplay } from '../model/databaseValueDisplay'
import { DatabaseTextDraftCache, type DatabaseValueCommitResult } from '../model/databaseTextDrafts'
import { DatabaseMultiSelectCellCache } from '../model/databaseMultiSelectCells'
import { revealDatabaseResizeFocus } from '../hooks/useDatabaseResizeFocus'

function LinkedDocumentSelect({ documents, record, text, onUpdateDocument }: {
  documents: DocumentCatalogEntry[]
  record: DatabaseRecord
  text: DatabaseWorkspaceText
  onUpdateDocument: (record: DatabaseRecord, documentId: string | null) => Promise<void>
}) {
  const [focused, setFocused] = useState(false)
  const path = record.fieldValues[DATABASE_SYSTEM_FIELD_IDS.document]
  // Keep the native select and its current label in every visible row, but
  // materialize the full catalog only for the one being edited. Pointer focus
  // must happen before the browser opens the native menu on mousedown.
  const choices = useMemo(() => focused
    ? documents.map(document => <option key={document.id} value={document.id}>{document.path}</option>)
    : null, [documents, focused])
  return (
    <select className="dbw-inline-select" aria-label={text.linkedDocument} value={record.documentId ?? ''}
      onPointerDown={event => { if (event.button === 0) event.currentTarget.focus({ preventScroll: true }) }}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onChange={event => void onUpdateDocument(record, event.currentTarget.value || null)}>
      <option value="">{text.noLinkedDocument}</option>
      {choices ?? (record.documentId && typeof path === 'string' && <option value={record.documentId}>{path}</option>)}
    </select>
  )
}

export function DatabaseTableView({
  readOnly = false,
  documents,
  fields,
  locale = 'en-US',
  columnWidths: committedColumnWidths,
  records,
  selectedIds,
  sourceKind,
  text,
  onOpenDocument,
  onOpenRecord,
  onSelect,
  onColumnWidthChange,
  onUpdateDocument,
  onUpdateValue,
  onRefreshValue,
  textDraftCache,
  multiSelectCache
}: {
  readOnly?: boolean
  documents: DocumentCatalogEntry[]
  fields: DatabaseField[]
  locale?: string
  columnWidths: Record<string, number>
  records: DatabaseRecord[]
  selectedIds: Set<string>
  sourceKind: DatabaseSourceKind
  text: DatabaseWorkspaceText
  onOpenDocument: (documentId: string) => void
  onOpenRecord: (record: DatabaseRecord) => void
  onSelect: (recordId: string, selected: boolean) => void
  onColumnWidthChange: (fieldId: string, width: number) => void
  onUpdateDocument: (record: DatabaseRecord, documentId: string | null) => Promise<void>
  onUpdateValue: (record: DatabaseRecord, field: DatabaseField, value: DocumentDatabaseFieldValue) => Promise<void | DatabaseValueCommitResult>
  onRefreshValue?: (isCurrent: () => boolean) => Promise<void | boolean>
  textDraftCache?: DatabaseTextDraftCache
  multiSelectCache?: DatabaseMultiSelectCellCache
}) {
  const localCache = useRef<DatabaseTextDraftCache | null>(null)
  if (!localCache.current) localCache.current = new DatabaseTextDraftCache()
  const cellDrafts = textDraftCache ?? localCache.current
  const localMultiSelectCache = useRef<DatabaseMultiSelectCellCache | null>(null)
  if (!localMultiSelectCache.current) localMultiSelectCache.current = new DatabaseMultiSelectCellCache()
  const multiSelectCells = multiSelectCache ?? localMultiSelectCache.current
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(600)
  const [headerHeight, setHeaderHeight] = useState(0)
  const [focusedRecordId, setFocusedRecordId] = useState<string | null>(null)
  const [resizePreview, setResizePreview] = useState<{ fieldId: string; width: number } | null>(null)
  const resizeCleanup = useRef<() => void>(() => {})
  const columnWidths = resizePreview ? { ...committedColumnWidths, [resizePreview.fieldId]: resizePreview.width } : committedColumnWidths
  useLayoutEffect(() => () => resizeCleanup.current(), [fields, committedColumnWidths, readOnly])
  const isCatalog = sourceKind === 'document-catalog'
  const showPathInTitle = isCatalog && !fields.some(field => field.id === DATABASE_SYSTEM_FIELD_IDS.path)
  const rowHeight = 56
  const tableWidth = 44 + fields.reduce((width, field) => width + (columnWidths[field.id] ?? (field.role === 'title' ? 270 : 180)), 0)
  const overscan = 8
  // Keep data edits and reordering at the current position; only limit scrolling
  // when the result set or available viewport can no longer contain it.
  const maximumScrollTop = Math.max(0, headerHeight + records.length * rowHeight - viewportHeight)
  const boundedScrollTop = Math.max(0, Math.min(scrollTop, maximumScrollTop))
  const startIndex = Math.min(Math.max(0, records.length - 1),
    Math.max(0, Math.floor(Math.max(0, boundedScrollTop - headerHeight) / rowHeight) - overscan))
  const visibleCount = Math.ceil(viewportHeight / rowHeight) + overscan * 2
  const endIndex = Math.min(records.length, startIndex + visibleCount)
  // Native PageDown/End on a checkbox or button does not move focus. Keep that
  // one row mounted so the next key still has its scroll ancestor. Text editors
  // retain their existing draft-cache and virtual-unmount lifecycle.
  const focusedIndex = focusedRecordId === null ? -1 : records.findIndex(record => record.id === focusedRecordId)
  const visibleIndices = Array.from({ length: endIndex - startIndex }, (_, index) => startIndex + index)
  if (focusedIndex >= 0 && focusedIndex < startIndex) visibleIndices.unshift(focusedIndex)
  else if (focusedIndex >= endIndex) visibleIndices.push(focusedIndex)

  useLayoutEffect(() => {
    const node = scrollRef.current
    if (!node) return
    let measuredHeight: number | null = null
    let measuredHeaderHeight: number | null = null
    const update = () => {
      const height = node.clientHeight
      const nextHeaderHeight = node.querySelector('thead')?.getBoundingClientRect().height ?? 0
      // Resizing the data area can hide the control that caused a selection
      // toolbar to appear. Reveal it before recalculating the virtual slice.
      if (height > 0 && measuredHeight !== null && (height !== measuredHeight || nextHeaderHeight !== measuredHeaderHeight)) {
        revealDatabaseResizeFocus(node, nextHeaderHeight)
        setScrollTop(node.scrollTop)
      }
      measuredHeight = height
      measuredHeaderHeight = nextHeaderHeight
      setViewportHeight(height || 600)
      setHeaderHeight(nextHeaderHeight)
    }
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const node = scrollRef.current
    if (!node) return
    const maximum = node.clientHeight > 0 && node.scrollHeight > 0
      ? Math.max(0, node.scrollHeight - node.clientHeight) : maximumScrollTop
    // Native keyboard/wheel scrolling may advance after its last React event.
    // Clamp the current DOM position instead of cancelling it with older state.
    const nextScrollTop = Math.max(0, Math.min(node.scrollTop, maximumScrollTop, maximum))
    if (node.scrollTop !== nextScrollTop) node.scrollTop = nextScrollTop
    if (scrollTop !== node.scrollTop) setScrollTop(node.scrollTop)
  }, [boundedScrollTop, maximumScrollTop, scrollTop])

  return (
    <div className="dbw-table-scroll" data-testid="database-table-view" onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)} ref={scrollRef}
      onFocusCapture={event => {
        const target = event.target as HTMLElement
        const editing = target.matches('input:not([type="checkbox"]), select, textarea') || target.isContentEditable
        setFocusedRecordId(editing ? null : target.closest<HTMLTableRowElement>('tr[data-dbw-record-id]')?.dataset.dbwRecordId ?? null)
      }}
      onBlurCapture={event => {
        const next = event.relatedTarget, ownerWindow = event.currentTarget.ownerDocument.defaultView
        if (ownerWindow && next instanceof ownerWindow.Node && !event.currentTarget.contains(next)) setFocusedRecordId(null)
      }}>
      <table
        className="dbw-table"
        style={{ minWidth: tableWidth }}
        onKeyDown={(event) => {
          if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
          const target = event.target as HTMLElement
          if (target.matches('input:not([type="checkbox"]), select, textarea')) return
          const cell = target.closest('td') as HTMLTableCellElement | null
          const row = cell?.parentElement as HTMLTableRowElement | null
          if (!cell || !row) return
          const rows = [...row.parentElement!.querySelectorAll<HTMLTableRowElement>('tr:not(.dbw-virtual-spacer)')]
          const rowIndex = rows.indexOf(row)
          const cellIndex = [...row.cells].indexOf(cell)
          const nextRowIndex = event.key === 'ArrowUp' ? rowIndex - 1 : event.key === 'ArrowDown' ? rowIndex + 1 : rowIndex
          const nextCellIndex = event.key === 'ArrowLeft' ? cellIndex - 1 : event.key === 'ArrowRight' ? cellIndex + 1 : cellIndex
          // An offscreen focus row is not adjacent to the window across a spacer.
          // Keep native scrolling there instead of jumping over unseen records.
          if (nextRowIndex !== rowIndex && Math.abs(visibleIndices[nextRowIndex] - visibleIndices[rowIndex]) !== 1) return
          const nextCell = rows[nextRowIndex]?.cells[nextCellIndex]
          if (!nextCell) return
          event.preventDefault()
          const focusTarget = nextCell.querySelector<HTMLElement>('button, input, select, [tabindex]') ?? nextCell
          focusTarget.focus()
        }}
      >
        <colgroup>
          <col style={{ width: 44 }} />
          {fields.map((field) => <col key={field.id} style={{ width: columnWidths[field.id] ?? (field.role === 'title' ? 270 : 180) }} />)}
        </colgroup>
        <thead><tr>
          <th className="dbw-select-column"><span className="sr-only">{text.selected(0)}</span></th>
          {fields.map((field) => {
            const width = columnWidths[field.id] ?? (field.role === 'title' ? 270 : 180)
            return (
              <th className={field.role === 'title' ? 'dbw-title-column' : ''} key={field.id} style={{ minWidth: width, width }}>
                <span className="dbw-column-label" title={field.name}>{field.name}{field.role === 'system' ? <span className="dbw-lock-mark"><WorkspaceIcon name="lock" size={12} /></span> : null}</span>
                <span
                  role="separator" aria-orientation="vertical" tabIndex={readOnly ? -1 : 0}
                  aria-label={`${field.name} ${text.layout}`} aria-valuemin={80} aria-valuemax={1200} aria-valuenow={width}
                  className="dbw-column-resizer"
                  onKeyDown={event => {
                    if (readOnly || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                    event.preventDefault(); event.stopPropagation()
                    onColumnWidthChange(field.id, event.key === 'Home' ? 80 : event.key === 'End' ? 1200
                      : Math.max(80, Math.min(1200, width + (event.key === 'ArrowLeft' ? -10 : 10))))
                  }}
                  onDoubleClick={() => {
                    if (readOnly) return
                    const longest = Math.max(field.name.length, ...records.slice(0, 100).map((record) => String(field.role === 'title' ? record.title : record.fieldValues[field.id] ?? '').length))
                    onColumnWidthChange(field.id, Math.max(120, Math.min(480, 44 + longest * 7)))
                  }}
                  onMouseDown={(event) => {
                    if (readOnly) return
                    event.preventDefault()
                    resizeCleanup.current()
                    const startX = event.clientX
                    const startWidth = width
                    let nextWidth = width
                    const move = (moveEvent: MouseEvent) => {
                      nextWidth = Math.max(80, Math.min(1200, Math.round(startWidth + moveEvent.clientX - startX)))
                      setResizePreview({ fieldId: field.id, width: nextWidth })
                    }
                    const stop = (commit: boolean) => {
                      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', finish)
                      window.removeEventListener('keydown', key, true); window.removeEventListener('blur', cancel)
                      resizeCleanup.current = () => {}; setResizePreview(null)
                      if (commit && nextWidth !== startWidth) onColumnWidthChange(field.id, nextWidth)
                    }
                    const finish = () => stop(true), cancel = () => stop(false)
                    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() } }
                    resizeCleanup.current = cancel
                    window.addEventListener('mousemove', move)
                    window.addEventListener('mouseup', finish)
                    window.addEventListener('keydown', key, true); window.addEventListener('blur', cancel)
                  }}
                />
              </th>
            )
          })}
        </tr></thead>
        <tbody>
          {visibleIndices.map((recordIndex, index) => {
            const record = records[recordIndex], gap = recordIndex - (index ? visibleIndices[index - 1] + 1 : 0)
            const path = String(record.fieldValues[isCatalog ? DATABASE_SYSTEM_FIELD_IDS.path : DATABASE_SYSTEM_FIELD_IDS.document] ?? '')
            return <Fragment key={record.id}>
            {gap > 0 ? <tr aria-hidden="true" className="dbw-virtual-spacer"><td colSpan={fields.length + 1} style={{ height: gap * rowHeight }} /></tr> : null}
            <tr className={selectedIds.has(record.id) ? 'is-selected' : ''} data-dbw-record-id={record.id} key="record">
              <td className="dbw-select-column" tabIndex={-1}>
                <label className="dbw-checkbox-hit-target">
                  <input disabled={readOnly} aria-label={text.selected(1)} checked={selectedIds.has(record.id)} onChange={(event) => onSelect(record.id, event.target.checked)} type="checkbox" />
                </label>
              </td>
              {fields.map((field) => (
                <td className={field.role === 'title' ? 'dbw-title-column' : field.role === 'system' ? 'is-system' : ''} key={field.id} style={{ minWidth: columnWidths[field.id] ?? (field.role === 'title' ? 270 : 180), width: columnWidths[field.id] ?? (field.role === 'title' ? 270 : 180) }} tabIndex={-1}>
                  {field.role === 'title' ? (
                    <button className="dbw-record-title" type="button" title={path || record.title}
                      disabled={readOnly && !(isCatalog && record.documentId)}
                      onClick={() => isCatalog && record.documentId ? onOpenDocument(record.documentId) : onOpenRecord(record)}>
                      {isCatalog ? <WorkspaceIcon name="document" /> : null}
                      <strong>{record.title}</strong>
                      {path && (!isCatalog || (showPathInTitle && path !== record.title)) ? <small>{path}</small> : null}
                    </button>
                  ) : !readOnly && field.id === DATABASE_SYSTEM_FIELD_IDS.document && sourceKind === 'custom' ? (
                    <LinkedDocumentSelect documents={documents} record={record} text={text} onUpdateDocument={onUpdateDocument} />
                  ) : !readOnly && field.editable && field.role === 'property' ? (
                    <DatabaseValueEditor
                      column={{ id: field.id, name: field.name, type: field.type, options: field.options, sortOrder: field.sortOrder }}
                      onChangeValue={(value) => onUpdateValue(record, field, value)}
                      onRefreshValue={onRefreshValue}
                      text={text}
                      textDraftCache={cellDrafts}
                      multiSelectCache={multiSelectCells}
                      textDraftKey={JSON.stringify([record.databaseId, record.id, field.id])}
                      textDraftRevision={record.updatedAt}
                      value={toDocumentValue(record.fieldValues[field.id])}
                    />
                  ) : <ReadOnlyValue field={field} locale={locale} record={record} />}
                </td>
              ))}
            </tr>
            </Fragment>
          })}
          {visibleIndices.length && visibleIndices.at(-1)! < records.length - 1 ? <tr aria-hidden="true" className="dbw-virtual-spacer"><td colSpan={fields.length + 1} style={{ height: (records.length - visibleIndices.at(-1)! - 1) * rowHeight }} /></tr> : null}
        </tbody>
      </table>
    </div>
  )
}

function ReadOnlyValue({ field, locale, record }: { field: DatabaseField; locale: string; record: DatabaseRecord }) {
  const value = field.role === 'title' ? record.title : record.fieldValues[field.id]
  if (value === null || value === undefined || value === '') return <span className="dbw-empty-value">—</span>
  if (typeof value === 'boolean') return <span>{value ? '✓' : '—'}</span>
  if (Array.isArray(value)) return <div className="dbw-tag-list">{value.map((item) => <span className="dbw-tag" key={item}>{item}</span>)}</div>
  if (field.type === 'date') {
    return <span>{formatDatabaseValueDisplay(field, value, locale)}</span>
  }
  return <span className="dbw-readonly-value" title={String(value)}>{String(value)}</span>
}

function toDocumentValue(value: unknown): DocumentDatabaseFieldValue {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value
  return String(value)
}
