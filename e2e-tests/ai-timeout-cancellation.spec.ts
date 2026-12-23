import { createServer, type ServerResponse } from 'node:http'
import { expect, test, type Page } from '@playwright/test'
import { listenOnFetchSafePort } from '../tests/helpers/http-server'
import { ensureDocumentMetadataEditor, hasBuiltElectronApp, uiText, withElectronApp } from './helpers/electron'

type Provider = {
  baseUrl: string
  answerNext?: string
  pending: () => Promise<ServerResponse>
}

async function withSlowAi(run: (page: Page, provider: Provider) => Promise<void>) {
  const held: ServerResponse[] = []
  const server = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end()
      return
    }
    request.resume().once('end', () => {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      if (provider.answerNext) {
        response.end(JSON.stringify({ choices: [{ message: { content: provider.answerNext } }] }))
        provider.answerNext = undefined
      } else {
        // Keep the body open after headers. Only a real transport abort should close this response.
        response.write(' ')
        held.push(response)
      }
    })
  })
  const port = await listenOnFetchSafePort(server)
  const provider: Provider = {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    pending: async () => {
      await expect.poll(() => held.length).toBeGreaterThan(0)
      return held.shift()!
    }
  }
  try {
    await withElectronApp(({ page }) => run(page, provider))
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

async function expectAborted(response: ServerResponse) {
  await expect.poll(() => response.destroyed).toBe(true)
  expect(response.writableEnded).toBe(false)
}

const button = (page: Page, en: string, zh: string) => page.getByRole('button', { name: uiText(en, zh) })
const openAi = (page: Page) => page.getByTitle(uiText('AI Assistant', 'AI 助手')).first().click()

async function saveTimeout(page: Page, seconds: number, setup?: Provider) {
  await page.getByTitle(uiText('Settings', '配置中心')).first().click()
  await page.getByRole('tab', { name: 'AI', exact: true }).click()
  const timeout = page.locator('#ai-timeout-seconds')
  if (setup) {
    await expect(timeout).toHaveValue('300')
    await page.getByLabel(uiText('Enable AI features', '启用 AI 功能')).check()
    await page.getByLabel(uiText('Auto-generate summary when summary is empty', '摘要为空时自动生成摘要')).check()
    await page.getByLabel(uiText('Base URL', '基础地址')).fill(setup.baseUrl)
    await page.getByLabel(uiText('Model', '模型')).fill('slow-model')
    await page.locator('#ai-api-key').fill('local-test-key')
  }
  await timeout.fill(String(seconds))
  const save = button(page, 'Save AI settings', '保存 AI 设置')
  await save.click()
  await expect.poll(() => page.evaluate(async () => (await window.knowbook.getHomeData()).aiConfig.timeoutSeconds)).toBe(seconds)
  await expect(save).toHaveAttribute('aria-busy', 'false')
}

test.describe.configure({ timeout: 120_000 })
test.skip(!hasBuiltElectronApp(), 'Run npm run build before Electron tests.')

test('disabling AI and clearing credentials interrupt active assistant and document requests @electron', async () => {
  await withSlowAi(async (page, provider) => {
    await saveTimeout(page, 60, provider)
    const sessionId = await page.evaluate(async () => (await window.knowbook.createAssistantSession()).id)
    const turn = page.evaluate(id => window.knowbook.sendAssistantMessage({ sessionId: id, text: 'List notes' }), sessionId)
    const assistant = await provider.pending()
    const config = await page.evaluate(async () => (await window.knowbook.getHomeData()).aiConfig)
    await page.evaluate(input => window.knowbook.updateAiConfig({ ...input, enabled: false }), config)
    await expectAborted(assistant)
    expect((await turn).status).toBe('cancelled')

    await page.evaluate(input => window.knowbook.updateAiConfig(input), config)
    const question = page.evaluate(async () => {
      const { id } = await window.knowbook.createDocument(null)
      return window.knowbook.askAiAboutDocument({ documentId: id, prompt: 'What is this?' }).then(() => 'answered', () => 'stopped')
    })
    const document = await provider.pending()
    await page.evaluate(input => window.knowbook.updateAiConfig({ ...input, clearApiKey: true }), config)
    await expectAborted(document)
    expect(await question).toBe('stopped')
  })
})

test('document AI uses the saved timeout and cancellation keeps the next draft and closes the HTTP request @electron', async () => {
  await withSlowAi(async (page, provider) => {
    await saveTimeout(page, 1, provider)
    await openAi(page)
    const prompt = page.locator('.ai-document-prompt')
    await prompt.fill('Summarize this note')
    await prompt.press('Control+Enter')
    const timedOut = await provider.pending()
    await expect(page.locator('.ai-request-error')).toContainText(/timed out after 1000 ms|超时/)
    await expectAborted(timedOut)
    provider.answerNext = 'Retry succeeded'
    await button(page, 'Retry last question', '重试上次问题').click()
    await expect(page.locator('.ai-answer-content')).toContainText('Retry succeeded')

    await saveTimeout(page, 60)
    await openAi(page)
    await prompt.fill('Cancel this question')
    await prompt.press('Control+Enter')
    const pending = await provider.pending()
    await prompt.fill('Preserve this question')
    await button(page, 'Cancel request', '取消请求').click()
    await expectAborted(pending)
    await expect(prompt).toHaveValue('Preserve this question')
    await expect(page.locator('.ai-request-error, .ai-answer-pending')).toHaveCount(0)
    provider.answerNext = 'New answer'
    await button(page, 'Ask AI', '询问 AI').click()
    await expect(page.locator('.ai-answer-content')).toHaveText('New answer')
    await expect(page.locator('.ai-answer-question p')).toHaveText('Preserve this question')
  })
})

for (const trigger of ['manual', 'automatic']) test(`typed summary wins before autosave and survives reload (${trigger}) @electron`, async () => {
  await withSlowAi(async (page, provider) => {
    const id = await page.evaluate(async () => {
      const { id } = await window.knowbook.createDocument(null)
      await window.knowbook.updateDocument(id, { title: 'Pending summary', summary: '', blocks: [
        { type: 'paragraph', content: 'This document has enough source text for an automatic summary to be generated.', checked: false, depth: 0 }
      ] })
      return id
    })
    await page.reload()
    const open = async () => {
      await page.getByTitle(uiText('Documents', '文档')).first().click()
      await page.locator('.tree-button', { hasText: 'Pending summary' }).first().click()
      await ensureDocumentMetadataEditor(page)
    }
    await open()
    await saveTimeout(page, 60, provider)
    if (trigger === 'manual') {
      await openAi(page)
      await button(page, 'Fill empty summary', '补全空白摘要').click()
    } else {
      await open()
      const editor = page.locator('textarea.block-inline-textarea').first()
      await editor.fill('An edited document whose new body triggers automatic summary generation on save.')
      await editor.press('Control+s')
    }
    const response = await provider.pending()
    if (trigger === 'manual') await open()
    const input = page.locator('.document-summary-card .editor-textarea')
    const mine = '保留我刚刚写的个人摘要。'
    await input.fill(mine)
    response.end(JSON.stringify({ choices: [{ message: { content: 'AI suggestion' } }] }))
    await expect.poll(() => page.evaluate(async id => (await window.knowbook.getDocumentDetail(id))?.summary, id)).toBe(mine)
    await expect(input).toHaveValue(mine)
    await page.reload()
    await open()
    await expect(input).toHaveValue(mine)
  })
})

test('truncated selection output is not offered as a replacement @electron', async () => {
  await withSlowAi(async (page, provider) => {
    const doc = await page.evaluate(async () => {
      const { id } = await window.knowbook.createDocument(null)
      return (await window.knowbook.updateDocument(id, { title: 'Avoid partial rewrites', summary: 'saved', blocks: [
        { type: 'paragraph', content: 'Full original text.', checked: false, depth: 0 }
      ] })).document!
    })
    await page.reload()
    await saveTimeout(page, 60, provider)
    await page.getByTitle(uiText('Documents', '文档')).first().click()
    await page.locator('.tree-button', { hasText: doc.title }).first().click()
    const row = page.locator('[data-block-id="' + doc.blocks[0].id + '"]')
    await row.hover()
    await row.locator('.block-drag-handle').click()
    await page.locator('.block-context-menu').getByRole('button', { name: uiText('AI edit', 'AI 编辑') }).click()
    await button(page, 'Generate preview', '生成预览').click()
    const response = await provider.pending()
    response.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: 'Truncated' } }] }))
    await expect(page.locator('.ai-selection-panel .ai-context-error')).toContainText(/incomplete|不完整/i)
    await expect(page.locator('.ai-selection-preview')).toHaveCount(0)
    await expect(button(page, 'Apply to document', '应用到文档')).toHaveCount(0)
    await expect(row.locator('textarea.block-inline-textarea')).toHaveValue('Full original text.')
  })
})

