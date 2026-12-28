import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { ui, type PluginV2Manifest } from '../../src/shared/plugin-dev-sdk'
import { normalizePluginV2Manifest } from '../../src/main/plugin-platform/revision-package'
import { normalizeSystemPluginV3Manifest } from '../../src/main/system-plugin-artifact'

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

function dashboard(id: string) {
  const manifest: PluginV2Manifest = {
    schemaVersion: 2, id, version: '1.0.0', name: '专注提醒', apiVersion: '2', worker: 'worker.js',
    description: '在总览显示一个小提醒，点击后发送应用内通知。',
    permissions: [{ capability: 'ui.notify', version: 1, reason: '用户点击按钮后发送提醒。' }],
    standardModules: [{ id: '@knowbook/std/plugin', version: '1.0.0' }]
  }
  const views = ui.layout(ui.slot('workspace.dashboard', 'focus-reminder', ui.stack(
    ui.row(ui.badge('专注提醒'), ui.text('今天最重要的一件事是什么？')),
    ui.text('给自己十分钟，记下第一步。', 'muted'),
    ui.button('开始专注', 'focus.start')
  )))
  return {
    'plugin.json': json(normalizePluginV2Manifest(manifest)),
    'views.json': json(views),
    'worker.js': `import { definePlugin, callCapability } from '@knowbook/std/plugin'

export default definePlugin({
  /** @param {import('@shared/plugin-dev-sdk').DeclarativePluginContext} context */
  activate(context) {
    return context.views
  },
  handlers: {
    async 'focus.start'() {
      await callCapability({
        capability: 'ui.notify', version: 1,
        input: { level: 'info', title: '专注提醒', message: '先做一件事，完成后记下收获。' }
      })
      return null
    }
  }
})
`
  }
}

function editor(id: string) {
  const manifest = normalizeSystemPluginV3Manifest({
    schemaVersion: 3, id, version: '1.0.0', name: '标记重点', publisher: 'Local',
    description: '在编辑器工具栏将当前选区标记为重点。', entries: { renderer: 'renderer.cjs' },
    trust: 'full', fullAccess: true, riskDeclarations: ['renderer', 'documents']
  })
  return {
    'plugin.json': json(manifest),
    'package.json': json({ name: id.toLowerCase(), version: manifest.version, private: true, type: 'commonjs' }),
    'renderer.cjs': `'use strict'

/** @type {import('@shared/system-plugin-sdk').FullTrustRendererPluginInitializer} */
module.exports = api => {
  api.registerSlotContribution({
    slot: 'documents.editor.toolbar', id: 'mark-focus',
    component({ editor }) {
      return api.React.createElement('button', {
        type: 'button', className: 'secondary-button',
        onMouseDown: (/** @type {import('react').MouseEvent} */ event) => event.preventDefault(),
        onClick() {
          const selection = editor?.getSelection()
          if (!selection) {
            api.showNotification({ title: '请先在正文段落中放置光标或选择文字。', level: 'info' })
            return
          }
          const value = selection.text ? '**' + selection.text + '**' : '重点'
          if (!editor?.replaceSelection(selection, value)) {
            api.showNotification({ title: '选区已变化，请重新选择后重试。', level: 'warning' })
          }
        }
      }, '标记重点')
    }
  })
}
`
  }
}

/** Refuse even an empty existing directory. No install, no overwrites. */
export async function scaffoldPlugin(kind: string, directory: string, id = basename(directory)): Promise<void> {
  if (kind !== 'v2' && kind !== 'v3') throw new Error('模板需选择 v2 或 v3。')
  const destination = resolve(directory)
  const files = kind === 'v2' ? dashboard(id) : editor(id)
  await mkdir(dirname(destination), { recursive: true })
  try {
    await mkdir(destination)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('目标目录已存在，请换用新目录。')
    throw error
  }
  for (const [file, content] of Object.entries(files)) {
    await writeFile(resolve(destination, file), content, { encoding: 'utf8', flag: 'wx' })
  }
}
