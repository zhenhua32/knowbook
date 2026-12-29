import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createSharedPluginPackage, readSharedPluginPackage } from '../src/main/plugin-platform/shared-plugin-package'
import { hasBuiltElectronApp, uiText, withElectronApp } from './helpers/electron'

test('shared v2 plugin requires review and exports an independent editable copy @electron', async ({}, info) => {
  test.skip(!hasBuiltElectronApp(), 'Build the Electron application first.')
  await withElectronApp(async ({ page, app, tempRoot }) => {
    await page.evaluate(() => window.knowbook.updateAiConfig({
      enabled: true, apiKey: 'inert-test-key', baseUrl: 'https://example.invalid/v1',
      model: 'customization-fixture', autoSummaryOnSave: false, relatedNotesEnabled: false
    }))
    await page.reload()
    const source = join(tempRoot, 'source.kbplugin.json')
    const exported = join(tempRoot, 'copy.kbplugin.json')
    const workerSource = `import { definePlugin } from '@knowbook/std/plugin';
      export default definePlugin({ activate() { return { contributions: [] }; } });`
    writeFileSync(source, createSharedPluginPackage({
      manifest: { id: 'demo.original', name: 'Demo <unsafe>', version: '1.0.0', schemaVersion: 2,
        apiVersion: '2', worker: 'worker.js', permissions: [{ capability: 'ui.notify', version: 1 }],
        standardModules: [{ id: '@knowbook/std/plugin', version: '1.0.0' }] },
      workerSource, views: { label: 'Sample view' }
    }))
    await app.evaluate(({ dialog }, files) => {
      Object.defineProperty(dialog, 'showOpenDialog', {
        configurable: true, value: async () => ({ canceled: false, filePaths: [files.source] })
      })
      Object.defineProperty(dialog, 'showSaveDialog', {
        configurable: true, value: async () => ({ canceled: false, filePath: files.exported })
      })
    }, { source, exported })
    await page.locator('[data-page-id="plugins"]').click()
    const open = page.getByRole('button', { name: uiText('Import plugin', '导入分享包') })
    const dialog = page.locator('dialog.plugin-share-dialog')
    const copies = () => page.evaluate(async () => (await window.knowbook.getHomeData())
      .pluginV2Installations?.filter(item => item.sharedCopy) ?? [])
    await open.click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('demo.original')
    await expect(dialog).toContainText('ui.notify@1')
    await dialog.locator('summary').click()
    await expect(dialog.locator('pre').first()).toContainText('definePlugin')
    await expect(dialog.locator('pre').last()).toContainText('Sample view')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(await copies()).toHaveLength(0)
    await open.click()
    await expect(dialog).toBeVisible()
    await dialog.screenshot({ path: info.outputPath('share-review.png'), animations: 'disabled', scale: 'css' })
    await dialog.getByRole('button', { name: uiText('Grant and install copy', '授权并安装副本') }).click()
    // The install record exists while QuickJS is still activating. Wait for the
    // confirmed success response before reading its committed run identity.
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: uiText('Customize this copy', '定制此副本') })).toBeVisible()
    await expect.poll(copies).toHaveLength(1)
    const [installed] = await copies()
    expect(installed.pluginId).toMatch(/^shared\./)
    expect(installed.activeRunId).toBeTruthy()
    const card = page.locator('.plugin-item').filter({ hasText: 'Demo <unsafe>' })
    await expect(card).toContainText(/Local import|本地导入/)
    await page.getByRole('button', { name: uiText('Customize this copy', '定制此副本') }).click()
    const draft = page.locator('.plugin-customizer textarea')
    await expect(draft).toHaveValue(new RegExp(installed.pluginId))
    expect(await draft.inputValue()).not.toContain('<unsafe>')
    await draft.fill('只修改这一份')
    await page.locator('.plugin-customizer').getByRole('button', { name: uiText('New session', '新对话') }).click()
    const selected = page.locator('.plugin-customizer .assistant-session-select')
    await expect(selected).not.toHaveValue('')
    const target = await page.evaluate(async id => (
      (await window.knowbook.listAssistantSessions()).find(session => session.id === id)?.pluginTarget
    ), await selected.inputValue())
    expect(target).toEqual({ pluginId: installed.pluginId, baseRevisionId: installed.currentRevisionId })
    await expect(draft).toHaveValue('只修改这一份')
    await page.locator('.plugin-customizer-close').click()
    await card.getByRole('button', { name: uiText('Export plugin', '导出分享包') }).click()
    await expect(dialog).toContainText(installed.currentRevisionId!)
    expect(existsSync(exported)).toBe(false)
    await dialog.getByRole('button', { name: uiText('Save to computer', '保存到本机') }).click()
    await expect(dialog).toHaveCount(0)
    const saved = readSharedPluginPackage(readFileSync(exported, 'utf8'))
    expect(saved.revision.revisionId).toBe(installed.currentRevisionId)
    expect(saved.revision.workerSource).toBe(readSharedPluginPackage(readFileSync(source, 'utf8')).revision.workerSource)
  })
})
