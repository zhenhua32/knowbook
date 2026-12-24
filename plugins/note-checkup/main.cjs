'use strict'

/** @typedef {import('../../src/shared/system-plugin-sdk').FullTrustPluginContext} Context */

const { setImmediate: yieldToHost } = require('node:timers/promises')
const words = new Intl.Segmenter(undefined, { granularity: 'word' })
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** @param {string} text */
function excerpt(text) {
  let length = 0
  for (const { index } of graphemes.segment(text)) {
    if (length++ === 42) return text.slice(0, index) + '…'
  }
  return text
}

/** @param {import('../../src/shared/contracts').DocumentDetail} note */
async function inspect(note) {
  /** @type {{position: number, title: string, excerpt: string}[]} */
  const issues = []
  let wordCount = 0, done = 0, tasks = 0, skipped = 0, total = 0
  /** @param {number} position @param {string} title @param {string} [text] */
  function flag(position, title, text = '') {
    total++
    if (issues.length < 50) issues.push({ position, title, excerpt: excerpt(text) })
  }
  if (!note.summary.trim() || note.summary.trim() === 'New knowledge node ready for editing.') flag(0, '还没有摘要')
  let level = 0
  const seen = new Map()
  // Let the Electron main process handle other work during long reports.
  let segments = 0
  for (const [index, block] of note.blocks.entries()) {
    const heading = /^heading-([1-6])$/.exec(block.type)
    if (!heading && !['text', 'paragraph', 'quote', 'todo', 'numbered-todo', 'bulleted-list', 'numbered-list'].includes(block.type)) {
      skipped++
      continue
    }
    const text = block.content.trim().replace(/\s+/g, ' ')
    const position = index + 1
    if (heading) {
      const next = Number(heading[1])
      if (!text) flag(position, '空标题')
      if (level && next > level + 1) flag(position, '标题从 H' + level + ' 跳到了 H' + next, text)
      level = next
    }
    if (block.type === 'todo' || block.type === 'numbered-todo') {
      tasks++
      if (block.checked) done++
    }
    for (const part of words.segment(text)) {
      if (part.isWordLike) wordCount++
      if (++segments % 4096 === 0) await yieldToHost()
    }
    if (block.type === 'text' || block.type === 'paragraph') {
      let length = 0
      for (const _char of text) if (++length > 300) break
      if (length > 300) flag(position, '段落超过 300 个字符，建议拆分', text)
      if (length >= 12) {
        const previous = seen.get(text)
        if (previous) flag(position, '与第 ' + previous + ' 块内容重复', text)
        else seen.set(text, position)
      }
    }
  }
  return { title: note.title, wordCount, done, tasks, total, issues, skipped }
}

/** @type {import('../../src/shared/system-plugin-sdk').SystemPluginLifecycle<Context>} */
module.exports = {
  activate(api) {
    api.renderer.handle('inspect', input => {
      if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.documentId !== 'string') throw new Error('请先打开文档。')
      const note = api.documents.get(input.documentId)
      if (!note) throw new Error('文档不存在或已被删除。')
      return inspect(note)
    })
  }
}
