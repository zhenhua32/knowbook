import type Database from 'better-sqlite3'
import { isTaskBlockType } from '../../shared/blockTypes'
import type { DocumentBlockDraft } from '../../shared/contracts'
import type { SyncedGroupSnapshot } from '../../shared/synced-blocks'
import { parseSyncedBlockPayload, SyncedValidationError } from '../../shared/syncedBlockValidation'
import { getSyncedGroupSnapshots } from './synced-blocks-read'

type SourceBlock = Pick<DocumentBlockDraft, 'id' | 'type' | 'content' | 'depth'> & { checked: boolean | number }
export interface AiBlockText {
  /** Visible prose only, for the summary length threshold. */
  content: string
  line: string
  omitted: boolean
}

function plainBlock(block: SourceBlock, offset = 0): AiBlockText {
  const type = block.type.trim() || 'paragraph'
  const prefix = '  '.repeat(Math.min(100, Math.max(0, block.depth + offset))) + '- [' + type + ']'
  if (type === 'database-view' || type === 'synced-block') {
    return { content: '', line: prefix + ' (content unavailable, omitted)', omitted: true }
  }
  const task = isTaskBlockType(type) ? (block.checked ? '[x] ' : '[ ] ') : ''
  return { content: block.content, line: (prefix + ' ' + task + block.content).trimEnd(), omitted: false }
}

/** Resolve each group once. A selection from the renderer is not proof that
 * the shared content belongs to this document or to the supplied instance. */
export function createAiBlockReader(db: Database.Database, blocks: readonly SourceBlock[]) {
  const groups = new Map<string, string>()
  const instances = new Map<string, { documentId: string; snapshot: SyncedGroupSnapshot }>()
  for (const block of blocks) {
    if (block.type.trim() !== 'synced-block' || groups.has(block.content)) continue
    try {
      groups.set(block.content, parseSyncedBlockPayload(block.content).groupId)
    } catch (error) {
      if (!(error instanceof SyncedValidationError)) throw error
    }
  }
  if (groups.size) {
    const groupIds = Array.from(new Set(groups.values()))
    for (const item of getSyncedGroupSnapshots(db, { groupIds }).items) {
      if (item.status !== 'ready') continue
      for (const instance of item.snapshot.instances) {
        instances.set(instance.instanceId, { documentId: instance.hostDocumentId, snapshot: item.snapshot })
      }
    }
  }
  return (documentId: string, block: SourceBlock): AiBlockText => {
    if (block.type.trim() !== 'synced-block') return plainBlock(block)
    const instance = block.id && instances.get(block.id)
    if (!instance || instance.documentId !== documentId || instance.snapshot.groupId !== groups.get(block.content)) {
      return plainBlock(block)
    }
    const children = instance.snapshot.blocks.map(child => plainBlock(child, block.depth))
    return {
      content: children.map(child => child.content).join('\n'),
      line: children.map(child => child.line).join('\n'),
      omitted: children.some(child => child.omitted)
    }
  }
}
