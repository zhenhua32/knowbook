import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { KnowbookStore } from '../src/main/database/store'

test('natural questions retrieve matching passages only, with reviewed sources bound to the exact preview', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-ai-search-'))
  const store = new KnowbookStore(join(root, 'notes.db'))
  try {
    const write = (id: string, title: string, ...paragraphs: string[]) => {
      store.updateDocument(id, { title, summary: '不相关的摘要标记', blocks: paragraphs.map(content => ({
        type: 'paragraph', content, checked: false, depth: 0
      })) })
      return id
    }
    const documentId = store.createDocument(null)
    const budget = write(store.createDocument(null), '预算备忘', '无关首段', '海棠计划的预算为三万七千元。同行私密标记。', '无关尾段')
    const release = write(store.createDocument(null), '排期', '青岚项目上线时间为四月。')
    const extra = write(store.createDocument(null), '复核', '海棠计划预算确认完成')
    write(store.createDocument(null), '其他项目', '其他项目的预算为五十万元。')
    write(store.createDocument(null), 'English', 'The router search feature ships on Monday.', 'irrelevant')
    const punctuation = write(store.createDocument(null), '网络', '记录了路由器，搜索面板与筛选条件的设计。')
    const literal = write(store.createDocument(null), '通配符', '100% 完成率，使用 _ 下划线。')
    const query = '海棠计划的预算是多少？'
    assert.ok(store.getSemanticSearchCandidates({ query }).some(item => item.documentId === budget))
    const search = (question: string) => store.searchRelatedNotes({ query: question, excludeDocumentId: documentId })
    assert.deepEqual(search('青岚项目上线时间？').map(item => item.documentId), [release])
    assert.equal(search('When will router search ship?')[0].title, 'English')
    assert.equal(search('路由器搜索？')[0]?.documentId, punctuation)
    for (const character of ['%', '_']) {
      assert.deepEqual(search(character).map(item => item.documentId), [literal])
    }
    const titleOnly = search('预算备忘')[0]
    assert.equal(titleOnly.documentId, budget)
    assert.equal(titleOnly.snippet, '')
    assert.equal(search('请问是什么？').length, 0)
    const notes = search(query)
    assert.deepEqual(new Set(notes.map(item => item.documentId)), new Set([budget, extra]))
    const selected = notes.find(item => item.documentId === budget)!
    assert.match(selected.snippet, /三万七千元/)
    assert.doesNotMatch(JSON.stringify(notes), /无关|不相关|私密/)
    const ask = { documentId, prompt: query, reviewedNotes: [{ documentId: budget, contentHash: selected.contentHash! }] }
    const prepare = () => store.prepareAiQuestion(ask, store.searchRelatedNotes({ query, excludeDocumentId: documentId }, ask.reviewedNotes))
    const sent = prepare().prompt
    assert.ok(sent.includes(selected.snippet))
    assert.doesNotMatch(sent, /确认完成|无关|不相关|私密/)
    assert.deepEqual(store.searchRelatedNotes({ query }, []), [])
    assert.ok(!store.searchRelatedNotes({ query, excludeDocumentId: budget }).some(item => item.documentId === budget))
    write(budget, '预算备忘', '海棠计划的预算改为九万元。')
    assert.match(prepare().prompt, /Related workspace context: none/)
  } finally {
    store.destroy()
    rmSync(root, { recursive: true, force: true })
  }
})
