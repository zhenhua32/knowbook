import { Suspense, useEffect, useState } from 'react'
import type { DataRecoveryTarget } from './DataRecoveryDialog'
import { lazyWithRetry as lazy } from '../utils/lazyWithRetry'
import { RecoveryState } from './RecoveryState'
import { ErrorBoundary } from './ErrorBoundary'
import type { AppFeatureDomainsState, WorkspaceOperationsState } from '../types/appComposition'
import type { DatabaseDomainState, DocumentsDomainState } from '../types/appDomains'
import type { AppShellState } from '../types/appShell'
import { PluginSlot } from './PluginSlot'
import type { DashboardPluginLinks } from './PluginDashboardOrigin'

const DocumentsPage = lazy(async () => {
  const module = await import('../pages/DocumentsPage')
  return { default: module.DocumentsPage }
})
const MarkdownImportReportDialog = lazy(() => import('./MarkdownImportReportDialog'))
const DataRecoveryHost = lazy(() => import('./DataRecoveryHost'))
const SearchPage = lazy(() => import('../pages/SearchPage'))

const DatabasePage = lazy(async () => {
  const module = await import('../pages/DatabasePage')
  return { default: module.DatabasePage }
})

const AISection = lazy(async () => {
  const module = await import('../sections/AISection')
  return { default: module.AISection }
})

const SettingsPage = lazy(() => import('../pages/SettingsPage'))
const DashboardStorageOverview = lazy(async () => {
  const module = await import('../sections/DashboardStorageOverview')
  return { default: module.DashboardStorageOverview }
})

const PluginsSection = lazy(async () => {
  const module = await import('../sections/PluginsSection')
  return { default: module.PluginsSection }
})

const WorkspaceDashboardSection = lazy(async () => {
  const module = await import('../sections/WorkspaceDashboardSection')
  return { default: module.WorkspaceDashboardSection }
})

type AppPageContentProps = {
  database: DatabaseDomainState
  documents: DocumentsDomainState
  features: AppFeatureDomainsState
  shell: AppShellState
  workspace: WorkspaceOperationsState
}

