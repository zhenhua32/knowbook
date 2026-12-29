import assert from 'node:assert/strict'
import test from 'node:test'
import { PluginQueryGuard } from '../src/main/assistant/plugin-query-guard.ts'
import type { PluginJsonValue } from '../src/shared/plugin-platform.ts'

const success = (value: PluginJsonValue) => ({ status: 'succeeded' as const, value })

test('plugin query guard spots alternating repeated reads even when their order changes', () => {
  const guard = new PluginQueryGuard()
  const snapshot = { workerSource: 'x'.repeat(16_000) }
  const reads: [string, PluginJsonValue][] = [
    ['plugins.inspect', { pluginId: 'copy' }],
    ['plugins.list', {}],
    ['plugins.inspect_capabilities', {}],
    ['plugins.inspect_standard_modules', {}],
    ['plugins.preview_revision', { pluginId: 'copy', revisionId: 'r1' }]
  ]
  for (const [tool, args] of reads) {
    assert.equal(guard.record(tool, args, success(snapshot)), snapshot)
    assert.equal(guard.finishStep(), false)
  }
  for (const [i, readIndex] of [0, 3, 2].entries()) {
    const [tool, args] = reads[readIndex]
    const result = guard.record(tool, args, success({ ...snapshot }))
    assert.ok(result && typeof result === 'object' && !Array.isArray(result) && result.unchanged)
    assert.ok(JSON.stringify(result).length < 256)
    assert.equal(guard.finishStep(), i === 2)
  }
  const nextRun = new PluginQueryGuard()
  assert.equal(nextRun.record('plugins.list', {}, success(snapshot)), snapshot)
})

test('different plugins, revisions, pages and current results are progress, including long previews', () => {
  const guard = new PluginQueryGuard()
  const preview = (args: PluginJsonValue) => guard.record('plugins.preview_revision', args, success('same'))
  const base = { pluginId: 'copy', revisionId: 'r1' }
  assert.equal(preview(base), 'same')
  guard.finishStep()
  assert.notEqual(preview({ revisionId: 'r1', sourceOffset: 0, pluginId: ' copy ' }), 'same')
  assert.equal(guard.finishStep(), false)
  assert.equal(preview({ ...base, pluginId: 'original' }), 'same')
  assert.equal(preview({ ...base, revisionId: 'r2' }), 'same')
  for (let sourceOffset = 100; sourceOffset <= 2000; sourceOffset += 100) {
    assert.equal(preview({ ...base, sourceOffset }), 'same')
    assert.equal(guard.finishStep(), false)
  }
  for (const version of ['a', 'b', 'c', 'a']) {
    const output = { version }
    assert.equal(guard.record('plugins.inspect', { pluginId: 'copy' }, success(output)), output)
    assert.equal(guard.finishStep(), false)
  }
})

test('the whole batch counts once and a write invalidates results even after repeated queries', () => {
  const guard = new PluginQueryGuard()
  const read = () => guard.record('plugins.list', {}, success('list'))
  for (let i = 0; i < 3; ++i) {
    for (let j = 0; j < 5; ++j) read()
    assert.equal(guard.finishStep(), false)
  }
  assert.notEqual(read(), 'list')
  const failure = { status: 'failed' as const, value: { error: 'failed to activate' } }
  assert.equal(guard.record('plugins.activate_revision', {}, failure), failure.value)
  assert.equal(guard.finishStep(), false)
  assert.equal(read(), 'list')
  assert.equal(guard.finishStep(), false)
  for (const tool of ['plugins.define_revision', 'plugins.stop', 'documents.get']) {
    assert.equal(guard.record(tool, {}, success('value')), 'value')
    assert.equal(guard.finishStep(), false)
    assert.equal(read(), 'list')
    assert.equal(guard.finishStep(), false)
  }
})

test('repeated failed reads keep their diagnostics and a recovery resets the streak', () => {
  const guard = new PluginQueryGuard()
  const diagnostics = { status: 'failed' as const, value: { error: 'missing plugin' } }
  for (let i = 0; i < 3; ++i) {
    const args: PluginJsonValue = i === 1 ? { pluginId: 'copy' } : { pluginId: 'copy', limit: 100 }
    assert.equal(guard.record('plugins.read_diagnostics', args, diagnostics), diagnostics.value)
    assert.equal(guard.finishStep(), false)
  }
  assert.equal(guard.record('plugins.read_diagnostics', { pluginId: 'copy' }, success('ready')), 'ready')
  assert.equal(guard.finishStep(), false)
})
