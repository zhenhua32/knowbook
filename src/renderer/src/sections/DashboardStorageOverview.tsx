import type { RecentDocument, WorkspaceSummary } from '@shared/contracts'
import type { UiText } from '../i18n'
import { WorkspaceIcon } from '../components/WorkspaceIcon'
import './management-sections.css'

type Props = {
  ui: UiText
  loading: boolean
  summary: WorkspaceSummary
  aiEndpoint: string
  recentDocuments: RecentDocument[]
  onOpenDocument: (documentId: string) => void
}

/** Dashboard storage and recents need no settings state or settings IPC. */
export function DashboardStorageOverview({ ui, loading, summary, aiEndpoint, recentDocuments, onOpenDocument }: Props) {
  return <section className="detail-grid dashboard-overview">
    <article className="panel dashboard-recent">
      <div className="panel-head">
        <div>
          <p className="panel-label">{ui.recentDocumentsLabel}</p>
          <h3>{ui.recentDocumentsTitle}</h3>
        </div>
        <WorkspaceIcon name="clock" size={19} />
      </div>
      <div className="document-list">
        {!recentDocuments.length && !loading && <p className="mini-hint">
          {ui.locale === 'zh-CN' ? '创建或导入文档后，可以在这里继续编辑。' : 'Create or import a document to return to it here.'}
        </p>}
        {recentDocuments.map(document => <button className="document-row document-button" key={document.id}
          title={document.path} onClick={() => onOpenDocument(document.id)} type="button">
          <WorkspaceIcon name="document" size={18} />
          <div className="dashboard-recent-title">
            <strong>{document.title}</strong>
            {document.path !== document.title && <p>{document.path}</p>}
          </div>
          <div className="document-meta">
            <span>{document.blockCount} {ui.docStatBlocks}</span>
            <span>{new Date(document.updatedAt).toLocaleDateString(ui.locale)}</span>
          </div>
          <WorkspaceIcon name="arrow" />
        </button>)}
      </div>
    </article>
    <article className="panel dashboard-storage">
      <div className="panel-head">
        <div>
          <p className="panel-label">{ui.storageLabel}</p>
          <h3>{ui.storageTitle}</h3>
        </div>
        {loading ? <span className="pill">{ui.common.loading}</span> : <span className="pill">{ui.common.ready}</span>}
      </div>
      <dl className="meta-grid">
        <div><dt>{ui.databasePath}</dt><dd>{summary.databasePath || ui.initializing}</dd></div>
        <div><dt>{ui.backupRoot}</dt><dd>{summary.backupRoot || ui.initializing}</dd></div>
        <div><dt>{ui.lastBackup}</dt><dd>{summary.lastBackupAt ? new Date(summary.lastBackupAt).toLocaleString(ui.locale) : ui.notYetExported}</dd></div>
        <div><dt>{ui.aiEndpoint}</dt><dd>{aiEndpoint}</dd></div>
      </dl>
    </article>
  </section>
}
