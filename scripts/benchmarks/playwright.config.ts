import { defineConfig } from '@playwright/test'
import config from '../../playwright.config'

// Keep the large fixture and two real backup exports out of routine E2E runs.
export default defineConfig({
  ...config,
  testDir: '.',
  testMatch: 'workspace.spec.ts',
  outputDir: '../../test-results/workspace-benchmark',
  reporter: 'list',
  workers: 1,
  retries: 0,
  timeout: 240_000
})
