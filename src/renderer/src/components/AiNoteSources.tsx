import type { SemanticSearchResult } from '@shared/contracts'
import type { AiSources } from '../hooks/aiStateActions'
import type { UiText } from '../i18n'

type SourceProps = {
  sources?: AiSources
  isZh: boolean
  onOpenDocument: (id: string) => void
}

export function AiSourcesHint({ sources, prompt, isZh }: Pick<SourceProps, 'sources' | 'isZh'> & { prompt: string }) {
  if (!sources) return null
  const { enabled, review } = sources
  const count = review?.notes.filter(note => !note.excluded).length
  return <p className="mini-hint ai-sources-hint">
    {!enabled ? (isZh ? '相关笔记仅在本地查找，不随问题发送。' : 'Related notes are searched locally and will not be sent.')
      : !review ? (isZh ? '提问时最多附加 4 篇笔记的相关片段。可先查找并取消勾选。' : 'Up to 4 matching notes may be excerpted. Search first to review or exclude them.')
      : review.prompt !== prompt.trim() ? (isZh ? '问题已更改。重新查找前，仅发送当前文档。' : 'Question changed. Only this document will be sent until you search again.')
      : count ? (isZh ? `已勾选 ${count} 篇笔记，内容有变更的片段会跳过。` : `${count} notes selected. Changed excerpts will be skipped.`)
      : (isZh ? '仅发送当前文档。' : 'Only the current document will be sent.')}
  </p>
}

export function AiNotePreview({ sources, prompt, notes, isZh, ui, onOpenDocument }: SourceProps & {
  prompt: string; notes: SemanticSearchResult[]; ui: UiText
}) {
  const review = sources?.review
  return <div className="ai-context-list">
    {notes.map((note, index) => <div key={note.documentId} className="ai-note-preview">
      {sources?.enabled && review ? <label className="ai-note-include"><input type="checkbox"
        aria-label={isZh ? `随问题发送「${note.title}」` : `Include ${note.title} with question`}
        checked={!review.notes[index]?.excluded && review.prompt === prompt.trim()} disabled={review.prompt !== prompt.trim()}
        onChange={event => {
          const excluded = !event.currentTarget.checked
          sources.setReview({ ...review, notes: review.notes.map(item => item.documentId === note.documentId ? { ...item, excluded } : item) })
        }} /></label> : null}
      <button className="ai-context-card" onClick={() => onOpenDocument(note.documentId)} type="button">
        <span className="ai-context-head"><strong className="ai-context-title">{note.title}</strong>
          <span className="ai-context-score">{ui.matchPercent(Math.round(note.score * 100))}</span></span>
        <span className="ai-context-path">{note.path}</span>
        <span className="ai-context-snippet">{note.snippet || note.summary || (isZh ? '仅标题与路径' : 'Title and path only')}</span>
      </button>
    </div>)}
  </div>
}

export function AiSentSources({ sources, isZh, onOpenDocument }: SourceProps) {
  const reply = sources?.reply
  if (!reply) return null
  const { references, omittedBlocks } = reply
  return <div className="ai-sent-sources">
    {omittedBlocks?.length ? <p role="status">{isZh
      ? `当前文档第 ${omittedBlocks.join('、')} 块有无法读取的内容，这部分未参与回答。`
      : `Unreadable content in document blocks ${omittedBlocks.join(', ')} was omitted.`}</p> : null}
    {!references?.length ? (isZh ? '本次未附加其他笔记。' : 'No other notes were sent.') : <>
      <strong>{isZh ? '本次随问题发送的资料' : 'Sources sent with this question'}</strong>
      {references.map(note => <details key={note.documentId}>
        <summary>{note.path}</summary>
        {note.snippet && <p>{note.snippet}</p>}
        <button className="secondary-button" type="button" onClick={() => onOpenDocument(note.documentId)}>
          {isZh ? '打开原文' : 'Open note'}
        </button>
      </details>)}
    </>}
  </div>
}
