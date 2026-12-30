import type { PluginRevisionPackage, PluginRevisionPackageInput } from '@shared/plugin-platform'
import { MAX_SHARED_PLUGIN_BYTES, SHARED_PLUGIN_FORMAT } from '@shared/plugin-sharing'
import { buildPluginRevisionPackage, PLUGIN_REVISION_PACKAGE_LIMITS as limits } from './revision-package'
import { scanMarketplaceRevision } from './marketplace-package'
import { verifyShareProof, type ShareProof } from './share-identity'

/**
 * The optional source proof establishes continuity only. No publisher identity,
 * workspace data, grant set or runtime ID is included.
 */
export function createSharedPluginPackage(input: PluginRevisionPackageInput, proof?: ShareProof): string {
  const { manifest, revisionId, workerSource, views, assets } = buildPluginRevisionPackage(input).package
  const content = JSON.stringify({
    format: SHARED_PLUGIN_FORMAT,
    ...(proof && { proof }),
    revisionId,
    manifest,
    workerSource,
    views,
    assets: Object.fromEntries(Object.entries(assets).map(([name, bytes]) => [
      name, Buffer.from(bytes).toString('base64')
    ]))
  }) + '\n'
  // Don't export a package that our own import policy would reject.
  readSharedPluginPackage(content)
  return content
}

const fields = ['format', 'revisionId', 'manifest', 'workerSource', 'views', 'assets']

export function readSharedPluginPackage(content: string): { revision: PluginRevisionPackage; warnings: string[]; sourceKey?: string } {
  if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > MAX_SHARED_PLUGIN_BYTES) {
    throw new Error('分享包必须是大小不超过 40 MiB 的 JSON 文件。')
  }
  let raw: unknown
  try {
    raw = JSON.parse(content.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('分享包 JSON 无法解析。')
  }
  if (!isObject(raw) || raw.format !== SHARED_PLUGIN_FORMAT ||
    Object.keys(raw).length !== fields.length + Number(Object.hasOwn(raw, 'proof')) ||
    !fields.every(field => Object.hasOwn(raw, field)) ||
    typeof raw.workerSource !== 'string' || !isObject(raw.assets)) {
    throw new Error('请使用 v2 插件分享包，不支持其他格式或额外字段。')
  }
  const entries = Object.entries(raw.assets)
  if (entries.length > limits.assetCount) throw new Error('分享包中的资源数量过多。')
  const assets: Record<string, Uint8Array> = Object.create(null)
  let total = 0
  for (const [path, encoded] of entries) {
    // Revision validation also enforces relative paths, directory depth, and size limits.
    if (path.includes('\\') || path.includes(':') || path.split('/').some(part =>
      /[. ]$/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) {
      throw new Error('分享包的资源路径无效。')
    }
    if (typeof encoded !== 'string' || encoded.length > Math.ceil(limits.assetBytes / 3) * 4) {
      throw new Error('分享包资源无效或过大。')
    }
    const bytes = Buffer.from(encoded, 'base64')
    total += bytes.byteLength
    if (total > limits.assetTotalBytes || bytes.toString('base64') !== encoded) {
      throw new Error('分享包资源过大或 Base64 编码无效。')
    }
    assets[path] = bytes
  }

  const revision = buildPluginRevisionPackage({
    manifest: raw.manifest, workerSource: raw.workerSource, views: raw.views, assets
  }).package
  if (revision.revisionId !== raw.revisionId) throw new Error('分享包内容与版本哈希不一致，请重新导出。')

  const sourceKey = Object.hasOwn(raw, 'proof') ? verifyShareProof(raw.proof, revision.revisionId) : undefined
  return { revision, warnings: checkSharedRevision(revision), ...(sourceKey && { sourceKey }) }
}

/** Apply the same static checks to a received file and a locally merged revision. */
export function checkSharedRevision(revision: PluginRevisionPackage): string[] {
  const diagnostics = scanMarketplaceRevision(revision, {
    lockFormat: 'knowbook-dependency-lock-v1', packageManager: 'bundled', dependencies: []
  })
  const error = diagnostics.find(item => item.severity === 'error')
  if (error) throw new Error(`分享包未通过静态检查 (${error.code})。`)
  return diagnostics.map(item => item.message)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