export function AppPageContent({
  database,
  documents,
  features,
  shell,
  workspace
}: AppPageContentProps) {
  const [searchMounted, setSearchMounted] = useState(false)
  const [pluginDetailsId, setPluginDetailsId] = useState<string>()
  useEffect(() => {
    if (shell.activePage !== 'plugins') setPluginDetailsId(undefined)
  }, [shell.activePage])
  useEffect(() => { if (shell.activePage === 'search') setSearchMounted(true) }, [shell.activePage])
  const [settingsMounted, setSettingsMounted] = useState(false)
  useEffect(() => { if (shell.activePage === 'settings') setSettingsMounted(true) }, [shell.activePage])
  const [recoveryTarget, onOpenRecovery] = useState<DataRecoveryTarget | null>(null)
  useEffect(() => {
    const open = () => onOpenRecovery({ kind: 'trash' })
    window.addEventListener('knowbook:open-trash', open)
    return () => window.removeEventListener('knowbook:open-trash', open)
  }, [])
  const pluginUiContributions = shell.homeData.pluginUiContributions ?? []
  const pluginDashboard: DashboardPluginLinks = {
    installations: shell.homeData.pluginV2Installations ?? [],
    isZh: shell.isZh,
    openDetails: pluginId => { setPluginDetailsId(pluginId); shell.setActivePage('plugins') }
  }
  const documentContext = documents.selectedDocumentId
    ? { documentId: documents.selectedDocumentId }
    : undefined
  const databaseContext = database.databaseEntityDatabaseId
    ? { databaseId: database.databaseEntityDatabaseId }
    : undefined
  if (!shell.workspaceReady) return <main className="content">
    {shell.workspaceError ? <RecoveryState title={shell.isZh ? '无法打开工作区' : 'Unable to open the workspace'}
      description={shell.isZh ? '工作区数据读取失败。请重试；若问题持续，可以查看诊断信息或以安全模式启动。' : 'Workspace data could not be loaded. Retry, check diagnostics, or restart in safe mode.'}
      error={shell.workspaceError} onRetry={shell.retryWorkspace} busy={shell.loading} allowRestart />
      : <p role="status">{shell.ui.common.loading}</p>}
  </main>
  return (
    <main className={`content page-${shell.activePage}${shell.activePage === 'documents' ? '' : ' management-page'}`}>
      {recoveryTarget && <Suspense fallback={null}><DataRecoveryHost target={recoveryTarget} documents={documents} shell={shell}
        onClose={() => onOpenRecovery(null)} reloadDatabase={database.reloadDatabaseDomain} /></Suspense>}
      {shell.workspaceError && <RecoveryState compact title={shell.isZh ? '工作区刷新失败' : 'Workspace refresh failed'}
        description={shell.isZh ? '仍显示上次成功读取的内容。可以重试刷新，当前编辑草稿会保留。' : 'Showing the last loaded data. Retry the refresh; editor drafts are preserved.'}
        error={shell.workspaceError} onRetry={shell.retryWorkspace} busy={shell.loading} />}
      {workspace.importReport && <div><button type="button" className="secondary-button" onClick={() => workspace.setImportReportOpen(true)}>
        {shell.isZh ? '查看最近导入报告' : 'View latest import report'}
      </button></div>}
      {workspace.importReport && workspace.isImportReportOpen && <Suspense fallback={null}>
        <MarkdownImportReportDialog report={workspace.importReport} isZh={shell.isZh}
          onClose={() => workspace.setImportReportOpen(false)} onLocate={(documentId, blockId) => {
            if (blockId) documents.openDocumentBlockInDocumentsPage(documentId, blockId)
            else documents.openDocumentInDocumentsPage(documentId)
          }} />
      </Suspense>}

      {(searchMounted || shell.activePage === 'search') && <div hidden={shell.activePage !== 'search'}>
        <ErrorBoundary page onNavigate={() => shell.setActivePage('documents')}
          navigateLabel={shell.isZh ? '返回文档' : 'Return to documents'}>
        <Suspense fallback={<p className="muted">{shell.ui.common.loading}</p>}>
          <SearchPage isActive={shell.activePage === 'search'} isZh={shell.isZh} documentTree={shell.homeData.documentTree}
            request={shell.searchRequest} onOpenDocument={documents.openDocumentInDocumentsPage}
            onOpenBlock={documents.openDocumentBlockInDocumentsPage}
            onOpenCanonical={async (occurrence, current) => {
              const { getCanonicalInlineRuntime } = await import('../features/synced-blocks/inlineRuntime')
              const continuation = current ?? (() => true)
              if (!continuation()) return false
              return getCanonicalInlineRuntime().openSearch(occurrence, continuation)
            }} />
        </Suspense>
        </ErrorBoundary>
      </div>}
      {(settingsMounted || shell.activePage === 'settings') && <div hidden={shell.activePage !== 'settings'} data-testid="settings-route"
        style={{ display: shell.activePage === 'settings' ? 'flex' : 'none', flexDirection: 'column', flexShrink: 0,
          gap: 'inherit', width: 'min(100%, 1520px)', marginInline: 'auto' }}>
        <ErrorBoundary page onNavigate={() => shell.setActivePage('documents')}
          navigateLabel={shell.isZh ? '返回文档' : 'Return to documents'}>
        <Suspense fallback={<p className="muted">{shell.ui.common.loading}</p>}>
          <SettingsPage settings={{ ...features.settingsParams, isSettingsPage: shell.activePage === 'settings' }}
            requestedCategory={shell.settingsCategoryRequest}
            onCategoryRequestHandled={shell.clearSettingsCategoryRequest}
            appearanceContent={<PluginSlot contributions={pluginUiContributions} slot="settings.sections" />}
            recoveryContent={
              <section className="settings-group">
                <h3>{shell.isZh ? '数据恢复' : 'Data recovery'}</h3>
                <p>{shell.isZh ? '找回删除的文档，或查看并恢复自动保留的备份版本。单篇文档历史可从文档右上角菜单打开。' : 'Recover deleted documents or restore retained backups. Document history is available from each document’s action menu.'}</p>
                <div className="settings-actions">
                  <button type="button" className="secondary-button" onClick={() => onOpenRecovery({ kind: 'trash' })}>{shell.isZh ? '打开回收站' : 'Open Trash'}</button>
                  <button type="button" className="secondary-button" onClick={() => onOpenRecovery({ kind: 'backups' })}>{shell.isZh ? '查看备份版本' : 'View backup versions'}</button>
                </div>
              </section>
            }
          />
        </Suspense>
        </ErrorBoundary>
      </div>}
      <Suspense fallback={<p className="muted">{shell.ui.common.loading}</p>}>
        {shell.activePage === 'dashboard' ? (
          <>
          <WorkspaceDashboardSection
            isAiEnabled={shell.homeData.aiConfig.enabled}
            hasAiApiKey={shell.homeData.aiConfig.hasApiKey}
            onBackupNow={workspace.handleBackup}
            onOpenDocument={documents.openDocumentInDocumentsPage}
            onRestoreBackup={workspace.handleRestoreBackup}
            pluginDashboardCards={features.plugins.pluginDashboardCards}
            dashboard={pluginDashboard}
            recentEvents={shell.homeData.recentEvents}
            summary={shell.homeData.summary}
            ui={shell.ui}
          >
            <DashboardStorageOverview ui={shell.ui} loading={shell.loading}
              summary={shell.homeData.summary} aiEndpoint={shell.homeData.aiConfig.baseUrl}
              recentDocuments={shell.homeData.recentDocuments} onOpenDocument={documents.openDocumentInDocumentsPage} />
          </WorkspaceDashboardSection>
          <PluginSlot contributions={pluginUiContributions} slot="workspace.dashboard"
            openDocument={documents.openDocumentInDocumentsPage} dashboard={pluginDashboard} />
          </>
        ) : null}

        {shell.activePage === 'database' ? (
          <>
          <PluginSlot context={databaseContext} contributions={pluginUiContributions} slot="database.view.tabs" />
          <DatabasePage
            catalogColumns={shell.catalogColumns}
            catalogDocuments={shell.catalogDocuments}
            catalogLoading={shell.catalogLoading}
            catalogReady={shell.catalogReady}
            catalogError={shell.catalogError}
            onRetryCatalog={shell.retryCatalog}
            database={database}
            documentCatalog={shell.catalogDocuments}
            onCatalogColumnsChange={shell.setCatalogColumns}
            onCatalogDocumentsChange={shell.setCatalogDocuments}
            onHomeDataChange={shell.setHomeData}
            onMessage={shell.notify}
            onOpenDocument={documents.openDocumentInDocumentsPage}
            selectedDocumentId={documents.selectedDocumentId}
            ui={shell.ui}
            workspaceBoard={{
              beginDrag: workspace.beginDrag,
              dragOverBoardColumnId: workspace.dragOverBoardColumnId,
              draggingDocumentId: workspace.draggingDocumentId,
              dropOnBoardTarget: workspace.dropOnBoardTarget,
              endDrag: workspace.endDrag,
              handleBoardColumnDragOver: workspace.handleBoardColumnDragOver
            }}
          />
          <PluginSlot context={databaseContext} contributions={pluginUiContributions} slot="database.record.actions" />
          </>
        ) : null}

        {shell.activePage === 'documents' ? (
          <>
          <DocumentsPage
            renderPluginActions={createEditor => <>
              <PluginSlot createEditor={createEditor} context={documentContext} contributions={pluginUiContributions} slot="documents.header.actions" />
              <PluginSlot createEditor={createEditor} context={documentContext} contributions={pluginUiContributions} slot="documents.editor.toolbar" />
            </>}
            onOpenHistory={() => { if (documents.selectedDocumentId) onOpenRecovery?.({ kind: 'history', documentId: documents.selectedDocumentId }) }}
            ai={features.ai}
            aiConfig={shell.homeData.aiConfig}
            pluginMenuContent={<PluginSlot context={documentContext} contributions={pluginUiContributions} slot="documents.header.menu" />}
            documentTree={shell.homeData.documentTree}
            documents={documents}
            isZh={shell.isZh}
            onClipWebPage={workspace.handleClipWebPage}
            onCreateDocument={workspace.handleCreateDocument}
            onDeleteSelectedDocument={workspace.deleteSelectedDocument}
            onMoveSelectedDocument={workspace.moveSelectedDocument}
            plugins={features.plugins}
            ui={shell.ui}
          />
          <PluginSlot context={documentContext} contributions={pluginUiContributions} slot="documents.block.context-menu" />
          <PluginSlot context={documentContext} contributions={pluginUiContributions} slot="documents.aux-panel" />
          </>
        ) : null}

        {shell.activePage === 'ai' ? (
          <AISection {...features.ai.sectionProps}
            extensionTools={<PluginSlot contributions={pluginUiContributions} slot="assistant.tools" />}
            extensionMessageCards={<PluginSlot contributions={pluginUiContributions} slot="assistant.message.cards" />} />
        ) : null}

        {shell.activePage === 'plugins' ? (
          <PluginsSection {...features.plugins.sectionProps} initialPluginId={pluginDetailsId} />
        ) : null}

      </Suspense>
    </main>
  )
}
