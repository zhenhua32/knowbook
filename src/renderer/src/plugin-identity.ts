import type { PluginV2InstallationSummary } from '@shared/contracts'

export function sourceLabel({ source, sharedCopy }: PluginV2InstallationSummary, isZh: boolean): string {
  if (sharedCopy) return isZh ? '本地导入副本' : 'Local import copy'
  const labels: Record<PluginV2InstallationSummary['source'], [string, string]> = {
    builtin: ['内置', 'Built in'],
    dynamic: ['AI 创建', 'AI created'],
    marketplace: ['插件市场', 'Marketplace'],
    system: ['系统级', 'System'],
    legacy: ['已迁移', 'Migrated']
  }
  return isZh ? labels[source][0] : labels[source][1]
}

/** Use the same stable identifier in both surfaces, extending colliding UUID suffixes. */
export function shortPluginId(id: string, installations: readonly PluginV2InstallationSummary[]): string {
  let length = 8
  while (length < id.length && installations.some(other =>
    other.pluginId !== id && other.pluginId.endsWith(id.slice(-length)))) length++
  return id.slice(-length)
}
