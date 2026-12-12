import { expect, test, type Page } from '@playwright/test'
import type { DocumentBlockDraft } from '../src/shared/contracts'
import { withElectronApp } from './helpers/electron'

async function openNote(page: Page, title: string, blocks: DocumentBlockDraft[]) {
  const id = await page.evaluate(async ({ title, blocks }) => {
    const { id } = await window.knowbook.createDocument(null)
    await window.knowbook.updateDocument(id, { title, summary: '', blocks })
    return id
  }, { title, blocks })
  await page.reload()
  await page.locator('.tree-button', { hasText: title }).first().click()
  await expect(page.locator('.document-header-title')).toHaveText(title)
  return id
}

async function measureEditor(page: Page) {
  return page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
    const bar = box('.rich-text-toolbar')
    const header = box('.document-sticky-header')
    const panel = document.querySelector('.preview-panel')!
    const quote = document.querySelector('.knowbook-rich-text-editor .type-quote')!
    const range = document.createRange()
    range.selectNodeContents(quote.lastChild!)
    const controls = [...document.querySelectorAll<HTMLElement>('.rich-text-toolbar :is(button, select)')]
    return {
      overflow: panel.scrollWidth - panel.clientWidth,
      bodyLeft: box('[data-block-id="intro"]').left,
      titleLeft: box('.document-title-input').left,
      quoteLeft: range.getBoundingClientRect().left,
      toolbarLeft: bar.left,
      toolbarGap: bar.top - header.bottom,
      modeTop: box('.document-editor-mode').top,
      navBottom: box('.document-navigation-bar').bottom,
      controls: controls.map(control => {
        const rect = control.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        return {
          label: control.getAttribute('aria-label'),
          hit: control.contains(hit),
          center: Math.round(rect.y + rect.height / 2),
          inside: rect.left >= bar.left && rect.right <= bar.right && rect.top >= bar.top && rect.bottom <= bar.bottom,
          size: Math.min(rect.width, rect.height)
        }
      })
    }
  })
}

