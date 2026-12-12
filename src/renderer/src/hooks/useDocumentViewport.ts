import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { scheduleTextareaResize } from '../utils/textareaLayout'
import { readDocumentPosition, saveDocumentPosition, type DocumentReadingPosition } from '../utils/documentReadingPosition'

type ViewportSession = {
  documentId: string
  position: DocumentReadingPosition | null
  restoring: { position: DocumentReadingPosition; until: number | null } | null
}

export function useDocumentViewport({ documentId, reading, navigation, highlightedBlockId, onRevealBlock }: {
  documentId: string | null
  reading: boolean
  navigation: { index: number; documentId: string; sequence: number; headingIndex?: number } | null
  highlightedBlockId?: string | null
  onRevealBlock: (blockId: string) => void
}) {
  const scrollRef = useRef<HTMLElement | null>(null)
  const headerRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const formatBarRef = useRef<HTMLDivElement | null>(null)
  const sessionRef = useRef<ViewportSession | null>(null)
  const modePositionRef = useRef<DocumentReadingPosition | null>(null)
  const consumedNavigationRef = useRef<typeof navigation>(null)
  const mountedRef = useRef(true)
  const layoutGenerationRef = useRef(0)
  const layoutRestoreRef = useRef<{ session: ViewportSession; container: HTMLElement; generation: number; position: DocumentReadingPosition } | null>(null)
  const scheduleRef = useRef<(() => void) | null>(null)
  const [layoutRevision, setLayoutRevision] = useState(0)
  const revealBlockRef = useRef(onRevealBlock)
  revealBlockRef.current = onRevealBlock
  const [progress, setProgress] = useState(0)
  const [activeHeadingIndex, setActiveHeadingIndex] = useState<number | null>(null)

  // The rich editor is lazy-loaded and can mount after the viewport observer.
  // Measure its full sticky region, including the link form or color palette.
  const observeFormatBar = useCallback((bar: HTMLDivElement | null) => {
    formatBarRef.current = bar
    const panel = bar?.closest<HTMLElement>('.preview-panel')
    if (!bar || !panel) return
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize?.[0]?.blockSize ?? bar.getBoundingClientRect().height
      panel.style.setProperty('--document-tools-height', height + 'px')
      scheduleRef.current?.()
    })
    observer.observe(bar, { box: 'border-box' })
    return () => {
      observer.disconnect()
      panel.style.removeProperty('--document-tools-height')
      formatBarRef.current = null
    }
  }, [])

  const viewportTop = useCallback(() => (scrollRef.current?.getBoundingClientRect().top ?? 0)
    + (headerRef.current?.getBoundingClientRect().height ?? 0)
    + (formatBarRef.current?.getBoundingClientRect().height ?? 0) + 12, [])

  const readPosition = useCallback((): DocumentReadingPosition | null => {
    const container = scrollRef.current
    if (!container) return null
    const top = viewportTop()
    const rows = contentRef.current?.querySelectorAll<HTMLElement>('[data-block-id]') ?? []
    // At fractional zoom a sliver of the preceding row can remain after a
    // jump. Anchor on a row with at least one pixel left, so changing its
    // predecessor's line height in reading mode won't shift the target.
    const visibleTop = top + 1
    // Only measure log(n) rows while scrolling a long document.
    let low = 0
    let high = rows.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (rows[middle].getBoundingClientRect().bottom < visibleTop) low = middle + 1
      else high = middle
    }
    const row = rows[low]
    return {
      blockId: container.scrollTop > 0 ? row?.dataset.blockId ?? null : null,
      offset: row ? row.getBoundingClientRect().top - top : 0,
      scrollTop: container.scrollTop,
      updatedAt: Date.now()
    }
  }, [viewportTop])

  const capturePosition = useCallback(() => {
    modePositionRef.current = readPosition()
    if (sessionRef.current) sessionRef.current.position = modePositionRef.current
  }, [readPosition])

  // A dialog opening only captures a local lease. It must not overwrite the
  // mode-switch cache when the user cancels or continues reading elsewhere.
  const captureLayoutPosition = useCallback(() => {
    const session = sessionRef.current
    const container = scrollRef.current
    const position = readPosition()
    const generation = ++layoutGenerationRef.current
    let consumed = false
    return () => {
      if (consumed) return
      consumed = true
      if (!mountedRef.current || !session || !container?.isConnected || !position
        || sessionRef.current !== session || scrollRef.current !== container || layoutGenerationRef.current !== generation) return
      layoutRestoreRef.current = { session, container, generation, position }
      setLayoutRevision(revision => revision + 1)
    }
  }, [readPosition])

  useLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      layoutGenerationRef.current += 1
      layoutRestoreRef.current = null
    }
  }, [])

  useLayoutEffect(() => () => {
    // Capture before page unmount removes the DOM, even if its last scroll RAF
    // has not run yet. Document switches keep using their cached session below.
    const session = sessionRef.current
    if (!session) return
    session.position = session.restoring?.position ?? readPosition() ?? session.position
    if (session.position) saveDocumentPosition(session.documentId, session.position)
  }, [readPosition])

  const scrollToElement = useCallback((element: HTMLElement, offset = 0) => {
    const container = scrollRef.current
    if (container) container.scrollTop += element.getBoundingClientRect().top - viewportTop() - offset
  }, [viewportTop])

  useLayoutEffect(() => {
    layoutGenerationRef.current += 1
    layoutRestoreRef.current = null
    const previous = sessionRef.current
    if (previous?.position) saveDocumentPosition(previous.documentId, previous.position)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    modePositionRef.current = null
    const position = documentId ? readDocumentPosition(documentId) : null
    sessionRef.current = documentId ? {
      documentId, position,
      restoring: position ? { position, until: Date.now() + 1500 } : null
    } : null
    if (position?.blockId) revealBlockRef.current(position.blockId)
    setActiveHeadingIndex(null)
    setProgress(0)
  }, [documentId])

  useLayoutEffect(() => {
    layoutGenerationRef.current += 1
    layoutRestoreRef.current = null
    const position = modePositionRef.current
    if (position && sessionRef.current) {
      // The newly mounted editor may need to size its rows before the first update.
      sessionRef.current.restoring = { position, until: null }
    }
    modePositionRef.current = null
  }, [reading])

  useLayoutEffect(() => {
    const restore = layoutRestoreRef.current
    layoutRestoreRef.current = null
    if (!restore || !mountedRef.current || restore.session !== sessionRef.current
      || restore.container !== scrollRef.current || !restore.container.isConnected
      || restore.generation !== layoutGenerationRef.current) return
    restore.session.restoring = { position: restore.position, until: Date.now() + 1500 }
    scheduleRef.current?.()
  }, [layoutRevision])

  useEffect(() => {
    if (!navigation || navigation.documentId !== documentId || navigation === consumedNavigationRef.current) return
    layoutGenerationRef.current += 1
    layoutRestoreRef.current = null
    if (sessionRef.current) sessionRef.current.restoring = null
    const frame = requestAnimationFrame(() => {
      consumedNavigationRef.current = navigation
      if (navigation.index < 0) {
        if (scrollRef.current) scrollRef.current.scrollTop = 0
        return
      }
      const row = scrollRef.current?.querySelector<HTMLElement>(`[data-block-index="${navigation.index}"]`)
      const position = navigation.headingIndex
      const heading = position !== undefined ? position < 0
        ? row?.querySelectorAll<HTMLElement>('[data-markdown-anchor]')[-position - 1]
        : row?.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')[position] : null
      for (let parent = heading?.parentElement; parent && parent !== row; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true
      }
      if (row) scrollToElement(heading ?? row)
    })
    return () => cancelAnimationFrame(frame)
  }, [documentId, navigation, scrollToElement])

  useEffect(() => {
    if (!highlightedBlockId) return
    layoutGenerationRef.current += 1
    layoutRestoreRef.current = null
    if (sessionRef.current) sessionRef.current.restoring = null
    const frame = requestAnimationFrame(() => {
      const row = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>('[data-block-id]') ?? [])
        .find((element) => element.dataset.blockId === highlightedBlockId)
      if (row) scrollToElement(row)
    })
    return () => cancelAnimationFrame(frame)
  }, [highlightedBlockId, scrollToElement])

  useEffect(() => {
    const container = scrollRef.current
    const content = contentRef.current
    const session = sessionRef.current
    if (!container || !content || !session) return
    let frame: number | null = null
    let saveTimer: ReturnType<typeof setTimeout> | null = null
    let width = content.clientWidth
    const persist = () => {
      if (saveTimer !== null) clearTimeout(saveTimer)
      saveTimer = null
      if (session.position) saveDocumentPosition(session.documentId, session.position)
    }
    const update = () => {
      frame = null
      const restoring = session.restoring
      if (restoring && (restoring.until === null || Date.now() <= restoring.until)) {
        const position = restoring.position
        const row = position.blockId
          ? Array.from(content.querySelectorAll<HTMLElement>('[data-block-id]')).find((element) => element.dataset.blockId === position.blockId)
          : null
        if (row) scrollToElement(row, Math.max(position.offset, 1 - row.getBoundingClientRect().height))
        else container.scrollTop = position.scrollTop
        restoring.until ??= Date.now() + 1500
      } else session.restoring = null
      session.position = readPosition()
      container.toggleAttribute('data-document-scrolled', container.scrollTop > 40)
      const extent = container.scrollHeight - container.clientHeight
      setProgress(extent > 0 ? Math.round(container.scrollTop / extent * 100) : 100)
      const headings = content.querySelectorAll<HTMLElement>('[data-heading-level]')
      let low = 0
      let high = headings.length - 1
      let current: number | null = null
      const top = viewportTop() + 2
      while (low <= high) {
        const middle = (low + high) >>> 1
        if (headings[middle].getBoundingClientRect().top <= top) {
          current = Number(headings[middle].dataset.blockIndex)
          low = middle + 1
        } else high = middle - 1
      }
      setActiveHeadingIndex(current)
    }
    const schedule = () => { if (frame === null) frame = requestAnimationFrame(update) }
    scheduleRef.current = schedule
    const onScroll = () => {
      schedule()
      if (saveTimer !== null) clearTimeout(saveTimer)
      saveTimer = setTimeout(persist, 250)
    }
    const cancelRestoration = () => {
      layoutGenerationRef.current += 1
      layoutRestoreRef.current = null
      session.restoring = null
    }
    const onPageHide = () => {
      // Capture the final frame even when the page closes before its scroll RAF.
      if (!session.restoring) session.position = readPosition()
      persist()
    }
    // Find, section focus and wrapping controls all change the sticky header.
    // Keep the formatting bar and the block navigation offset in sync.
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.target === headerRef.current) {
          const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height
          container.style.setProperty('--document-header-height', height + 'px')
        }
      }
      if (content.clientWidth !== width) {
        width = content.clientWidth
        container.querySelectorAll<HTMLTextAreaElement>('.block-inline-textarea').forEach(scheduleTextareaResize)
      }
      schedule()
    })
    if (headerRef.current) observer.observe(headerRef.current, { box: 'border-box' })
    observer.observe(container)
    observer.observe(content)
    container.addEventListener('scroll', onScroll, { passive: true })
    container.addEventListener('wheel', cancelRestoration, { passive: true })
    container.addEventListener('touchstart', cancelRestoration, { passive: true })
    container.addEventListener('pointerdown', cancelRestoration, { passive: true })
    container.addEventListener('keydown', cancelRestoration)
    window.addEventListener('pagehide', onPageHide)
    schedule()
    return () => {
      // Use the cached old document position; React may already show the next document.
      persist()
      observer.disconnect()
      container.removeEventListener('scroll', onScroll)
      container.removeEventListener('wheel', cancelRestoration)
      container.removeEventListener('touchstart', cancelRestoration)
      container.removeEventListener('pointerdown', cancelRestoration)
      container.removeEventListener('keydown', cancelRestoration)
      window.removeEventListener('pagehide', onPageHide)
      if (frame !== null) cancelAnimationFrame(frame)
      if (scheduleRef.current === schedule) scheduleRef.current = null
    }
  }, [documentId, reading, readPosition, scrollToElement, viewportTop])

  return { scrollRef, headerRef, contentRef, formatBarRef: observeFormatBar, progress, activeHeadingIndex, capturePosition, captureLayoutPosition }
}
