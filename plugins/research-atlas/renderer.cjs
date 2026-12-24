'use strict'

/** @typedef {import('../../src/shared/system-plugin-sdk').FullTrustPluginSlotProps} Slot */
/** @typedef {import('../../src/shared/system-plugin-sdk').SystemPluginServiceRpcJson} Json */
/** @typedef {import('./types').Snapshot} Snapshot */
/** @typedef {import('./types').Progress} Progress */
/** @typedef {import('./types').Workspace} Workspace */
/** @typedef {import('./types').Query} Query */
/** @typedef {import('react').ChangeEvent<HTMLInputElement|HTMLSelectElement>} Change */
/** @typedef {import('react').ReactNode} Child */
/** @typedef {{focus:string; open?:Slot['openDocument']}} Launch */

/** @type {import('../../src/shared/system-plugin-sdk').FullTrustRendererPluginInitializer} */
module.exports = api => {
  const { React } = api
  const h = React.createElement
  const { useState, useEffect, useRef } = React
  /** @param {Child} label @param {()=>void} click @param {string} [kind] @param {boolean} [disabled] @param {string} [title] */
  const button = (label, click, kind = '', disabled = false, title) =>
    h('button', { type: 'button', className: kind, disabled, onClick: click, title }, label)
  /** @param {string} msg */
  const muted = msg => h('span', { className: 'ka-muted' }, msg)
  /** @param {string} text @param {number} limit */
  function short(text, limit) {
    let i = 0
    for (const { index } of segments.segment(text)) if (i++ === limit) return text.slice(0, index) + '…'
    return text
  }
  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const mount = document.createElement('div')
  mount.className = 'ka-host'
  document.body.appendChild(mount)
  api.registerDisposable(() => mount.remove(), 'Atlas dialog container')
  const root = api.createRoot(mount)
  let disposed = false, session = 0
  api.registerDisposable(() => { disposed = true }, 'Atlas session')
  /** @param {Launch} launch */
  function show(launch) {
    root.render(h(Desk, { key: ++session, ...launch }))
  }
  function hide() { if (!disposed) root.render(null) }

  /** @param {{data: Snapshot; pick:(id:string)=>void}} props */
  function Graph({ data, pick }) {
    const [scale, zoom] = useState(1)
    const [shift, pan] = useState({ x: 0, y: 0 })
    const drag = useRef(/** @type {{x:number;y:number}|null} */ (null))
    const path = data.route.map(item => item.id)
    const focus = data.selected?.id ?? ''
    const direct = new Set(data.edges.flatMap(e => e.source === focus ? [e.target] : e.target === focus ? [e.source] : []))
    const rings = [data.nodes.filter(n => direct.has(n.id)).slice(0, 6)]
    const inner = new Set(rings[0].map(n => n.id))
    rings.push(data.nodes.filter(n => n.id !== focus && !inner.has(n.id)))
    const positions = new Map([[focus, { x: 300, y: 155 }]])
    for (const [r, ring] of rings.entries()) ring.forEach((node, i) => {
      const angle = 2 * Math.PI * i / ring.length + (r ? 0.3 : -0.35)
      positions.set(node.id, { x: 300 + Math.cos(angle) * (r ? 228 : 143), y: 155 + Math.sin(angle) * (r ? 126 : 78) })
    })
    const edgeLines = data.edges.map(edge => {
      const a = positions.get(edge.source), b = positions.get(edge.target)
      if (!a || !b) return null
      const active = path.includes(edge.source) && path.includes(edge.target) &&
        Math.abs(path.indexOf(edge.source) - path.indexOf(edge.target)) === 1
      return h('line', { key: edge.source + ':' + edge.target, x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        stroke: active ? '#ffc478' : '#6499bf', strokeWidth: active ? 3 : 1.6,
        strokeDasharray: edge.kind === 'parent' ? '6 5' : undefined, opacity: active ? 1 : 0.7 })
    })
    return h('div', { className: 'ka-map' },
      h('svg', { viewBox: '0 0 600 310', role: 'group', 'aria-label': '文档关系图',
        onPointerDown: (/** @type {import('react').PointerEvent<SVGSVGElement>} */ e) => {
          if (e.target instanceof Element && e.target.closest('[role="button"]')) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY }
        },
        onPointerMove: (/** @type {import('react').PointerEvent<SVGSVGElement>} */ e) => {
          if (!drag.current) return
          const ratio = 600 / e.currentTarget.getBoundingClientRect().width
          const dx = (e.clientX - drag.current.x) * ratio, dy = (e.clientY - drag.current.y) * ratio
          pan(p => ({ x: p.x + dx, y: p.y + dy }))
          drag.current = { x: e.clientX, y: e.clientY }
        }, onLostPointerCapture: () => { drag.current = null }
      }, h('g', { transform: 'translate(' + (300 + shift.x) + ' ' + (155 + shift.y) + ') scale(' + scale + ') translate(-300 -155)' },
        ...[1, 2].map(i => h('ellipse', { key: i, cx: 300, cy: 155, rx: i === 1 ? 143 : 228, ry: i === 1 ? 78 : 126,
          stroke: '#294661', strokeDasharray: '2 6', fill: 'none' })),
        ...edgeLines, ...data.nodes.map(({ id, title }) => {
          const center = id === focus
          const point = positions.get(id)
          if (!point) return null
          const color = center ? '#76e8cc' : path.includes(id) ? '#ffc478' : direct.has(id) ? '#93c5fd' : '#b5a8f9'
          return h('g', { key: id, transform: 'translate(' + point.x + ' ' + point.y + ')',
            role: 'button', tabIndex: 0, 'aria-label': title, onClick: () => pick(id),
            onKeyDown: (/** @type {import('react').KeyboardEvent} */ e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id) }
            } }, h('title', null, title), h('circle', { r: center ? 24 : 13, fill: color, opacity: 0.17 }),
          h('circle', { r: center ? 10 : 6, fill: color, stroke: '#13283c', strokeWidth: 2 }),
          h('text', { x: 0, y: center ? 32 : 21, fill: color, stroke: '#101f33', strokeWidth: 4, paintOrder: 'stroke',
            fontSize: center ? 16 : 13, fontWeight: 600, textAnchor: 'middle' }, short(title, center ? 14 : 8)))
        }))),
      h('div', { className: 'ka-map-tools' },
        button('−', () => zoom(s => Math.max(0.6, s - 0.25)), '', false, '缩小'),
        button('＋', () => zoom(s => Math.min(3, s + 0.25)), '', false, '放大'),
        button('复位', () => { zoom(1); pan({ x: 0, y: 0 }) })),
      h('small', null, '实线 链接　┄ 层级　·　可拖动'))
  }

  /** @param {Launch} launch */
  function Desk(launch) {
    const dialog = useRef(/** @type {HTMLDialogElement|null} */ (null))
    const [progress, setProgress] = useState(/** @type {Progress|null} */ (null))
    const [data, setData] = useState(/** @type {Snapshot|null} */ (null))
    const [work, setWork] = useState(/** @type {Workspace|null} */ (null))
    const [query, setQuery] = useState(/** @type {Query} */ ({ query: '', filter: '', focus: launch.focus, target: '', section: 0, page: 0 }))
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [adding, setAdding] = useState(false)
    const [name, setName] = useState('')
    const [mode, setMode] = useState('map')
    const [confirmAI, setConfirmAI] = useState(false)
    const [saved, setSaved] = useState(/** @type {{title:string;id:string}|null} */ (null))
    const [targetName, setTargetName] = useState('')
    const [tab, setTab] = useState('read')
    const project = work?.projects.find(p => p.id === work.current)
    const running = work?.job?.status === 'running'
    const selected = data?.selected
    const locked = busy || running
    const valid = Boolean(work?.evidence.length && work.evidence.every(e => e.status === 'ok'))
    const ticket = useRef(0)
    /** @param {unknown} reason */
    function fail(reason) { setError(reason instanceof Error ? reason.message : '操作失败，请刷新后重试。') }

    /** @param {string} method @param {Json} [input] */
    async function projectCall(method, input = null) {
      const id = ++ticket.current
      const next = /** @type {Workspace} */ (await api.invokeMain(method, input))
      if (id === ticket.current) setWork(next)
    }
    async function sync(full = false) {
      setError('')
      setConfirmAI(false)
      try {
        const next = /** @type {Progress} */ (await api.invokeMain('sync', full ? 'full' : null))
        setProgress(next)
        await projectCall('workspace')
      } catch (reason) { fail(reason) }
    }
    useEffect(() => {
      const node = dialog.current
      node?.showModal()
      void sync()
      return () => { node?.close() }
    }, [])
    useEffect(() => {
      let live = true
      /** @type {ReturnType<typeof setTimeout>} */
      let timer
      async function poll() {
        try {
          const next = /** @type {Progress} */ (await api.invokeMain('progress'))
          if (!live) return
          setProgress(p => p?.stage === next.stage && p.done === next.done && p.revision === next.revision && p.dirty === next.dirty ? p : next)
          if (running || (next.dirty && !progress?.dirty)) await projectCall('workspace')
        } catch (reason) { if (live) fail(reason) }
        if (live) timer = setTimeout(poll, interval)
      }
      const interval = progress?.stage === 'reading' ? 180 : running ? 650 : 2300
      timer = setTimeout(poll, interval)
      return () => { live = false; clearTimeout(timer) }
    }, [progress?.stage, progress?.dirty, running])
    useEffect(() => {
      if (progress?.stage !== 'ready') return
      let live = true
      const timer = setTimeout(() => {
        api.invokeMain('query', query).then(value => {
          if (live) setData(/** @type {Snapshot} */ (value))
        }).catch(reason => { if (live) fail(reason) })
      }, 110)
      return () => { live = false; clearTimeout(timer) }
    }, [query, progress?.revision, progress?.stage])
    useEffect(() => { setConfirmAI(false); setSaved(null) }, [work?.key])

    /** @param {string} action @param {Record<string,Json>} [args] */
    async function edit(action, args = {}) {
      if (!work || busy) return
      setBusy(true)
      setError('')
      try {
        if (action === 'cancel') await projectCall('cancel')
        else await projectCall('edit', { action, key: work.key, ...args })
        if (action === 'create') { setName(''); setAdding(false) }
        if (action === 'add') setTab('pins')
        if (action === 'analyze') { setSaved(null); setConfirmAI(false) }
      } catch (reason) { fail(reason) }
      finally { setBusy(false) }
    }

    async function publish() {
      if (!valid || !work || locked) return
      setBusy(true)
      setError('')
      try { setSaved(/** @type {{title:string;id:string}} */ (await api.invokeMain('publish', work.key))) }
      catch (reason) { fail(reason) }
      finally { setBusy(false) }
    }
    /** @param {{id:string; title:string}} doc */
    async function open(doc) {
      if (launch.open) {
        try {
          if (await launch.open(doc.id)) hide()
          else setError('无法打开原文，请检查来源并刷新。')
        } catch (reason) { fail(reason) }
      } else {
        hide()
        api.showNotification({ title: doc.title, message: '点击下方操作打开笔记。', actions: [{ label: '打开笔记', documentId: doc.id }] })
      }
    }
    /** @param {Partial<Query>} patch */
    const change = patch => setQuery(old => ({ ...old, section: 0, ...patch }))
    /** @param {string} id */
    const pick = id => { change({ focus: id }); setTab('read') }
    /** @param {string} term */
    const search = term => { change({ query: term, page: 0, focus: query.filter === 'near' ? query.focus : '' }) }
    /** @param {number} page @param {number} total @param {(next:number)=>void} go */
    function pager(page, total, go) {
      return total <= 1 ? null : h('div', { className: 'ka-line ka-pager' },
        button('上一页', () => go(page - 1), '', !page), muted((page + 1) + ' / ' + total),
        button('下一页', () => go(page + 1), '', page + 1 === total))
    }
    const title = progress?.stage === 'reading' ? '正在建立索引 ' + progress.done + ' / ' + progress.total
      : progress?.stage === 'failed' ? '索引异常，请重建'
        : progress?.dirty ? '原文有变化，请刷新' : progress?.stage === 'ready' ? '本地索引 · ' + progress.ms + ' ms' : '等待索引'

    const results = h('aside', { className: 'ka-left', 'data-active': tab === 'find' },
      h('div', { className: 'ka-line' }, h('strong', null, '检索'), muted((data?.count ?? 0) + ' 篇')),
      h('input', { 'aria-label': '搜索知识库', type: 'search', placeholder: '搜索标题、正文或 #标签', maxLength: 180, value: query.query,
        onChange: (/** @type {Change} */ e) => search(e.target.value) }),
      h('div', { className: 'ka-line' }, ...[['', '全部'], ['tasks', '待办'], ['isolated', '孤立'], ['near', '邻居']].map(([key, label]) =>
        h('button', { key, disabled: key === 'near' && !selected, 'aria-pressed': query.filter === key,
          onClick: () => change({ page: 0, filter: key, focus: key === 'near' ? selected?.id ?? '' : '' }) }, label))),
      data?.tags.length ? h('div', { className: 'ka-tags' }, ...data.tags.map(tag =>
        h('button', { key: tag, title: tag, onClick: () => search('#' + tag) }, '#' + short(tag, 9)))) : null,
      h('div', { className: 'ka-scroll' }, ...(data?.hits ?? []).map(hit =>
        h('button', { className: 'ka-hit', key: hit.id, title: hit.path, 'aria-pressed': selected?.id === hit.id, onClick: () => pick(hit.id) },
          h('b', null, hit.title), h('span', null, hit.snippet || '暂无正文'),
          h('small', null, hit.degree + ' 个邻居' + (hit.tasks ? ' · ' + hit.tasks + ' 项待办' : '') + '　' + hit.updatedAt.slice(0, 10)))),
      data && !data.count && h('p', { className: 'ka-subtle' }, '没有匹配的文档。请试试其他关键词或切换筛选条件。')),
      data && pager(data.page, data.pages, page => change({ page, focus: query.filter === 'near' ? query.focus : '' })))

    const center = h('main', { className: 'ka-center ka-scroll', 'data-active': tab === 'read', key: selected?.id },
      selected && data ? h(React.Fragment, null,
        h('div', { className: 'ka-line' }, h('h2', { title: selected.path }, selected.title),
          button('打开原文', () => open(selected), 'ka-end')),
        muted(selected.path + '　·　' + selected.degree + ' 个邻居'),
        h('div', { className: 'ka-line ka-controls' },
          button(mode === 'map' ? '收起星图' : '展开星图', () => setMode(mode === 'map' ? 'read' : 'map')),
          button('设为终点', () => { setTargetName(selected.title); change({ target: selected.id }) }, '', query.target === selected.id),
          query.target && button('清除终点', () => change({ target: '' }))),
        query.target && h('div', { className: 'ka-path', 'data-testid': 'atlas-path' },
          selected.id === query.target ? '终点已设为「' + targetName + '」，请选择另一篇文档。' :
            !data.route.length ? '没有通往「' + targetName + '」的路径。' :
              h(React.Fragment, null, muted(data.route.at(-1)?.id === query.target ? '最短路径 · ' + (data.route.length - 1) + ' 步' : '最短路径 · 前 200 个节点'),
                ...data.route.map((n,i) => h('button', { key: n.id, onClick: () => pick(n.id) }, (i ? '→ ' : '') + short(n.title, 10))))),
        mode === 'map' && h(Graph, { data, pick }),
        h('div', { className: 'ka-line ka-controls' }, h('strong', null, '原文摘录'),
          muted('按相关度排列 · 最长 420 字符')),
        ...data.passages.map(p => {
          const pinned = work?.evidence.some(e => e.doc === selected.id && e.block === p.id)
          return h('article', { className: 'ka-passage', key: p.id }, h('div', { className: 'ka-line' },
            muted('第 ' + p.position + ' 块' + (p.task ? ' · 未完成' : '')),
            ...p.tags.slice(0, 2).map((t,i) => h('small', { key: i }, '#' + short(t, 10))),
            button(pinned ? '已收集' : '＋ 收集', () => edit('add', { doc: selected.id, block: p.id, text: p.text }),
              'ka-end', locked || pinned || !work)),
          h('p', null, p.text))
        }),
        !data.passages.length && h('p', null, '此文档暂无可收集的正文段落。'),
        pager(data.section, data.sections, section => change({ section })))
        : h('div', { className: 'ka-empty' }, h('b', null, progress?.stage === 'reading' ? title : '选择文档，探索关联'),
          h('p', null, '在左侧搜索笔记，点击星图上的节点切换原文。')))

    const pins = h('aside', { className: 'ka-right', 'data-active': tab === 'pins' },
      h('div', { className: 'ka-line' }, h('strong', null, '证据集'), muted((work?.evidence.length ?? 0) + ' / 16'),
        button(adding ? '取消' : '新建项目', () => setAdding(!adding), 'ka-end', locked)),
      adding && h('form', { className: 'ka-line', onSubmit: (/** @type {import('react').FormEvent} */ e) => {
        e.preventDefault()
        void edit('create', { name })
      } }, h('input', { autoFocus: true, placeholder: '项目名称', 'aria-label': '项目名称', maxLength: 48,
        value: name, onChange: (/** @type {Change} */ e) => setName(e.target.value) }),
      h('button', { type: 'submit', disabled: locked || !name.trim() }, '创建')),
      work && h('select', { 'aria-label': '切换研究项目', value: work.current, disabled: locked,
        onChange: (/** @type {Change} */ e) => edit('switch', { id: e.target.value }) },
      ...work.projects.map(p => h('option', { key: p.id, value: p.id }, p.name + ' (' + p.count + ')'))),
      h('div', { className: 'ka-scroll' }, !work?.evidence.length && h('div', { className: 'ka-empty' },
        h('b', null, '从笔记中收集证据'), h('p', null, '每条摘录都保留原文位置。收集后即可生成带出处的简报，无需 AI。'),
        work && work.projects.length > 1 && button('删除空项目', () => edit('discard'), '', locked)),
      ...(work?.evidence ?? []).map((item, i) => {
        const ref = { doc: item.doc, block: item.block }
        return h('article', { className: 'ka-evidence', key: item.doc + '/' + item.block },
          h('button', { className: 'ka-link', title: item.path, onClick: () => pick(item.doc), disabled: item.status === 'missing' },
            '〔' + (i + 1) + '〕' + item.title + ' · ' + item.position),
          item.status !== 'ok' && h('b', { className: 'ka-warn' }, item.status === 'missing' ? '原文或段落已删除' : '段落已修改，请重新核对'),
          h('p', null, item.text), h('div', { className: 'ka-line' },
            item.status === 'changed' && button('接受更新', () => edit('accept', ref), '', locked),
            i > 0 && button('上移', () => edit('up', ref), '', locked),
            button('移除', () => edit('remove', ref), '', locked)))
      }),
      work?.job?.status === 'done' && h('article', { className: 'ka-brief' }, h('b', null, 'AI 归纳 · 请核对原文'),
        ...work.job.items.map((item, i) => h('p', { key: i }, item.text, ...item.refs.map(n =>
          h('button', { key: n, className: 'ka-link', onClick: () => pick(work.evidence[n - 1].doc) }, '〔' + n + '〕')))))),
      h('div', { className: 'ka-foot' },
        work?.job?.message && h('small', { role: 'status' }, work.job.message),
        !work?.ai && muted('本地模式 · 在配置中心启用 AI 后可归纳'),
        running && button('取消 AI 归纳', () => edit('cancel'), '', busy),
        !running && work?.ai && (confirmAI ? h('div', null, h('p', null, '仅发送以上 ' + work.evidence.length +
          ' 条摘录给已配置的模型 ' + work.ai + '。发送前请核对内容。'), h('div', { className: 'ka-line' },
          button('确认发送', () => edit('analyze'), '', !valid || busy), button('暂不发送', () => setConfirmAI(false))))
          : button('AI 归纳', () => setConfirmAI(true), '', !valid || busy)),
        saved ? button('打开已生成的简报', () => open(saved), 'ka-primary') :
          button('生成研究简报', publish, 'ka-primary', !valid || locked || confirmAI),
        muted('保存为新文档，原文不变')))
    const stats = data?.stats
    return h('dialog', { ref: dialog, className: 'ka-desk', 'aria-label': '知识星图', 'data-testid': 'research-atlas',
      onCancel: (/** @type {import('react').SyntheticEvent} */ e) => { e.preventDefault(); hide() } },
      h('header', { className: 'ka-line' }, h('span', { className: 'ka-mark' }, '✧'), h('h1', null, '知识星图'),
        stats && h('span', { className: 'ka-facts' }, stats.total + ' 篇　' + stats.links + ' 个链接　' + stats.groups +
          ' 个连通分组　' + stats.isolated + ' 篇孤立　' + stats.tasks + ' 项待办'),
        h('span', { role: 'status', className: 'ka-end' }, title),
        button('刷新', () => sync(), '', progress?.stage === 'reading'),
        button('重建', () => sync(true), '', progress?.stage === 'reading'),
        button('关闭', hide)),
      error && h('div', { role: 'alert', className: 'ka-line ka-error' }, error, button('知道了', () => setError(''), 'ka-end')),
      h('nav', { className: 'ka-tabs' }, ...[['find', '搜索'], ['read', '星图与原文'], ['pins', '证据集 · ' + (project?.count ?? 0)]].map(([k,label]) =>
        h('button', { key: k, 'aria-pressed': k === tab, onClick: () => setTab(k) }, label))),
      h('div', { className: 'ka-body' }, results, center, pins))
  }

  api.registerCommand({ id: 'research-atlas.open', title: '打开知识星图',
    shortcut: { key: 'g', ctrlKey: true, shiftKey: true, preventDefault: true }, execute: () => show({ focus: '' }) })
  api.registerSlotContribution({ slot: 'workspace.dashboard', id: 'atlas-home', order: 0, component: ({ openDocument }) =>
    h('section', { className: 'ka-home' }, h('span', { className: 'ka-mark' }, '✧'),
      h('div', null, h('strong', null, '知识星图'), h('p', null, '沿链接探索笔记，收集原文并生成研究简报。')),
      button('打开知识星图', () => show({ focus: '', open: openDocument }), 'primary-button', false, 'Ctrl + Shift + G')) })
  api.registerSlotContribution({ slot: 'documents.header.actions', id: 'atlas-document', order: 4,
    component: ({ context }) => context?.documentId ? button('知识星图', async () => {
      const focus = context.documentId
      if (!focus) return
      try {
        await api.invokeMain('focus', { documentId: focus })
        show({ focus })
      } catch { api.showNotification({ title: '无法读取当前文档，请先保存后重试。', level: 'error' }) }
    }, 'secondary-button') : null })

  api.injectCss(`
    .ka-host .ka-desk {
      --paper:var(--kb-canvas,white);--line:var(--kb-line,#dbe3ee);--ink:var(--kb-text,#162a40);
      --muted:var(--kb-text-soft,#64748b);--surface:var(--kb-bg,#f4f7fb);
      --accent:var(--kb-accent-strong,#3d4dc8);--tint:var(--kb-accent-soft,#ecefff);
      width:min(1520px,96vw);height:92vh;max-width:none;max-height:none;margin:auto;padding:0;
      background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:18px;
      box-shadow:0 24px 80px #030e273b;font:14px/1.55 system-ui,sans-serif;overflow:hidden;container-type:inline-size
    }
    .ka-desk[open]{display:flex;flex-direction:column}
    .ka-desk::backdrop{background:#0a142966;backdrop-filter:blur(5px)}
    .ka-desk *{box-sizing:border-box;min-width:0}
    .ka-desk :is(h1,h2,strong,p){margin:0;overflow-wrap:anywhere}
    .ka-desk h1,.ka-desk h2{font-size:19px;font-weight:700;line-height:1.4}
    .ka-desk :is(input,select,button){border:1px solid var(--line);border-radius:8px;padding:7px 10px;color:inherit;background:var(--paper);font:inherit}
    .ka-desk :is(select,input){width:100%;padding:9px 10px}
    .ka-desk button{cursor:pointer;flex-shrink:0;font-size:13px;line-height:18px}
    .ka-desk button:not(:disabled):hover,.ka-desk button[aria-pressed=true]{background:var(--tint);color:var(--accent);border-color:var(--accent)}
    .ka-desk :focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
    .ka-desk button:disabled{opacity:.55;cursor:default}
    .ka-desk .ka-line,.ka-home{display:flex;align-items:center;gap:8px}
    .ka-home{flex-wrap:wrap;gap:16px;padding:6px}
    .ka-home p{margin:5px 0 0;color:var(--kb-text-soft);font-size:13px}
    .ka-home button,.ka-desk .ka-end{margin-left:auto;flex-shrink:0}
    .ka-mark{background:#13273f;color:#7fe8d2;font-size:29px;line-height:38px;flex:none;text-align:center;border-radius:11px;width:38px}
    .ka-desk>header{flex-wrap:wrap;padding:14px 20px;border-bottom:1px solid var(--line)}
    .ka-desk .ka-facts{margin-left:14px;color:var(--muted)}
    .ka-desk [role=status],.ka-muted,.ka-desk small{font-size:12px;color:var(--muted)}
    .ka-desk .ka-body{display:grid;grid-template-columns:minmax(250px,22%) minmax(0,1fr) minmax(280px,25%);min-height:0;flex:1}
    .ka-desk aside{display:flex;flex-direction:column;gap:12px;padding:18px 14px 12px;min-height:0}
    .ka-desk aside>div:first-child strong{font-size:16px}
    .ka-desk .ka-left{border-right:1px solid var(--line)}
    .ka-desk .ka-right{border-left:1px solid var(--line)}
    .ka-desk .ka-scroll{overflow:auto;min-height:0;scrollbar-width:thin;flex:1;overscroll-behavior:contain}
    .ka-desk .ka-center{display:block;background:var(--surface);padding:18px 22px}
    .ka-desk .ka-center>.ka-muted{overflow-wrap:anywhere}
    .ka-desk .ka-hit{display:block;width:100%;padding:10px 11px;text-align:left;white-space:normal;border:1px solid transparent;border-bottom-color:var(--line)}
    .ka-desk .ka-hit :is(b,span){display:-webkit-box;overflow:hidden;text-overflow:ellipsis;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere}
    .ka-desk .ka-hit b{font-size:14px}
    .ka-desk .ka-hit span{margin:5px 0;color:var(--muted)}
    .ka-desk .ka-tags,.ka-desk .ka-path{display:flex;flex-wrap:wrap;gap:4px;align-items:center;max-height:86px;overflow:auto}
    .ka-desk .ka-tags button,.ka-desk .ka-link,.ka-desk .ka-path button{border:0;padding:3px 5px;color:var(--accent);background:transparent;text-align:left;white-space:normal;overflow-wrap:anywhere}
    .ka-desk .ka-path{margin-bottom:10px;padding:6px;background:var(--tint);border-radius:8px}
    .ka-desk .ka-controls{flex-wrap:wrap;margin:14px 0 10px}
    .ka-desk .ka-pager{justify-content:center;margin:10px 0}
    .ka-desk .ka-map{position:relative;background:radial-gradient(#33506d66 1px,transparent 1px) 0 0 / 17px 17px,#101f33;
      border-radius:14px;overflow:hidden;color:white;padding:11px 0 22px}
    .ka-desk .ka-map svg{width:100%;display:block;touch-action:none;cursor:grab;user-select:none}
    .ka-desk .ka-map g[role=button]{cursor:pointer}
    .ka-desk .ka-map g:is(:hover,:focus-visible) circle{stroke:#fff;stroke-width:2px}
    .ka-desk .ka-map-tools{display:flex;gap:4px;position:absolute;right:8px;bottom:8px}
    .ka-desk .ka-map button{color:#c4daf0;background:#20364f;border-color:#37536e;padding:3px 8px}
    .ka-desk .ka-map small{position:absolute;bottom:10px;left:12px;color:#b2c8df;pointer-events:none}
    .ka-desk .ka-passage,.ka-desk .ka-evidence,.ka-desk .ka-brief{padding:12px 14px;border:1px solid var(--line);border-radius:11px;margin:0 0 10px;background:var(--paper)}
    .ka-desk .ka-evidence{padding:10px}
    .ka-desk .ka-evidence .ka-link{font-weight:600}
    .ka-desk article p,.ka-desk .ka-foot p{margin:6px 0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7}
    .ka-desk .ka-evidence p,.ka-desk .ka-foot p{font-size:13px}
    .ka-desk .ka-evidence .ka-line button{padding:3px 7px}
    .ka-desk .ka-brief{background:var(--tint)}
    .ka-desk .ka-foot{padding-top:12px;border-top:1px solid var(--line);display:grid;gap:7px}
    .ka-desk .ka-primary{background:var(--kb-accent,#515dd3);color:white;font-weight:600;padding:10px}
    .ka-desk .ka-empty{padding:30px 12px;color:var(--muted);line-height:1.85;font-size:13px}
    .ka-desk .ka-empty b{font-size:15px;color:var(--ink)}
    .ka-desk .ka-error,.ka-desk .ka-warn{background:#fff1de;color:#8e4118;padding:6px 12px;overflow-wrap:anywhere}
    .ka-desk .ka-warn{display:block;font-size:12px}
    .ka-desk .ka-tabs{display:none}
    @container (max-width:1100px){.ka-desk .ka-facts{display:none}.ka-desk .ka-center{padding:14px}}
    @container (max-width:950px){
      .ka-desk .ka-tabs{display:flex;gap:6px;padding:6px 14px;border-bottom:1px solid var(--line)}
      .ka-desk .ka-body{grid-template-columns:1fr}
      .ka-desk .ka-body>[data-active=false]{display:none}
      .ka-desk .ka-map svg{max-height:340px}
    }
  `, { id: 'research-atlas' })
}
