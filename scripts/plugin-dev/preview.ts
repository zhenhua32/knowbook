import { randomUUID } from 'node:crypto'
import { watch } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PluginSlot } from '../../src/renderer/src/components/PluginSlot'
import { inspectProject, requireDirectory, type PluginReport } from './project'

const style = `
  :root { color-scheme:light dark; --paper:#fff; --bg:#f2f5fb; --ink:#172640; --soft:#54647e;
    --line:#d6dfea; --accent:#3649b8; --tint:#e9edff; --err:#9c2a28 }
  @media(prefers-color-scheme:dark){:root{--paper:#1b2436;--bg:#111a29;--ink:#e8effd;--soft:#acbfd9;
    --line:#3c4961;--accent:#afc2ff;--tint:#293858;--err:#ffb4a9}}
  * { box-sizing:border-box }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.65 system-ui,sans-serif }
  main { width:min(980px,94vw); margin:6vh auto; overflow-wrap:anywhere }
  header,section,fieldset { border:1px solid var(--line); background:var(--paper); border-radius:14px; padding:18px 24px; margin:14px 0; min-width:0 }
  .plugin-slot { border:0; padding:0; display:grid; gap:16px; margin:8px 0 }
  h1,h2,p,ul { margin:0 0 8px }
  h1 { font-size:26px } h2 { font-size:16px }
  small,legend,.plugin-view-badge { color:var(--accent); font-weight:600 }
  .tone-muted,li,footer,code { color:var(--soft) }
  .problem,.tone-danger { color:var(--err) }
  code,pre { white-space:pre-wrap; overflow-wrap:anywhere; font-size:13px }
  .plugin-view-stack,.plugin-view-grid,.plugin-view-stat { display:grid }
  .plugin-view-row { display:flex; flex-wrap:wrap; align-items:center }
  .plugin-view-badge { padding:3px 10px; background:var(--tint); border-radius:20px }
  button,input,textarea,select { padding:9px 14px; background:var(--paper); color:inherit; border:1px solid var(--line); border-radius:8px }
  button { background:var(--accent); color:var(--paper); font-weight:bold; justify-self:start }
  .plugin-view-scroll,.plugin-view-table-wrap { overflow:auto }
  td,th{ padding:4px 10px; border-bottom:1px solid var(--line) }
  img { max-width:100% }
  .plugin-view-chart-row i { display:block; background:var(--tint); width:var(--plugin-chart-value) }
`

/** Only the trusted host's component tree is rendered. No worker, iframe or Full Trust script is loaded. */
export function renderPreview(report?: PluginReport, issue?: string, revision?: number): string {
  const live = revision !== undefined
  const nonce = randomUUID()
  const policy = [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'", "img-src data:", "style-src 'unsafe-inline'",
    ...(live ? ["connect-src 'self'", `script-src 'nonce-${nonce}'`] : [])
  ].join('; ')
  const content = renderToStaticMarkup(h('main', null,
    h('small', null, 'KnowBook / 插件开发工具', live ? '　·　保存后自动更新' : '　·　静态快照'),
    issue && h('section', { role: 'alert', className: 'problem' },
      h('h2', null, '检查未通过'), h('pre', null, issue), report && '下方保留的是上一次通过检查的版本。'),
    report && h('header', null,
      h('h1', null, report.name),
      h('p', null, report.id, '　·　', report.version, '　·　', report.schemaVersion === 2 ? 'v2 隔离插件' : 'v3 Full Trust'),
      h('code', null, 'SHA-256　', report.hash, '　·　', report.sizeBytes, ' B')),
    report && [...new Set(report.views.map(v => v.slot))].map(slot =>
      h('fieldset', { disabled: true, key: slot }, h('legend', null, slot),
        h(PluginSlot, { contributions: report.views, slot }))),
    report && h('section', null,
      h('h2', null, report.schemaVersion === 2 ? '声明的权限' : '风险声明'),
      report.permissions.length ? h('ul', null, report.permissions.map((v,i) => h('li', { key: i }, v))) : '无',
      h('h2', null, '检查结果'), h('ul', null, report.details.map((v,i) => h('li', { key: i }, v)))),
    h('footer', null, '预览仅展示静态结构。不会访问工作区、执行插件或提交表单。')))
  const refresh = live ? `<script nonce="${nonce}">
    async function poll() {
      try {
        const response = await fetch(location.pathname + '/version')
        if (response.ok && Number(await response.text()) !== ${revision}) return location.reload()
      } catch {}
      setTimeout(poll, 800)
    }
    poll()
  </script>` : ''
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>KnowBook 插件预览</title><style>${style}</style></head><body>${content}${refresh}</body></html>`
}

export async function writePreview(report: PluginReport): Promise<string> {
  const root = join(process.cwd(), '.tmp', 'plugin-dev')
  await mkdir(root, { recursive: true })
  const path = join(await mkdtemp(join(root, 'preview-')), 'index.html')
  await writeFile(path, renderPreview(report), { flag: 'wx' })
  return path
}

/** Loopback only. The two exact, random URLs never serve source files, perform imports or accept writes. */
export async function watchProject(directory: string, log: (line: string) => void = console.log) {
  await requireDirectory(directory)
  const path = '/' + randomUUID()
  let valid: PluginReport | undefined
  let revision = 0
  let page = ''
  let reading = false
  let dirty = false
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined

  async function refresh() {
    if (closed) return
    if (reading) { dirty = true; return }
    reading = true
    do {
      dirty = false
      try {
        const report = await inspectProject(directory)
        page = renderPreview(report, undefined, ++revision)
        valid = report
        log(`检查通过 · ${report.id} · ${report.hash}`)
      } catch (error) {
        const issue = error instanceof Error ? error.message : String(error)
        page = renderPreview(valid, issue, ++revision)
        log(`检查失败 · ${issue}`)
      }
    } while (dirty && !closed)
    reading = false
  }
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('Referrer-Policy', 'no-referrer')
    if (request.method !== 'GET' || request.headers.host !== authority ||
      (request.url !== path && request.url !== path + '/version')) {
      response.writeHead(404).end()
      return
    }
    response.setHeader('Content-Type', request.url === path ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8')
    response.end(request.url === path ? page : String(revision))
  })
  const watcher = watch(directory, { recursive: true }, () => {
    clearTimeout(timer)
    timer = setTimeout(() => { void refresh() }, 140)
  })
  function close() {
    if (closed) return
    closed = true
    clearTimeout(timer)
    watcher.close()
    server.close()
    server.closeAllConnections()
  }
  watcher.on('error', error => { log(error.message); close() })
  let authority = ''
  try {
    await refresh()
    if (closed) throw new Error('无法监听插件目录。')
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('无法启动本机预览。')
    authority = '127.0.0.1:' + address.port
    return { url: 'http://' + authority + path, close }
  } catch (error) { close(); throw error }
}
