import { useState } from 'react'
import type { PluginRecipeBadgeTone, PluginRecipeSettings } from '@shared/contracts'
import { notify } from '../notify'

type Props = {
  pluginId: string
  revisionId: string
  settings: PluginRecipeSettings
  disabled: boolean
  isZh: boolean
  onReload: () => void
}

function asFields(settings: PluginRecipeSettings) {
  return {
    name: settings.name,
    language: settings.language,
    days: settings.kind === 'writing-overview' ? String(settings.days) : '',
    wordsPerMinute: settings.kind === 'reading-check' ? String(settings.wordsPerMinute) : '',
    headings: settings.kind === 'note-template' ? settings.headings.join('\n') : '',
    buttonLabel: settings.kind !== 'reading-check' ? settings.buttonLabel ?? '' : '',
    badgeTone: settings.kind !== 'reading-check' ? settings.badgeTone ?? 'default' : 'default' as const
  }
}

type Fields = ReturnType<typeof asFields>
type Edit = { base: string; fields: Fields }

export function PluginRecipeSettingsForm({ pluginId, revisionId, settings, disabled, isZh, onReload }: Props) {
  const [edit, setEdit] = useState<Edit | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const initial = asFields(settings)
  const fields = edit?.fields ?? initial
  const stale = !!edit && edit.base !== revisionId
  const { kind } = settings
  const zh = fields.language === 'zh-CN'
  const defaultButton = kind === 'writing-overview'
    ? (zh ? '查看写作统计' : 'Show writing statistics') : (zh ? '按模板新建' : 'Create note')
  const headings = fields.headings.split('\n').map(line => line.trim()).filter(Boolean)
  const invalid = !fields.name.trim()
    ? (isZh ? '请填写插件名称。' : 'Enter a plugin name.')
    : kind === 'note-template' && (!headings.length || headings.length > 12 || headings.some(h => h.length > 80))
      ? (isZh ? '请填写 1–12 个小节，每个标题最多 80 个字符。' : 'Use 1–12 headings of up to 80 characters each.')
      : ''
  const change = (values: Partial<Fields>) => {
    const next = { ...fields, ...values }
    setError('')
    setEdit(JSON.stringify(next) === JSON.stringify(initial) ? null : { base: revisionId, fields: next })
  }

  const save = async () => {
    if (!edit || stale || busy || disabled || invalid) return
    const common = { name: fields.name.trim(), language: fields.language }
    const label = fields.buttonLabel.trim() || (initial.buttonLabel ? defaultButton : undefined)
    const card = { ...common, badgeTone: fields.badgeTone, ...(label ? { buttonLabel: label } : {}) }
    const updated: PluginRecipeSettings = kind === 'reading-check'
      ? { ...common, kind, wordsPerMinute: Number(fields.wordsPerMinute) }
      : kind === 'note-template' ? { ...card, kind, headings } : { ...card, kind, days: Number(fields.days) }
    setBusy(true)
    setError('')
    try {
      await window.knowbook.updatePluginV2Recipe({ pluginId, fromRevisionId: edit.base, settings: updated })
      setEdit(null)
      notify(isZh ? `「${updated.name}」的新配置已启用。` : `Saved and enabled “${updated.name}”.`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : (isZh ? '保存配置失败。' : 'Could not save settings.'))
    } finally {
      setBusy(false)
      onReload()
    }
  }

  return (
    <details open className="plugin-recipe-settings">
      <summary>
        <span>{isZh ? '模板配置' : 'Template settings'}</span>
        <strong>{isZh ? '本地编辑' : 'Local editing'}</strong>
      </summary>
      <form onSubmit={event => { event.preventDefault(); void save() }}>
        <fieldset disabled={stale || disabled || busy}>
          <label>{isZh ? '插件名称' : 'Plugin name'}
            <input name="name" value={fields.name} required maxLength={80} onChange={e => change({ name: e.target.value })} />
          </label>
          <label>{isZh ? '插件语言' : 'Plugin language'}
            <select name="language" value={fields.language} onChange={e => change({ language: e.target.value as Fields['language'] })}>
              <option value="zh-CN">简体中文</option><option value="en-US">English</option>
            </select>
          </label>
          {kind === 'writing-overview' && <label>{isZh ? '统计周期（1–365 天）' : 'Period (1–365 days)'}
            <input name="days" type="number" required step={1} min={1} max={365} value={fields.days}
              onChange={e => change({ days: e.target.value })} />
          </label>}
          {kind === 'reading-check' && <label>{isZh ? '阅读速度（每分钟 1–2,000 字词）' : 'Reading speed (1–2,000 words/min)'}
            <input name="wordsPerMinute" type="number" required step={1} min={1} max={2000} value={fields.wordsPerMinute}
              onChange={e => change({ wordsPerMinute: e.target.value })} />
          </label>}
          {kind === 'note-template' && <label className="plugin-recipe-headings">
            {isZh ? '小节标题（每行一个，最多 12 行）' : 'Section headings (one per line, up to 12)'}
            <textarea name="headings" required rows={4} value={fields.headings} onChange={e => change({ headings: e.target.value })} />
          </label>}
          {kind !== 'reading-check' && <>
            <label>{isZh ? '按钮文案' : 'Button text'}
              <input name="buttonLabel" maxLength={80} value={fields.buttonLabel} placeholder={defaultButton}
                onChange={e => change({ buttonLabel: e.target.value })} />
            </label>
            <label>{isZh ? '卡片标签颜色' : 'Badge color'}
              <select name="badgeTone" value={fields.badgeTone} onChange={e => change({ badgeTone: e.target.value as PluginRecipeBadgeTone })}>
                <option value="default">{isZh ? '默认' : 'Default'}</option>
                <option value="info">{isZh ? '蓝色' : 'Blue'}</option>
                <option value="success">{isZh ? '绿色' : 'Green'}</option>
                <option value="warning">{isZh ? '琥珀色' : 'Amber'}</option>
              </select>
            </label>
            <div className="plugin-recipe-sample" aria-hidden="true">
              <span className={`plugin-view-badge tone-${fields.badgeTone}`}>{fields.name || initial.name}</span>
              <span>{fields.buttonLabel.trim() || defaultButton}</span>
            </div>
          </>}
        </fieldset>
        <small>{isZh ? '保存会创建并启用新版本，旧版本可在下方回滚。' : 'Saving activates a new revision. You can roll back below.'}</small>
        {(stale || invalid || error) && <p role="alert">{stale
          ? (isZh ? '插件已更新。请加载最新配置再编辑。' : 'The plugin changed. Load current settings to continue.')
          : invalid || error}</p>}
        <div className="plugin-recipe-actions">
          <button type="button" disabled={busy || !edit} className="secondary-button" onClick={() => { setEdit(null); setError('') }}>
            {stale ? (isZh ? '加载最新配置' : 'Load current settings') : (isZh ? '重置' : 'Reset')}
          </button>
          <button type="submit" disabled={!edit || stale || disabled || busy || !!invalid} className="primary-button">
            {busy ? (isZh ? '保存中…' : 'Saving…') : (isZh ? '保存并启用' : 'Save and enable')}
          </button>
        </div>
      </form>
    </details>
  )
}
