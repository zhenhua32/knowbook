import { copyFileSync, cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { build } from 'esbuild'

// Electron loads the app's package.json and resolves preload and renderer
// relative to app.getAppPath(). Keep this development app separate from out/.
const root = realpathSync(import.meta.dirname + '/..')
if (realpathSync('.') !== root) throw new Error('Run build:fast from the project root.')
const app = resolve(root, '.tmp/electron-fast')
const main = resolve(app, 'out/main')
const renderer = resolve(app, 'out/renderer')
const workers = new Map()

// Match the three electron-vite import queries used by the main process.
// Worker entries are separate CommonJS bundles next to the main entry.
const electronImports = {
  name: 'electron-imports',
  setup(builder) {
    builder.onResolve({ filter: /\?(raw|nodeWorker|modulePath)$/ }, ({ path, resolveDir }) => {
      const [file, query] = path.split('?')
      return { path: resolve(resolveDir, file), namespace: query }
    })
    builder.onLoad({ filter: /.*/, namespace: 'raw' }, ({ path }) => ({
      contents: readFileSync(path), loader: 'text'
    }))
    for (const query of ['nodeWorker', 'modulePath']) {
      builder.onLoad({ filter: /.*/, namespace: query }, ({ path }) => {
        const name = basename(path)
        if (workers.has(name) && workers.get(name) !== path) throw new Error(`Duplicate worker entry: ${name}`)
        workers.set(name, path)
        const file = `require('node:path').join(__dirname, ${JSON.stringify(name + '.cjs')})`
        return { contents: query === 'modulePath' ? `export default ${file}`
          : `export default options => new (require('node:worker_threads').Worker)(${file}, options)` }
      })
    }
  }
}

const node = {
  bundle: true, platform: 'node', target: 'node22', format: 'cjs', packages: 'external',
  tsconfig: 'tsconfig.node.json', outExtension: { '.js': '.cjs' }
}
async function buildMain() {
  const options = {
    ...node, outdir: main, plugins: [electronImports],
    banner: { js: "const __moduleUrl = require('node:url').pathToFileURL(__filename).href;" },
    define: { 'import.meta.url': '__moduleUrl' }
  }
  await build({ ...options, entryPoints: { index: 'src/main/bootstrap.ts' } })
  if (workers.size) await build({ ...options, entryPoints: Object.fromEntries(workers) })
}

const html = readFileSync('src/renderer/index.html', 'utf8')
const entry = '<script type="module" src="./src/main.tsx"></script>'
if (!html.includes(entry)) throw new Error('Update the fast build for the new renderer entry.')
mkdirSync(resolve(root, '.tmp'), { recursive: true })
if (realpathSync('.tmp') !== resolve(root, '.tmp')) throw new Error('Refusing to clean a redirected build directory.')
rmSync(app, { recursive: true, force: true })
await Promise.all([
  buildMain(),
  build({ ...node, entryPoints: ['src/preload/index.ts'], outdir: resolve(app, 'out/preload') }),
  build({
    entryPoints: { index: 'src/renderer/src/main.tsx' }, outdir: renderer, bundle: true,
    platform: 'browser', target: 'chrome134', format: 'esm', splitting: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' }
  })
])
writeFileSync(resolve(renderer, 'index.html'), html.replace(entry,
  '<link rel="stylesheet" href="./index.css"><script type="module" src="./index.js"></script>'))
cpSync('web-clip-extension', resolve(app, 'web-clip-extension'), { recursive: true })
copyFileSync('package.json', resolve(app, 'package.json'))
console.log('本地 Electron 测试包已生成', app)