for (const [language, theme] of [['zh-CN', 'light'], ['en-US', 'dark']] as const) {
  test(`rich text controls and quote stay aligned at full and minimum widths in ${language} ${theme} @electron`, async () => {
    await withElectronApp(async ({ page, app }) => {
      const intro: DocumentBlockDraft = { id: 'intro', type: 'paragraph', content: 'First paragraph', checked: false, depth: 0 }
      const title = 'Layout sample — A long document name that needs a preview in the tree'
      await page.evaluate(value => window.knowbook.saveSetting('appearance.theme', value), theme)
      await openNote(page, title, [
        intro,
        { ...intro, id: 'quotation', type: 'quote', content: '摘录与正文需要清晰的边界。' },
        ...Array.from({ length: 50 }, (_, index) => ({ ...intro, id: `paragraph-${index}`, content: `Paragraph ${index}` }))
      ])
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(page.locator('.rich-text-toolbar')).toBeVisible()
      await page.mouse.move(0, 0)
      await expect(page.locator('.tree-title-preview-text')).toHaveCount(0)
      for (const width of [1360, 760]) {
        await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 760), width)
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
        await page.locator('.preview-panel').evaluate(panel => { panel.scrollTop = 0 })
        const top = await measureEditor(page)
        expect(top.overflow).toBeLessThanOrEqual(1)
        expect(top.modeTop).toBeLessThan(top.navBottom)
        expect(Math.abs(top.titleLeft - top.bodyLeft)).toBeLessThanOrEqual(2)
        expect(Math.abs(top.toolbarLeft - top.bodyLeft)).toBeLessThanOrEqual(2)
        expect(top.quoteLeft - top.bodyLeft).toBeGreaterThanOrEqual(12)
        expect(top.controls.length).toBeGreaterThanOrEqual(12)
        const centers = top.controls.map(item => item.center)
        expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1)
        for (const control of top.controls) {
          expect(control.label).toBeTruthy()
          expect(control.size, control.label!).toBeGreaterThanOrEqual(24)
          expect(control.hit && control.inside, control.label!).toBe(true)
        }
        // Opening a color picker from outside the editor must still allow Escape.
        await page.locator('.tree-button', { hasText: title }).first().focus()
        await page.locator('.rich-format-bar').getByRole('button', { name: language === 'zh-CN' ? '文字颜色' : 'Text color', exact: true }).click()
        const palette = page.locator('.rich-text-color-palette')
        await expect(palette.getByRole('button').first()).toBeFocused()
        const colors = await palette.getByRole('button').evaluateAll(buttons => buttons.map(button => ({
          top: Math.round(button.getBoundingClientRect().top),
          overflow: button.scrollWidth - button.clientWidth
        })))
        expect(colors.length).toBe(10)
        expect(new Set(colors.map(color => color.top)).size).toBe(width === 1360 ? 1 : 2)
        expect(colors.every(color => color.overflow <= 1)).toBe(true)
        await page.keyboard.press('Escape')
        await expect(palette).toHaveCount(0)
        await expect(page.locator('.knowbook-rich-text-editor')).toBeFocused()
        await page.locator('.preview-panel').evaluate(panel => { panel.scrollTop = 800 })
        for (const findOpen of [false, true]) {
          if (findOpen) {
            await page.keyboard.press('Control+f')
            await expect(page.locator('.block-find-input')).toBeVisible()
          }
          const scrolled = await measureEditor(page)
          expect(scrolled.toolbarGap).toBeGreaterThanOrEqual(-1)
          expect(scrolled.toolbarGap).toBeLessThanOrEqual(10)
          expect(scrolled.controls.every(control => control.hit)).toBe(true)
          if (findOpen) await page.keyboard.press('Escape')
        }
      }
      const bar = page.locator('.rich-format-bar')
      const link = bar.getByRole('button', { name: language === 'zh-CN' ? '链接' : 'Link', exact: true })
      await link.click()
      const form = page.locator('.rich-text-link-form')
      await form.getByRole('textbox').fill('invalid-url')
      await form.getByRole('textbox').press('Enter')
      await expect(form.getByRole('status')).toBeInViewport({ ratio: 1 })
      await expect(form.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
      const anchor = page.locator('[data-block-id="paragraph-30"]')
      const scrollToAnchor = () => anchor.evaluate(async row => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        row.scrollIntoView({ block: 'start', behavior: 'instant' })
      })
      const anchorGap = (toolbar: string) => anchor.evaluate((row, toolbar) =>
        row.getBoundingClientRect().top - document.querySelector(toolbar)!.getBoundingClientRect().bottom, toolbar)
      await scrollToAnchor()
      await expect.poll(async () => Math.abs(await anchorGap('.rich-editor-tools') - 12)).toBeLessThan(1)
      await form.getByRole('textbox').press('Escape')
      await expect(form).toHaveCount(0)
      await expect(page.locator('.knowbook-rich-text-editor')).toBeFocused()
      await scrollToAnchor()
      const offset = await anchorGap('.rich-editor-tools')
      expect(Math.abs(offset - 12)).toBeLessThan(1)
      await page.locator('.document-view-toggle').click()
      await expect(page.locator('.document-reading-row')).toHaveCount(52)
      await expect.poll(async () => Math.abs(await anchorGap('.document-sticky-header') - offset)).toBeLessThan(4)
      await page.locator('.document-view-toggle').click()
      await expect(page.locator('.rich-text-toolbar')).toBeVisible()
      await expect.poll(async () => Math.abs(await anchorGap('.rich-editor-tools') - offset)).toBeLessThan(4)
    }, { PLAYWRIGHT_ELECTRON_LOCALE: language }, { editorMode: 'rich' })
  })
}

test('a rich task with a wiki link has one working checkbox inside its preview and retains its source @electron', async () => {
  await withElectronApp(async ({ page }) => {
    const task: DocumentBlockDraft = { id: 'task-source', type: 'todo', content: 'Review [[Roadmap]]', depth: 0, checked: false }
    const id = await openNote(page, 'Task preview', [task, { ...task, id: 'plain-task', content: 'Plain task' }])
    const editor = page.locator('.knowbook-rich-text-editor')
    const checkbox = editor.locator('[data-block-id="task-source"] .rich-text-source-preview').getByRole('checkbox')
    await expect(editor.getByRole('checkbox')).toHaveCount(2)
    await expect(checkbox).toBeEnabled()
    await checkbox.check()
    await expect(checkbox).toBeChecked()
    await page.locator('.document-header-save-button').click()
    const saved = () => page.evaluate(async id => (await window.knowbook.getDocumentDetail(id))?.blocks.map(
      ({ content, checked }) => ({ content, checked })), id)
    await expect.poll(saved).toEqual([{ content: task.content, checked: true }, { content: 'Plain task', checked: false }])
    await page.reload()
    await page.locator('.tree-button', { hasText: 'Task preview' }).first().click()
    await expect(checkbox).toBeChecked()
    await expect(editor.getByRole('checkbox')).toHaveCount(2)
    await checkbox.press('Space')
    await expect(checkbox).not.toBeChecked()
    await expect(checkbox).toBeFocused()
    const source = editor.locator('[data-block-id="task-source"] .rich-text-source-preview')
    await expect(source).toContainText('Review')
    const plain = editor.locator('[data-block-id="plain-task"]').getByRole('checkbox')
    await plain.press('Space')
    await expect(plain).toBeChecked()
    await expect(source).toContainText('Review')
    await expect(plain).toBeFocused()
    await page.keyboard.press('Space')
    await expect(plain).not.toBeChecked()
    await expect(source).toContainText('Review')
    await expect(plain).toBeFocused()
    await page.locator('.document-header-save-button').click()
    await expect.poll(saved).toEqual([{ content: task.content, checked: false }, { content: 'Plain task', checked: false }])
  }, {}, { editorMode: 'rich' })
})

