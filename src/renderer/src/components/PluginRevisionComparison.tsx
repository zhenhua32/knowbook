import { useState } from 'react'
import type { PluginV2Details, PluginV2RevisionComparison, PluginV2TextDiff } from '@shared/contracts'

type Props = { details: PluginV2Details; isZh: boolean; disabled: boolean }

export function PluginRevisionComparison({ details, isZh, disabled }: Props) {
  const { pluginId, revisions } = details
  const recent = revisions[0]
  const base = revisions.find(r => r.id === recent.previousRevisionId) ?? revisions[1]
  const [from, setFrom] = useState(base.id)
  const [to, setTo] = useState(recent.id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [diff, setDiff] = useState<PluginV2RevisionComparison | null>(null)

  async function compare() {
    if (busy || disabled || from === to) return
    setBusy(true)
    setError(false)
    setDiff(null)
    try {
      const result = await window.knowbook.comparePluginV2Revisions({ pluginId, fromRevisionId: from, toRevisionId: to })
      if (result.pluginId !== pluginId || result.fromRevisionId !== from || result.toRevisionId !== to) {
        throw new Error('Stale comparison')
      }
      setDiff(result)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  function selector(label: string, side: 'from' | 'to') {
    return <label>{label}
      <select className={'editor-select plugin-compare-' + side} disabled={busy || disabled}
        value={side === 'from' ? from : to}
        onChange={event => {
          if (side === 'from') setFrom(event.target.value)
          else setTo(event.target.value)
          setDiff(null)
          setError(false)
        }}>
        {revisions.map(rev => <option value={rev.id} key={rev.id} title={rev.id}>
          {rev.version} · {rev.id.replace(/^sha256:/, '').slice(0, 12)} · {rev.name}
          {rev.current ? (isZh ? '（当前）' : ' (current)') : ''}
        </option>)}
      </select>
    </label>
  }

  const none = isZh ? '无' : 'None'
  return <div className="plugin-version-compare">
    <div className="plugin-compare-fields">
      {selector(isZh ? '基准版本' : 'Base revision', 'from')}
      {selector(isZh ? '对比版本' : 'Compare with', 'to')}
      <button type="button" className="secondary-button plugin-compare-button" disabled={busy || disabled || from === to}
        onClick={() => void compare()}>
        {busy ? (isZh ? '对比中…' : 'Comparing…') : (isZh ? '比较版本' : 'Compare')}
      </button>
    </div>
    {from === to && <span role="status">{isZh ? '请选择两个不同的版本。' : 'Select two different revisions.'}</span>}
    {error && <span role="alert">{isZh ? '无法读取所选版本，请刷新插件详情后重试。' : 'Could not load the revisions. Refresh the plugin details and try again.'}</span>}
    {diff && <div className="plugin-compare-result">
      <div role="status">{isZh ? '新增权限' : 'Added access'} · {diff.permissions.added.join(', ') || none}</div>
      <div>{isZh ? '移除权限' : 'Removed access'} · {diff.permissions.removed.join(', ') || none}</div>
      <div>{isZh ? '保留权限' : 'Retained access'} · {diff.permissions.retained.join(', ') || none}</div>
      {diff.changedAssets.length > 0 && <div>{isZh ? '变更资源' : 'Changed assets'} · {diff.changedAssets.join(', ')}</div>}
      <TextChanges title={isZh ? '配置' : 'Settings'} changes={diff.settings} zh={isZh} />
      <TextChanges title={isZh ? '源码' : 'Source'} changes={diff.worker} zh={isZh} />
      <TextChanges title={isZh ? '插件清单' : 'Manifest'} changes={diff.manifest} zh={isZh} collapsed />
    </div>}
  </div>
}

function TextChanges({ title, changes, zh, collapsed }: {
  title: string; changes: PluginV2TextDiff; zh: boolean; collapsed?: boolean
}) {
  const { lines, truncated } = changes
  if (!lines.length && !truncated) return <div>{title} · {zh ? '未变更' : 'No changes'}</div>
  const added = lines.filter(line => line.kind === 'added').length
  return <details className="plugin-compare-section" open={!collapsed}>
    <summary><span>{title}</span>{truncated ? (zh ? '部分差异' : 'Partial diff') : '+' + added + ' −' + (lines.length - added)}</summary>
    {truncated && <div>{zh ? '内容较长，仅显示首段差异。' : 'Only the first part of the changes is shown.'}</div>}
    <pre dir="ltr">{lines.map(line => <span key={line.kind + line.number} className={'plugin-diff-' + line.kind}>
      {(line.kind === 'added' ? '+ ' : '− ') + line.number + '  ' + line.text}
    </span>)}</pre>
  </details>
}
