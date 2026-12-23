import { createServer } from 'node:http'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { listenOnFetchSafePort } from '../tests/helpers/http-server'
import { ensureDocumentMetadataEditor, hasBuiltElectronApp, uiText, withElectronApp } from './helpers/electron'

type MockAiRequest = {
  method: string
  url: string | undefined
  authorization: string | undefined
  body: string
}

function getTitleInput(page: Page): Locator {
  return page.locator('.document-summary-card .editor-input').first()
}

function getBodyEditor(page: Page): Locator {
  return page.locator('textarea.block-inline-textarea').nth(1)
}

function getPreviewTitle(page: Page): Locator {
  return page.locator('.document-header-title')
}

function getSummaryInput(page: Page): Locator {
  return page.locator('.document-summary-card .editor-textarea').first()
}

async function startMockAiServer(summary: string, responseDelayMs = 0): Promise<{
  baseUrl: string
  requests: MockAiRequest[]
  close: () => Promise<void>
}> {
  const requests: MockAiRequest[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []

    request.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })

    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      requests.push({
        method: request.method ?? 'GET',
        url: request.url,
        authorization: request.headers.authorization,
        body
      })

      if (request.method === 'POST' && request.url === '/chat/completions') {
        const sendResponse = () => {
          response.writeHead(200, { 'Content-Type': 'application/json' })
          response.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: summary
                  }
                }
              ]
            })
          )
        }
        if (responseDelayMs > 0) {
          setTimeout(sendResponse, responseDelayMs)
        } else {
          sendResponse()
        }
        return
      }

      response.writeHead(404, { 'Content-Type': 'text/plain' })
      response.end('not found')
    })
  })

  const port = await listenOnFetchSafePort(server)

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error)
            return
          }

          resolve()
        })
      })
  }
}

async function openSettingsPage(page: Page): Promise<void> {
  const navigationButton = page.locator('button.nav-icon-btn').and(page.getByTitle(uiText('Settings', '配置中心'))).first()
  await navigationButton.click()
  await expect(navigationButton).toHaveClass(/active/)
  await page.getByRole('tab', { name: 'AI', exact: true }).click()
}

async function openDashboardPage(page: Page): Promise<void> {
  const navigationButton = page.locator('button.nav-icon-btn').and(page.getByTitle(uiText('Dashboard', '总览'))).first()
  await navigationButton.click()
  await expect(navigationButton).toHaveClass(/active/)
}

async function openDocumentsPage(page: Page): Promise<void> {
  await page.getByTitle(uiText('Documents', '文档')).first().click()
  await expect(page.locator('[data-testid="workspace-grid"]')).toBeVisible()
}

async function openAiPage(page: Page): Promise<void> {
  const navigationButton = page.locator('button.nav-icon-btn').and(page.getByTitle(uiText('AI Assistant', 'AI 助手'))).first()
  await navigationButton.click()
  await expect(navigationButton).toHaveClass(/active/)
}

async function createRootDocument(page: Page, title: string, body: string): Promise<void> {
  await page.getByTitle(uiText('New root', '新建根文档')).click()
  await ensureDocumentMetadataEditor(page)
  await expect(getTitleInput(page)).toHaveValue(/Untitled/i)
  await getTitleInput(page).fill(title)
  await getBodyEditor(page).fill(body)
  await page.getByRole('button', { name: uiText('Save', '保存') }).click()
  await expect(getPreviewTitle(page)).toHaveText(title)
}

async function createFreshDocumentEditor(page: Page): Promise<Locator> {
  await page.getByTitle(uiText('New root', '新建根文档')).click()
  await ensureDocumentMetadataEditor(page)
  await expect(getTitleInput(page)).toHaveValue(/Untitled/i)

  const editor = page.locator('textarea.block-inline-textarea').nth(1)
  await expect(editor).toBeVisible()
  return editor
}

async function createParagraphBlocks(page: Page, values: string[]): Promise<void> {
  const editors = page.locator('textarea.block-inline-textarea')
  await createFreshDocumentEditor(page)

  for (let index = 0; index < values.length; index += 1) {
    const editor = editors.nth(index + 1)
    await expect(editor).toBeVisible()
    await editor.fill(values[index])

    if (index < values.length - 1) {
      await editor.press('Control+Enter')
    }
  }
}

