import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Annotation, EditorState, Prec } from '@codemirror/state'
import { EditorView, drawSelection, keymap, type ViewUpdate } from '@codemirror/view'
import { standardKeymap } from '@codemirror/commands'
import type { DocumentBlockDraft } from '@shared/contracts'
import { createMarkdownSourceDraft, hasMarkdownSourceDraftChanges, markdownSourceChange, markdownSourceDraftToBlocks, replaceMarkdownSourceChanges, type MarkdownSourceDraft, type MarkdownSourceChange } from '../utils/markdownSourceDraft'
import { formatMarkdownSelection, markdownFormatShortcut, type MarkdownFormat } from '../utils/markdownFormatting'
import { isImeKeyboardEvent } from '../utils/imeKeyboard'
import { MarkdownFormatToolbar } from './MarkdownFormatToolbar'
import { importAttachmentFiles } from '../utils/attachments'
import { attachmentMarkdown } from '@shared/attachments'
import { createMarkdownSourceSession, markdownSourceEditorText } from '../utils/markdownSourceSession'
import './document-markdown-source.css'
import { registerRecoverySource, recoveryData, type RecoverySourceAddress } from '../features/editor-recovery/sourceSnapshots'

type Snapshot<Draft> = { draft: Draft; start: number; end: number }
type ReferencePlacement<Draft> = { draft: Draft; from: number; to: number }
type SourceReferencePicker<Draft> = {
  opener: HTMLButtonElement; cancel: () => void
  insert: (prepare: (draft: Draft, at: number) => ReferencePlacement<Draft>) => boolean
}
const sourceCommand = Annotation.define<boolean>()
const referencePlacement = Annotation.define<{ from: number; to: number }>()

function rawSourceOffset(source: string, offset: number): number {
  let raw = 0, normalized = 0
  while (raw < source.length && normalized < offset) {
    if (source[raw] === '\r' && source[raw + 1] === '\n') raw++
    raw++; normalized++
  }
  return raw
}

export type MarkdownSourceDialogText = {
  title: string; hint: string; editorLabel: string; cancel: string; undo: string; redo: string; apply: string
  applying: string; importing: string; attachments: string; conflict: string; laterEdits: string; attachmentChanged: string
}
/** Local CM state only. A clean canonical queue cannot stand in for an
 * unapplied Source draft. The owning shell unregisters a closed opening. */
export interface MarkdownSourceLocalState {
  dirty: boolean
  composing: boolean
  applying: boolean
  importing: boolean
}
/** Optional cold producer handoff. It updates local source ownership only;
 * the producer must already own its actual accepted persistence receipt. */
export interface MarkdownSourceAppliedCheckpoint<Draft extends { source: string }> {
  acceptedSource: string
  baseDraft: Draft
  rebase: (draft: Draft) => Draft | null
  committed: () => void
}
export type MarkdownSourceDialogProps<Draft extends { source: string }> = {
  sessionKey: object
  createDraft: () => Draft
  replaceChanges: (draft: Draft, changes: readonly MarkdownSourceChange[]) => Draft
  relocateReferenceSelection?: (draft: Draft, range: { from: number; to: number; insertAt: number }, copy: boolean) => ReferencePlacement<Draft>
  renderReferencePicker?: (picker: SourceReferencePicker<Draft>) => ReactNode
  onApply: (draft: Draft) => boolean | Promise<boolean>
  readApplyCheckpoint?: () => MarkdownSourceAppliedCheckpoint<Draft> | null
  isCurrent: () => boolean
  getReturnFocus: () => HTMLElement | null
  onCompositionChange?: (composing: boolean) => void
  onLocalStateChange?: (state: Readonly<MarkdownSourceLocalState>) => void
  recoveryAddress?: RecoverySourceAddress
  readRecoveryProvenance?: (draft: Draft) => unknown
  hasUnappliedChanges?: (draft: Draft, accepted: Draft) => boolean
  restored?: { draft: Draft; accepted: Draft; opening: Draft; selection: { anchor: number; head: number } }
  isZh: boolean
  onClose: () => void | boolean
  text?: Partial<MarkdownSourceDialogText>
}

