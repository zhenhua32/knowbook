import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KnowbookStore } from '../src/main/database/store'
import { createAiBlockReader } from '../src/main/database/ai-document-context'
import { getDocumentSummarySourceVersion } from '../src/main/ai-service'
import { applySyncedHostCommand } from '../src/main/database/synced-host-final'
import { createRequest, created, editCreatedGroup } from './helpers/synced-host-command-create-fixture'

test('AI prompts keep task state and hierarchy and resolve the actual synced instance without sending its payload', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-ai-content-'))
  const store = new KnowbookStore(join(root, 'kb.db'))
  try {
    const id = store.createDocument(null), db = store.getUnsafeDatabaseHandle()
    store.updateDocument(id, { title: '春季展会', summary: '', blocks: [
      { id: 'parent', type: 'todo', content: '核对展台清单', checked: true, depth: 0 },
      { id: 'child', type: 'numbered-todo', content: '预约搬运车辆', checked: false, depth: 1, parentBlockId: 'parent' },
      { id: 'address', type: 'paragraph', content: '会场设在东区三号楼', checked: false, depth: 0 }
    ] })
    const create = createRequest(db, { documentId: id, selectedRootIds: ['address'] })
    created(applySyncedHostCommand(db, create))
    const detail = store.getDocumentDetail(id)!
    const group = create.action.groupId
    const question = () => store.buildAiPrompt({ documentId: id, prompt: '任务和会场？' })
    const selection = (documentId: string) => store.buildDocumentBlockAiEditPrompt({ documentId, documentTitle: 'Title',
      documentPath: 'Title', documentSummary: '', selectedBlocks: detail.blocks, mode: 'summarize' }, 'Summarize')
    const check = (text: string) => {
      assert.match(text, /\[x\] 核对展台清单/)
      assert.match(text, /\[ \] 预约搬运车辆/)
      assert.match(text, /会场设在东区三号楼/)
      assert.ok(!text.includes(group) && !text.includes('groupId'))
    }
    check(question())
    const { prompt, systemPrompt } = store.prepareAiQuestion({ documentId: id, prompt: '只列出未完成的任务' })
    assert.ok(prompt.endsWith('User request: 只列出未完成的任务'))
    assert.doesNotMatch(prompt, /actionable suggestions/i)
    assert.match(systemPrompt, /\[x\] 表示已完成/)
    assert.match(systemPrompt, /\[ \] 表示未完成/)
    assert.match(systemPrompt, /只列出符合/)
    assert.match(systemPrompt, /未要求建议/)
    check(selection(id))
    const source = store.getAiBlocks(detail)
    check(source.map(block => block.line).join('\n'))
    assert.match(source[1].line, /^  - /)
    check(store.getSemanticSearchCandidates({ query: '春季展会' })[0].content)
    const sources = store.searchRelatedNotes({ query: '会场设在哪里？' })
    assert.deepEqual(sources.map(item => item.documentId), [id])
    assert.match(sources[0].snippet, /会场设在东区三号楼/)
    assert.equal(store.searchRelatedNotes({ query: '会场' })[0]?.documentId, id)
    assert.doesNotMatch(sources[0].snippet, /预约搬运车辆|groupId/)
    assert.deepEqual(store.searchRelatedNotes({ query: '会场设在哪里？', excludeDocumentId: id }), [])
    assert.throws(() => selection(store.createDocument(null)), /同步块|synced block/i)
    const version = getDocumentSummarySourceVersion(detail, source.map(block => block.line))
    editCreatedGroup(db, group)
    const updated = store.getDocumentDetail(id)!
    assert.notEqual(getDocumentSummarySourceVersion(updated, store.getAiBlocks(updated).map(block => block.line)), version)
    assert.match(question(), /东区三号楼 changed/)
    const reference = detail.blocks.find(block => block.type === 'synced-block')!
    const read = createAiBlockReader(db, [reference])
    for (const block of [
      { ...reference, id: 'different-instance' },
      { ...reference, content: 'broken payload' },
      { ...reference, type: 'database-view', content: 'private metadata' }
    ]) {
      const result = read(id, block)
      assert.ok(result.omitted)
      assert.equal(result.content, '')
      assert.ok(!result.line.includes(block.content) && !result.line.includes('东区三号楼'))
    }
    const task = detail.blocks[0]
    assert.match(read(id, { ...task, checked: false }).line, /\[ \] 核对展台清单/)
  } finally { store.destroy(); rmSync(root, { recursive: true, force: true }) }
})
