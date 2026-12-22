import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { availableParallelism, freemem } from 'node:os'

const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
// Each config imports files outside its include patterns. Let TypeScript
// decide what to recheck, including cross-project imports.
const projects = [
  ['test', 'tsconfig.test.json'],
  ['renderer', 'tsconfig.json'],
  ['node', 'tsconfig.node.json']
]
const flags = process.argv.slice(2)
for (const flag of flags) {
  if (!['--incremental', '--serial', '--watch'].includes(flag)) throw new Error(`Unknown option: ${flag}`)
}
const watch = flags.includes('--watch')
if (watch && flags.includes('--serial')) throw new Error('Watch mode needs one process per project.')
const jobs = watch ? projects.length : flags.includes('--serial') ? 1
  : Math.max(1, Math.min(projects.length, availableParallelism() - 1, Math.floor(freemem() / (2 * 1024 ** 3))))
const children = new Set()
let stopping = false

function stop(code) {
  if (stopping) return
  stopping = true
  projects.length = 0
  for (const child of children) child.kill()
  process.exitCode = code
}
process.once('SIGINT', () => stop(130))
process.once('SIGTERM', () => stop(143))

async function worker() {
  while (projects.length) {
    const [name, config] = projects.shift()
    const args = [tsc, '--noEmit', '-p', config]
    if (flags.includes('--incremental')) {
      args.push('--incremental', '--tsBuildInfoFile', `.tmp/typecheck/${name}.tsbuildinfo`)
    }
    if (watch) args.push('--watch', '--preserveWatchOutput')
    const start = performance.now()
    const child = spawn(process.execPath, args, { stdio: 'inherit', windowsHide: true })
    children.add(child)
    const code = await new Promise(resolve => {
      child.once('error', error => { console.error(error); resolve(1) })
      child.once('close', resolve)
    })
    children.delete(child)
    if (stopping) return
    if (watch) return stop(1)
    console.log(`[typecheck] ${config} ${code === 0 ? '通过' : '失败'} ${((performance.now() - start) / 1000).toFixed(1)}s`)
    if (code !== 0) process.exitCode = 1
  }
}

await Promise.all(Array.from({ length: jobs }, worker))
