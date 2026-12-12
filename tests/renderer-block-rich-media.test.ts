import assert from 'node:assert/strict'
import test from 'node:test'
import { extractBlockMediaSource, extractBlockRichMedia, toBlockRichMediaPreviewUrl } from '../src/renderer/src/utils/blockRichMedia.ts'

test('extractBlockRichMedia collects markdown images, markdown links, and plain urls', () => {
  const media = extractBlockRichMedia([
    '![Cover](file:///tmp/cover.png)',
    'See [Example](https://example.com/post).',
    'Source URL: https://example.com/post',
    'Another file link: file:///tmp/local-image.png'
  ].join('\n'))

  assert.deepEqual(media.images, [
    { alt: 'Cover', url: 'file:///tmp/cover.png' }
  ])
  assert.deepEqual(media.links, [
    { label: 'Example', url: 'https://example.com/post' },
    { label: 'file:///tmp/local-image.png', url: 'file:///tmp/local-image.png' }
  ])
})

test('extractBlockRichMedia ignores unsupported protocols and de-duplicates repeated urls', () => {
  const media = extractBlockRichMedia([
    '![Unsafe](javascript:alert(1))',
    '[Repeat](https://example.com/a)',
    'https://example.com/a',
    'https://example.com/a)',
    '[Local](file:///tmp/local.txt)'
  ].join('\n'))

  assert.equal(media.images.length, 0)
  assert.deepEqual(media.links, [
    { label: 'Repeat', url: 'https://example.com/a' },
    { label: 'Local', url: 'file:///tmp/local.txt' }
  ])
})

test('media captions preserve surrounding prose and omit link-only, image-only and repeated URL labels', () => {
  const media = extractBlockMediaSource('先读 **重点**，再看 [原文](https://example.com)。')
  assert.equal(media.caption, '先读 重点，再看 原文。')
  assert.equal(extractBlockMediaSource('[原文](https://example.com)').caption, undefined)
  assert.equal(extractBlockMediaSource('![预览](https://example.com/cover.png)').caption, undefined)
  assert.equal(extractBlockMediaSource('https://example.com').caption, undefined)
  assert.equal(extractBlockMediaSource('图中 ![测试](https://example.com/test.png) 有说明。').caption, '图中 测试 有说明。')
})

test('toBlockRichMediaPreviewUrl rewrites local file urls to the app preview scheme', () => {
  assert.equal(
    toBlockRichMediaPreviewUrl('file:///C:/Users/example/asset.png'),
    'knowbook-asset://preview/?source=file%3A%2F%2F%2FC%3A%2FUsers%2Fexample%2Fasset.png'
  )
  assert.equal(
    toBlockRichMediaPreviewUrl('https://example.com/asset.png'),
    'https://example.com/asset.png'
  )
})