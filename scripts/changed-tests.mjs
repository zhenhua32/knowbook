import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'

const normalize = path => posix.normalize(path.replaceAll('\\', '/'))
const isTest = path => /^tests\/.*\.test\.tsx?$/.test(path)
const isSpec = path => /^e2e-tests\/.*\.spec\.ts$/.test(path)
const isDoc = path => /\.(md|mdx)$/i.test(path)
const stem = path => path.replace(/\.[cm]?[jt]sx?$/, '')

function gitPaths(root, ...args) {
  return execFileSync('git', ['-c', 'core.safecrlf=false', ...args], { cwd: root, windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .split('\0').filter(Boolean)
}

export function changedFiles(root) {
  // Include both sides of renames and the index even when the worktree undoes a staged edit.
  return [...new Set([
    ...gitPaths(root, 'diff', '--cached', '--no-renames', '--name-only', '-z', '--'),
    ...gitPaths(root, 'diff', '--no-renames', '--name-only', '-z', '--'),
    ...gitPaths(root, 'ls-files', '-z', '--others', '--exclude-standard')
  ])].sort()
}

const smoke = ['tests/project-structure-validation.test.ts', 'tests/functional-smoke.test.ts']
const ipc = ['tests/ipc-channel-contract.test.ts']
const runner = [smoke[0], 'tests/changed-tests.test.ts']
// Walking through these entry points would select hundreds of unrelated tests.
const boundaries = new Map([
  ['src/main/index.ts', ipc],
  ['src/preload/index.ts', [...ipc, 'tests/preload-editor-close-delivery.test.ts']],
  ['src/shared/contracts.ts', [...ipc, ...smoke]],
  ['src/main/database/store.ts', ['tests/main-store.integration.test.ts', 'tests/main-store-migrations.test.ts']],
  ['src/renderer/src/i18n.ts', ['tests/renderer-i18n.test.ts']],
  ['src/renderer/src/App.tsx', ['tests/renderer-low-severity.test.ts']],
  ['scripts/run-tests.mjs', runner],
  ['scripts/changed-tests.mjs', runner],
  ['scripts/typecheck.mjs', runner],
  ['scripts/build-fast.mjs', [smoke[0], 'tests/packaged-runtime-smoke.test.ts']],
  ['package.json', runner]
])

// Include literal source references used by the repository's source-level tests,
// as well as relative imports, dynamic imports, re-exports and tsconfig aliases.
function reverseReferences(sources) {
  const users = new Map()
  for (const [file, source] of sources) {
    // Type-only edges are checked by tsc. Following them through appDomains,
    // for example, would pull database UI tests into an AI hook edit.
    const text = source.replace(/^\s*(?:import|export)\s+type\s+\{[^}]*\}\s+from\s+['"][^'"\r\n]+['"]/gm, '')
    for (const [, ref] of text.matchAll(/['"]((?:\.{1,2}\/|@(?:shared|renderer|main)\/|(?:src|tests|scripts|plugins|web-clip-extension)\/)[^'"\r\n?#]+)(?:\?raw)?['"]/g)) {
      const path = ref.startsWith('.') ? posix.join(posix.dirname(file), ref)
        : ref.replace(/^@renderer\//, 'src/renderer/src/').replace(/^@(main|shared)\//, 'src/$1/')
      const key = stem(path)
      if (!users.has(key)) users.set(key, new Set())
      users.get(key).add(file)
    }
  }
  return users
}

function nearestTests(source, users) {
  const seen = new Set([source])
  let layer = [source]
  const matches = []
  while (layer.length) {
    const next = []
    for (const file of layer) {
      for (const user of users.get(stem(file)) ?? []) {
        if (seen.has(user) || boundaries.has(user)) continue
        seen.add(user)
        if (isTest(user)) matches.push(user)
        else next.push(user)
      }
    }
    // Also include tests importing an affected fixture at this depth.
    layer = matches.length ? next.filter(path => path.startsWith('tests/')) : next
  }
  return matches.sort()
}

export function selectTests(changes, sources) {
  const tests = new Set()
  const e2e = new Set()
  const notes = []
  let users
  for (const file of new Set(changes.map(normalize))) {
    if (isDoc(file) || file.startsWith('test-results/')) continue
    if (isSpec(file)) {
      if (sources.has(file)) e2e.add(file)
      continue
    }
    if (isTest(file) && sources.has(file)) {
      tests.add(file)
      continue
    }
    let matches = boundaries.get(file)
    if (!matches) {
      users ??= reverseReferences(sources)
      matches = nearestTests(file, users)
      if (file.startsWith('plugins/')) {
        const plugin = file.split('/')[1]
        matches.push(...[...sources.keys()].filter(path => isTest(path) && path.includes('-' + plugin + '.test.')))
      }
    } else {
      notes.push(file + ' 为公共入口，按模块选择基础测试')
    }
    const candidates = [...new Set(matches)].filter(test => sources.has(test))
    if (!candidates.length) {
      notes.push(file + ' 未找到直接覆盖，补跑冒烟测试，请按需指定其他用例')
      candidates.push(...smoke.filter(test => sources.has(test)))
    }
    if (candidates.length > 12) {
      notes.push(file + ' 命中 ' + candidates.length + ' 个文件，本地抽查前 12 个，完整验证请用 npm test')
    }
    for (const test of candidates.slice(0, 12)) tests.add(test)
  }
  return { tests: [...tests].sort(), e2e: [...e2e].sort(), notes }
}

export function planChangedTests(paths = []) {
  if (paths.some(path => path.startsWith('-'))) throw new Error('选测仅支持 --list 和仓库内的文件路径')
  const root = process.cwd()
  const changes = paths.length ? paths.map(normalize) : changedFiles(root)
  const sources = new Map()
  if (changes.some(file => !isDoc(file))) {
    const needReferences = changes.some(file => !isDoc(file) && !isTest(file) && !isSpec(file) && !boundaries.has(file))
    const files = gitPaths(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard',
      '--', 'src', 'tests', 'plugins', 'scripts', 'web-clip-extension', 'e2e-tests')
    for (const file of files) {
      if (!/\.[cm]?[jt]sx?$/.test(file) || !existsSync(file)) continue
      sources.set(file, !needReferences || file.startsWith('e2e-tests/') ? '' : readFileSync(file, 'utf8'))
    }
  }
  const { tests, e2e, notes } = selectTests(changes, sources)
  console.log('[本地选测] ' + changes.length + ' 个输入，' + tests.length + ' 个单元或集成测试文件。')
  for (const note of notes) console.log('  ' + note)
  for (const file of tests) console.log('  ' + file)
  if (e2e.length) console.log('本地功能验收请单独运行 npm run test:e2e:fast -- ' + e2e.join(' '))
  return tests
}