test('manual and automatic summaries and selection previews can be stopped without changing the note @electron', async () => {
  await withSlowAi(async (page, provider) => {
    const body = 'An unchanged paragraph long enough to qualify for an AI-generated document summary.'
    const id = await page.evaluate(async content => {
      const { id } = await window.knowbook.createDocument(null)
      await window.knowbook.updateDocument(id, { title: 'Stop generation', summary: '', blocks: [
        { id: id + '-body', type: 'paragraph', content, checked: false, depth: 0 }
      ] })
      return id
    }, body)
    await page.reload()
    await page.locator('.tree-button', { hasText: 'Stop generation' }).first().click()
    await expect(page.locator('.document-header-title')).toHaveText('Stop generation')
    await saveTimeout(page, 60, provider)
    await openAi(page)
    const generate = button(page, 'Fill empty summary', '补全空白摘要')
    const cancelSummary = async () => {
      const pending = await provider.pending()
      await button(page, 'Cancel summary', '取消生成摘要').click()
      await expectAborted(pending)
      await expect(generate).toBeEnabled()
      expect(await page.evaluate(async id => (await window.knowbook.getDocumentDetail(id))?.summary, id)).toBe('')
    }
    await generate.click()
    await cancelSummary()

    await page.getByTitle(uiText('Documents', '文档')).first().click()
    const row = page.locator('[data-block-id="' + id + '-body"]')
    await row.hover()
    await row.locator('.block-drag-handle').click()
    await page.locator('.block-context-menu').getByRole('button', { name: uiText('AI edit', 'AI 编辑') }).click()
    const preview = button(page, 'Generate preview', '生成预览')
    await preview.click()
    const pending = await provider.pending()
    await page.locator('.ai-selection-panel').getByRole('button', { name: uiText('Cancel request', '取消请求') }).click()
    await expectAborted(pending)
    await expect(preview).toBeEnabled()
    await expect(page.locator('.ai-selection-panel .ai-context-error, .ai-selection-preview')).toHaveCount(0)
    const editor = row.locator('textarea.block-inline-textarea')
    await expect(editor).toHaveValue(body)
    await editor.click()
    await editor.fill(body + ' A saved edit triggers automatic summary generation.')
    await editor.press('Control+s')
    await cancelSummary()
  })
})
