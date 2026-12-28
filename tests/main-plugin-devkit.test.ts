import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { inspectProject, readV2Project } from '../scripts/plugin-dev/project'
import { scaffoldPlugin } from '../scripts/plugin-dev/scaffold'
import { renderPreview, watchProject } from '../scripts/plugin-dev/preview'
import { QuickJsWasiPluginRealm } from '../src/main/plugin-platform/quickjs-realm'
import { ui } from '../src/shared/plugin-dev-sdk'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'kb-plugin-dev-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return join(root, 'sample')
}

test('generated dashboard uses the host ViewSpec renderer and runs in the isolated host as generated', async t => {
  const directory = await fixture(t)
  await scaffoldPlugin('v2', directory, 'demo.focus')
  const report = await inspectProject(directory)
  assert.equal(report.id, 'demo.focus')
  assert.equal(report.views.length, 1)
  assert.match(renderPreview(report), /data-plugin-slot="workspace.dashboard"/)
  assert.match(renderPreview(report), /开始专注/)
  await assert.rejects(scaffoldPlugin('v3', directory), /目标目录已存在/)
  const pkg = await readV2Project(directory)
  const identity = { pluginId: pkg.manifest.id, revisionId: pkg.revisionId, runId: 'test', grantSetId: 'test',
    scope: { kind: 'workspace' as const, workspaceId: 'test' } }
  const calls: string[] = []
  const realm = await QuickJsWasiPluginRealm.create({ identity, package: pkg, callCapability: async (_, call) => {
    calls.push(call.capability)
    return null
  } })
  try {
    const active = await realm.activate()
    assert.equal(active.contributions.length, report.views.length)
    assert.deepEqual(active.contributions[0].value, report.views[0].value)
    realm.validateHandlers(['focus.start'])
    const owner = { ...identity, epoch: 1 }
    realm.commit(owner)
    await realm.invokeHandler(owner, 'focus.start', {}, new AbortController().signal)
    assert.deepEqual(calls, ['ui.notify'])
  } finally { await realm.dispose() }
})

test('diagnostics use the host manifest, asset and QuickJS checks without running the project', async t => {
  const directory = await fixture(t)
  await scaffoldPlugin('v2', directory)
  const file = (name: string, text: string) => writeFile(join(directory, name), text)
  await file('worker.js', "import fs from 'node:fs'")
  await assert.rejects(inspectProject(directory), /forbidden-import/)
  await file('worker.js', 'const broken = ;')
  await assert.rejects(inspectProject(directory), /worker.js:1:/)
  await file('worker.js', "throw new Error('should not run')")
  const dangerous = '<script>alert(42)</script>'
  await file('views.json', JSON.stringify(ui.layout(ui.slot('settings.sections', 'safe', ui.text(dangerous)))))
  const html = renderPreview(await inspectProject(directory))
  assert.match(html, /&lt;script&gt;/)
  assert.ok(!html.includes(dangerous))
  await file('views.json', JSON.stringify(ui.layout(ui.slot('settings.sections', 'icon', { type: 'image', asset: 'a.png', alt: 'image' }))))
  await assert.rejects(inspectProject(directory), /views.json.*missing/)
  await mkdir(join(directory, 'assets'))
  await file('assets/a.png', 'png')
  assert.match(renderPreview(await inspectProject(directory)), /data:image\/png;base64/)
  try {
    await link(join(directory, 'worker.js'), join(directory, 'assets', 'copy.js'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    t.diagnostic('Hard links unavailable in this sandbox, checking a non-regular worker path instead.')
    await rm(join(directory, 'worker.js'))
    await mkdir(join(directory, 'worker.js'))
  }
  await assert.rejects(inspectProject(directory), /链接/)
})

test('Full Trust editor scaffold is inspected by content hash without loading its entry', async t => {
  const directory = await fixture(t)
  await scaffoldPlugin('v3', directory)
  const entry = join(directory, 'renderer.cjs')
  assert.match(await readFile(entry, 'utf8'), /replaceSelection/)
  const initial = await inspectProject(directory)
  assert.equal(initial.schemaVersion, 3)
  assert.equal(initial.views.length, 0)
  await writeFile(entry, "throw new Error('must not evaluate')")
  assert.notEqual((await inspectProject(directory)).hash, initial.hash)
  await writeFile(entry, 'module.exports = ;')
  await assert.rejects(inspectProject(directory), /renderer.cjs:1:/)
})

test('watch retains the last good view for syntax errors and recovers on save', async t => {
  const dir = await fixture(t)
  await scaffoldPlugin('v2', dir)
  const session = await watchProject(dir, () => {})
  try {
    const url = new URL(session.url)
    assert.equal(url.hostname, '127.0.0.1')
    assert.equal((await fetch(new URL('/worker.js', url))).status, 404)
    assert.equal((await fetch(url, { method: 'POST' })).status, 404)
    const snapshot = async () => (await fetch(url)).text()
    async function updated(contains: string) {
      for (let i = 0; i < 100; i++) {
        const html = await snapshot()
        if (html.includes(contains)) return html
        await delay(50)
      }
      throw new Error('watch output did not contain ' + contains)
    }
    const file = join(dir, 'views.json')
    assert.match(await snapshot(), /开始专注/)
    await writeFile(file, '{')
    assert.match(await updated('检查未通过'), /开始专注/)
    await writeFile(file, JSON.stringify(ui.layout(ui.slot('settings.sections', 'status', ui.text('已修正')))))
    assert.doesNotMatch(await updated('已修正'), /检查未通过|开始专注/)
  } finally { session.close() }
})
