'use strict'

/** @typedef {import('../../src/shared/system-plugin-sdk').FullTrustPluginSlotProps} Slot */

/** @typedef {{day: string, title: string, id: string | null, created?: boolean}} Today */
/** @type {import('../../src/shared/system-plugin-sdk').FullTrustRendererPluginInitializer} */
module.exports = api => {
  const { React } = api
  const h = React.createElement
  /** @param {Slot} props */
  function Dashboard({ openDocument }) {
    const [today, setToday] = React.useState(/** @type {Today|null} */ (null))
    const [template, setTemplate] = React.useState('plan')
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [reload, refresh] = React.useReducer(n => n + 1, 0)
    React.useEffect(() => {
      let live = true
      api.invokeMain('today').then(value => {
        if (live) { setToday(/** @type {Today} */ (value)); setError('') }
      }).catch(() => { if (live) setError('暂时无法读取每日笔记。') })
      const next = new Date()
      next.setHours(24, 0, 0, 0)
      const timer = setTimeout(refresh, Math.max(100, next.getTime() - Date.now()))
      return () => { live = false; clearTimeout(timer) }
    }, [reload])
    async function open() {
      if (!today || busy) return
      setBusy(true)
      setError('')
      try {
        const result = /** @type {Today} */ (await api.invokeMain('create', { day: today.day, template, expectedId: today.id }))
        setToday(result)
        if (result.id && openDocument && await openDocument(result.id)) return
        if (result.id) api.showNotification({
          title: result.created ? '每日笔记已创建' : '今日已有笔记', message: result.title,
          level: 'success', actions: [{ label: '打开笔记', documentId: result.id }]
        })
      } catch (reason) { setError(reason instanceof Error ? reason.message : '操作失败，请刷新后重试。') }
      finally { setBusy(false) }
    }
    return h('section', { className: 'daily-notes', 'data-testid': 'daily-notes', 'aria-label': '每日笔记' },
      h('div', { className: 'daily-notes-date', 'aria-hidden': true },
        h('span', null, today ? Number(today.day.slice(5, 7)) + ' 月' : '今日'),
        h('strong', null, today?.day.slice(-2) ?? '–')),
      h('div', { className: 'daily-notes-body' },
        h('h3', null, '每日笔记'),
        h('p', null, today?.id ? today.title + ' 已存在，打开不会改写原文。' : '每天一篇，保存在文档树的顶层。'),
        h('div', { className: 'daily-notes-actions' },
          !today?.id && h('select', { className: 'editor-select', 'aria-label': '每日笔记模板', value: template,
            onChange: (/** @type {import('react').ChangeEvent<HTMLSelectElement>} */ event) => setTemplate(event.target.value) },
            h('option', { value: 'plan' }, '今日计划'), h('option', { value: 'journal' }, '空白随记'),
            h('option', { value: 'review' }, '晚间复盘')),
          h('button', { type: 'button', className: 'primary-button', disabled: busy || !today, onClick: open },
            busy ? '正在处理…' : today?.id ? '打开今日笔记' : '创建今日笔记'),
          h('button', { type: 'button', className: 'secondary-button', disabled: busy, onClick: () => refresh() }, '刷新')),
        error && h('p', { role: 'alert' }, error)))
  }
  api.injectCss(`
    .daily-notes { display:flex; gap:18px; align-items:flex-start; flex-wrap:wrap; padding:5px; color:var(--kb-text) }
    .daily-notes-date { display:grid; width:64px; text-align:center; border-radius:12px; border:1px solid var(--kb-line); overflow:hidden }
    .daily-notes-date span { background:var(--kb-accent-strong); color:var(--kb-canvas); font-size:12px; padding:4px }
    .daily-notes-date strong { font-size:26px; padding:6px; font-variant-numeric:tabular-nums }
    .daily-notes-body { flex:1 1 250px; min-width:0 }
    .daily-notes h3, .daily-notes p { margin:0 0 8px }
    .daily-notes p { color:var(--kb-text-soft); font-size:13px }
    .daily-notes-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
    .daily-notes-actions select { width:auto }
  `, { id: 'daily-notes' })
  api.registerSlotContribution({ slot: 'workspace.dashboard', id: 'today', order: 1, component: Dashboard })
}
