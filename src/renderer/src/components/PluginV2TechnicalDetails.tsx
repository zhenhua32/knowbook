import { useState } from 'react'
import type { PluginV2Details, PluginV2RevisionSummary, PluginV2RollbackPreview } from '@shared/contracts'
import { PluginRevisionComparison } from './PluginRevisionComparison'
import { notify } from '../notify'
import { ConfirmationDialog } from './ConfirmationDialog'
import { PluginTrialButton } from './PluginTrialButton'
import { PluginRecipeSettingsForm } from './PluginRecipeSettingsForm'

type PluginV2TechnicalDetailsProps = {
  details: PluginV2Details | null
  error: string | null
  isZh: boolean
  loading: boolean
  allowRollback?: boolean
  onReload: () => void
}

function compactRevision(revisionId: string): string {
  return revisionId.length > 22 ? `${revisionId.slice(0, 19)}…` : revisionId
}

function describeChanges(revision: PluginV2RevisionSummary, zh: boolean): string {
  const changes = revision.changes
  if (!revision.previousRevisionId) return zh ? '初始版本' : 'Initial revision'
  if (!changes) return zh ? '基准版本未保留' : 'Base revision unavailable'
  const labels = []
  if (changes.renamed) labels.push(zh ? '更名' : 'Renamed')
  if (changes.description) labels.push(zh ? '说明更新' : 'Description updated')
  if (changes.modules) labels.push(zh ? '模块变更' : 'Modules changed')
  if (changes.stateSchema) labels.push(zh ? '数据结构变更' : 'Data format changed')
  if (changes.addedPermissions || changes.removedPermissions) {
    labels.push(`${zh ? '权限' : 'Permissions'} +${changes.addedPermissions} −${changes.removedPermissions}`)
  }
  return labels.join(' · ') || (zh ? '内容更新，权限未变' : 'Updated with no permission changes')
}

function revisionStatus(revision: PluginV2RevisionSummary, zh: boolean): string {
  if (revision.current) return zh ? '当前' : 'Current'
  if (revision.staticCheckStatus === 'failed') return zh ? '校验失败' : 'Validation failed'
  if (revision.activated) return zh ? '已运行' : 'Activated'
  return revision.staticCheckStatus === 'warning'
    ? (zh ? '草稿有警告' : 'Draft with warnings')
    : (zh ? '未启用草稿' : 'Unactivated draft')
}

