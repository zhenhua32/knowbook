import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { DocumentOutlinePanel } from './DocumentOutlinePanel'
import { BlockSearchPanel } from './BlockSearchPanel'
import { WorkspaceIcon } from './WorkspaceIcon'
import { isImeKeyboardEvent } from '../utils/imeKeyboard'

function isVisible(element: HTMLElement): boolean {
  if (!element.isConnected || element.closest('[hidden], [inert], [aria-hidden="true"]') || !element.getClientRects().length) return false
  const style = element.ownerDocument.defaultView?.getComputedStyle(element)
  return style?.display !== 'none' && style?.visibility !== 'hidden' && style?.visibility !== 'collapse'
}

export function DocumentNavigationBar({ outline, search, activeIndex, progress, reading, isZh, onToggleReading, onOpenSearch, children }: {
  children?: ReactNode
  outline: ComponentProps<typeof DocumentOutlinePanel> | null
  search: ComponentProps<typeof BlockSearchPanel>
  activeIndex: number | null
  progress: number
  reading: boolean
  isZh: boolean
  onToggleReading: () => void
  onOpenSearch: () => void
}) {
  const [outlineOpen, setOutlineOpen] = useState(false)
  const outlineRef = useRef<HTMLDivElement>(null)
  const outlineButtonRef = useRef<HTMLButtonElement>(null)
  const findButtonRef = useRef<HTMLButtonElement>(null)
  const searchPanelId = useId()
  const focusedHeading = outline?.items.find((item) => item.id === outline.focusedHeadingId)
  const effectiveActiveIndex = activeIndex ?? focusedHeading?.index ?? null
  const activeHeading = outline?.items.find((item) => item.index === effectiveActiveIndex)
  const outlineTitle = activeHeading?.title || (isZh ? '文档开头' : 'Document start')

  useEffect(() => {
    if (!outlineOpen) return
    const dismiss = (event: MouseEvent) => {
      if (!outlineRef.current?.contains(event.target as Node)) setOutlineOpen(false)
    }
    document.addEventListener('mousedown', dismiss)
    return () => document.removeEventListener('mousedown', dismiss)
  }, [outlineOpen])

  return <div className="document-navigation">
    <div className="document-navigation-bar">
      <div className="document-outline-control" ref={outlineRef} onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOutlineOpen(false)
      }} onKeyDown={(event) => {
        if (event.defaultPrevented || isImeKeyboardEvent(event.nativeEvent)) return
        if (event.key === 'Escape' && outlineOpen) {
          event.preventDefault()
          event.stopPropagation()
          setOutlineOpen(false)
          outlineButtonRef.current?.focus()
        }
      }}>
        <button className="document-navigation-button" type="button" ref={outlineButtonRef}
          disabled={!outline?.items.length} aria-expanded={outlineOpen} aria-controls="document-outline-popover"
          onClick={() => setOutlineOpen(!outlineOpen)}>
          <WorkspaceIcon name="outline" /> {isZh ? '大纲' : 'Outline'}
          {outline?.items.length ? <small>{outline.items.length}</small> : null}
        </button>
        {outlineOpen && outline ? <div id="document-outline-popover" className="document-outline-popover">
          <DocumentOutlinePanel {...outline} activeIndex={effectiveActiveIndex} onFocusSection={outline.onFocusSection ? (index) => {
            outline.onFocusSection?.(index)
            setOutlineOpen(false)
            outlineButtonRef.current?.focus({ preventScroll: true })
          } : undefined} onSelect={(index) => {
            outline.onSelect(index)
            setOutlineOpen(false)
            outlineButtonRef.current?.focus({ preventScroll: true })
          }} />
        </div> : null}
      </div>
      <span className="document-current-heading" title={outlineTitle}>{outlineTitle}</span>
      <span className="document-reading-progress" aria-label={isZh ? `阅读进度 ${progress}%` : `Reading progress ${progress}%`}>{progress}%</span>
      <button ref={findButtonRef} className="document-navigation-button" type="button" onClick={(event) => {
        const trigger = event.currentTarget, scope = trigger.closest<HTMLElement>('.document-navigation')
        const document = trigger.ownerDocument
        onOpenSearch()
        if (!search.isOpen || !scope || trigger.ownerDocument !== document || !document.hasFocus()) return
        const input = document.getElementById(searchPanelId)?.querySelector<HTMLInputElement>('.block-find-input')
        if (!input || !scope.contains(input) || !isVisible(trigger) || !isVisible(input)
          || input.matches(':disabled') || input.getAttribute('aria-disabled') === 'true') return
        const modalOpen = [...document.querySelectorAll<HTMLElement>('dialog[open], [aria-modal="true"][role="dialog"], [aria-modal="true"][role="alertdialog"]')].some(isVisible)
        if (!modalOpen) input.focus({ preventScroll: true })
      }}
        aria-expanded={search.isOpen} aria-controls={searchPanelId}
        title={isZh ? '文内查找 (Ctrl/Cmd+F)' : 'Find in document (Ctrl/Cmd+F)'}>
        <WorkspaceIcon name="search" />{isZh ? '查找' : 'Find'}
      </button>
      <button className="document-navigation-button document-view-toggle" type="button" aria-pressed={reading}
        onClick={onToggleReading}>
        <WorkspaceIcon name={reading ? 'pen' : 'book'} />
        {reading ? (isZh ? '编辑' : 'Edit') : (isZh ? '阅读' : 'Read')}
      </button>
      {children}
    </div>
    {focusedHeading ? <div className="document-section-focus" role="status">
      <span>{isZh ? '只看本章：' : 'Focused section: '}{focusedHeading.title || (isZh ? '未命名章节' : 'Untitled section')}</span>
      <button type="button" onClick={outline?.onExitFocus}>{isZh ? '显示全文' : 'Show full document'}</button>
    </div> : null}
    <div className="document-progress-track" aria-hidden="true" data-complete={progress === 100}>
      <span style={{ width: `${progress}%` }} />
    </div>
    <BlockSearchPanel {...search} id={searchPanelId} returnFocusRef={findButtonRef} />
  </div>
}
