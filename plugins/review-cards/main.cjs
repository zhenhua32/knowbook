'use strict'

/** @typedef {import('../../src/shared/system-plugin-sdk').FullTrustPluginContext} Context */
/** @typedef {import('../../src/shared/system-plugin-sdk').SystemPluginServiceRpcJson} Json */

const { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function dayAfter(days = 0) {
  const now = new Date()
  now.setDate(now.getDate() + days)
  return [String(now.getFullYear()), String(now.getMonth()+1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}

/** @type {import('../../src/shared/system-plugin-sdk').SystemPluginLifecycle<Context>} */
module.exports = {
  activate(api) {
    const root = api.plugin.dataRoot
    const file = join(root, 'reviews.json')
    /** @type {Map<string, string>} */
    let deck = new Map()
    if (existsSync(file)) {
      const entries = JSON.parse(readFileSync(file, 'utf8'))
      if (!Array.isArray(entries) || !entries.every(pair => Array.isArray(pair) && pair.length === 2 &&
        typeof pair[0] === 'string' && typeof pair[1] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pair[1]))) {
        throw new Error('复习记录格式异常，已保留原文件。')
      }
      deck = new Map(entries)
    }

    /** @param {string} id @param {string|null} next */
    function save(id, next) {
      const copy = new Map(deck)
      if (next) copy.set(id, next)
      else copy.delete(id)
      mkdirSync(root, { recursive: true })
      const temp = join(root, randomUUID() + '.tmp')
      try {
        writeFileSync(temp, JSON.stringify([...copy]), { flag: 'wx' })
        renameSync(temp, file)
        deck = copy
      } finally { rmSync(temp, { force: true }) }
    }
    /** @param {Json} input */
    function note(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.documentId !== 'string') throw new Error('请选择笔记。')
      const document = api.documents.get(input.documentId)
      if (!document) throw new Error('这篇笔记已不存在，请刷新复习列表。')
      return document
    }
    function queue() {
      const today = dayAfter()
      const entries = api.documents.list().flatMap(doc => {
        const date = deck.get(doc.id)
        return date ? [{ id: doc.id, title: doc.title, path: doc.path, date }] : []
      }).sort((a,b) => a.date.localeCompare(b.date) || a.path.localeCompare(b.path))
      const due = entries.filter(entry => entry.date <= today)
      return { count: entries.length, due: due.length, card: due[0] ?? null, next: entries[due.length]?.date ?? null }
    }

    api.renderer.handle('queue', queue)
    api.renderer.handle('membership', id => typeof id === 'string' ? deck.get(id) ?? null : null)
    api.renderer.handle('add', input => {
      const id = note(input).id
      if (!deck.has(id)) save(id, dayAfter())
      return deck.get(id) ?? null
    })
    api.renderer.handle('remove', input => {
      save(note(input).id, null)
      return null
    })
    api.renderer.handle('answer', input => {
      const doc = note(input)
      if (!deck.has(doc.id)) throw new Error('这篇笔记已移出复习。')
      const summary = doc.summary.trim()
      const answer = summary && summary !== 'New knowledge node ready for editing.' ? summary :
        doc.blocks.find(b => ['paragraph','text','quote'].includes(b.type) && b.content.trim())?.content.trim()
      if (!answer) return '这篇笔记没有摘要或可展示的段落，请打开原文复习。'
      let length = 0
      for (const { index } of graphemes.segment(answer)) {
        if (length++ === 600) return answer.slice(0, index) + '…'
      }
      return answer
    })
    api.renderer.handle('rate', input => {
      if (!input || typeof input !== 'object' || Array.isArray(input) || ![1, 3, 7].some(days => days === input.days)) {
        throw new Error('请选择 1、3 或 7 天。')
      }
      const id = note(input).id
      if (!deck.has(id) || deck.get(id) !== input.date || String(input.date) > dayAfter()) throw new Error('复习计划已变化，请刷新后重试。')
      save(id, dayAfter(Number(input.days)))
      return queue()
    })
  }
}
