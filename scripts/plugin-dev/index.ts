import { resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { createSharedPluginPackage } from '../../src/main/plugin-platform/shared-plugin-package'
import { inspectProject, readV2Project } from './project'
import { scaffoldPlugin } from './scaffold'
import { watchProject, writePreview } from './preview'

const help = `KnowBook 插件开发
  npm run plugin:dev -- init v2 <新目录> [插件ID]
  npm run plugin:dev -- init v3 <新目录> [插件ID]
  npm run plugin:dev -- check <插件目录>
  npm run plugin:dev -- pack <v2插件目录> <输出文件.kbplugin.json>
  npm run plugin:dev -- preview <插件目录>
  npm run plugin:dev -- watch <插件目录>
`

async function main([command, target, location, id, ...rest]: string[]) {
  if (!command || command === '--help' || command === '-h') { console.log(help); return }
  if (!target || rest.length) throw new Error(help)
  if (command === 'init' && location) {
    await scaffoldPlugin(target, location, id)
    console.log('已创建', resolve(location))
    console.log('检查项目　npm run plugin:dev -- check', JSON.stringify(location))
    return
  }
  if (command === 'pack' && location && !id) {
    if (!location.endsWith('.kbplugin.json')) throw new Error('分享包的文件名应以 .kbplugin.json 结尾。')
    const report = await inspectProject(target)
    if (report.schemaVersion !== 2) throw new Error('仅支持分享 v2 插件。')
    const revision = await readV2Project(target)
    if (report.hash !== revision.contentHash) throw new Error('检查后插件项目发生变化，请重新打包。')
    const contents = createSharedPluginPackage(revision)
    await writeFile(resolve(location), contents, { flag: 'wx' })
    console.log('已生成 v2 分享包', resolve(location), revision.revisionId)
    return
  }
  if (location || id || !['check', 'preview', 'watch'].includes(command)) throw new Error(help)
  const directory = resolve(target)
  if (command === 'watch') {
    const session = await watchProject(directory)
    console.log('本机开发预览', session.url)
    console.log('按 Ctrl+C 结束监听。')
    process.once('SIGINT', session.close)
    process.once('SIGTERM', session.close)
    return
  }
  const report = await inspectProject(directory)
  const { views, ...metadata } = report
  console.log(JSON.stringify({ ...metadata, renderedViews: views.length }, null, 2))
  if (command === 'preview') console.log('静态预览', await writePreview(report))
}

main(process.argv.slice(2)).catch(error => {
  console.error(error instanceof Error ? error.message : '检查失败。')
  process.exitCode = 1
})
