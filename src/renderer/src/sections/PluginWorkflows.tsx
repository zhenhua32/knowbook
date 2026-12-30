import { useEffect, useState } from 'react'
import type { DocumentSuggestion, PluginV2InstallationSummary } from '@shared/contracts'
import type {
  PluginWorkflow, PluginWorkflowAction, PluginWorkflowProgress, PluginWorkflowStep, SavePluginWorkflowInput
} from '@shared/plugin-workflow'
import { ConfirmationDialog } from '../components/ConfirmationDialog'
import { WorkflowAutomationPanel } from './WorkflowAutomation'

function newStep(): PluginWorkflowStep {
  return { actionId: '', when: 'always', onError: 'stop', passResult: false }
}

function blank(): SavePluginWorkflowInput {
  return { name: '', steps: [newStep()] }
}

function actionText(action: PluginWorkflowAction) {
  return action.pluginName + ' ' + action.version + ' · ' + action.label + ' · ' + action.revisionId.slice(7, 17)
}

type WorkflowInventory = Pick<PluginV2InstallationSummary, 'pluginId' | 'activeRunId' | 'enabled' | 'quarantined'>

export function PluginWorkflows({ zh, inventory }: { zh: boolean; inventory: WorkflowInventory[] }) {
  const tr = (cn: string, en: string) => zh ? cn : en
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<PluginWorkflow[]>([])
  const [actions, setActions] = useState<PluginWorkflowAction[]>([])
  const [draft, setDraft] = useState(blank)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState(false)
  const [notice, setNotice] = useState<'saved' | 'removed' | null>(null)
  const [review, setReview] = useState<'run' | 'remove' | null>(null)
  const [query, setQuery] = useState('')
  const [documents, setDocuments] = useState<DocumentSuggestion[]>([])
  const [documentId, setDocumentId] = useState('')
  const [progress, setProgress] = useState<PluginWorkflowProgress[]>([])
  const selected = list.find(item => item.id === draft.id && item.version === draft.version)
  const chosen = draft.steps.map(step => actions.find(a => a.id === step.actionId))
  const needsDocument = chosen.some(a => a?.needsDocument)
  const document = documents.find(d => d.id === documentId)
  const ready = draft.name.trim() && chosen.every(Boolean) && (!draft.id || selected)
  const catalogKey = JSON.stringify(inventory.map(p => [p.pluginId, p.activeRunId, p.enabled, p.quarantined]))
  const conditions = {
    always: tr('总是执行', 'Always'), success: tr('上一步成功', 'Previous succeeded'),
    failure: tr('上一步失败', 'Previous failed'), hasResult: tr('上一步有返回值', 'Previous returned a value')
  }
  const states = {
    running: tr('执行中', 'Running'), success: tr('成功', 'Succeeded'), error: tr('失败', 'Failed'),
    skipped: tr('条件未满足，跳过', 'Skipped by condition'), stopped: tr('已停止', 'Stopped'),
    unavailable: tr('动作或文档已失效，已停止', 'Action or document unavailable. Stopped.')
  }

  useEffect(() => {
    if (!open) return
    let valid = true
    setLoading(true)
    setError(false)
    void window.knowbook.getPluginWorkflows().then(data => {
      if (!valid) return
      setList(data.workflows)
      setActions(data.actions)
    }).catch(() => { if (valid) setError(true) }).finally(() => { if (valid) setLoading(false) })
    return () => { valid = false }
  }, [open, reload, catalogKey])

  useEffect(() => {
    if (!open || !needsDocument) return
    let valid = true
    const id = window.setTimeout(() => {
      void window.knowbook.getDocumentSuggestions(query).then(items => {
        if (valid) setDocuments(items)
      }).catch(() => { if (valid) setError(true) })
    }, 150)
    return () => { valid = false; window.clearTimeout(id) }
  }, [open, needsDocument, query, reload])

  function choose(item?: PluginWorkflow) {
    setDraft(item ?? blank())
    setNotice(null)
    setDirty(false)
    setDocumentId('')
    setQuery('')
    setProgress([])
  }

  function edit(changes: Partial<SavePluginWorkflowInput>) {
    setDraft({ ...draft, ...changes })
    setNotice(null)
    setDirty(true)
    setProgress([])
  }

  function change(index: number, next: Partial<PluginWorkflowStep>) {
    edit({ steps: draft.steps.map((s, i) => index === i ? { ...s, ...next } : s) })
  }

  function reorder(index: number, direction: -1 | 0 | 1) {
    const steps = [...draft.steps]
    const [moving] = steps.splice(index, 1)
    if (direction) steps.splice(index + direction, 0, moving)
    steps[0] = { ...steps[0], when: 'always', passResult: false }
    edit({ steps })
  }

  async function perform(operation: 'save' | 'remove' | 'run') {
    setBusy(true)
    setNotice(null)
    setError(false)
    setProgress([])
    try {
      if (operation === 'save') {
        const saved = await window.knowbook.savePluginWorkflow(draft)
        setList(old => [...old.filter(item => item.id !== saved.id), saved])
        setDraft(saved)
        setDirty(false)
        setNotice('saved')
      } else if (selected) {
        const { id, version } = selected
        if (operation === 'remove') {
          await window.knowbook.removePluginWorkflow({ id, version })
          setList(old => old.filter(item => item.id !== id))
          choose()
          setNotice('removed')
        } else {
          const unsubscribe = window.knowbook.onPluginWorkflowProgress(step => {
            if (step.id !== id || step.version !== version) return
            setProgress(old => [...old.filter(s => s.index !== step.index), step])
          })
          try {
            setProgress(await window.knowbook.runPluginWorkflow({
              id, version, confirmed: true, ...(needsDocument ? { documentId } : {})
            }))
          } finally { unsubscribe() }
        }
      }
    } catch {
      setError(true)
    } finally { setBusy(false) }
  }

  return <details className="plugin-workflows" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{tr('插件工作流', 'Plugin workflows')} <small>{tr('手动运行或授权自动触发', 'Manual runs and approved automation')}</small></summary>
    {open && <div className="plugin-workflow-body">
      <p>{tr('仅显示已启用的动态插件按钮和文档动作。更新后需重新选择动作并保存。每个工作流最多 12 步，最多保存 50 个。',
        'Choose active dynamic plugin buttons and document actions. Reselect changed versions before saving. Up to 12 steps and 50 workflows.')}</p>
      <div className="plugin-workflow-row">
        <label>{tr('工作流', 'Workflow')}
          <select className="editor-select plugin-workflow-list" value={draft.id ?? ''} disabled={busy || loading || dirty}
            onChange={event => choose(list.find(item => item.id === event.target.value))}>
            <option value="">{tr('新建工作流', 'New workflow')}</option>
            {list.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <button type="button" className="secondary-button" disabled={busy || loading} onClick={() => setReload(n => n + 1)}>
          {loading ? tr('加载中…', 'Loading…') : tr('刷新', 'Refresh')}
        </button>
        {dirty && <button type="button" className="secondary-button" disabled={busy} onClick={() => choose(selected)}>
          {tr('放弃更改', 'Discard changes')}
        </button>}
      </div>
      {error && <p role="alert">{tr('操作失败，请刷新并检查动作、文档和工作流版本。', 'Refresh and check the actions, document and workflow version.')}</p>}
      {notice && !error && <p role="status">{notice === 'saved' ? tr('工作流已保存。', 'Workflow saved.')
        : tr('已删除工作流。', 'Workflow deleted.')}</p>}
      {draft.id && !selected && <button type="button" className="secondary-button" onClick={() => choose(list.find(w => w.id === draft.id))}>
        {tr('工作流已更改，重新载入', 'Workflow changed. Reload')}
      </button>}
      {!actions.length && !loading && <p role="status">{tr('暂无可用动作，请先启用带总览按钮或文档动作的动态插件。',
        'Enable a dynamic plugin with a dashboard button or a document action first.')}</p>}
      <fieldset disabled={busy || loading}>
        <label>{tr('名称', 'Name')}
          <input className="editor-input plugin-workflow-name" maxLength={80} value={draft.name}
            onChange={event => edit({ name: event.target.value })} />
        </label>
        {draft.steps.map((step, i) => {
          const action = chosen[i]
          const status = progress.find(s => s.index === i)
          const missing = !!step.actionId && !action
          return <div className="plugin-workflow-step" key={i}>
            <div className="plugin-workflow-row">
              <label>{tr('步骤', 'Step')} {i + 1}
                <select className="editor-select plugin-workflow-action" value={step.actionId}
                  onChange={event => change(i, { actionId: event.target.value })}>
                  <option value="">{tr('选择动作', 'Choose action')}</option>
                  {missing && <option value={step.actionId} disabled>
                    {tr('不可用', 'Unavailable')} · {selected?.steps.find(s => s.actionId === step.actionId)?.label}
                  </option>}
                  {actions.map(a => <option key={a.id} value={a.id}>{actionText(a)}</option>)}
                </select>
              </label>
              <button type="button" disabled={!i} className="secondary-button" aria-label={tr('上移', 'Move up')} onClick={() => reorder(i, -1)}>↑</button>
              <button type="button" disabled={i === draft.steps.length - 1} className="secondary-button" aria-label={tr('下移', 'Move down')} onClick={() => reorder(i, 1)}>↓</button>
              <button type="button" disabled={draft.steps.length === 1} className="secondary-button" onClick={() => reorder(i, 0)}>{tr('移除', 'Remove')}</button>
            </div>
            {action && <small>{action.pluginId} · {tr('权限', 'Access')} · {action.permissions.join(', ') || tr('无', 'None')}</small>}
            <div className="plugin-workflow-row">
              {i > 0 && <label>{tr('执行条件', 'Condition')}
                <select className="editor-select plugin-workflow-condition" value={step.when}
                  onChange={event => change(i, { when: event.target.value as PluginWorkflowStep['when'] })}>
                  {Object.entries(conditions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>}
              <label>{tr('失败时', 'On failure')}
                <select className="editor-select plugin-workflow-error" value={step.onError}
                  onChange={event => change(i, { onError: event.target.value as PluginWorkflowStep['onError'] })}>
                  <option value="stop">{tr('停止工作流', 'Stop workflow')}</option>
                  <option value="continue">{tr('继续判断下一步', 'Continue to next step')}</option>
                </select>
              </label>
              {i > 0 && <label className="plugin-workflow-pass">
                <input type="checkbox" checked={step.passResult} onChange={event => change(i, { passResult: event.target.checked })} />
                {tr('传入上一步结果', 'Pass previous result')}
              </label>}
            </div>
            {i > 0 && step.when === 'failure' && draft.steps[i - 1].onError === 'stop' &&
              <small>{tr('上一步失败时会停止。请选择“继续判断下一步”以启用此分支。', 'Select Continue on the previous step to enable this branch.')}</small>}
            {status && <div className="plugin-workflow-progress" data-state={status.state} role="status">
              {states[status.state]}{status.preview && ' · ' + status.preview}
            </div>}
          </div>
        })}
        {needsDocument && <div className="plugin-workflow-row">
          <label>{tr('搜索文档', 'Search documents')}
            <input className="editor-input" value={query} onChange={event => {
              setQuery(event.target.value); setDocumentId(''); setDocuments([])
            }} />
          </label>
          <label>{tr('本次运行的文档', 'Document for this run')}
            <select className="editor-select plugin-workflow-document" value={documentId}
              onChange={event => setDocumentId(event.target.value)}>
              <option value="">{tr('选择文档', 'Choose document')}</option>
              {documents.map(doc => <option key={doc.id} value={doc.id}>{doc.path || doc.title}</option>)}
            </select>
          </label>
        </div>}
        <div className="plugin-workflow-row">
          <button type="button" className="secondary-button plugin-workflow-add" disabled={draft.steps.length >= 12}
            onClick={() => edit({ steps: [...draft.steps, newStep()] })}>+ {tr('添加步骤', 'Add step')}</button>
          <button type="button" className="secondary-button plugin-workflow-save" disabled={!dirty || !ready}
            onClick={() => void perform('save')}>{tr('保存工作流', 'Save workflow')}</button>
          <button type="button" className="primary-button plugin-workflow-run" disabled={!selected || dirty || !ready || (needsDocument && !document)}
            onClick={() => setReview('run')}>{tr('运行工作流', 'Run workflow')}</button>
          {selected && <button type="button" className="danger-button plugin-workflow-remove" onClick={() => setReview('remove')}>
            {tr('删除工作流', 'Delete workflow')}
          </button>}
        </div>
      </fieldset>
      {selected && <WorkflowAutomationPanel key={selected.id + selected.version} workflow={selected}
        zh={zh} disabled={dirty || busy || loading || !ready} needsDocument={needsDocument} catalogKey={catalogKey} />}
      {review && selected && <ConfirmationDialog
        tone={review === 'run' ? 'warning' : 'danger'}
        title={(review === 'run' ? tr('运行工作流', 'Run workflow') : tr('删除工作流', 'Delete workflow')) + ' · ' + selected.name}
        description={review === 'run' ? tr('将按顺序使用各插件原有权限，可能修改文档或设置。已产生的更改不会自动撤销。',
          'Each plugin uses its existing permissions. Changes to documents or settings will not be undone automatically.')
          : tr('只删除编排，保留所有插件。', 'All plugins will be kept.')}
        confirmLabel={review === 'run' ? tr('确认运行', 'Run now') : tr('删除', 'Delete')}
        onCancel={() => setReview(null)}
        onConfirm={() => { void perform(review) }}>
        {review === 'run' && <div className="plugin-workflow-review">
          {needsDocument && <p>{tr('文档', 'Document')} · {document?.path || document?.title}</p>}
          {selected.steps.map((s, i) => <p key={i}>
            {i + 1}. {s.label} · {chosen[i]?.pluginId} · {conditions[s.when]} · {chosen[i]?.permissions.join(', ') || tr('无权限', 'No access')}
            {s.onError === 'continue' && <strong> · {tr('失败后继续', 'Continue on failure')}</strong>}
            {s.passResult && <strong> · {tr('将接收上一步返回的数据，可能包含私人内容。', 'Receives previous output, which may contain private content.')}</strong>}
          </p>)}
        </div>}
      </ConfirmationDialog>}
    </div>}
  </details>
}
