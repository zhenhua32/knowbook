import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PluginV2Preview, PluginV2PreviewAction, PluginV2PreviewStep } from '@shared/contracts'
import { registerModalFamily } from '../hooks/useDialogCloseFocus'
import { PluginViewNodeRenderer } from './PluginViewNodeRenderer'

type Target = { pluginId: string; revisionId: string; isZh: boolean }

export function PluginTrialButton({ pluginId, revisionId, isZh }: Target) {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    if (!open || !element) return
    const parent = trigger.current?.closest<HTMLElement>('dialog, [aria-modal="true"]') ?? null
    const family = registerModalFamily(element, parent)
    element.showModal()
    family.opened()
    return () => {
      family.closing()
      element.close()
      family.release()
    }
  }, [open])
  return <>
    <button className="plugin-text-action plugin-trial-trigger" ref={trigger} type="button"
      aria-label={`${isZh ? '试用' : 'Try'} ${revisionId.slice(0, 19)}`} aria-haspopup="dialog"
      onClick={() => { setCurrent(null); setOpen(true) }}>{isZh ? '试用' : 'Try'}</button>
    {open && createPortal(
      <dialog ref={dialog} className="plugin-trial" aria-label={isZh ? '隔离预览' : 'Isolated preview'}
        onKeyDown={event => event.stopPropagation()}
        onCancel={event => { event.preventDefault(); setOpen(false) }}>
        <header>
          <strong>{isZh ? '隔离预览' : 'Isolated preview'}</strong>
          <button className="secondary-button" type="button" onClick={() => setOpen(false)}>
            {isZh ? '关闭预览' : 'Close preview'}
          </button>
        </header>
        <p>{isZh
          ? '示例库有两篇笔记，今天新建一篇、修改一篇。当前示例有 5 个词和 1 条待办。操作只影响当前试用区，重置或关闭后丢弃。'
          : 'Two sample notes, one new and one edited today. The sample has 5 words and 1 task. Changes stay in this preview until you reset or close it.'}</p>
        <div className="plugin-trial-columns">
          <PreviewPane key={revisionId} pluginId={pluginId} revisionId={revisionId} isZh={isZh} setCurrent={setCurrent} />
          {current && current !== revisionId && (
            <PreviewPane key={current} pluginId={pluginId} revisionId={current} isZh={isZh} />
          )}
        </div>
      </dialog>, document.body)}
  </>
}

function PreviewPane({ pluginId, revisionId, isZh: zh, setCurrent }: Target & { setCurrent?: (id: string | null) => void }) {
  const [preview, setPreview] = useState<PluginV2Preview>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [reset, setReset] = useState(0)
  const [step, setStep] = useState<PluginV2PreviewStep>()
  const session = useRef<string | undefined>(undefined)
  const pending = useRef(false)
  useEffect(() => {
    let cancelled = false
    setBusy(true)
    setError('')
    let sessionId: string | undefined
    setStep(undefined)
    void Promise.resolve().then(async () => {
      if (cancelled) return
      try {
        const result = await window.knowbook.previewPluginV2({ pluginId, revisionId })
        if (cancelled) {
          await window.knowbook.closePluginV2Preview(result.sessionId)
          return
        }
        sessionId = session.current = result.sessionId
        setPreview(result)
        setCurrent?.(result.currentRevisionId)
      } catch (reason) {
        if (!cancelled) setError(String(reason))
      } finally {
        if (!cancelled) setBusy(false)
      }
    })
    return () => {
      cancelled = true
      session.current = undefined
      if (sessionId) void window.knowbook.closePluginV2Preview(sessionId).catch(() => {})
    }
  }, [pluginId, revisionId, reset, setCurrent])

  const run = async (action: PluginV2PreviewAction) => {
    if (pending.current || busy || !preview || session.current !== preview.sessionId) return null
    const { sessionId } = preview
    setError('')
    setBusy(true)
    pending.current = true
    try {
      const result = await window.knowbook.runPluginV2Preview({ sessionId, action, sequence: step?.sequence ?? 0 })
      if (session.current !== sessionId) return null
      setStep(result)
      return result.outcome.result
    } catch (reason) {
      if (session.current === sessionId) setError(String(reason))
      return null
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const outcome = step?.outcome
  const skipped = step?.skipped ?? preview?.skipped ?? []
  return <section>
    <header>
      <strong>{setCurrent ? (zh ? '试用版本' : 'Selected') : (zh ? '当前版本' : 'Current')}</strong>
      <small className="plugin-trial-count">{zh ? '已操作 ' + (step?.sequence ?? 0) + ' 次' : 'Actions: ' + (step?.sequence ?? 0)}</small>
      <button type="button" className="plugin-text-action" disabled={busy}
        onClick={() => { setPreview(undefined); setReset(value => value + 1) }}>{zh ? '重置' : 'Reset'}</button>
    </header>
    <code title={revisionId}>{preview?.name} {preview?.version} · {revisionId.slice(0, 19)}</code>
    {preview && <fieldset key={reset} disabled={busy}>
      {preview.views.map(({ slot, id, root }) => (
        <div className="plugin-view" key={slot + '/' + id}>
          <small>{slot}</small>
          <PluginViewNodeRenderer node={root} runAction={(action, control) => run({
            slot, contributionId: id, handler: action.handler,
            ...(action.arguments === undefined ? {} : { arguments: action.arguments }), ...(control ? { control } : {})
          })} />
        </div>
      ))}
      {preview.documents.map(({ id, label, handler }) => (
        <button key={id} className="secondary-button" type="button"
          onClick={() => void run({ slot: 'document.action', contributionId: id, handler })}>{label}</button>
      ))}
      {skipped.length > 0 && <p>{zh ? '未模拟' : 'Not simulated'} · {skipped.join(', ')}</p>}
    </fieldset>}
    <div aria-live="polite">
      {busy && <p>{zh ? '正在试运行…' : 'Running preview…'}</p>}
      {error && <p role="alert">{error}</p>}
      {outcome && !error && !busy && <div className="plugin-trial-outcome">
        <strong>{zh ? '本次模拟结果' : 'Simulated result'}</strong>
        {outcome.notifications.map((item, index) => <p key={index}>{item}</p>)}
        {outcome.created.map((note, index) => <p key={index}>{zh ? '新建笔记' : 'Created'} · {note.title}
          {note.headings.map((item, i) => <span key={i}>{item}</span>)}</p>)}
        {!!outcome.updated.length && <p>{zh ? '更新示例文档' : 'Sample updates'} · {outcome.updated.length}</p>}
        {!!outcome.themes.length && <p>{zh ? '模拟主题' : 'Sample theme'} · {outcome.themes.join(' → ')}</p>}
        {outcome.result !== null && <pre>{typeof outcome.result === 'object' && !Array.isArray(outcome.result)
          && typeof outcome.result.message === 'string' ? outcome.result.message : JSON.stringify(outcome.result, null, 2)}</pre>}
        <small>{outcome.capabilities.join(' · ') || (zh ? '未调用宿主能力' : 'No host calls')}</small>
      </div>}
    </div>
  </section>
}