test('wrapped tasks and four-digit list markers keep a clear text column at minimum width @electron', async () => {
  await withElectronApp(async ({ page, app }) => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(760, 760))
    const title = '项目清单'
    const content = '确认工具栏、表格以及中英文状态下的多行文字可以对齐，并且不会挤占预留给序号的区域。'
    const row: DocumentBlockDraft = { id: 'numbered', type: 'numbered-todo', checked: false, depth: 0, content }
    await openNote(page, title, [
      { ...row, id: 'heading', type: 'heading-1', content: title },
      { ...row, listStart: 1000 },
      { ...row, id: 'plain', type: 'todo' },
      { ...row, id: 'bullet', type: 'bulleted-list' },
      ...Array.from({ length: 20 }, (_, index) => ({ ...row, id: 'rest-' + index, type: 'paragraph' }))
    ])
    const location = page.locator('.document-header-location')
    await expect(location).toBeVisible()
    const editor = page.locator('.knowbook-rich-text-editor')
    await expect(editor.locator('[data-block-id="numbered"]')).toHaveAttribute('data-list-number', '1000')
    for (const id of ['numbered', 'plain', 'bullet']) {
      const block = editor.locator('[data-block-id="' + id + '"]')
      const geometry = await block.evaluate(async element => {
        await document.fonts.ready
        const node = [...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!
        const range = document.createRange()
        range.selectNodeContents(node)
        const lines = [...range.getClientRects()]
        const marker = getComputedStyle(element, '::before')
        const lefts = lines.map(line => line.left)
        const checkbox = element.querySelector('input')?.getBoundingClientRect()
        return {
          lineCount: lines.length,
          spread: Math.max(...lefts) - Math.min(...lefts),
          markerWrap: marker.whiteSpace,
          taskGap: checkbox && lines[0].left - checkbox.right,
          taskAligned: checkbox && checkbox.top >= lines[0].top - 2 && checkbox.bottom <= lines[0].bottom + 2
        }
      })
      expect(geometry.lineCount).toBeGreaterThan(1)
      expect(geometry.spread).toBeLessThanOrEqual(1)
      if (id === 'numbered') expect(geometry.markerWrap).toBe('nowrap')
      if (id !== 'bullet') {
        expect(geometry.taskGap).toBeGreaterThanOrEqual(6)
        expect(geometry.taskAligned).toBe(true)
        await block.getByRole('checkbox').check()
        await expect(block.getByRole('checkbox')).toBeChecked()
      }
    }
    await page.locator('.preview-panel').evaluate(panel => { panel.scrollTop = 400 })
    await expect(location).toBeHidden()
    await expect(page.locator('.document-header-title')).toBeInViewport()
  }, { PLAYWRIGHT_ELECTRON_LOCALE: 'zh-CN' }, { editorMode: 'rich' })
})

test('Markdown title and blocks share a left edge when the action gutter fits @electron', async () => {
  await withElectronApp(async ({ page, app }) => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1360, 760))
    const intro: DocumentBlockDraft = { id: 'intro', type: 'paragraph', content: 'First paragraph', checked: false, depth: 0 }
    await openNote(page, 'Markdown layout', [
      { ...intro, id: 'section', type: 'heading-2', content: 'Section heading' },
      intro
    ])
    const heading = page.locator('.block-inline-textarea.type-heading-2')
    await expect(heading).toBeVisible()
    const left = (selector: string) => page.locator(selector).first().evaluate(el => el.getBoundingClientRect().left)
    const title = await left('.document-title-input')
    for (const type of ['heading-2', 'paragraph']) {
      expect(Math.abs(await left('.block-inline-textarea.type-' + type) - title)).toBeLessThanOrEqual(2)
    }
    for (const width of [1360, 760]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 760), width)
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      await heading.hover()
      const row = page.locator('.block-editor-row').first()
      for (const selector of ['.block-hover-add', '.block-drag-handle', '.block-collapse-toggle']) {
        await expect(row.locator(selector)).toBeInViewport({ ratio: 1 })
        await row.locator(selector).hover({ trial: true })
      }
    }
  }, { PLAYWRIGHT_ELECTRON_LOCALE: 'zh-CN' }, { editorMode: 'markdown' })
})
