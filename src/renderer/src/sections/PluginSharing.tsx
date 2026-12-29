import { useEffect, useRef, useState } from 'react'
import type { PluginV2InstallationSummary } from '@shared/contracts'
import type { SharedPluginPreview } from '@shared/plugin-sharing'

type Review = { kind: 'import'; preview: SharedPluginPreview } | { kind: 'export'; plugin: PluginV2InstallationSummary }
type Result = { message: string; pluginId?: string; error?: boolean }

const effects: Record<string, [string, string]> = {
  'documents.statistics': ['读取文档统计', 'Read document counts'],
  'documents.query': ['搜索笔记标题、路径和摘要', 'Search note titles, paths and summaries'],
  'documents.read': ['读取笔记正文', 'Read note contents'],
  'documents.create': ['创建笔记', 'Create notes'],
  'documents.update': ['修改笔记内容', 'Modify notes'],
  'ui.theme.write': ['更改应用外观', 'Change appearance'],
  'ui.notify': ['发送应用内通知', 'Display notifications'],
  'plugin.storage.read': ['读取副本自己的数据', 'Read this copy’s storage'],
  'plugin.storage.write': ['保存副本自己的数据', 'Write to this copy’s storage'],
  'ai.automation.summarize-document': ['将文档交给已配置的 AI 服务生成摘要', 'Send notes to the configured AI service for summaries']
}

function ImportReview({ preview, zh }: { preview: SharedPluginPreview; zh: boolean }) {
  const { manifest } = preview
  return <>
    <p className="plugin-share-warning">{zh
      ? '这是一份未签名的 v2 分享包。核对来源和权限后再安装。确认后立即在沙箱中启用独立副本，原插件和数据不受影响。'
      : 'This v2 file is unsigned. Check its origin and permissions. Confirmation immediately enables a separate sandboxed copy without replacing an existing plugin.'}</p>
    <h4>{manifest.name} · {manifest.version}</h4>
    <p>{manifest.description}</p>
    <dl>
      <dt>{zh ? '原插件 ID' : 'Original ID'}</dt><dd><code>{preview.originalPluginId}</code></dd>
      <dt>{zh ? '原版本' : 'Original revision'}</dt><dd><code>{preview.originalRevisionId}</code></dd>
      <dt>{zh ? '本地副本 ID' : 'Local copy ID'}</dt><dd><code>{manifest.id}</code></dd>
      <dt>{zh ? '待启用版本' : 'Revision to activate'}</dt><dd><code>{preview.revisionId}</code></dd>
    </dl>
    <h4>{zh ? '副本将获得的权限' : 'Permissions for this copy'} · {manifest.permissions.length}</h4>
    {!manifest.permissions.length && <p>{zh ? '未申请宿主权限。' : 'No host permissions requested.'}</p>}
    {manifest.permissions.map(item => <div className="plugin-share-permission" key={item.capability}>
      <strong>{effects[item.capability]?.[zh ? 0 : 1] ?? item.capability}</strong>
      <code>{item.capability}@{item.version}</code>
      {item.reason && <span>{zh ? '作者说明　' : 'Author’s note · '}{item.reason}</span>}
    </div>)}
    {preview.warnings.map((warning, index) => <p key={index} className="plugin-share-warning">{warning}</p>)}
    <details><summary>{zh ? '核对源码与资源' : 'Review code and assets'} · {(preview.sizeBytes / 1024).toFixed(1)} KiB</summary>
      <p>worker.js</p><pre dir="ltr">{preview.workerSource}</pre>
      {preview.views != null && <><p>views.json</p><pre dir="ltr">{JSON.stringify(preview.views, null, 2)}</pre></>}
      {preview.assetPaths.map(path => <div key={path}><code>assets/{path}</code></div>)}
    </details>
  </>
}

