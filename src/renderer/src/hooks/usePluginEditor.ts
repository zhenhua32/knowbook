import { useLayoutEffect, useMemo, useRef } from 'react'
import { flushSync } from 'react-dom'
import type { FullTrustEditorApi, FullTrustEditorSelection } from '../full-trust-plugin-registry'
import type { DocumentsDomainState } from '../types/appDomains'
import { getRichTextHistoryBridge } from '../rich-text/history'
import { isIndependentEditorIsland } from '../utils/editorIsland'
import { canonicalInlineInputLocked } from '../features/synced-blocks/inlineBridge'

export type PluginEditorFactory = (isMounted: () => boolean) => FullTrustEditorApi

type Host = Pick<DocumentsDomainState,
  'selectedDocumentId' | 'selectedDocument' | 'detailLoading' | 'documentLoadError' | 'isEditing' |
  'isReadingMode' | 'isBlockMoveBusy' | 'isSyncedHostComposing' | 'selectedBlockRange' | 'blockTextareaRefs' |
  'getDraftBlocks' | 'getBlockActionTarget' | 'isBlockActionTargetCurrent' | 'checkpointDraft' |
  'updateDraftBlock' | 'setActiveCursorPosition'>

const editable = /^(?:text|paragraph|heading-[1-6]|quote|todo|numbered-todo|bulleted-list|numbered-list)$/

function available(host: Host | null): host is Host {
  return Boolean(host?.selectedDocumentId && host.selectedDocument?.id === host.selectedDocumentId
    && host.isEditing && !host.detailLoading && !host.documentLoadError && !host.isReadingMode
    && !host.selectedBlockRange && !host.isBlockMoveBusy && !host.isSyncedHostComposing()
    && !canonicalInlineInputLocked())
}

// Each mounted contribution owns its latest capture. No editor nodes, mutable draft
// objects or offsets supplied by the plugin participate in resolving a write.
export function createPluginEditor(current: () => Host | null): FullTrustEditorApi {
  let pending: { value: FullTrustEditorSelection; apply: (text: string) => boolean } | null = null
  return {
    getSelection() {
      pending = null
      const host = current()
      if (!available(host)) return null
      const active = document.activeElement
      if (!(active instanceof HTMLElement) || isIndependentEditorIsland(active)) return null
      const input = active instanceof HTMLTextAreaElement && active.matches('.block-inline-textarea') ? active : null
      const rich = !input && getRichTextHistoryBridge(active)?.capturePluginSelection?.()
      if (!input && !rich) return null
      const index = input ? host.blockTextareaRefs.current.indexOf(input) : -1
      const blocks = host.getDraftBlocks()
      const position = rich ? blocks.findIndex(block => block.id === rich.blockId) : index
      const block = blocks[position]
      if (!block?.id || !editable.test(block.type)) return null
      if (input && (input.disabled || input.readOnly || input.value !== block.content)) return null
      const target = host.getBlockActionTarget([block.id])
      if (!target || target.documentId !== host.selectedDocumentId) return null
      const from = input?.selectionStart ?? 0, to = input?.selectionEnd ?? 0
      const text = rich ? rich.text : block.content.slice(from, to)
      if (/[\r\n\uD800-\uDFFF]/u.test(text)) return null
      const value = Object.freeze({ documentId: target.documentId, blockId: block.id,
        mode: rich ? 'rich-text' as const : 'markdown' as const, text })
      pending = { value, apply(markdown) {
        const next = current()
        if (!available(next) || document.activeElement !== active || !active.isConnected
          || next.getDraftBlocks() !== blocks || !next.isBlockActionTargetCurrent(target)) return false
        if (rich) return rich.replace(markdown)
        if (!input || next.blockTextareaRefs.current[index] !== input || input.readOnly || input.disabled
          || input.value !== block.content || input.selectionStart !== from || input.selectionEnd !== to) return false
        const content = block.content.slice(0, from) + markdown + block.content.slice(to)
        if (content === block.content || /[\uD800-\uDFFF]/u.test(content)) return false
        // Close pending typing before editing and checkpoint the new caret before
        // the next keystroke, so one Ctrl+Z reverses exactly this operation.
        next.checkpointDraft()
        const caret = from + markdown.length
        flushSync(() => {
          next.updateDraftBlock(index, { content })
          next.setActiveCursorPosition(caret)
        })
        const updated = next.getDraftBlocks()[index]
        if (updated?.id !== value.blockId || updated.content !== content) return false
        if (document.activeElement === input) input.setSelectionRange(caret, caret)
        next.checkpointDraft()
        return true
      } }
      return value
    },
    replaceSelection(selection, markdown) {
      if (!pending || pending.value !== selection) return false
      const { apply } = pending
      pending = null
      if (typeof markdown !== 'string' || /[\r\n\uD800-\uDFFF]/u.test(markdown) || markdown === selection.text) return false
      return apply(markdown)
    }
  }
}

export function usePluginEditor(documents: Host): PluginEditorFactory {
  const latest = useRef<Host | null>(null)
  useLayoutEffect(() => {
    latest.current = documents
    return () => { latest.current = null }
  }, [documents])
  return useMemo(() => isMounted => createPluginEditor(() => isMounted() ? latest.current : null), [])
}
