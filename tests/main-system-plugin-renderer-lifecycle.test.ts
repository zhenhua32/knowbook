import assert from 'node:assert/strict'
import test from 'node:test'
import { PluginRendererLifecycle } from '../src/main/system-plugin/renderer-lifecycle'

const theme = { pluginId: 'theme-switcher', revisionHash: 'sha256:theme', version: '1', source: '' }
const translator = { ...theme, pluginId: 'document-translator', revisionHash: 'sha256:translator' }

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}

test('a reload during startup re-stages the revision on the new page and skips its replay', async () => {
  const calls: string[] = []
  const lifecycle = new PluginRendererLifecycle<{ id: number }>(
    async (page, input) => { calls.push(`prepare ${page.id} ${input.pluginId}`) },
    async (page, id) => { calls.push(`commit ${page.id} ${id}`) }
  )
  const startup = deferred()
  await lifecycle.loaded({ id: 1 }, async () => {})
  await lifecycle.activate(theme)
  lifecycle.invalidate()
  const replay = lifecycle.loaded({ id: 2 }, async (current, restore) => {
    await startup.promise
    assert.ok(current())
    await restore(theme)
    await restore(translator)
  })
  await lifecycle.loaded({ id: 2 }, async () => { assert.fail('duplicate load') })
  await lifecycle.commit(theme.pluginId, theme.revisionHash)
  startup.resolve()
  await replay
  assert.deepEqual(calls, [
    'prepare 1 theme-switcher', 'prepare 2 theme-switcher', 'commit 2 theme-switcher',
    'prepare 2 document-translator', 'commit 2 document-translator'
  ])
})

test('a superseded renderer cannot commit, fail its replacement or restore the next plugin', async () => {
  const started = deferred(), old = deferred()
  const calls: string[] = []
  const lifecycle = new PluginRendererLifecycle<{ id: number }>(
    async (page, entry) => {
      calls.push(`prepare ${page.id} ${entry.pluginId}`)
      if (page.id === 1) { started.resolve(); await old.promise }
    },
    async (page, id) => { calls.push(`commit ${page.id} ${id}`) }
  )
  const previous = lifecycle.loaded({ id: 1 }, async (current, restore) => {
    await restore(theme)
    assert.equal(current(), false)
    await restore(translator)
  })
  await started.promise
  lifecycle.invalidate()
  await lifecycle.loaded({ id: 2 }, async (_, restore) => {
    await restore(theme)
    await restore(translator)
  })
  old.reject(new Error('old page was destroyed'))
  await previous
  assert.deepEqual(calls, [
    'prepare 1 theme-switcher', 'prepare 2 theme-switcher', 'commit 2 theme-switcher',
    'prepare 2 document-translator', 'commit 2 document-translator'
  ])
})

test('failure in the live page still propagates and a revoked stage cannot commit', async () => {
  const lifecycle = new PluginRendererLifecycle(
    async (_, entry) => { if (entry === theme) throw new Error('initialization failed') },
    async () => { assert.fail('unexpected commit') }
  )
  await assert.rejects(lifecycle.loaded({}, async (_, restore) => restore(theme)), /initialization failed/)
  await lifecycle.activate(translator)
  lifecycle.deactivate(translator.pluginId)
  await assert.rejects(lifecycle.commit(translator.pluginId, translator.revisionHash), /not staged/)
})
