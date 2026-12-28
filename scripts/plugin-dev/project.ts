import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { PluginActiveOwner, PluginJsonValue, PluginRevisionPackage } from '../../src/shared/plugin-platform'
import { PLUGIN_UI_SLOT_CATALOG, isPluginUiSlot, validatePluginUiContribution, type PluginUiContribution } from '../../src/shared/plugin-ui'
import { PluginContributionRegistry } from '../../src/main/plugin-platform/contribution-registry'
import { normalizeContributionOrder, normalizeRegistryId } from '../../src/main/plugin-platform/registry-validation'
import { materializePluginUiContribution } from '../../src/main/plugin-platform/ui-materializer'
import { buildPluginRevisionPackage, PLUGIN_REVISION_PACKAGE_LIMITS as limits } from '../../src/main/plugin-platform/revision-package'
import { QuickJsPluginRevisionValidator } from '../../src/main/plugin-platform/quickjs-validator'
import { inspectSystemPluginArtifact } from '../../src/main/system-plugin-artifact'

export interface PluginReport {
  id: string
  name: string
  version: string
  schemaVersion: 2 | 3
  hash: string
  sizeBytes: number
  permissions: string[]
  details: string[]
  views: PluginUiContribution[]
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export async function requireDirectory(path: string) {
  const info = await lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`请使用实际目录，不能使用链接。 ${path}`)
}

async function fileBytes(path: string, limit: number): Promise<Buffer> {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1) throw new Error(`仅接受无链接的普通文件。 ${path}`)
  if (stat.size > limit) throw new Error(`${path} 超过 ${limit} 字节。`)
  return readFile(path)
}

async function jsonFile(path: string, limit: number): Promise<unknown> {
  const source = (await fileBytes(path, limit)).toString('utf8')
  try { return JSON.parse(source) }
  catch (error) { throw new Error(`${path} · ${message(error)}`) }
}

async function loadAssets(root: string) {
  const assets: Record<string, Uint8Array> = Object.create(null)
  let total = 0
  let count = 0
  async function visit(path: string, prefix: string, depth: number) {
    if (depth > limits.assetPathDepth) throw new Error('assets 目录层级过深。')
    await requireDirectory(path)
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const key = prefix + entry.name
      const file = join(path, entry.name)
      if (entry.isDirectory()) await visit(file, key + '/', depth + 1)
      else {
        if (++count > limits.assetCount) throw new Error('assets 文件数量超限。')
        const bytes = await fileBytes(file, Math.min(limits.assetBytes, limits.assetTotalBytes - total))
        total += bytes.length
        assets[key] = bytes
      }
    }
  }
  await visit(root, '', 1)
  return assets
}

// Parse only. Never import a user project, follow its tsconfig, or evaluate code to discover its UI.
async function checkSyntax(source: string, fileName: string) {
  const ts = await import('typescript')
  const result = ts.transpileModule(source, {
    fileName, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, allowJs: true }
  })
  const failure = result.diagnostics?.find(d => d.category === ts.DiagnosticCategory.Error)
  if (failure) {
    const point = failure.file?.getLineAndCharacterOfPosition(failure.start ?? 0)
    const location = point ? `:${point.line + 1}:${point.character + 1}` : ''
    throw new Error(`${fileName}${location} · ${ts.flattenDiagnosticMessageText(failure.messageText, ' ')}`)
  }
}

export async function readV2Project(directory: string): Promise<PluginRevisionPackage> {
  await requireDirectory(directory)
  const files = await readdir(directory)
  const revision = buildPluginRevisionPackage({
    manifest: await jsonFile(join(directory, 'plugin.json'), limits.manifestBytes),
    workerSource: (await fileBytes(join(directory, 'worker.js'), limits.workerBytes)).toString('utf8'),
    views: files.includes('views.json') ? await jsonFile(join(directory, 'views.json'), limits.viewsBytes) : undefined,
    assets: files.includes('assets') ? await loadAssets(join(directory, 'assets')) : undefined
  }).package
  const verdict = await new QuickJsPluginRevisionValidator().validate(revision)
  if (verdict.status === 'failed') {
    await checkSyntax(revision.workerSource, 'worker.js')
    throw new Error('worker.js · ' + JSON.stringify(verdict.diagnostics))
  }
  return revision
}