export function usePluginSharing(zh: boolean, inventoryBusy: boolean, installed: () => void) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  const sequence = useRef(0)
  useEffect(() => {
    if (!review) return
    const modal = dialog.current
    modal?.showModal?.()
    return () => modal?.close?.()
  }, [review])
  useEffect(() => () => { sequence.current++ }, [])
  const disabled = busy || inventoryBusy
  const failure = (reason: unknown) => setResult({ error: true, message: reason instanceof Error ? reason.message : String(reason) })

  async function prepare() {
    if (disabled || active.current) return
    active.current = true
    const seq = sequence.current
    setBusy(true)
    setResult(null)
    try {
      const preview = await window.knowbook.prepareSharedPlugin()
      if (preview && sequence.current === seq) setReview({ kind: 'import', preview })
      else if (preview) {
        const { requestId, revisionId } = preview
        await window.knowbook.resolveSharedPlugin({ requestId, revisionId, decision: 'cancel' })
      }
    } catch (reason) { failure(reason) }
    finally { active.current = false; setBusy(false) }
  }
  async function finish(confirm: boolean) {
    if (!review || active.current || (inventoryBusy && confirm)) return
    active.current = true
    setBusy(true)
    try {
      if (review.kind === 'import') {
        const { requestId, revisionId, manifest } = review.preview
        const pluginId = await window.knowbook.resolveSharedPlugin({ requestId, revisionId, decision: confirm ? 'confirm' : 'cancel' })
        if (confirm && pluginId) {
          installed()
          setResult({ pluginId, message: zh ? '已启用独立副本「' + manifest.name + '」' : 'Enabled ' + manifest.name })
        }
      } else if (confirm && review.plugin.currentRevisionId) {
        const path = await window.knowbook.exportSharedPlugin({
          pluginId: review.plugin.pluginId, revisionId: review.plugin.currentRevisionId
        })
        if (path) setResult({ message: (zh ? '已导出到 ' : 'Exported to ') + path })
      }
    } catch (reason) { failure(reason) }
    finally { active.current = false; setBusy(false); setReview(null) }
  }
  const close = () => void finish(false)
  const importing = review?.kind === 'import'
  return {
    result, dismiss: () => setResult(null),
    importButton: <button className="secondary-button" disabled={disabled} onClick={prepare} type="button">
      {zh ? '导入分享包' : 'Import plugin'}
    </button>,
    exportButton: (plugin: PluginV2InstallationSummary, locked: boolean) =>
      plugin.source === 'dynamic' && plugin.currentRevisionId && !plugin.quarantined
        ? <button type="button" className="plugin-text-action" disabled={disabled || locked}
            onClick={() => { setResult(null); setReview({ kind: 'export', plugin }) }}>
            {zh ? '导出分享包' : 'Export plugin'}
          </button> : null,
    modal: review && <dialog ref={dialog} aria-labelledby="plugin-transfer-title" className="plugin-share-dialog"
      onCancel={event => { event.preventDefault(); close() }}>
      <header><h3 id="plugin-transfer-title">{importing ? (zh ? '检查分享包' : 'Review shared plugin') : (zh ? '导出分享包' : 'Export plugin')}</h3>
        <button aria-label={zh ? '关闭' : 'Close'} type="button" className="secondary-button" disabled={busy} onClick={close}>×</button></header>
      <div className="plugin-share-body">
        {review.kind === 'import' ? <ImportReview preview={review.preview} zh={zh} /> : <>
          <h4>{review.plugin.name} · {review.plugin.version}</h4>
          <code>{review.plugin.currentRevisionId}</code>
          <p>{zh ? '导出当前版本的源码、视图、权限声明和资源，不包含运行数据、日志、会话或授权记录。请检查代码中是否写入密钥或私人信息。'
            : 'Export code, views, permission declarations and assets. Storage, logs, chats and grants are excluded. Check the source for embedded secrets and private data.'}</p>
          <p>{zh ? '只会保存本地 .kbplugin.json 文件，不会自动上传。' : 'Saves a local .kbplugin.json file. No upload is performed.'}</p>
        </>}
      </div>
      <footer>
        <button className="secondary-button" type="button" disabled={busy} onClick={close}>{zh ? '取消' : 'Cancel'}</button>
        <button type="button" className="primary-button" disabled={disabled} onClick={() => void finish(true)}>
          {importing ? zh ? '授权并安装副本' : 'Grant and install copy' : zh ? '保存到本机' : 'Save to computer'}
        </button>
      </footer>
    </dialog>
  }
}