export default function DocumentMarkdownSourceDialog({ blocks, isZh, onApply, onClose }: {
  blocks: DocumentBlockDraft[]
  isZh: boolean
  onApply: (blocks: DocumentBlockDraft[]) => boolean
  onClose: () => void
}) {
  const sessionKey = useRef({}).current
  const opener = useRef<HTMLElement | null>(null)
  return <MarkdownSourceDialog<MarkdownSourceDraft> sessionKey={sessionKey} isZh={isZh} onClose={onClose}
    createDraft={() => createMarkdownSourceDraft(blocks)}
    replaceChanges={(draft, changes) => replaceMarkdownSourceChanges(draft, [...changes])}
    hasUnappliedChanges={hasMarkdownSourceDraftChanges}
    onApply={draft => onApply(markdownSourceDraftToBlocks(draft))} isCurrent={() => true}
    getReturnFocus={() => {
      if (!opener.current) opener.current = document.querySelector<HTMLElement>('.document-header-more-button')
      return opener.current
    }} />
}

/** A changed opening identity remounts the one CM implementation. Old drafts
 * never flow into a new session's replace/apply callbacks, even at identical text. */
export function MarkdownSourceDialog<Draft extends { source: string }>(props: MarkdownSourceDialogProps<Draft>) {
  const opening = useRef({ key: props.sessionKey, generation: 0 })
  if (opening.current.key !== props.sessionKey) opening.current = { key: props.sessionKey, generation: opening.current.generation + 1 }
  const key = props.sessionKey
  return <MarkdownSourceDialogOpening key={opening.current.generation} {...props} ownsOpening={() => opening.current.key === key} />
}

