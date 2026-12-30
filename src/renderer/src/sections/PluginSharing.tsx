import { useEffect, useRef, useState } from 'react'
import type { PluginV2InstallationSummary } from '@shared/contracts'
import type { SharedPluginContent, SharedPluginPreview, SharedPluginTarget, SharedPluginUpgradePreview } from '@shared/plugin-sharing'

type Review = { kind: 'import'; preview: SharedPluginPreview } | { kind: 'export'; plugin: PluginV2InstallationSummary }
type Result = { message: string; pluginId?: string; error?: boolean }
type Choices = Record<string, 'local' | 'incoming'>
type Upgrade = { target: SharedPluginTarget; choices: Choices; report?: SharedPluginUpgradePreview; error?: string }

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

function ImportReview({ preview, zh }: { preview: SharedPluginContent; zh: boolean }) {
  const { manifest } = preview
  return <>
    <h4>{manifest.name} · {manifest.version}</h4>
    <p>{manifest.description}</p>
    <dl>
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

function UpgradeReview({ upgrade, zh, busy, choose }: {
  upgrade: Upgrade; zh: boolean; busy: boolean; choose: (choices: Choices) => void
}) {
  const { target, choices, report } = upgrade
  return <div className="plugin-share-upgrade">
    <p>{zh ? '合并到所选副本并沿用它的数据。请核对本地改动、源码和权限。' :
      'Merge into this copy and keep its storage. Check local changes, code and permissions.'}</p>
    {target.manual && <p className="plugin-share-warning">
      {zh ? '旧副本没有已验证的来源。相同的名称和 ID 不能证明来自同一作者，请向发送者核实。'
        : 'The old copy has no verified source. Matching names and IDs do not prove authorship. Check with the sender.'}
      {target.baseRevisionId === null && (zh ? ' 无共同基准，请逐项选择保留本地或接收更新。'
        : ' No common base is available. Choose local or incoming for every difference.')}
    </p>}
    <dl>
      <dt>{zh ? '上次导入' : 'Previous import'}</dt>
      <dd><code>{target.baseRevisionId ?? (zh ? '未知' : 'Unknown')}</code></dd>
      <dt>{zh ? '当前副本' : 'Current revision'}</dt><dd><code>{target.fromRevisionId}</code></dd>
      {!!report?.retained.length && <><dt>{zh ? '保留本地' : 'Keep local'}</dt><dd>{report.retained.join(' · ')}</dd></>}
      {!!report?.incoming.length && <><dt>{zh ? '接收更新' : 'Apply updates'}</dt><dd>{report.incoming.join(' · ')}</dd></>}
      {!!report?.removedPermissions.length && <><dt>{zh ? '移除权限' : 'Remove permissions'}</dt>
        <dd>{report.removedPermissions.join(' · ')}</dd></>}
    </dl>
    {report?.workerConflict && <details>
      <summary>{zh ? '对比脚本冲突' : 'Review worker conflict'}</summary>
      <p>{zh ? '本地脚本' : 'Local worker'}</p><pre dir="ltr">{report.workerConflict.local}</pre>
      <p>{zh ? '分享包脚本' : 'Incoming worker'}</p><pre dir="ltr">{report.workerConflict.incoming}</pre>
    </details>}
    {report?.conflicts.map(conflict => <fieldset disabled={busy} key={conflict.path}>
      <legend>{zh ? '冲突' : 'Conflict'} · {conflict.path}</legend>
      {target.baseRevisionId !== null && <small>{zh ? '上次导入' : 'Previous import'} · {conflict.base}</small>}
      {(['local', 'incoming'] as const).map(side => <label key={side}>
        <input type="radio" name={conflict.path} value={side} checked={choices[conflict.path] === side}
          onChange={() => choose({ ...choices, [conflict.path]: side })} />
        <span>{side === 'local' ? (zh ? '保留本地' : 'Keep local') : (zh ? '接收更新' : 'Take incoming')}
          {' · '}{conflict[side]}</span>
      </label>)}
    </fieldset>)}
    {upgrade.error && <p className="plugin-share-warning" role="alert">{upgrade.error}</p>}
    {busy && <p role="status">{zh ? '正在校验合并结果…' : 'Checking merge…'}</p>}
  </div>
}

export function usePluginSharing(zh: boolean, inventoryBusy: boolean, installed: () => void) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [upgrade, setUpgrade] = useState<Upgrade | null>(null)
  const [accepted, setAccepted] = useState(false)
  const [associated, setAssociated] = useState(false)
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
    setUpgrade(null)
    setAccepted(false)
    setAssociated(false)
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
  async function selectTarget(target?: SharedPluginTarget, choices: Choices = {}) {
    if (active.current || review?.kind !== 'import') return
    setAccepted(false)
    setAssociated(false)
    if (!target) { setUpgrade(null); return }
    const draft = { target, choices }
    const report = upgrade?.target.pluginId === target.pluginId && upgrade.report
      ? { ...upgrade.report, candidate: undefined } : undefined
    active.current = true
    setBusy(true)
    setUpgrade({ ...draft, report })
    try {
      const next = await window.knowbook.previewSharedPluginUpgrade({
        requestId: review.preview.requestId, pluginId: target.pluginId, fromRevisionId: target.fromRevisionId,
        ...(target.manual && { manual: true }), choices
      })
      setUpgrade({ ...draft, report: next })
    } catch (error) {
      setUpgrade({ ...draft, report, error: error instanceof Error ? error.message : String(error) })
    } finally { active.current = false; setBusy(false) }
  }
  const merging = review?.kind === 'import' && !!upgrade
  const canMerge = !!upgrade?.report?.candidate && (!upgrade.report.addedPermissions.length || accepted) &&
    (!upgrade.target.manual || (associated && !!upgrade.report.associationId))
  async function finish(confirm: boolean) {
    if (!review || active.current || (inventoryBusy && confirm)) return
    if (confirm && merging && !canMerge) return
    active.current = true
    setBusy(true)
    try {
      if (review.kind === 'import') {
        const { requestId, revisionId } = review.preview
        const update = confirm && upgrade?.report?.candidate ? upgrade : null
        const pluginId = await window.knowbook.resolveSharedPlugin({
          requestId, revisionId: update?.report?.candidate?.revisionId ?? revisionId, decision: confirm ? 'confirm' : 'cancel',
          ...(update && { upgrade: {
            pluginId: update.target.pluginId, fromRevisionId: update.target.fromRevisionId,
            ...(update.target.manual && { associationId: update.report?.associationId }),
            addedPermissions: update.report?.addedPermissions
          } })
        })
        if (confirm && pluginId) {
          installed()
          setResult({ pluginId, message: update ? (zh ? '已合并并升级副本' : 'Merged and updated copy') :
            (zh ? '已导入独立副本' : 'Imported independent copy') })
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
        {review.kind === 'import' ? <>
          <p className="plugin-share-warning">{review.preview.sourceKey
            ? (zh ? '已核对分享密钥，仅用于识别同一来源。请自行确认作者和代码是否可信。'
              : 'The sharing key verifies continuity only. Check that you trust the sender and the code.')
            : (zh ? '这份分享包未签名，无法验证来源。请先核对发送者、源码和权限。'
              : 'This unsigned file has no verified source. Check the sender, code and permissions.')}</p>
          <dl>
            <dt>{zh ? '原插件 ID' : 'Original ID'}</dt><dd><code>{review.preview.originalPluginId}</code></dd>
            <dt>{zh ? '原版本' : 'Original revision'}</dt><dd><code>{review.preview.originalRevisionId}</code></dd>
            {review.preview.sourceKey && <><dt>{zh ? '来源指纹' : 'Source fingerprint'}</dt>
              <dd><code>{review.preview.sourceKey}</code></dd></>}
          </dl>
          {(!!review.preview.upgrades?.length || !!review.preview.manualUpgrades?.length) && <label className="plugin-share-target">
            {zh ? '导入方式' : 'Import as'}
            <select disabled={busy} value={upgrade?.target.pluginId ?? ''} name="upgradeTarget"
              onChange={e => void selectTarget([...(review.preview.upgrades ?? []), ...(review.preview.manualUpgrades ?? [])]
                .find(item => item.pluginId === e.target.value))}>
              <option value="">{zh ? '安装独立副本' : 'Install a separate copy'}</option>
              {review.preview.upgrades?.map(item => <option key={item.pluginId} value={item.pluginId}>
                {zh ? '升级' : 'Update'} · {item.name} · {item.pluginId}
              </option>)}
              {!!review.preview.manualUpgrades?.length && <optgroup label={zh ? '手动关联旧副本' : 'Link an old copy manually'}>
                {review.preview.manualUpgrades.map(item => <option key={item.pluginId} value={item.pluginId}>
                  {item.name} · {item.pluginId}
                </option>)}
              </optgroup>}
            </select>
          </label>}
          {!upgrade && <p>{zh ? '独立副本使用新的 ID 和存储，现有插件保持不变。'
            : 'A separate copy gets its own ID and storage. Existing plugins stay unchanged.'}</p>}
          {upgrade ? <>
            <UpgradeReview upgrade={upgrade} zh={zh} busy={busy} choose={choices => void selectTarget(upgrade.target, choices)} />
            {upgrade.report?.candidate && <ImportReview preview={upgrade.report.candidate} zh={zh} />}
            {upgrade.target.manual && !!upgrade.report?.candidate &&
              <label className="plugin-share-warning plugin-share-link">
                <input type="checkbox" name="confirmAssociation" checked={associated}
                  onChange={e => setAssociated(e.target.checked)} />
                {review.preview.sourceKey
                  ? (zh ? '我已核对发送者，同意关联此副本并将上方指纹用于后续更新。'
                    : 'I checked the sender and agree to link this copy to the fingerprint shown for future updates.')
                  : (zh ? '我已核对发送者，同意关联本次更新。后续无签名更新仍须手动确认。'
                    : 'I checked the sender and agree to link this update. Future unsigned updates still require confirmation.')}
              </label>}
            {!!upgrade.report?.candidate && !!upgrade.report.addedPermissions.length &&
              <label className="plugin-share-warning plugin-share-accept">
                <input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} />
                {zh ? '我同意授予新增权限' : 'Allow additional permissions'} · {upgrade.report.addedPermissions.join(' · ')}
              </label>}
          </> : <ImportReview preview={review.preview} zh={zh} />}
        </> : <>
          <h4>{review.plugin.name} · {review.plugin.version}</h4>
          <code>{review.plugin.currentRevisionId}</code>
          <p>{zh ? '导出当前版本的源码、视图、权限声明和资源，不包含运行数据、日志、会话或授权记录。请检查代码中是否写入密钥或私人信息。'
            : 'Export code, views, permission declarations and assets. Storage, logs, chats and grants are excluded. Check the source for embedded secrets and private data.'}</p>
          <p>{zh ? '只会保存本地 .kbplugin.json 文件，不会自动上传。' : 'Saves a local .kbplugin.json file. No upload is performed.'}</p>
          <p>{zh ? '本机再次导出此插件时，接收方可选择升级先前导入的副本。请保留本机的分享密钥。'
            : 'Export this plugin on this device again to offer updates. Keep the local sharing key.'}</p>
        </>}
      </div>
      <footer>
        <button className="secondary-button" type="button" disabled={busy} onClick={close}>{zh ? '取消' : 'Cancel'}</button>
        <button type="button" className="primary-button" disabled={disabled || (merging && !canMerge)} onClick={() => void finish(true)}>
          {merging && upgrade?.target.manual ? (zh ? '关联并升级副本' : 'Link and update copy') :
            merging ? (zh ? '授权并升级副本' : 'Grant and update copy') :
            importing ? zh ? '授权并安装副本' : 'Grant and install copy' : zh ? '保存到本机' : 'Save to computer'}
        </button>
      </footer>
    </dialog>
  }
}
