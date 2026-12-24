'use strict'

/** @typedef {import('../../src/shared/system-plugin-sdk').FullTrustPluginContext} Context */

/** @param {Date} date */
function dateKey(date) {
  const pad = (/** @type {number} */ number) => String(number).padStart(2, '0')
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
}

/** @param {string} type @param {string} content */
const block = (type, content) => ({ type, content, checked: false, depth: 0 })

/** @param {string} title */
const section = title => [block('heading-2', title), block('text', '')]

/** @type {import('../../src/shared/system-plugin-sdk').SystemPluginLifecycle<Context>} */
module.exports = {
  activate(api) {
    function today() {
      const day = dateKey(new Date())
      const title = day + ' · 每日笔记'
      const note = api.documents.list().find(item => item.parentId === null && item.title === title)
      return { day, title, id: note?.id ?? null }
    }
    api.renderer.handle('today', today)
    api.renderer.handle('create', async input => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('请选择笔记模板。')
      const { template, day } = input
      if (template !== 'plan' && template !== 'journal' && template !== 'review') throw new Error('未知的笔记模板。')
      const current = today()
      if (day !== current.day) throw new Error('日期已变化，请刷新今日笔记后重试。')
      if (input.expectedId && input.expectedId !== current.id) throw new Error('今日笔记已移动、改名或删除，请刷新后重试。')
      if (current.id) return { ...current, created: false }
      const blocks = template === 'plan'
        ? [block('heading-2', '今日重点'), block('todo', '最重要的一件事'), ...section('随手记'), ...section('明日跟进')]
        : template === 'review'
          ? [...section('今天完成了什么？'), ...section('有什么新发现？'), ...section('下次可以怎么做？')]
          : [block('text', '')]
      const saved = await api.documents.create({ title: current.title, summary: '', blocks })
      return { day, id: saved.id, title: saved.title, created: true }
    })
  }
}
