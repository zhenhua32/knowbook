import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PluginV2Preview, PluginV2PreviewAction } from '@shared/contracts'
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
          ? '示例库有两篇笔记，今天新建一篇、修改一篇。当前示例有 5 个词和 1 条待办。每次操作在临时库中重放，关闭即丢弃。'
          : 'Two sample notes, one new and one edited today. The sample has 5 words and 1 task. Actions replay in a disposable workspace.'}</p>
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
  const history = useRef<PluginV2PreviewAction[]>([])
  const pending = useRef(false)
  useEffect(() => {
    let cancelled = false
    setBusy(true)
    setError('')
    history.current = []
    void Promise.resolve().then(async () => {
      if (cancelled) return
      try {
        const result = await window.knowbook.previewPluginV2({ pluginId, revisionId })
        if (!cancelled) {
          setPreview(result)
          setCurrent?.(result.currentRevisionId)
        }
      } catch (reason) {
        if (!cancelled) setError(String(reason))
      } finally {
        if (!cancelled) setBusy(false)
      }
    })
    return () => { cancelled = true }
  }, [pluginId, revisionId, reset, setCurrent])

  const run = async (action: PluginV2PreviewAction) => {
    if (pending.current || busy || !preview?.remaining) return null
    setError('')
    setBusy(true)
    pending.current = true
    try {
      const actions = [...history.current, action]
      const result = await window.knowbook.previewPluginV2({ pluginId, revisionId, actions })
      history.current = actions
      setPreview(result)
      return result.outcome?.result ?? null
    } catch (reason) {
      setError(String(reason))
      return null
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const outcome = preview?.outcome
  return <section>
    <header>
      <strong>{setCurrent ? (zh ? '试用版本' : 'Selected') : (zh ? '当前版本' : 'Current')}</strong>
      <button type="button" className="plugin-text-action" disabled={busy}
        onClick={() => { setPreview(undefined); setReset(value => value + 1) }}>{zh ? '重置' : 'Reset'}</button>
    </header>
    <code title={revisionId}>{preview?.name} {preview?.version} · {revisionId.slice(0, 19)}</code>
    {preview && <fieldset key={reset} disabled={busy || !preview.remaining}>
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
      {preview.skipped.length > 0 && <p>{zh ? '未模拟' : 'Not simulated'} · {preview.skipped.join(', ')}</p>}
      {!preview.remaining && <p>{zh ? '已达操作上限，重置后可继续。' : 'Reset to try more actions.'}</p>}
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
