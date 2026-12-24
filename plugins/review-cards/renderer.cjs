'use strict'

/** @typedef {import('../../src/shared/system-plugin-sdk').FullTrustPluginSlotProps} Slot */

/** @typedef {{count:number,due:number,card:{id:string,title:string,path:string,date:string}|null,next:string|null}} Queue */
/** @type {import('../../src/shared/system-plugin-sdk').FullTrustRendererPluginInitializer} */
module.exports = api => {
  const { React } = api
  const h = React.createElement
  const button = (/** @type {string} */ label, /** @type {()=>void} */ run, disabled = false, primary = false) =>
    h('button', { type: 'button', disabled, className: primary ? 'primary-button' : 'secondary-button', onClick: run }, label)

  /** @param {{id:string}} props */
  function Membership({ id }) {
    const [date, setDate] = React.useState(/** @type {string|null} */ (null))
    const [busy, setBusy] = React.useState(true)
    const [error, setError] = React.useState('')
    /** @param {string} method */
    async function update(method) {
      setBusy(true)
      setError('')
      try {
        const value = await api.invokeMain(method, method === 'membership' ? id : { documentId: id })
        setDate(typeof value === 'string' ? value : null)
        if (method !== 'membership') api.showNotification({
          title: value ? '已加入复习' : '已移出复习', message: value ? '在总览查看今日复习卡片。' : '原文保持不变。', level: 'success'
        })
      } catch (reason) { setError(reason instanceof Error ? reason.message : '读取失败。') }
      finally { setBusy(false) }
    }
    React.useEffect(() => { void update('membership') }, [id])
    return h('div', { className: 'review-card-actions', 'data-testid': 'review-membership' },
      button(error ? '重试' : date ? '移出复习' : '加入复习', () => update(error ? 'membership' : date ? 'remove' : 'add'), busy),
      h('span', null, error || (date ? '复习日期 · ' + date : '把标题作为问题，摘要作为答案。')))
  }
  /** @param {Slot} props */
  function Action({ context }) {
    return context?.documentId ? h(Membership, { key: context.documentId, id: context.documentId }) : null
  }
  /** @param {Slot} props */
  function Dashboard({ openDocument }) {
    const [queue, setQueue] = React.useState(/** @type {Queue|null} */ (null))
    const [answer, setAnswer] = React.useState('')
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const card = queue?.card
    async function run(days = 0) {
      setBusy(true)
      setError('')
      try {
        if (days === -1 && card) {
          setAnswer(String(await api.invokeMain('answer', { documentId: card.id })))
        } else {
          const result = days && card
            ? await api.invokeMain('rate', { documentId: card.id, date: card.date, days })
            : await api.invokeMain('queue')
          setQueue(/** @type {Queue} */ (result))
          setAnswer('')
        }
      } catch (reason) { setError(reason instanceof Error ? reason.message : '操作失败，请刷新。') }
      finally { setBusy(false) }
    }
    React.useEffect(() => { void run() }, [])
    return h('section', { className: 'review-deck', 'data-testid': 'review-cards', 'aria-label': '间隔复习' },
      h('div', { className: 'review-card-actions' }, h('h3', null, '间隔复习'),
        queue && h('span', null, '待复习 ' + queue.due + ' / 共 ' + queue.count + ' 篇'),
        button('刷新', () => run(), busy)),
      error && h('p', { role: 'alert' }, error),
      card ? h('div', { className: 'review-face' },
        h('small', { title: card.path }, answer ? '参考答案' : '先回忆，再查看答案'), h('h3', null, card.title),
        answer && h('p', null, answer),
        h('div', { className: 'review-card-actions' },
          answer ? h(React.Fragment, null, button('再学 · 明天', () => run(1), busy), button('模糊 · 3 天', () => run(3), busy),
            button('记得 · 7 天', () => run(7), busy, true)) : button('查看答案', () => run(-1), busy, true),
          button('打开原文', () => {
            if (openDocument) void openDocument(card.id).then(opened => {
              if (!opened) setError('未打开原文，请确认笔记仍然存在并重试。')
            }).catch(() => setError('打开笔记失败，请刷新后重试。'))
            else api.showNotification({ title: card.title, actions: [{ label: '打开原文', documentId: card.id }] })
          }, busy)))
        : h('p', { role: 'status' }, !queue ? '正在整理复习卡片…' : queue.next ? '今日已完成，下次复习在 ' + queue.next : '打开一篇笔记，点击「加入复习」开始。'))
  }
  api.injectCss(`
    .review-card-actions {display:flex; flex-wrap:wrap; gap:9px; align-items:center; color:var(--kb-text-soft);font-size:13px}
    .review-deck { padding:4px; color:var(--kb-text) }
    .review-deck h3 {margin:0;color:var(--kb-text)}
    .review-face {margin-top:14px;padding:18px;border:1px solid var(--kb-line);border-radius:12px;background:var(--kb-accent-soft);overflow-wrap:anywhere}
    .review-face small {color:var(--kb-text-soft)}
    .review-face h3 {margin:8px 0 16px;font-size:20px}
    .review-deck p {line-height:1.7;white-space:pre-wrap;font-size:14px}
  `, {id: 'review-deck'})
  api.registerSlotContribution({ slot: 'documents.header.actions', id: 'enroll', order: 30, component: Action })
  api.registerSlotContribution({ slot: 'workspace.dashboard', id: 'queue', order: 2, component: Dashboard })
}
