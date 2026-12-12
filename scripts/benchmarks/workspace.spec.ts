import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { withElectronApp } from '../../e2e-tests/helpers/electron'

interface Fixture {
  documents: number
  untitled: number
  parent: string
  warmups: number
  samples: number
}

function prepareProfile(profile: string): Fixture {
  const electron = createRequire(import.meta.url)('electron') as string
  const script = fileURLToPath(new URL('../workspace-benchmark.ts', import.meta.url))
  return JSON.parse(execFileSync(electron, ['--import', 'tsx', script, '--prepare-profile', profile], {
    encoding: 'utf8', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  }))
}

test('large workspace through the public renderer API @electron', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'kb-perf-'))
  let fixture: Fixture
  try {
    fixture = prepareProfile(profile)
  } catch (error) {
    rmSync(profile, { recursive: true, force: true })
    throw error
  }
  await withElectronApp(async ({ page }) => {
    // Separate interactive latency from startup export and filesystem load.
    await expect.poll(() => page.evaluate(async () => {
      const health = await window.knowbook.getBackupHealth()
      if (health.error) throw new Error(health.error)
      return (await window.knowbook.listBackupVersions()).find(version => version.current)?.documentCount
    }), { timeout: 120_000, intervals: [500, 1000] }).toBe(fixture.documents)

    const metrics = await page.evaluate(async ({ documents, untitled, parent, warmups, samples }) => {
      const api = window.knowbook
      const metrics: Record<string, number[]> = {}
      async function measure<T>(label: string, run: (i: number) => Promise<T>,
        verify: (value: T, i: number) => void | Promise<void>, batch = 1) {
        const times: number[] = []
        for (let i = 0; i < warmups + samples; i++) {
          const items: T[] = []
          const start = performance.now()
          for (let j = 0; j < batch; j++) items.push(await run(i))
          const elapsed = (performance.now() - start) / batch
          for (const item of items) await verify(item, i)
          if (i >= warmups) times.push(Number(elapsed.toFixed(3)))
        }
        metrics[label] = times
      }

      // Average ten sequential short requests for the renderer clock's resolution.
      for (const query of ['', '笔记']) {
        await measure('suggest ' + (query || '(empty)'), () => api.getDocumentSuggestions(query, parent), rows => {
          if (rows.length !== 8 || rows.some(row => row.id === parent || !row.title.startsWith(query))) {
            throw new Error('Unexpected suggestions')
          }
        }, 10)
      }
      for (const query of ['笔记', '主题']) {
        await measure('quick search ' + query, () => api.searchDocuments(query), rows => {
          if (rows.length !== (query === '笔记' ? 25 : 20)
            || rows.some(row => !(row.matchType === 'title' ? row.documentTitle : row.snippet).includes(query))) {
            throw new Error('Unexpected quick search results')
          }
        })
      }
      for (const query of ['', '笔记', 'needle']) {
        await measure('workspace search ' + (query || '(empty)'), i => api.searchWorkspace({ query, page: 1 + i % 3 }), (page, i) => {
          const total = query === 'needle' ? Math.ceil(documents / 97) : 2 * documents - (query ? untitled + 1 : 0)
          if (page.total !== total || page.page !== 1 + i % 3 || page.items.length !== 25) throw new Error('Unexpected result page')
        })
      }
      for (const parentId of [parent, null]) {
        await measure(parentId ? 'create in folder' : 'create at root', () => api.createDocument(parentId), async (record, i) => {
          const document = await api.getDocumentDetail(record.id)
          const suffix = (parentId ? 0 : untitled) + i
          const title = suffix ? 'Untitled ' + suffix : 'Untitled'
          const path = parentId ? '文件夹/' + title : title
          if (document?.id !== record.id || document.title !== title || document.path !== path) throw new Error('Unexpected new document')
        })
      }
      return metrics
    }, fixture)

    // Complete the second export before closing, including every measured write.
    const count = fixture.documents + 2 * (fixture.warmups + fixture.samples)
    const backup = await page.evaluate(async () => {
      const start = performance.now()
      const { exported } = await window.knowbook.triggerBackup()
      const elapsed = performance.now() - start
      const versions = await window.knowbook.listBackupVersions()
      return { exported, elapsed, current: versions.find(v => v.current)?.documentCount,
        previous: versions.find(v => !v.current)?.documentCount }
    })
    expect(backup).toMatchObject({ exported: count, current: count, previous: fixture.documents })
    console.log({ ...fixture, backup_ms: backup.elapsed.toFixed(1) })
    console.table(Object.entries(metrics).map(([operation, times]) => {
      const sorted = [...times].sort((a, b) => a - b)
      return { operation, median_ms: sorted[Math.floor(sorted.length / 2)], p95_ms: sorted[Math.ceil(0.95 * sorted.length) - 1],
        samples_ms: times.join(' ') }
    }))
  }, { KNOWBOOK_E2E_SEED_EXAMPLES: '0' }, { userDataRoot: profile })
})