async function selectFirstTwoBodyBlocks(page: Page): Promise<void> {
  const editors = page.locator('textarea.block-inline-textarea')
  const firstBody = editors.nth(1)

  await firstBody.click()
  await firstBody.press('End')
  await firstBody.press('Shift+ArrowDown')

  await expect(page.locator('.block-selection-toolbar')).toBeVisible()
  await expect(page.locator('.block-editor-row-selected')).toHaveCount(2)
}

async function getBodyBlockValues(page: Page): Promise<string[]> {
  return page.locator('textarea.block-inline-textarea').evaluateAll((textareas) =>
    textareas.slice(1).map((textarea) => (textarea as HTMLTextAreaElement).value)
  )
}

async function saveAiSettings(
  page: Page,
  baseUrl: string,
  model: string,
  autoSummaryOnSave = true
): Promise<void> {
  await openSettingsPage(page)

  await page.getByLabel(uiText('Enable AI features', '启用 AI 功能')).check()
  const autoSummaryCheckbox = page.getByLabel(uiText('Auto-generate summary when summary is empty', '摘要为空时自动生成摘要'))
  if (autoSummaryOnSave) {
    await autoSummaryCheckbox.check()
  } else {
    await autoSummaryCheckbox.uncheck()
  }
  await page.getByLabel(uiText('Base URL', '基础地址')).fill(baseUrl)
  await page.getByLabel(uiText('Model', '模型')).fill(model)
  await page.getByLabel(uiText('API Key (leave blank to keep current)', 'API Key（留空表示保持当前值）')).fill('test-api-key')

  await page.getByRole('button', { name: uiText('Save AI settings', '保存 AI 设置') }).click()
  await expect(page.locator('.app-notifications')).toContainText(/AI settings saved\.|AI 设置已保存。/)
}

