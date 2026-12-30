import { useEffect, useRef, useState } from 'react'
import type { DocumentSuggestion } from '@shared/contracts'
import type {
  PluginWorkflow, WorkflowAuthorizationReview, WorkflowAutomationStatus, WorkflowTrigger
} from '@shared/plugin-workflow'
import { ConfirmationDialog } from '../components/ConfirmationDialog'

type Props = { workflow: PluginWorkflow; zh: boolean; disabled: boolean; needsDocument: boolean; catalogKey: string }

export function WorkflowAutomationPanel({ workflow, zh, disabled, needsDocument, catalogKey }: Props) {
  const tr = (cn: string, en: string) => zh ? cn : en
  const { id, version } = workflow
  const [status, setStatus] = useState<WorkflowAutomationStatus>()
  const [trigger, setTrigger] = useState<WorkflowTrigger['type']>('document.created')
  const [one, setOne] = useState(false)
  const [minutes, setMinutes] = useState(60)
  const [query, setQuery] = useState('')
  const [documents, setDocuments] = useState<DocumentSuggestion[]>([])
  const [target, setTarget] = useState('')
  const initialized = useRef(false)
  const [review, setReview] = useState<WorkflowAuthorizationReview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [reload, setReload] = useState(0)
  const refresh = () => setReload(n => n + 1)
  const specific = trigger === 'document.updated' ? one : trigger === 'interval' && needsDocument
  const sources = {
    manual: tr('手动', 'Manual'), interval: tr('定时', 'Interval'),
    'document.created': tr('新建文档', 'Document created'), 'document.updated': tr('保存文档', 'Document saved')
  }
  const conditions = {
    always: tr('总是执行', 'Always'), success: tr('上一步成功', 'Previous step succeeded'),
    failure: tr('上一步失败', 'Previous step failed'), hasResult: tr('上一步有返回值', 'Previous step returned data')
  }
  const results = {
    success: tr('成功', 'Completed'), failed: tr('动作失败，请检查插件运行日志', 'Action failed. Check the plugin logs.'),
    busy: tr('已有任务或队列已满，跳过', 'Skipped because another workflow is busy or the queue is full.'),
    invalidated: tr('工作流、文档、插件或权限发生变化，授权失效', 'Workflow, document, plugin or access changed. Review again.'),
    revoked: tr('已撤销自动运行', 'Automation revoked'), interrupted: tr('执行中断，未继续后续步骤', 'Interrupted. Remaining steps stopped.'),
    unavailable: tr('文档或动作不可用', 'Document or action unavailable')
  }

  useEffect(() => window.knowbook.onWorkflowAutomationChanged(changed => {
    if (changed === id) refresh()
  }), [id])

  useEffect(() => {
    let active = true
    void window.knowbook.getWorkflowAutomation({ id, version }).then(value => {
      if (!active) return
      // The panel is keyed by workflow ID and version. History notifications
      // must not reset an in-progress edit of the saved trigger.
      if (!initialized.current && value.enabled && value.trigger) {
        const saved = value.trigger
        setTrigger(saved.type)
        if (saved.type === 'interval') setMinutes(saved.minutes)
        if ('documentId' in saved && saved.documentId) {
          setOne(true)
          setTarget(saved.documentId)
        }
      }
      initialized.current = true
      setStatus(value)
    }).catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [id, version, reload, catalogKey])

  useEffect(() => {
    if (!specific) return
    let active = true
    const timer = window.setTimeout(() => {
      void window.knowbook.getDocumentSuggestions(query).then(items => {
        if (!active) return
        const authorized = status?.trigger && 'documentId' in status.trigger && status.trigger.documentId
        if (!query && authorized && status?.documentTitle && !items.some(doc => doc.id === authorized)) {
          setDocuments([{ id: authorized, title: status.documentTitle, path: status.documentTitle }, ...items])
        } else setDocuments(items)
      }).catch(() => { if (active) setError(true) })
    }, 150)
    return () => { active = false; window.clearTimeout(timer) }
  }, [specific, query, status?.trigger && 'documentId' in status.trigger && status.trigger.documentId, status?.documentTitle])

  function scope(rule: WorkflowTrigger, title?: string) {
    if (rule.type === 'interval') {
      return (zh ? '每 ' + rule.minutes + ' 分钟' : 'Every ' + rule.minutes + ' min') + (title ? ' · ' + title : '')
    }
    return sources[rule.type] + ' · ' + (title || tr('工作区所有文档', 'All workspace documents'))
  }

  async function change(action: 'prepare' | 'revoke' | 'confirm' | 'cancel') {
    setBusy(true)
    setError(false)
    try {
      if (action === 'revoke') {
        await window.knowbook.revokeWorkflowAuthorization({ id, version })
      } else if (action === 'prepare') {
        const rule = { type: trigger, ...(trigger === 'interval' ? { minutes } : {}),
          ...(specific ? { documentId: target } : {}) } as WorkflowTrigger
        setReview(await window.knowbook.prepareWorkflowAuthorization({ id, version, trigger: rule }))
      } else if (review) {
        await window.knowbook.resolveWorkflowAuthorization({ requestId: review.requestId, decision: action })
        setReview(undefined)
      }
    } catch {
      setReview(undefined)
      setError(true)
    } finally {
      setBusy(false)
      refresh()
    }
  }

  return <section className="plugin-workflow-automation">
    <strong>{tr('自动运行', 'Automation')}</strong>
    <div className="plugin-workflow-authorization" role="status">
      {status?.enabled && status.trigger
        ? <>{tr('已授权', 'Authorized')} · {scope(status.trigger, status.documentTitle)}
          {status.nextRunAt && <> · {tr('下次', 'Next')} {new Date(status.nextRunAt).toLocaleString()}</>}
          <button type="button" className="secondary-button plugin-workflow-revoke" disabled={busy}
            onClick={() => void change('revoke')}>{tr('撤销授权', 'Revoke')}</button>
        </> : tr('未启用', 'Off')}
      {status?.paused && <p>{tr('自动运行已暂停，启动完成或退出安全模式后可用。', 'Paused until startup finishes or safe mode ends.')}</p>}
    </div>
    <p>{tr('只在应用运行时触发。授权后无需逐次确认，保存编排将撤销授权。插件引发的文档事件不会触发工作流。',
      'Runs only while the app is open, without a prompt each time. Saving edits revokes approval. Plugin-originated document events are ignored.')}</p>
    <fieldset disabled={disabled || busy || !status || status.paused}>
      <div className="plugin-workflow-row">
        <label>{tr('触发条件', 'Trigger')}
          <select className="editor-select plugin-workflow-trigger" value={trigger}
            onChange={event => setTrigger(event.target.value as WorkflowTrigger['type'])}>
            <option value="document.created">{sources['document.created']}</option>
            <option value="document.updated">{sources['document.updated']}</option>
            <option value="interval">{sources.interval}</option>
          </select>
        </label>
        {trigger === 'document.updated' && <label>{tr('文档范围', 'Document scope')}
          <select className="editor-select plugin-workflow-scope" value={one ? 'one' : 'all'}
            onChange={event => setOne(event.target.value === 'one')}>
            <option value="all">{tr('所有文档', 'All documents')}</option>
            <option value="one">{tr('仅指定文档', 'One document')}</option>
          </select>
        </label>}
        {trigger === 'interval' && <label>{tr('间隔分钟数（1 至 1440）', 'Minutes between runs (1 to 1440)')}
          <input className="plugin-workflow-minutes" type="number" min={1} max={1440} value={minutes || ''}
            onChange={event => setMinutes(Number(event.target.value))} />
        </label>}
      </div>
      {specific && <div className="plugin-workflow-row">
        <label>{tr('搜索目标文档', 'Search target documents')}
          <input className="plugin-workflow-search" placeholder={tr('输入标题查找更多文档', 'Find more documents by title')}
            value={query} onChange={event => {
            setQuery(event.target.value); setTarget(''); setDocuments([])
          }} />
        </label>
        <label>{tr('授权文档', 'Authorized document')}
          <select className="editor-select plugin-workflow-target" value={target} onChange={event => setTarget(event.target.value)}>
            <option value="">{tr('选择文档', 'Choose document')}</option>
            {documents.map(d => <option value={d.id} key={d.id}>{d.path || d.title}</option>)}
          </select>
        </label>
      </div>}
      <div><button type="button" className="secondary-button plugin-workflow-authorize"
        disabled={(specific && !documents.some(d => d.id === target)) ||
          (trigger === 'interval' && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440))}
        onClick={() => void change('prepare')}>{status?.enabled ? tr('更改授权', 'Change approval') : tr('授权自动运行', 'Review automation')}</button></div>
    </fieldset>
    {error && <p role="alert">{tr('自动运行设置失败，请刷新并重新核对版本、权限和文档。',
      'Could not update automation. Refresh and check versions, access and document scope.')}</p>}
    <details className="plugin-workflow-history" open>
      <summary>{tr('最近运行与授权记录', 'Recent runs and approvals')}</summary>
      {!status?.history.length && <small>{tr('暂无记录', 'No entries yet')}</small>}
      {status?.history.map((record, i) => <p key={i} data-state={record.status}>
        {new Date(record.time).toLocaleString()} · {sources[record.source]} · {record.step && tr('步骤 ', 'Step ') + record.step + ' · '}
        {record.reason === 'permission' ? tr('插件权限不足', 'Plugin permission denied')
          : record.reason === 'timeout' ? tr('动作超时', 'Action timed out') : results[record.status]}
      </p>)}
    </details>
    {review && <ConfirmationDialog title={tr('预授权自动运行', 'Authorize automatic runs') + ' · ' + workflow.name}
      tone="warning" confirmLabel={tr('确认授权', 'Authorize')} onCancel={() => void change('cancel')}
      onComplete={() => setReview(undefined)} onConfirm={() => change('confirm')}
      description={scope(review.trigger, review.documentTitle)}
      note={tr('每次触发将直接运行，可能修改文档或设置。范围限制触发事件和目标文档，各插件仍保留自己的完整权限。更改不会自动撤销。',
        'Each trigger runs without a prompt and may change documents or settings. Scope selects the event and target document. Plugins keep all listed permissions. Changes are not undone automatically.')}>
      <div className="plugin-workflow-review">
        {review.actions.map((action, i) => <div key={i} className="plugin-automation-step">
          <strong>{i + 1}. {action.pluginName} · {action.label}</strong>
          <small title={action.revisionId}>{action.pluginId} · {action.version} · {action.revisionId.slice(0, 19)}</small>
          <span>{conditions[review.steps[i].when]} · {review.steps[i].onError === 'continue'
            ? tr('失败后继续', 'Continue on failure') : tr('失败后停止', 'Stop on failure')}</span>
          <span>{action.permissions.join(', ') || tr('无权限', 'No access')}</span>
          {review.steps[i].passResult && <strong>{tr('将接收上一步可能含有私人内容的返回值。', 'Receives possibly private output from the previous step.')}</strong>}
        </div>)}
      </div>
    </ConfirmationDialog>}
  </section>
}
