'use strict'

/** @typedef {import('../../src/shared/system-plugin-sdk').FullTrustPluginSlotProps} Slot */

/** @typedef {{title:string, wordCount:number, done:number, tasks:number, skipped:number, total:number, issues:{position:number,title:string,excerpt:string}[]}} Report */
/** @type {import('../../src/shared/system-plugin-sdk').FullTrustRendererPluginInitializer} */
module.exports = api => {
  const { React } = api
  const h = React.createElement

  /** @param {{id:string}} props */
  function Check({ id }) {
    const [busy, setBusy] = React.useState(false)
    const [report, setReport] = React.useState(/** @type {Report|null} */ (null))
    const [error, setError] = React.useState('')
    async function inspect() {
      setBusy(true)
      setError('')
      try { setReport(/** @type {Report} */ (await api.invokeMain('inspect', { documentId: id }))) }
      catch (reason) { setReport(null); setError(reason instanceof Error ? reason.message : '检查失败。') }
      finally { setBusy(false) }
    }
    return h('section', { className: 'note-checkup', 'data-testid': 'note-checkup', 'aria-label': '文档体检' },
      h('div', { className: 'checkup-tools' },
        h('button', { type: 'button', className: 'secondary-button', disabled: busy, onClick: inspect },
          busy ? '检查中…' : report ? '重新检查' : '文档体检'),
        report && h('strong', { role: 'status' }, report.total ? report.total + ' 条建议' : '未发现常见问题'),
        report && h('span', null, report.wordCount.toLocaleString() + ' 词 · 约 ' + Math.ceil(report.wordCount / 220) + ' 分钟'
          + (report.tasks ? ' · 待办 ' + report.done + '/' + report.tasks : '')),
        (report || error) && h('button', { type: 'button', className: 'secondary-button', disabled: busy,
          onClick: () => { setReport(null); setError('') } }, '收起')),
      error && h('p', { role: 'alert' }, error),
      report && h('div', { className: 'checkup-results' },
        ...report.issues.map((issue, i) => h('div', { key: i, className: 'checkup-row' },
          h('span', null, issue.position ? '第 ' + issue.position + ' 块' : '文档'),
          h('div', null, h('strong', null, issue.title), issue.excerpt && h('p', null, issue.excerpt)))),
        h('small', null, (report.total > 50 ? '仅展示前 50 条。' : '') +
          (report.skipped ? '跳过 ' + report.skipped + ' 个代码、表格等非正文块。' : '') + '结果基于检查时的正文，修改后请重新检查。')))
  }
  /** @param {Slot} props */
  function Action({ context }) {
    return context?.documentId ? h(Check, { key: context.documentId, id: context.documentId }) : null
  }
  api.injectCss(`
    .note-checkup {color:var(--kb-text);font-size:13px}
    .checkup-tools {display:flex;align-items:center;gap:12px;flex-wrap:wrap}
    .checkup-tools > span,.checkup-results small,.checkup-row p {color:var(--kb-text-soft)}
    .checkup-results {display:grid;max-height:240px;overflow:auto;gap:8px;padding:12px 4px 2px}
    .checkup-row {display:flex;align-items:flex-start;gap:12px;overflow-wrap:anywhere;padding:7px 0;border-top:1px solid var(--kb-line)}
    .checkup-row > span {color:var(--kb-accent-strong);background:var(--kb-accent-soft);min-width:66px;padding:3px 5px;border-radius:6px;text-align:center;flex:none}
    .checkup-row p {margin:4px 0 0}
  `, { id: 'note-checkup' })
  api.registerSlotContribution({ id: 'inspect', slot: 'documents.header.actions', order: 20, component: Action })
}