function formatUpdatedAt(value: string, isZh: boolean): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(isZh ? 'zh-CN' : 'en', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

export function PluginV2TechnicalDetails({
  details,
  error,
  isZh,
  loading,
  allowRollback = false,
  onReload
}: PluginV2TechnicalDetailsProps) {
  const [preparing, setPreparing] = useState(false)
  const [review, setReview] = useState<PluginV2RollbackPreview | null>(null)
  const failed = (reason: unknown) => {
    notify(reason instanceof Error ? reason.message : (isZh ? '回滚失败，请刷新后重试。' : 'Rollback failed. Refresh and try again.'), 'error')
    onReload()
  }
  const prepare = async (targetRevisionId: string) => {
    if (!allowRollback || !details?.currentRevisionId || preparing || review) return
    setPreparing(true)
    try {
      setReview(await window.knowbook.preparePluginV2Rollback({
        pluginId: details.pluginId, fromRevisionId: details.currentRevisionId, targetRevisionId
      }))
    } catch (error) {
      failed(error)
    } finally {
      setPreparing(false)
    }
  }
  const resolve = async (decision: 'confirm' | 'cancel') => {
    if (!review) return
    const { requestId, pluginId, fromRevisionId, targetRevisionId } = review
    try {
      await window.knowbook.resolvePluginV2Rollback({ requestId, pluginId, fromRevisionId, targetRevisionId, decision })
      if (decision === 'confirm') {
        const target = `${review.targetName} ${review.targetVersion} · ${compactRevision(targetRevisionId)}`
        notify(isZh ? `已回滚并启用「${target}」。` : `Rolled back to ${target}.`)
        onReload()
      }
    } catch (error) {
      if (decision === 'confirm') failed(error)
    } finally {
      setReview(null)
    }
  }
  if (loading && !details) {
    return <p aria-live="polite" className="plugin-technical-loading">{isZh ? '正在读取权限、版本与运行日志…' : 'Loading permissions, revisions, and runtime logs…'}</p>
  }
  if (error) {
    return (
      <div className="plugin-technical-error" role="alert">
        <span>{error}</span>
        <button className="plugin-text-action" onClick={onReload} type="button">{isZh ? '重试' : 'Retry'}</button>
      </div>
    )
  }
  if (!details) return null

  return (
    <div className="plugin-technical-details">
      {details.recipeSettings && details.currentRevisionId && (
        <PluginRecipeSettingsForm key={details.pluginId} pluginId={details.pluginId}
          revisionId={details.currentRevisionId} settings={details.recipeSettings}
          disabled={loading || preparing || !!review || !allowRollback} isZh={isZh} onReload={onReload} />
      )}
      <details open>
        <summary>
          <span>{isZh ? '当前权限' : 'Current permissions'}</span>
          <strong>{details.permissions.length}</strong>
        </summary>
        {details.permissions.length > 0 ? (
          <div className="plugin-permission-list">
            {details.permissions.map((permission) => (
              <code key={`${permission.capability}@${permission.version}`}>{permission.capability}@{permission.version}</code>
            ))}
          </div>
        ) : <p>{isZh ? '此 revision 不请求宿主权限。' : 'This revision requests no host permissions.'}</p>}
      </details>
      <details open>
        <summary>
          <span>{isZh ? '版本历史' : 'Revision history'}</span>
          <strong>{details.revisions.length}</strong>
        </summary>
        <div className="plugin-revision-list">
          {details.revisions.map((revision) => (
            <div className={revision.current ? 'current' : ''} key={revision.id}>
              <i aria-hidden="true" />
              <div>
                <strong>{revision.name} {revision.version}</strong>
                <time dateTime={revision.createdAt}>{formatUpdatedAt(revision.createdAt, isZh)}</time>
                <code title={revision.id}>{compactRevision(revision.id)}</code>
                <small>{describeChanges(revision, isZh)}</small>
              </div>
              <span>
                {revisionStatus(revision, isZh)}
                {revision.staticCheckStatus !== 'failed' && (
                  <PluginTrialButton pluginId={details.pluginId} revisionId={revision.id} isZh={isZh} />
                )}
                {allowRollback && details.currentRevisionId && !revision.current && revision.activated &&
                  revision.staticCheckStatus !== 'failed' && (
                    <button
                      className="plugin-text-action"
                      type="button"
                      disabled={loading || preparing || !!review}
                      aria-label={`${isZh ? '回滚到' : 'Roll back to'} ${revision.version} · ${compactRevision(revision.id)}`}
                      onClick={() => void prepare(revision.id)}
                    >{isZh ? '回滚' : 'Roll back'}</button>
                  )}
              </span>
            </div>
          ))}
        </div>
        {details.canCompare && details.revisions.length > 1 && (
          <PluginRevisionComparison
            key={JSON.stringify([details.pluginId, details.currentRevisionId, details.revisions[0].id, details.revisions.length])}
            details={details} isZh={isZh} disabled={loading || preparing}
          />
        )}
      </details>
      <details>
        <summary>
          <span>{isZh ? '最近运行日志' : 'Recent runtime logs'}</span>
          <strong>{details.recentLogs.length}</strong>
        </summary>
        {details.recentLogs.length > 0 ? (
          <div className="plugin-runtime-log-list">
            {details.recentLogs.map((entry) => (
              <div className={`level-${entry.level}`} key={entry.id}>
                <span>{entry.level}</span>
                <div><strong>{entry.event}</strong><p>{entry.message}</p></div>
                <time dateTime={entry.createdAt}>{formatUpdatedAt(entry.createdAt, isZh)}</time>
              </div>
            ))}
          </div>
        ) : <p>{isZh ? '暂无运行日志。' : 'No runtime logs yet.'}</p>}
      </details>
      {review && (
        <ConfirmationDialog
          title={isZh ? '回滚插件版本' : 'Roll back plugin'}
          description={isZh ? '确认后将按下列权限立即运行目标版本，文档内容不会随之回退。'
            : 'The selected revision will run immediately with the permissions below. Document edits will be kept.'}
          note={review.stateSchemaChanged ? (isZh ? '这两个版本的数据结构不同，插件私有数据可能恢复为历史快照或需要迁移。'
            : 'Plugin data formats differ. Private data may be restored from a snapshot or migrated.') : undefined}
          tone="warning"
          confirmLabel={isZh ? '确认回滚' : 'Confirm rollback'}
          onCancel={() => void resolve('cancel')}
          onConfirm={() => resolve('confirm')}
          onComplete={() => setReview(null)}
        >
          <div className="plugin-rollback-review">
            <code>{review.pluginId}</code>
            <p>{isZh ? '当前版本' : 'Current'} · {review.fromName} {review.fromVersion}</p>
            <code>{review.fromRevisionId}</code>
            <p>{isZh ? '目标版本' : 'Target'} · <strong>{review.targetName} {review.targetVersion}</strong></p>
            <code>{review.targetRevisionId}</code>
            <p><strong>{isZh ? '新增权限' : 'New access'}</strong> · {review.added.join(', ') || (isZh ? '无' : 'None')}</p>
            <p>{isZh ? '移除权限' : 'Removed'} · {review.removed.join(', ') || (isZh ? '无' : 'None')}</p>
            <p>{isZh ? '保留权限' : 'Retained'} · {review.retained.join(', ') || (isZh ? '无' : 'None')}</p>
          </div>
        </ConfirmationDialog>
      )}
    </div>
  )
}
