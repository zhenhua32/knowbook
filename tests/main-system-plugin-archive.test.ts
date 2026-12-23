import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createStoredZip } from './helpers/stored-zip.ts'
import {
  extractSystemPluginArchive,
  validateSystemPluginArchiveEntry
} from '../src/main/system-plugin-archive.ts'

test('system plugin ZIP extraction accepts one wrapper directory and returns its artifact root', async () => {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'knowbook-system-plugin-zip-'))
  try {
    const archivePath = join(temporaryDirectory, 'weather.zip')
    await writeFile(archivePath, createStoredZip([
      {
        name: 'weather/plugin.json',
        content: JSON.stringify({
          manifestVersion: 3,
          id: 'plugin.weather',
          name: 'Weather',
          version: '1.0.0',
          trust: 'full',
          entries: { main: 'main.cjs' }
        })
      },
      { name: 'weather/main.cjs', content: 'module.exports = {}\n' }
    ]))

    const extracted = await extractSystemPluginArchive({
      archivePath,
      extractionRoot: join(temporaryDirectory, 'imports')
    })

    assert.equal(extracted.entryCount, 2)
    assert.equal(
      extracted.extractedBytes,
      Buffer.byteLength(await readFile(join(extracted.artifactDirectory, 'plugin.json')))
        + Buffer.byteLength('module.exports = {}\n')
    )
    assert.equal(
      await readFile(join(extracted.artifactDirectory, 'main.cjs'), 'utf8'),
      'module.exports = {}\n'
    )
    assert.equal(extracted.artifactDirectory, join(extracted.extractionDirectory, 'weather'))
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
})

test('system plugin ZIP entry validation rejects traversal, encryption, links, and oversized files', () => {
  const valid = {
    fileName: 'plugin/main.cjs',
    uncompressedSize: 42,
    externalFileAttributes: 0,
    isEncrypted: () => false
  }
  assert.equal(validateSystemPluginArchiveEntry(valid), 42)
  assert.equal(validateSystemPluginArchiveEntry({
    ...valid,
    fileName: 'plugin/'
  }), 0)

  for (const fileName of [
    '../escape',
    'plugin/../../escape',
    '/absolute',
    'C:/absolute',
    'plugin\\windows-path',
    'plugin/\0hidden'
  ]) {
    assert.throws(
      () => validateSystemPluginArchiveEntry({ ...valid, fileName }),
      /invalid entry path|escapes the extraction root/
    )
  }
  assert.throws(
    () => validateSystemPluginArchiveEntry({
      ...valid,
      isEncrypted: () => true
    }),
    /encrypted/
  )
  assert.throws(
    () => validateSystemPluginArchiveEntry({
      ...valid,
      externalFileAttributes: 0o120777 << 16
    }),
    /symbolic links/
  )
  assert.throws(
    () => validateSystemPluginArchiveEntry({
      ...valid,
      uncompressedSize: 128 * 1024 * 1024 + 1
    }),
    /too large/
  )
})