function record(value: PluginJsonValue | undefined) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要对象。')
  return value
}

function dashboardViews(revision: PluginRevisionPackage, details: string[]) {
  const owner: PluginActiveOwner = {
    epoch: 1, pluginId: revision.manifest.id, revisionId: revision.revisionId, runId: 'preview',
    scope: { kind: 'workspace', workspaceId: 'preview' }, grantSetId: 'preview'
  }
  const contributions = revision.views && typeof revision.views === 'object' && !Array.isArray(revision.views)
    ? revision.views.contributions : undefined
  if (contributions === undefined) {
    details.push('没有声明 views.json 的 contributions。动态生成的界面仅在宿主激活后可见。')
    return []
  }
  if (!Array.isArray(contributions)) throw new Error('views.json · contributions 应为数组。')
  const views: PluginUiContribution[] = []
  const counts = new Map<string, number>()
  const entries = contributions.map((entry, i) => {
    try {
      const raw = record(entry)
      const spec = record(raw.descriptor)
      if (typeof spec.id !== 'string' || typeof spec.slot !== 'string') throw new Error('缺少 descriptor.id 或 slot。')
      const id = normalizeRegistryId(spec.id, 'id')
      const slot = normalizeRegistryId(spec.slot, 'slot')
      const order = normalizeContributionOrder(spec.order as number | undefined)
      if (!isPluginUiSlot(slot)) throw new Error(`未知 UI 插槽 ${slot}。`)
      const count = (counts.get(slot) ?? 0) + 1
      if (count > PLUGIN_UI_SLOT_CATALOG[slot].maxContributions) throw new Error(`${slot} 的组件数超限。`)
      counts.set(slot, count)
      const { actions, nodeCount } = validatePluginUiContribution(slot, raw.value)
      if (nodeCount > PLUGIN_UI_SLOT_CATALOG[slot].renderBudget) throw new Error(`${slot} 的视图节点数超限。`)
      const { value } = materializePluginUiContribution(
        { load: () => revision }, { owner, id, slot, order, value: raw.value }
      )
      details.push(`${slot} / ${id} · ${nodeCount} 个节点` +
        (actions.length ? ' · ' + actions.map(a => a.handler).join('、') : ''))
      if (value.kind === 'view') views.push({ owner, slot, id, order, value })
      else details.push('出于隔离要求，不在开发预览中加载 iframe。')
      return { descriptor: { slot, id, order }, value }
    } catch (error) { throw new Error(`views.json · contributions[${i}] · ${message(error)}`) }
  })
  new PluginContributionRegistry().validateNamespace(entries)
  return views.sort((a, b) => a.order - b.order)
}

export async function inspectProject(directory: string): Promise<PluginReport> {
  await requireDirectory(directory)
  const manifest = await jsonFile(join(directory, 'plugin.json'), limits.manifestBytes) as { schemaVersion?: number }
  if (manifest?.schemaVersion === 2) {
    const revision = await readV2Project(directory)
    const { id, version, name, permissions } = revision.manifest
    const details = ['QuickJS 编译通过。仅渲染声明式视图，未执行插件代码。']
    const views = dashboardViews(revision, details)
    return { schemaVersion: 2, id, name, version, hash: revision.contentHash, sizeBytes: revision.sizeBytes, views,
      permissions: permissions.map(p => p.capability + '@' + p.version + (p.reason ? ' · ' + p.reason : '')), details }
  }
  if (manifest?.schemaVersion !== 3) throw new Error('plugin.json · schemaVersion 必须为 2 或 3。')
  const artifact = await inspectSystemPluginArtifact(directory)
  const { id, version, name, riskDeclarations, entries } = artifact.manifest
  const details = ['Full Trust 插件拥有完整本机权限。未执行入口、依赖脚本或安装，实际界面需用户确认安装后查看。']
  for (const [kind, file] of Object.entries(entries)) {
    const source = await fileBytes(join(directory, file), 16 * 1024 * 1024)
    await checkSyntax(source.toString('utf8'), file)
    details.push(`${kind} · ${file} · JavaScript 语法检查通过`)
  }
  return { schemaVersion: 3, id, name, version, hash: artifact.artifactSha256, sizeBytes: artifact.sizeBytes,
    views: [], permissions: riskDeclarations, details }
}
