import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { listenOnFetchSafePort } from '../tests/helpers/http-server'
import { hasBuiltElectronApp, uiText, withElectronApp } from './helpers/electron'

test('switching AI providers keeps extension history on its original provider @electron', async () => {
  test.skip(!hasBuiltElectronApp(), 'Build the Electron app first.')
  const requests: Array<{ auth?: string; path?: string; body: string }> = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ auth: req.headers.authorization, path: req.url, body })
    res.end(JSON.stringify({ choices: [{ message: { content: 'Reply ' + requests.length } }] }))
  })
  const port = await listenOnFetchSafePort(server)
  try {
    await withElectronApp(async ({ page }) => {
      const url = (id: string) => 'http://127.0.0.1:' + port + '/' + id
      const save = page.getByRole('button', { name: uiText('Save AI settings', '保存 AI 设置') })
      const switchTo = async (id: string, checkOldKey = false) => {
        await page.getByTitle(uiText('Settings', '配置中心')).first().click()
        await page.getByRole('tab', { name: 'AI', exact: true }).click()
        await page.getByLabel(uiText('Enable AI features', '启用 AI 功能')).check()
        await page.getByLabel(uiText('Base URL', '基础地址')).fill(url(id))
        if (checkOldKey) {
          await save.click()
          await expect(page.locator('.settings-ai-save-error')).toContainText('API')
          expect(await page.evaluate(async () => (await window.knowbook.getHomeData()).aiConfig.baseUrl)).toBe(url('A'))
        }
        await page.locator('#ai-api-key').fill('test-key-' + id)
        await expect(page.getByLabel(uiText('Base URL', '基础地址'))).toHaveValue(url(id))
        await expect(page.locator('#ai-api-key')).toHaveValue('test-key-' + id)
        await expect(save).toBeEnabled()
        await save.click()
        await expect(page.locator('.settings-ai-save-error')).toHaveCount(0)
        await expect(save).toHaveAttribute('aria-disabled', 'true')
        await expect.poll(() => page.evaluate(async () => (await window.knowbook.getHomeData()).aiConfig.baseUrl)).toBe(url(id))
        await page.getByTitle(uiText('AI Assistant', 'AI 助手')).first().click()
        await page.getByRole('tab', { name: uiText('App extension assistant', '应用扩展助手') }).click()
        await expect(page.locator('.assistant-session-select')).toBeEnabled()
      }
      const input = page.locator('.assistant-composer textarea')
      const transcript = page.locator('.assistant-transcript')
      const send = async (message: string, n: number) => {
        await input.fill(message)
        await input.press('Control+Enter')
        await expect(transcript).toContainText('Reply ' + n)
      }
      await switchTo('A')
      await send('Private message A', 1)
      const old = await page.locator('.assistant-session-select').inputValue()
      await switchTo('B', true)
      await expect(transcript).toContainText('Private message A')
      await expect(input).toBeDisabled()
      await expect(page.locator('.assistant-composer-hint')).toContainText(/provider changed|服务商已切换/)
      await page.getByRole('button', { name: uiText('New session', '新对话') }).click()
      await send('Private message B', 2)
      expect(requests[1].body).not.toContain('Private message A')
      await switchTo('A')
      await page.locator('.assistant-session-select').selectOption(old)
      await send('Continue A', 3)
      expect(requests[2].body).toContain('Private message A')
      expect(requests[2].body).not.toContain('Private message B')
      expect(requests.map(r => [r.path, r.auth])).toEqual(['A', 'B', 'A'].map(id =>
        ['/' + id + '/chat/completions', 'Bearer test-key-' + id]))
    }, { PLAYWRIGHT_ELECTRON_LOCALE: 'zh-CN' })
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
