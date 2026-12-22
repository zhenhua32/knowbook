import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { selectTests, changedFiles } = await import('../scripts/' + 'changed-tests.mjs')
const heavy = 'tests/main-restore-knowledge-capsule.test.ts'
const spec = 'e2e-tests/feature.spec.ts'

function select(...changes: string[]) {
  const sources = new Map([
    ['src/shared/threshold.ts', 'export const limit = 1'],
    ['src/shared/contracts.ts', 'export interface Input {}'],
    ['src/main/database/store.ts', 'export class Store {}'],
    ['src/renderer/src/panel.css', '.panel {}'],
    ['tests/helpers/fixture.ts', "export { limit } from '../../src/shared/threshold'"],
    ['tests/main-via-helper.test.ts', "import { limit } from './helpers/fixture'"],
    ['tests/shared-alias.test.ts', "import { limit } from '@shared/threshold'"],
    ['tests/renderer-lazy.test.tsx', "await import('../src/shared/threshold.ts')"],
    ['tests/renderer-layout.test.ts', "readFileSync(join(process.cwd(), 'src/renderer/src/panel.css'))"],
    ['tests/ipc-channel-contract.test.ts', ''],
    ['tests/main-store.integration.test.ts', ''],
    [heavy, "import { Store } from '../src/main/database/store'; import type { Input } from '../src/shared/contracts'"],
    [spec, '']
  ])
  return selectTests(changes, sources)
}

test('changed tests always run, including heavy suites and Windows paths', () => {
  const result = select(heavy.replaceAll('/', '\\'), heavy, 'tests/renderer-lazy.test.tsx')
  assert.ok(result.tests.includes(heavy))
  assert.ok(result.tests.includes('tests/renderer-lazy.test.tsx'))
  assert.equal(result.tests.length, new Set(result.tests).size)
})

test('selection follows aliases, dynamic imports, helpers and source path assertions', () => {
  const { tests } = select('src\\shared\\threshold.ts')
  for (const file of ['tests/main-via-helper.test.ts', 'tests/shared-alias.test.ts', 'tests/renderer-lazy.test.tsx']) {
    assert.ok(tests.includes(file), file)
  }
  assert.ok(select('src/renderer/src/panel.css').tests.includes('tests/renderer-layout.test.ts'))
  assert.ok(select('tests/helpers/fixture.ts').tests.includes('tests/main-via-helper.test.ts'))
})

test('contract and store changes cover their anchors without pulling in unrelated restore suites', () => {
  const ipc = select('src/shared/contracts.ts')
  const store = select('src/main/database/store.ts')
  assert.ok(ipc.tests.includes('tests/ipc-channel-contract.test.ts'))
  assert.ok(store.tests.includes('tests/main-store.integration.test.ts'))
  assert.ok(!ipc.tests.includes(heavy) && !store.tests.includes(heavy))
})

test('Electron specs stay separate from unit tests and documentation needs neither', () => {
  assert.deepEqual(select(spec).e2e, [spec])
  assert.deepEqual(select(spec).tests, [])
  const docs = select('docs/使用文档.md')
  assert.deepEqual(docs.tests, [])
  assert.deepEqual(docs.e2e, [])
})

test('Git selection combines staged, unstaged, deleted and untracked paths', () => {
  const root = mkdtempSync(join(tmpdir(), 'knowbook-changed-tests-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=.no-hooks', ...args],
    { cwd: root, env, windowsHide: true })
  const write = (name: string, value: string) => writeFileSync(join(root, name), value)
  try {
    git('init', '-q')
    write('edited.ts', 'before')
    write('deleted.ts', 'before')
    git('add', '.')
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'fixture')
    write('staged.ts', 'staged')
    git('add', 'staged.ts')
    write('edited.ts', 'after')
    unlinkSync(join(root, 'deleted.ts'))
    write('新 文件.ts', 'new')
    assert.deepEqual(changedFiles(root).sort(), ['deleted.ts', 'edited.ts', 'staged.ts', '新 文件.ts'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