function MarkdownSourceDialogOpening<Draft extends { source: string }>(props: MarkdownSourceDialogProps<Draft> & { ownsOpening: () => boolean }) {
  const { isZh } = props
  const [snapshot, setSnapshot] = useState<Snapshot<Draft>>(() => {
    const restored = props.restored, draft = restored?.draft ?? props.createDraft()
    return { draft, start: restored ? markdownSourceEditorText(draft.source.slice(0, restored.selection.anchor)).length : 0,
      end: restored ? markdownSourceEditorText(draft.source.slice(0, restored.selection.head)).length : 0 }
  })
  const current = useRef(snapshot), live = useRef(props); live.current = props
  const history = useRef({ entries: props.restored ? [{ draft: props.restored.accepted,
    start: Math.min(snapshot.start, markdownSourceEditorText(props.restored.accepted.source).length),
    end: Math.min(snapshot.end, markdownSourceEditorText(props.restored.accepted.source).length) }, snapshot] : [snapshot], index: props.restored ? 1 : 0, lastInput: 0 })
  const dialog = useRef<HTMLDialogElement>(null)
  const editorHost = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const detachedState = useRef<EditorState | null>(null)
  const composing = useRef(false)
  const compositionCallback = useRef<((composing: boolean) => void) | undefined>(undefined)
  const mounted = useRef(false), applying = useRef<object | null>(null)
  const compositionHistoryIndex = useRef(-1)
  const [isComposing, setIsComposing] = useState(false)
  const [error, setError] = useState('')
  const [isApplying, setIsApplying] = useState(false)
  const [importing, setImporting] = useState(false), importLock = useRef(false)
  const [placement, setPlacement] = useState<(Snapshot<Draft> & { copy: boolean }) | null>(null)
  const [picker, setPicker] = useState<SourceReferencePicker<Draft> | null>(null)
  const activePicker = useRef<SourceReferencePicker<Draft> | null>(null)
  const acceptedSource = useRef(props.restored?.accepted.source ?? snapshot.draft.source)
  const originalDraft = useRef(props.restored?.opening ?? snapshot.draft), acceptedDraft = useRef(props.restored?.accepted ?? snapshot.draft)
  const recovery = useRef<ReturnType<typeof registerRecoverySource> | null>(null)
  const dirty = (draft: Draft) => {
    const compare = live.current.hasUnappliedChanges
    return compare ? draft !== acceptedDraft.current && compare(draft, acceptedDraft.current) : draft.source !== acceptedSource.current
  }
  const reportRecovery = () => {
    const view = editor.current, entry = recovery.current
    if (!mounted.current || !entry || !view) return
    const draft = session.read(view.state), selection = view.state.selection.main
    const opening = originalDraft.current, accepted = acceptedDraft.current
    const provenance = live.current.readRecoveryProvenance?.(draft) ?? null
    let replayJson: string | undefined
    entry.update({ openingSource: opening.source, acceptedSource: acceptedSource.current, source: draft.source,
      dirty: dirty(draft),
      selection: { anchor: rawSourceOffset(draft.source, selection.anchor), head: rawSourceOffset(draft.source, selection.head) },
      composing: composing.current, applying: applying.current !== null, importing: importLock.current,
      serializeReplay: () => replayJson ??= JSON.stringify(recoveryData({ kind: 'knowbook-source-replay-data', version: 1,
        opening, accepted, current: draft, provenance })) })
  }
  const reportedLocalState = useRef<Readonly<MarkdownSourceLocalState> | null>(null)
  const reportLocalState = () => {
    if (!mounted.current) return
    reportRecovery()
    const state: Readonly<MarkdownSourceLocalState> = Object.freeze({ dirty: dirty(current.current.draft),
      composing: composing.current, applying: applying.current !== null, importing: importLock.current })
    const before = reportedLocalState.current
    if (before && before.dirty === state.dirty && before.composing === state.composing
      && before.applying === state.applying && before.importing === state.importing) return
    reportedLocalState.current = state
    live.current.onLocalStateChange?.(state)
  }
  const labelId = useId(), hintId = useId()
  const text: MarkdownSourceDialogText = {
    title: isZh ? '编辑 Markdown 源码' : 'Edit Markdown source',
    hint: isZh ? '在完整正文中连续选择和编辑；应用后自动保存。' : 'Select and edit across the complete body. Changes autosave after applying.',
    editorLabel: isZh ? 'Markdown 正文源码' : 'Markdown body source', cancel: isZh ? '取消' : 'Cancel',
    undo: isZh ? '撤销' : 'Undo', redo: isZh ? '重做' : 'Redo', apply: isZh ? '应用更改' : 'Apply changes',
    applying: isZh ? '正在应用…' : 'Applying…', importing: isZh ? '正在导入附件…' : 'Importing attachments…',
    attachments: isZh ? '插入图片或附件（单个最多 25 MB）' : 'Insert images or attachments (up to 25 MB each)',
    conflict: isZh ? '正文已在其他位置更新。请先复制当前源码，再重新打开以合并更改。' : 'The document changed elsewhere. Copy this source, then reopen to merge your changes.',
    laterEdits: isZh ? '提交的版本已应用；之后的输入仍保留在此，请检查后再次应用。' : 'The submitted version was applied. Later input remains here; review it before applying again.',
    attachmentChanged: isZh ? '源码已变化，附件尚未插入，请重试。' : 'The source changed; retry inserting the attachments.',
    ...props.text
  }
  const canUse = () => mounted.current && live.current.ownsOpening() && live.current.isCurrent()
  const sourceSession = useRef<ReturnType<typeof createMarkdownSourceSession<Draft>> | null>(null)
  if (!sourceSession.current) sourceSession.current = createMarkdownSourceSession({ draft: snapshot.draft,
    replaceChanges: (draft, changes) => live.current.replaceChanges(draft, changes), isCurrent: canUse,
    onError: cause => { if (canUse()) setError(cause instanceof Error ? cause.message : String(cause)) } })
  const session = sourceSession.current

  const replayPlacement = (view: EditorView, next: ReferencePlacement<Draft>, previous: { from: number; to: number }) => {
    const before = view.state.doc.toString(), source = markdownSourceEditorText(next.draft.source)
    view.dispatch({ changes: before === source ? [] : markdownSourceChange(before, source),
      selection: { anchor: markdownSourceEditorText(next.draft.source.slice(0, next.from)).length,
        head: markdownSourceEditorText(next.draft.source.slice(0, next.to)).length },
      scrollIntoView: true, annotations: [session.replay.of(next.draft), referencePlacement.of(previous)] })
    return session.read(view.state) === next.draft
  }

  const beginReferenceInsertion = (opener: HTMLButtonElement) => {
    const view = editor.current
    if (!view || !canUse() || composing.current || applying.current || importLock.current || activePicker.current) return
    const draft = session.read(view.state), selection = view.state.selection
    if (selection.ranges.length !== 1 || !selection.main.empty) {
      setError(isZh ? '请将光标放在要插入引用的位置。' : 'Place the cursor where the reference should go.')
      view.focus()
      return
    }
    const at = rawSourceOffset(draft.source, selection.main.head)
    const request: SourceReferencePicker<Draft> = {
      opener,
      cancel: () => {
        if (activePicker.current !== request) return
        activePicker.current = null; setPicker(null)
      },
      insert: prepare => {
        if (activePicker.current !== request || editor.current !== view || !canUse()
          || composing.current || applying.current || importLock.current
          || session.read(view.state) !== draft || !view.state.selection.eq(selection)) throw new Error(text.conflict)
        const next = prepare(draft, at)
        if (!replayPlacement(view, next, { from: selection.main.from, to: selection.main.to })) return false
        setPlacement(null); request.cancel(); return true
      }
    }
    setError(''); activePicker.current = request; setPicker(request)
  }

  const beginPlacement = (copy: boolean) => {
    const view = editor.current
    if (!view || !canUse() || composing.current || applying.current || importLock.current) return
    const { from, to } = view.state.selection.main
    setError(from === to ? isZh ? '请选择完整的同步引用源码。' : 'Select the complete source of a synced reference.' : '')
    if (from !== to) setPlacement({ draft: session.read(view.state), start: from, end: to, copy })
    view.focus()
  }

  const placeSelection = () => {
    const view = editor.current, relocate = live.current.relocateReferenceSelection
    if (!placement || !view || !relocate || composing.current || applying.current || importLock.current) return
    const draft = session.read(view.state), selection = view.state.selection.main
    if (!canUse() || draft !== placement.draft) { setError(text.conflict); setPlacement(null); return }
    if (!selection.empty) {
      setError(isZh ? '请将光标放在目标位置。' : 'Place the cursor at the destination.'); view.focus(); return
    }
    try {
      const next = relocate(draft, { from: rawSourceOffset(draft.source, placement.start),
        to: rawSourceOffset(draft.source, placement.end), insertAt: rawSourceOffset(draft.source, selection.head) }, placement.copy)
      if (replayPlacement(view, next, { from: placement.start, to: placement.end })) { setError(''); setPlacement(null) }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    view.focus()
  }

  const record = (before: Snapshot<Draft>, next: Snapshot<Draft>, input: boolean) => {
    const state = history.current
    state.entries[state.index] = before
    state.entries.length = state.index + 1
    if (input && state.index > 0 && (Date.now() - state.lastInput < 600
      || composing.current && state.index > compositionHistoryIndex.current)) state.entries[state.index] = next
    else { state.entries.push(next); state.index++ }
    if (state.entries.length > 80) {
      state.entries.shift(); state.index--
      compositionHistoryIndex.current = Math.max(-1, compositionHistoryIndex.current - 1)
    }
    state.lastInput = input ? Date.now() : 0
  }
  const undo = (direction: -1 | 1) => {
    const view = editor.current
    if (!view || composing.current || !canUse()) return
    const state = history.current, index = state.index + direction
    if (index < 0 || index >= state.entries.length) return
    const next = state.entries[index], source = markdownSourceEditorText(next.draft.source), before = view.state.doc.toString()
    view.dispatch({ changes: before === source ? [] : markdownSourceChange(before, source),
      selection: { anchor: next.start, head: next.end }, scrollIntoView: true, annotations: session.replay.of(next.draft) })
    if (session.read(view.state) !== next.draft) return
    state.index = index; state.lastInput = 0
    setSnapshot(current.current)
    if (canUse() && !view.hasFocus) view.focus()
  }
  const format = (kind: MarkdownFormat) => {
    const view = editor.current
    if (!view || composing.current || !canUse()) return
    try {
      const changes: MarkdownSourceChange[] = [], selection = view.state.selection.main
      const result = formatMarkdownSelection(view.state.doc.toString(), selection.from, selection.to, kind,
        isZh ? '链接' : 'Link', change => changes.push(change))
      // All edits are in the original CM coordinates. The field maps them to
      // raw draft offsets once, before the transaction can change the DOM.
      view.dispatch({ changes: changes.toSorted((a, b) => a.from - b.from), selection: { anchor: result.start, head: result.end },
        scrollIntoView: true, annotations: sourceCommand.of(true) })
      if (canUse() && !view.hasFocus) view.focus()
    } catch (cause) { if (canUse()) setError(cause instanceof Error ? cause.message : String(cause)) }
  }
  // Explicit Cancel can discard a stale opening; staleness removes its write
  // authority, never the user's ability to close it after preserving text.
  const close = () => {
    if (mounted.current && live.current.ownsOpening() && !composing.current && !applying.current && !importLock.current && !activePicker.current) {
      if (live.current.onClose() !== false) { recovery.current?.acceptedClose(); recovery.current = null }
    }
  }
  const apply = async () => {
    if (composing.current || importLock.current || applying.current || activePicker.current || !canUse()) return
    const submitted = current.current.draft, receipt = {}, opening = live.current
    applying.current = receipt; setIsApplying(true); setError('')
    try {
      reportLocalState()
      if (!canUse() || live.current.sessionKey !== opening.sessionKey) return
      const accepted = await opening.onApply(submitted)
      if (!canUse() || live.current.sessionKey !== opening.sessionKey) return
      const submittedStillCurrent = current.current.draft === submitted
      const checkpoint = opening.readApplyCheckpoint?.()
      if (checkpoint) {
        const view = editor.current, retained = current.current, rebased = checkpoint.rebase(retained.draft)
        if (!view || !rebased || rebased.source !== retained.draft.source || checkpoint.baseDraft.source !== checkpoint.acceptedSource) {
          throw new Error(isZh ? '已提交版本已确认，但当前源码不能安全换基。原输入已保留，请复制后重新打开。'
            : 'The submitted version is confirmed, but this source cannot safely checkpoint. Input is retained; copy it and reopen.')
        }
        const length = markdownSourceEditorText(checkpoint.acceptedSource).length
        const entries: Snapshot<Draft>[] = [{ draft: checkpoint.baseDraft, start: Math.min(retained.start, length), end: Math.min(retained.end, length) }]
        let index = -1, compositionIndex = 0
        const previous = history.current
        for (let at = 0; at < previous.entries.length; at++) {
          const item = previous.entries[at], mapped = checkpoint.rebase(item.draft)
          if (!mapped) continue // The confirmed A is the new local Source Undo floor.
          const next = { ...item, draft: mapped }
          let destination: number
          if (mapped === checkpoint.baseDraft && entries.length === 1) { entries[0] = next; destination = 0 }
          else { entries.push(next); destination = entries.length - 1 }
          if (at === previous.index) index = destination
          if (at === compositionHistoryIndex.current) compositionIndex = destination
        }
        if (index < 0 || entries[index].draft !== rebased) { entries.push({ ...retained, draft: rebased }); index = entries.length - 1 }
        while (entries.length > 80) { const remove = index > 1 ? 1 : entries.length - 1; entries.splice(remove, 1); if (remove < index) index--; if (remove <= compositionIndex) compositionIndex = Math.max(0, compositionIndex - 1) }
        // No text/selection replacement, no filter:false, and no compositionend.
        // The real session field must accept this exact same-byte checkpoint.
        view.dispatch({ annotations: session.replay.of(rebased) })
        if (session.read(view.state) !== rebased) throw new Error('The original Source view did not accept its checkpoint')
        history.current = { entries, index, lastInput: 0 }
        compositionHistoryIndex.current = composing.current ? Math.min(index, compositionIndex) : -1
        acceptedSource.current = checkpoint.acceptedSource
        acceptedDraft.current = checkpoint.baseDraft
        checkpoint.committed()
        reportLocalState()
      }
      if (accepted === true) {
        acceptedSource.current = submitted.source
        acceptedDraft.current = checkpoint?.baseDraft ?? submitted
        reportLocalState()
        if (!canUse() || live.current.sessionKey !== opening.sessionKey) return
        if (submittedStillCurrent && !composing.current && !importLock.current) {
          if (opening.onClose() !== false) { recovery.current?.acceptedClose(); recovery.current = null }
        }
        else setError(text.laterEdits)
      } else if (accepted === false) setError(checkpoint ? text.laterEdits : text.conflict)
      else throw new Error('Markdown source Apply must return a boolean result')
    } catch (cause) {
      if (canUse() && live.current.sessionKey === opening.sessionKey) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (applying.current === receipt) {
        applying.current = null
        if (mounted.current) { setIsApplying(false); reportLocalState() }
      }
    }
  }
  const insertFiles = async (files: File[], position?: number) => {
    const view = editor.current
    if (!view || !files.length || importLock.current || composing.current || !canUse()) return
    importLock.current = true; setImporting(true); setError('')
    const draft = current.current.draft, selection = view.state.selection.main
    const from = position ?? selection.from, to = position ?? selection.to
    try {
      reportLocalState()
      if (editor.current !== view || !canUse()) return
      const attachments = await importAttachmentFiles(files)
      if (editor.current !== view || !canUse()) return
      if (current.current.draft !== draft) throw new Error(text.attachmentChanged)
      const insert = attachments.map(attachmentMarkdown).join('\n')
      const changes = [{ from, to, insert }]
      view.dispatch({ changes, selection: { anchor: from + insert.length }, scrollIntoView: true, annotations: sourceCommand.of(true) })
    } catch (error) { if (editor.current === view && canUse()) setError(String(error)) }
    finally { importLock.current = false; if (mounted.current) { setImporting(false); reportLocalState() } }
  }
  // The same editor state can attach to a new view. Its handlers read live props.
  const handlers = useRef<{ update: (update: ViewUpdate) => void; keydown: (event: KeyboardEvent) => boolean }>({
    update: (_update: ViewUpdate) => {},
    keydown: (_event: KeyboardEvent) => false
  })
  handlers.current = {
    update: update => {
      if (!canUse()) return
      let changed = false
      for (const transaction of update.transactions) {
        const draft = session.read(transaction.state), previous = session.read(transaction.startState)
        const selected = transaction.newSelection.main, before = transaction.startState.selection.main
        const next = { draft, start: selected.from, end: selected.to }
        const placement = transaction.annotation(referencePlacement)
        const command = placement !== undefined || transaction.annotation(sourceCommand) === true
        if (draft !== previous && (command || !session.isReplay(transaction))) {
          record({ draft: previous, start: placement?.from ?? before.from, end: placement?.to ?? before.to }, next, !command)
        }
        changed ||= draft !== previous
        current.current = next
      }
      if (changed) { setSnapshot(current.current); reportLocalState() }
      else if (update.selectionSet) reportRecovery()
    },
    keydown: event => {
      if (isImeKeyboardEvent(event, composing.current)) { event.stopPropagation(); return false }
      const key = event.key.toLowerCase(), modifier = (event.ctrlKey || event.metaKey) && !event.altKey
      if (modifier && (key === 'z' || key === 'y')) { undo(key === 'y' || event.shiftKey ? 1 : -1); return true }
      if (modifier && key === 's') { void apply(); return true }
      if (event.altKey && event.key === 'F10') {
        dialog.current?.querySelector<HTMLButtonElement>('[role="toolbar"] button')?.focus(); return true
      }
      const kind = markdownFormatShortcut(event)
      if (kind) { format(kind); return true }
      return false
    }
  }
  useLayoutEffect(() => {
    mounted.current = true
    // StrictMode and Suspense can replay this effect without ending the keyed
    // opening. Only an accepted close releases its recovery registration.
    const { recoveryAddress, sessionKey } = live.current
    if (recoveryAddress) recovery.current ??= registerRecoverySource(sessionKey, recoveryAddress)
    const returnFocus = live.current.getReturnFocus()
    if (canUse()) dialog.current?.showModal()
    const state = detachedState.current ?? EditorState.create({
      doc: markdownSourceEditorText(current.current.draft.source),
      selection: { anchor: current.current.start, head: current.current.end },
      extensions: [session.extension, EditorState.tabSize.of(2), EditorView.lineWrapping, drawSelection(), keymap.of(standardKeymap),
        EditorView.theme({ '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
          backgroundColor: 'color-mix(in srgb, var(--kb-accent) 25%, transparent)'
        } }),
        EditorView.contentAttributes.of({ 'aria-label': text.editorLabel, 'aria-describedby': hintId, spellcheck: 'false' }),
        EditorView.updateListener.of(update => handlers.current.update(update)),
        Prec.highest(EditorView.domEventHandlers({
          keydown: event => handlers.current.keydown(event),
          compositionstart: () => {
            if (composing.current || !canUse()) return false
            compositionCallback.current = live.current.onCompositionChange
            composing.current = true; setIsComposing(true)
            history.current.lastInput = 0; compositionHistoryIndex.current = history.current.index
            reportLocalState()
            compositionCallback.current?.(true)
            return false
          },
          compositionend: () => {
            if (!composing.current) return false
            const callback = compositionCallback.current
            compositionCallback.current = undefined
            composing.current = false; setIsComposing(false); history.current.lastInput = Date.now()
            // A real end belongs to the callback captured by that exact start,
            // even if parent callbacks changed while native IME was active.
            callback?.(false)
            reportLocalState()
            return false
          }
        }))]
    })
    const view = new EditorView({ parent: editorHost.current!, state })
    detachedState.current = null
    editor.current = view
    reportLocalState()
    if (canUse()) view.focus()
    return () => {
      const active = document.activeElement
      const restore = live.current.ownsOpening() && live.current.isCurrent() && document.hasFocus()
        && returnFocus?.isConnected && (active === document.body || active instanceof Node && dialog.current?.contains(active))
      mounted.current = false
      activePicker.current = null
      // Preserve the draft field and selection direction across view teardown.
      detachedState.current = view.state
      editor.current = null
      // Layout cleanup runs before React removes the modal. Close it first so
      // the background trigger is no longer inert when restoring its focus.
      dialog.current?.close()
      view.destroy()
      // Cleanup cannot manufacture compositionend or transfer an old lease to
      // another opening. The owning shell handles unresolved IME/recovery.
      if (restore && returnFocus) returnFocus.focus({ preventScroll: true })
    }
  }, [])

  return <>{createPortal(<dialog ref={dialog} className="document-markdown-source" aria-labelledby={labelId} aria-describedby={hintId}
    onPasteCapture={event => { if (event.clipboardData.files.length) { event.preventDefault(); event.stopPropagation(); void insertFiles(Array.from(event.clipboardData.files)) } }}
    onDragOverCapture={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation() } }}
    onDropCapture={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation(); void insertFiles(Array.from(event.dataTransfer.files), editor.current?.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined) } }}
    onKeyDown={event => {
      event.stopPropagation()
      // CodeMirror handles editor events first. Dialog controls use the same
      // commands without replaying an already handled editor transaction.
      if (!event.defaultPrevented && handlers.current.keydown(event.nativeEvent)) event.preventDefault()
    }} onCancel={event => { event.preventDefault(); close() }}>
    <header><h3 id={labelId}>{text.title}</h3>
      <button type="button" className="secondary-button" disabled={isComposing || importing || isApplying} onClick={close}>{text.cancel}</button></header>
    <p id={hintId}>{text.hint}</p>
    <MarkdownFormatToolbar isZh={isZh} onFormat={format} onReturnToEditor={() => { if (canUse()) editor.current?.focus() }} />
    <label className="markdown-source-attachments">{importing ? text.importing : text.attachments}
      <input type="file" multiple disabled={importing || isComposing} onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void insertFiles(files) }} /></label>
    <div ref={editorHost} className="document-markdown-source-editor" />
    {(props.relocateReferenceSelection || props.renderReferencePicker) && <div className="markdown-source-attachments">
      {props.relocateReferenceSelection && (placement ? <>
        <span>{isZh ? '将光标放在要插入选区的位置。' : 'Place the cursor where the selection should go.'}</span>
        <button type="button" className="secondary-button" disabled={isComposing || importing || isApplying} onClick={placeSelection}>
          {placement.copy ? isZh ? '复制到光标处' : 'Copy to cursor' : isZh ? '移动到光标处' : 'Move to cursor'}</button>
        <button type="button" className="secondary-button" onClick={() => { setPlacement(null); setError(''); editor.current?.focus() }}>
          {isZh ? '取消定位' : 'Cancel placement'}</button>
      </> : <>
        <button type="button" className="secondary-button" disabled={isComposing || importing || isApplying} onClick={() => beginPlacement(false)}>
          {isZh ? '移动引用选区' : 'Move reference selection'}</button>
        <button type="button" className="secondary-button" disabled={isComposing || importing || isApplying} onClick={() => beginPlacement(true)}>
          {isZh ? '复制引用选区' : 'Copy reference selection'}</button>
      </>)}
      {props.renderReferencePicker && !placement && <button type="button" className="secondary-button"
        disabled={isComposing || importing || isApplying} onClick={event => beginReferenceInsertion(event.currentTarget)}>
        {isZh ? '插入已有同步块' : 'Insert existing synced block'}</button>}
    </div>}
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" className="secondary-button" disabled={isComposing || history.current.index === 0} onClick={() => undo(-1)}>{text.undo}</button>
      <button type="button" className="secondary-button" disabled={isComposing || history.current.index + 1 >= history.current.entries.length} onClick={() => undo(1)}>{text.redo}</button>
      <button type="button" className="primary-button" disabled={isComposing || importing || isApplying} onClick={() => { void apply() }}>{isApplying ? text.applying : text.apply}</button></footer>
  </dialog>, document.body)}{picker && props.renderReferencePicker?.(picker)}</>
}
