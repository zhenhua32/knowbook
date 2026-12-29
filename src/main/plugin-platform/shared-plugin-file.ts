import { open, writeFile } from 'node:fs/promises'
import { MAX_SHARED_PLUGIN_BYTES } from '../../shared/plugin-sharing'

/** Only paths selected through the main process file picker enter these functions. */
export async function readPluginShare(path: string) {
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || !stat.size || stat.size > MAX_SHARED_PLUGIN_BYTES) {
      throw new Error('请选择不超过 40 MiB 的非空插件分享包。')
    }
    // Bound the actual read as well as the stat. Reject a truncated or growing file.
    const data = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== stat.size) throw new Error('分享包在读取过程中变化，请重试。')
    return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, offset))
  } finally { await file.close() }
}

export async function writePluginShare(path: string, content: string) {
  if (!path.toLowerCase().endsWith('.kbplugin.json')) throw new Error('文件名请保留 .kbplugin.json 后缀。')
  await writeFile(path, content, { encoding: 'utf8', mode: 0o600 })
}
