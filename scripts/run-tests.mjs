import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'
import electron from 'electron'
import { planChangedTests } from './changed-tests.mjs'

// Restore tests start additional Electron processes and scan SQLite and files.
// On high-core Windows hosts, limit simultaneous test files so those child
// processes can finish within the same per-file and operation deadlines.
const windowsWorkers = process.platform === 'win32'
  ? [`--test-concurrency=${Math.min(8, Math.max(1, availableParallelism() - 1))}`] : []

const args = process.argv.slice(2)
const changed = args[0] === '--changed'
const list = changed && args.includes('--list')
const fullSuite = ['tests/**/*.test.ts', 'tests/**/*.test.tsx']
const options = changed ? [] : args
const files = changed ? planChangedTests(args.slice(1).filter(arg => arg !== '--list'))
  : args.some(arg => !arg.startsWith('-') && /\.test\.tsx?$/.test(arg)) ? [] : fullSuite

// Keep CI's flags (notably --test-shard) before the full globs. A targeted
// invocation must never implicitly append the full suite or run Node discovery.
if (!list && (!changed || files.length)) {
  process.exitCode = await new Promise((resolve, reject) => {
    const child = spawn(electron, [
      '--import', 'tsx', '--test', '--test-timeout=120000', ...windowsWorkers, ...options, ...files
    ], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', windowsHide: true })
    child.once('error', reject)
    child.once('close', code => resolve(code ?? 1))
  })
}