test.describe('AI Settings @electron', () => {
  test('saves AI settings and keeps non-secret values after page navigation', async () => {
    test.skip(!hasBuiltElectronApp(), 'Built Electron app not found. Run npm run build before E2E tests.')

    const baseUrl = 'https://example.invalid/v1'
    const model = 'gpt-4.1-mini'
    await withElectronApp(async ({ page }) => {
      await saveAiSettings(page, baseUrl, model)

      await openDashboardPage(page)
      await expect(page.locator('.meta-grid').first()).toContainText(baseUrl)

      await openSettingsPage(page)
      await expect(page.getByLabel(uiText('Enable AI features', '启用 AI 功能'))).toBeChecked()
      await expect(page.getByLabel(uiText('Auto-generate summary when summary is empty', '摘要为空时自动生成摘要'))).toBeChecked()
      await expect(page.getByLabel(uiText('Base URL', '基础地址'))).toHaveValue(baseUrl)
      await expect(page.getByLabel(uiText('Model', '模型'))).toHaveValue(model)
      await expect(page.getByLabel(uiText('API Key (leave blank to keep current)', 'API Key（留空表示保持当前值）'))).toHaveValue('')

      await page.getByRole('button', { name: uiText('Clear API key', '清除 API Key') }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: uiText('Clear API key', '清除 API Key') }).click()
      await expect(page.locator('.app-notifications')).toContainText(/stored AI API key was cleared|已清除本机保存的 AI API Key/)
      await expect.poll(async () => page.evaluate(async () => (await window.knowbook.getHomeData()).aiConfig.hasApiKey)).toBe(false)
    })
  })

  test('keeps the document AI automation button available after AI config is saved', async () => {
    test.skip(!hasBuiltElectronApp(), 'Built Electron app not found. Run npm run build before E2E tests.')

    const suffix = Date.now().toString(36)

    await withElectronApp(async ({ page }) => {
      await openDocumentsPage(page)
      await createRootDocument(page, `AI Config Doc ${suffix}`, 'Testing AI configuration gating in the document assistant.')

      await openAiPage(page)
      const runAutomationsButton = page.getByRole('button', { name: uiText('Fill empty summary', '补全空白摘要') })
      await expect(runAutomationsButton).toBeDisabled()

      await saveAiSettings(page, 'https://example.invalid/v1', 'gpt-4.1-mini')

      await openAiPage(page)
      await expect(page.locator('.ai-context-description').getByText(`AI Config Doc ${suffix}`, { exact: true })).toBeVisible()
      await expect(runAutomationsButton).toBeEnabled()
    })
  })

  test('an immediate question uses the latest editor revision before the debounce fires', async () => {
    test.skip(!hasBuiltElectronApp(), 'Build the Electron app first.')
    const server = await startMockAiServer('四月二十日')
    try {
      await withElectronApp(async ({ page }) => {
        await saveAiSettings(page, server.baseUrl, 'test', false)
        await openDocumentsPage(page)
        await createRootDocument(page, '展会日期', '展会时间是三月十日。')
        const prompt = page.locator('.document-aux-ai-prompt')
        if (!await prompt.isVisible()) await page.getByRole('button', { name: uiText('Show auxiliary', '展开辅助区') }).click()
        await prompt.fill('展会时间是哪天？')
        await getBodyEditor(page).fill('展会时间是四月二十日。')
        await prompt.press('Control+Enter')
        await expect.poll(() => server.requests.length).toBe(1)
        expect(server.requests[0].body).toContain('四月二十日')
        expect(server.requests[0].body).not.toContain('三月十日')
        await expect(page.locator('.document-aux-ai-section .ai-answer-content')).toContainText('四月二十日')
      })
    } finally { await server.close() }
  })

  test('questions, selection previews and summaries send the same task state and nesting', async () => {
    const server = await startMockAiServer('待办详情')
    try {
      await withElectronApp(async ({ page }) => {
        const documentId = await page.evaluate(async baseUrl => {
          const { id } = await window.knowbook.createDocument(null)
          const blocks = [
            { id: 'exhibition', type: 'todo', checked: true, depth: 0, content: '核对展台清单并逐一确认所有物料已经备齐，交由现场负责人统一验收' },
            { id: 'transport', type: 'numbered-todo', checked: false, depth: 1, parentBlockId: 'exhibition', content: '预约搬运车辆并确认当天的出发时间' }
          ]
          await window.knowbook.updateAiConfig({ enabled: true, apiKey: 'test-api-key', baseUrl, model: 'test',
            relatedNotesEnabled: false, autoSummaryOnSave: true })
          await window.knowbook.updateDocument(id, { title: '春季展会', summary: '', blocks })
          await window.knowbook.askAiAboutDocument({ documentId: id, prompt: '什么还没完成？' })
          await window.knowbook.previewDocumentBlockAiEdit({ documentId: id, selectedBlocks: blocks, mode: 'summarize',
            documentTitle: '春季展会', documentPath: '春季展会', documentSummary: '' })
          return id
        }, server.baseUrl)
        await expect.poll(() => page.evaluate(async id => (await window.knowbook.getDocumentDetail(id))?.summary, documentId))
          .toBe('待办详情')
        expect(server.requests).toHaveLength(3)
        const question = server.requests.map(request => JSON.parse(request.body).messages)
          .find(messages => messages.at(-1).content.endsWith('User request: 什么还没完成？'))
        expect(question?.[0].role).toBe('system')
        expect(question[0].content).toContain('[x] 表示已完成')
        expect(question[0].content).toContain('[ ] 表示未完成')
        expect(question[0].content).toContain('未要求建议')
        for (const request of server.requests) {
          const content = JSON.parse(request.body).messages.at(-1).content
          expect(content).toContain('- [todo] [x] 核对展台清单')
          expect(content).toContain('\n  - [numbered-todo] [ ] 预约搬运车辆')
        }
      })
    } finally { await server.close() }
  })

  test('reviewed excerpts match the outgoing request and both answer panels, including an empty selection', async () => {
    const server = await startMockAiServer('三万七千元')
    try {
      await withElectronApp(async ({ page }) => {
        await page.evaluate(async baseUrl => {
          await window.knowbook.updateAiConfig({ enabled: true, apiKey: 'test-api-key', baseUrl, model: 'test',
            relatedNotesEnabled: true, autoSummaryOnSave: false })
          for (const [title, content] of [
            ['预算备忘', '海棠计划的预算为三万七千元。无关测试标记。'],
            ['内部审批', '海棠计划的预算尚未复核。']
          ]) {
            const { id } = await window.knowbook.createDocument(null)
            await window.knowbook.updateDocument(id, { title, summary: '私有摘要',
              blocks: [{ type: 'paragraph', content, checked: false, depth: 0 }] })
          }
        }, server.baseUrl)
        await page.reload()
        await openDocumentsPage(page)
        await createRootDocument(page, '春季展会', '本次展会在三号楼举行。')
        const auxiliary = page.locator('.document-aux-ai-section')
        if (!await auxiliary.locator('textarea').isVisible()) await page.getByRole('button', { name: uiText('Show auxiliary', '展开辅助区') }).click()
        await auxiliary.locator('textarea').fill('海棠计划的预算是多少？')
        await auxiliary.getByRole('button', { name: uiText('Find related notes', '查找相关笔记') }).click()
        await expect(auxiliary.locator('.ai-note-preview')).toHaveCount(2)
        const approval = auxiliary.getByRole('checkbox', { name: /内部审批/ })
        await expect(approval).toBeChecked()
        await approval.click()
        await expect(approval).not.toBeChecked()
        expect(server.requests).toHaveLength(0)
        await auxiliary.locator('textarea').press('Control+Enter')
        const sent = auxiliary.locator('.ai-sent-sources')
        await expect(sent.locator('summary')).toHaveText('预算备忘')
        await sent.locator('summary').click()
        await expect(sent.locator('p')).toHaveText('海棠计划的预算为三万七千元。')
        expect(server.requests).toHaveLength(1)
        expect(server.requests[0].body).toContain('海棠计划的预算为三万七千元。')
        expect(server.requests[0].body).not.toMatch(/无关测试标记|内部审批|尚未复核|私有摘要/)
        await openAiPage(page)
        const workspace = page.locator('.ai-document-workspace')
        await expect(workspace.locator('.ai-sent-sources summary')).toHaveText('预算备忘')
        await workspace.locator('.ai-related-notes > summary').click()
        await expect(workspace.getByRole('checkbox', { name: /内部审批/ })).not.toBeChecked()
        const budget = workspace.getByRole('checkbox', { name: /预算备忘/ })
        await expect(budget).toBeChecked()
        await budget.click()
        await expect(budget).not.toBeChecked()
        await workspace.locator('textarea').press('Control+Enter')
        await expect(workspace.locator('.ai-sent-sources')).toContainText(/No other notes|本次未附加其他笔记/)
        expect(server.requests).toHaveLength(2)
        expect(server.requests[1].body).toContain('Related workspace context: none')
        expect(server.requests[1].body).not.toMatch(/三万七千元|预算备忘|内部审批/)
      })
    } finally { await server.close() }
  })

  test('runs document summary automation against a configured AI endpoint', async () => {
    test.skip(!hasBuiltElectronApp(), 'Built Electron app not found. Run npm run build before E2E tests.')

    const suffix = Date.now().toString(36)
    const generatedSummary = '这是由本地模拟 AI 自动生成的摘要。'
    const mockAiServer = await startMockAiServer(generatedSummary)

    try {
      await withElectronApp(async ({ page }) => {
        await saveAiSettings(page, mockAiServer.baseUrl, 'gpt-4.1-mini', false)

        await openDocumentsPage(page)
        await createRootDocument(
          page,
          `AI Automation Doc ${suffix}`,
          'This document contains enough detail to trigger automatic summarization after the AI settings are configured and the automation is run manually.'
        )

        await expect(getSummaryInput(page)).toHaveValue('New knowledge node ready for editing.')

        await saveAiSettings(page, mockAiServer.baseUrl, 'gpt-4.1-mini', true)

        await openDocumentsPage(page)
        await ensureDocumentMetadataEditor(page)
        await expect(getSummaryInput(page)).toHaveValue('New knowledge node ready for editing.')

        await openAiPage(page)
        const runAutomationsButton = page.getByRole('button', { name: uiText('Fill empty summary', '补全空白摘要') })
        await expect(runAutomationsButton).toBeEnabled()
        const summaryRequestCountBeforeRun = mockAiServer.requests.filter((request) => request.url === '/chat/completions').length
        await runAutomationsButton.click()

        await expect(page.locator('.app-notifications')).toContainText(/AI automation updated the summary\.|AI 自动化已更新摘要。/)
        await expect.poll(() => mockAiServer.requests.filter((request) => request.url === '/chat/completions').length).toBe(summaryRequestCountBeforeRun + 1)

        await openDocumentsPage(page)
        await ensureDocumentMetadataEditor(page)
        await expect(getSummaryInput(page)).toHaveValue(generatedSummary)
      })

      const summaryRequests = mockAiServer.requests.filter((request) => request.url === '/chat/completions')
      expect(summaryRequests[0]?.authorization).toBe('Bearer test-api-key')
      expect(summaryRequests[0]?.body).toContain(`Document title: AI Automation Doc ${suffix}`)
      expect(summaryRequests[0]?.body).toContain('Document content:')
    } finally {
      await mockAiServer.close()
    }
  })

  test('shows an automatically generated summary without requiring page navigation', async () => {
    test.skip(!hasBuiltElectronApp(), 'Built Electron app not found. Run npm run build before E2E tests.')

    const generatedSummary = '后台自动摘要已即时同步到当前编辑器。'
    const mockAiServer = await startMockAiServer(generatedSummary)

    try {
      await withElectronApp(async ({ page }) => {
        await saveAiSettings(page, mockAiServer.baseUrl, 'gpt-4.1-mini', true)
        await openDocumentsPage(page)
        await createRootDocument(
          page,
          `AI Live Summary ${Date.now().toString(36)}`,
          'This document contains enough content for automatic summarization and the result should appear while the editor remains open.'
        )

        await expect(getSummaryInput(page)).toHaveValue(generatedSummary)
        // The preference belongs to the workspace, independent of the sample plugin.
        for (const enabled of [false, true]) {
          const id = await page.evaluate(async active => {
            await window.knowbook.setPluginV2Enabled({ pluginId: 'activity-pulse-v2', enabled: active })
            const doc = await window.knowbook.createDocument(null)
            await window.knowbook.updateDocument(doc.id, {
              title: 'Summary with Activity Pulse ' + String(active),
              summary: '',
              blocks: [{ type: 'text', depth: 0, checked: false,
                content: 'Saving this document should trigger exactly one summary even when Activity Pulse is disabled.' }]
            })
            return doc.id
          }, enabled)
          await expect.poll(() => page.evaluate(async key => (await window.knowbook.getDocumentDetail(key))?.summary, id))
            .toBe(generatedSummary)
          const matching = mockAiServer.requests.filter(request =>
            request.body.includes('Document title: Summary with Activity Pulse ' + String(enabled)))
          expect(matching).toHaveLength(1)
        }
      })
    } finally {
      await mockAiServer.close()
    }
  })

  test('does not overwrite a newer manual summary when an automatic AI response arrives late', async () => {
    test.skip(!hasBuiltElectronApp(), 'Built Electron app not found. Run npm run build before E2E tests.')

    const generatedSummary = '这条过期的 AI 摘要不应覆盖用户的新摘要。'
    const manualSummary = '用户在 AI 请求期间手动填写的新摘要。'
    const mockAiServer = await startMockAiServer(generatedSummary, 800)

    try {
      await withElectronApp(async ({ page }) => {
        await saveAiSettings(page, mockAiServer.baseUrl, 'gpt-4.1-mini', true)
        await openDocumentsPage(page)
        await createRootDocument(
          page,
          `AI Stale Response ${Date.now().toString(36)}`,
          'This document has enough content to trigger an automatic summary request that deliberately responds after the user edits the summary.'
        )

        await expect.poll(() => mockAiServer.requests.filter((request) => request.url === '/chat/completions').length).toBe(1)
        await getSummaryInput(page).fill(manualSummary)
        await page.getByRole('button', { name: uiText('Save', '保存') }).click()
        await expect(getSummaryInput(page)).toHaveValue(manualSummary)

        await page.waitForTimeout(1_000)
        await openDashboardPage(page)
        await openDocumentsPage(page)
        await ensureDocumentMetadataEditor(page)
        await expect(getSummaryInput(page)).toHaveValue(manualSummary)
      })
    } finally {
      await mockAiServer.close()
    }
  })

  test('rewriting one paragraph retains its original block reference, tags, highlight and neighbors', async () => {
    test.skip(!hasBuiltElectronApp(), 'Build the Electron app first.')
    const server = await startMockAiServer('Polished paragraph.')
    try {
      await withElectronApp(async ({ page }) => {
        const original = await page.evaluate(async () => {
          const { id } = await window.knowbook.createDocument(null)
          const result = await window.knowbook.updateDocument(id, {
            title: 'Rewrite identity', summary: 'Test', blocks: [
              { type: 'todo', content: 'Done', checked: true, depth: 0 },
              { type: 'paragraph', content: 'Draft', checked: false, depth: 0, tags: ['重要'], highlight: 'yellow' },
              { type: 'todo', content: 'Open', checked: false, depth: 0 }
            ]
          })
          return result.document!
        })
        await page.reload()
        await saveAiSettings(page, server.baseUrl, 'test', false)
        await openDocumentsPage(page)
        await page.locator('.tree-button', { hasText: original.title }).first().click()
        const id = original.blocks[1].id
        const row = page.locator('[data-block-id="' + id + '"]')
        await row.hover()
        await row.locator('.block-drag-handle').click()
        await page.locator('.block-context-menu').getByRole('button', { name: uiText('AI edit', 'AI 编辑') }).click()
        await page.getByRole('button', { name: uiText('Rewrite', '润色改写') }).click()
        await page.getByRole('button', { name: uiText('Generate preview', '生成预览') }).click()
        await expect(page.locator('.ai-selection-preview')).toHaveText('Polished paragraph.')
        await expect(page.locator('.ai-selection-identity-warning')).toHaveCount(0)
        await page.getByRole('button', { name: uiText('Apply to document', '应用到文档') }).click()
        await page.keyboard.press('Control+s')
        const blocks = () => page.evaluate(async id => (await window.knowbook.getDocumentDetail(id))?.blocks, original.id)
        await expect.poll(async () => (await blocks())?.[1]?.content).toBe('Polished paragraph.')
        expect(await blocks()).toEqual(original.blocks.map((block, index) => index === 1
          ? { ...block, content: 'Polished paragraph.' } : block))
        expect(await page.evaluate(({ path, id }) => window.knowbook.getBlockReference(path, id), { path: original.path, id })).not.toBeNull()
      })
    } finally { await server.close() }
  })

  test('previews and applies an AI summary over the selected block range', async () => {
    test.skip(!hasBuiltElectronApp(), 'Built Electron app not found. Run npm run build before E2E tests.')

    const generatedSummary = '这是 AI 生成的两段内容总结。'
    const mockAiServer = await startMockAiServer(generatedSummary)

    try {
      await withElectronApp(async ({ page }) => {
        await saveAiSettings(page, mockAiServer.baseUrl, 'gpt-4.1-mini', false)
        await openDocumentsPage(page)
        await createParagraphBlocks(page, ['Alpha facts', 'Beta details', 'Gamma remains'])
        await expect.poll(() => getBodyBlockValues(page)).toEqual(['Alpha facts', 'Beta details', 'Gamma remains'])

        await selectFirstTwoBodyBlocks(page)
        const toolbar = page.locator('.block-selection-toolbar')
        await toolbar.getByRole('button', { name: uiText('AI edit', 'AI 编辑') }).click()

        await expect(page.getByText(uiText('AI edit selection', 'AI 编辑选区'))).toBeVisible()
        await page.getByRole('button', { name: uiText('Generate preview', '生成预览') }).click()
        await expect(page.locator('.ai-selection-preview')).toContainText(generatedSummary)
        await expect(page.locator('.ai-selection-identity-warning')).toContainText(/引用|references/i)

        await page.getByRole('button', { name: uiText('Apply to document', '应用到文档') }).click()
        await expect.poll(() => getBodyBlockValues(page)).toEqual([generatedSummary, 'Gamma remains'])
      })

      const summaryRequests = mockAiServer.requests.filter((request) => request.url === '/chat/completions')
      expect(summaryRequests[0]?.body).toContain('Selected block count: 2')
      expect(summaryRequests[0]?.body).toContain('Alpha facts')
      expect(summaryRequests[0]?.body).toContain('Beta details')
    } finally {
      await mockAiServer.close()
    }
  })

  test('applies table conversion as a single multiline block', async () => {
    test.skip(!hasBuiltElectronApp(), 'Built Electron app not found. Run npm run build before E2E tests.')

    const generatedTable = ['| Name | Value |', '| --- | --- |', '| Alpha | 1 |', '| Beta | 2 |'].join('\n')
    const mockAiServer = await startMockAiServer(generatedTable)

    try {
      await withElectronApp(async ({ page }) => {
        await saveAiSettings(page, mockAiServer.baseUrl, 'gpt-4.1-mini', false)
        await openDocumentsPage(page)
        await createParagraphBlocks(page, ['Alpha 1', 'Beta 2', 'Gamma remains'])
        await expect.poll(() => getBodyBlockValues(page)).toEqual(['Alpha 1', 'Beta 2', 'Gamma remains'])

        await selectFirstTwoBodyBlocks(page)
        const toolbar = page.locator('.block-selection-toolbar')
        await toolbar.getByRole('button', { name: uiText('AI edit', 'AI 编辑') }).click()

        await page.getByRole('button', { name: uiText('Table', '转成表格') }).click()
        await page.getByRole('button', { name: uiText('Generate preview', '生成预览') }).click()
        await expect(page.locator('.ai-selection-preview')).toContainText('| Name | Value |')

        await page.getByRole('button', { name: uiText('Apply to document', '应用到文档') }).click()
        await expect.poll(() => getBodyBlockValues(page)).toEqual([generatedTable, 'Gamma remains'])
      })
    } finally {
      await mockAiServer.close()
    }
  })
})
