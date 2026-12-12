import { expect, test } from '@playwright/test'
import { hasBuiltElectronApp, withElectronApp } from './helpers/electron'

test('only the active linked document cell loads the catalog and persists its selection @electron', async () => {
  test.skip(!hasBuiltElectronApp(), 'Build the app before running Electron tests.')
  await withElectronApp(async ({ page }) => {
    const fixture = await page.evaluate(async () => {
      const api = window.knowbook
      const first = await api.createDocument(null)
      const next = await api.createDocument(null)
      const database = await api.createDocumentDatabase({ name: 'Linked notes' })
      const linked = await api.createDatabaseEntity({ databaseId: database.id, title: 'First', documentId: first.id })
      const empty = await api.createDatabaseEntity({ databaseId: database.id, title: 'Second' })
      const fields = ['__title__', '__document__']
      const view = await api.createDatabaseSavedView({ databaseId: database.id, name: 'Links', config: {
        version: 1, layout: 'table', query: '', filters: { operator: 'and', rules: [] }, sorts: [],
        groupBy: { fieldId: null }, visibleFieldIds: fields, fieldOrder: fields, columnWidths: {}, cardFieldIds: []
      } })
      localStorage.setItem('knowbook.database.last-source', database.id)
      localStorage.setItem(`knowbook.database.last-view.${database.id}`, view.id)
      const docs = await api.getDocumentCatalog()
      return { database: database.id, linked: linked.id, empty: empty.id, first: first.id, next: next.id,
        path: docs.find(doc => doc.id === next.id)!.path, count: docs.length }
    })
    await page.reload()
    await page.locator('[data-page-id="database"]').click()
    await expect(page.locator('.dbw-source-trigger')).toContainText('Linked notes')
    const select = (id: string) => page.locator(`[data-dbw-record-id="${id}"] .dbw-inline-select`)
    const linked = select(fixture.linked), empty = select(fixture.empty)
    const stored = () => page.evaluate(async ({ database, linked }) =>
      (await window.knowbook.getDatabaseEntities(database)).find(record => record.id === linked)?.documentId, fixture)
    await expect(linked).toHaveValue(fixture.first)
    await expect(linked.locator('option')).toHaveCount(2)
    await expect(empty.locator('option')).toHaveCount(1)

    // Inspect the choices at native menu activation, preventing the OS popup.
    await linked.evaluate(node => node.addEventListener('mousedown', event => {
      event.preventDefault()
      node.dataset.openCount = String((node as HTMLSelectElement).options.length)
    }, { once: true }))
    await linked.click()
    await expect(linked).toHaveAttribute('data-open-count', String(fixture.count + 1))
    await linked.selectOption(fixture.next)
    await expect.poll(stored).toBe(fixture.next)
    await expect(linked).toHaveValue(fixture.next)
    await empty.focus()
    await expect(empty.locator('option')).toHaveCount(fixture.count + 1)
    await expect(linked.locator('option')).toHaveCount(2)
    await expect(linked.locator('option:checked')).toHaveText(fixture.path)
    await linked.focus()
    await expect(linked.locator('option')).toHaveCount(fixture.count + 1)
    await expect(empty.locator('option')).toHaveCount(1)
    await linked.press('Home')
    await expect.poll(stored).toBeNull()
    await expect(linked).toHaveValue('')
    await linked.blur()
    await expect(linked.locator('option')).toHaveCount(1)
  })
})
