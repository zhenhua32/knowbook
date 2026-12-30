import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { KnowbookStore } from '../database/store'
import type {
  PluginWorkflow, PluginWorkflowAction, PluginWorkflowProgress, PluginWorkflowRef, WorkflowAuthorizationReview,
  WorkflowAutomationStatus, WorkflowRunRecord, WorkflowTrigger, WorkflowTriggerInput
} from '@shared/plugin-workflow'

export interface WorkflowAutomationOptions {
  approvalPath: string
  changed?: (id: string) => void
  now?: () => number
  available?: () => boolean
  admit?: (job: () => Promise<void>) => Promise<void>
}

interface Host {
  plan: (ref: PluginWorkflowRef) => { workflow: PluginWorkflow; actions: PluginWorkflowAction[]; grants: string[] }
  busy: () => boolean
  hasGrant: (pluginId: string, grantSetId: string) => boolean
  execute: (ref: PluginWorkflowRef, documentId: string | undefined, valid: () => boolean) => Promise<PluginWorkflowProgress[]>
}

type Approval = WorkflowTriggerInput & { nonce: string; fingerprint: string }
type Active = { approval: Approval; nextRunAt?: number; owners?: { pluginId: string; grantSetId: string }[] }
type Source = WorkflowRunRecord['source']

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function triggerFor(raw: WorkflowTrigger, needsDocument: boolean): WorkflowTrigger {
  const fields = raw?.type === 'interval' ? ['type', 'minutes', 'documentId']
    : raw?.type === 'document.updated' ? ['type', 'documentId'] : ['type']
  if (!raw || Object.keys(raw).some(key => !fields.includes(key))) throw new Error('Invalid trigger scope.')
  if (raw.type === 'document.created') return { type: raw.type }
  const id = raw.documentId
  if (id !== undefined && (typeof id !== 'string' || !id || id.length > 500)) throw new Error('Invalid document.')
  if (raw.type === 'document.updated') return { type: raw.type, ...(id ? { documentId: id } : {}) }
  if (raw.type !== 'interval' || !Number.isInteger(raw.minutes) || raw.minutes < 1 || raw.minutes > 1440 ||
      needsDocument !== !!id) throw new Error('Invalid interval or document scope.')
  return { type: raw.type, minutes: raw.minutes, ...(id ? { documentId: id } : {}) }
}

/** Only opaque review digests live outside the database. Restoring or editing app_settings
 * cannot grant execution. Replacement/revocation invalidates even earlier copies of the row. */
class LocalApprovals {
  constructor(private readonly path: string) {}

  private read(): Map<string, string> {
    if (!existsSync(this.path)) return new Map()
    const file = lstatSync(this.path)
    if (!file.isFile() || file.size > 64_000) throw new Error('Invalid workflow approvals.')
    const text = readFileSync(this.path, 'utf8')
    let rows: unknown
    try { rows = JSON.parse(text) } catch { return new Map() }
    if (!Array.isArray(rows) || rows.length > 100 || rows.some(row => !Array.isArray(row) || row.length !== 2 ||
      row.some(value => typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)))) return new Map()
    return new Map<string, string>(rows)
  }

  matches(key: string, raw: string) {
    return this.read().get(digest(key)) === digest([key, raw])
  }

  update(key: string, raw?: string) {
    const rows = this.read()
    if (raw) rows.set(digest(key), digest([key, raw]))
    else if (!rows.delete(digest(key))) return
    const temp = this.path + '.' + randomUUID()
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
    try {
      writeFileSync(temp, JSON.stringify([...rows]), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(temp, this.path)
    } finally { rmSync(temp, { force: true }) }
  }
}

export class WorkflowAutomation {
  private readonly approvals?: LocalApprovals
  private readonly active = new Map<string, Active>()
  private readonly queue = new Map<string, { item: Active; documentId?: string }>()
  private pending?: { requestId: string; expires: number; approval: Approval; title?: string }
  private timer?: ReturnType<typeof setInterval>
  private draining = false
  private readonly now: () => number
  private readonly prefix: string

  constructor(private readonly store: KnowbookStore, private readonly key: string,
    private readonly host: Host, private readonly options?: WorkflowAutomationOptions) {
    this.prefix = key + '.approval.'
    if (options) this.approvals = new LocalApprovals(options.approvalPath)
    this.now = options?.now ?? Date.now
  }

  /** Start only after workspace installations and their existing grants have been restored. */
  start(paused = false) {
    if (!this.approvals || this.timer) return
    // Safe mode must still show existing authorizations and allow permanent revocation.
    if (!paused) {
      this.timer = setInterval(() => this.tick(), 1000)
      this.timer.unref()
    }
    const rows = this.store.getSettingsByPrefix(this.prefix)
    for (const [key, raw] of Object.entries(rows)) {
      const id = key.slice(this.prefix.length)
      try {
        if (!this.approvals.matches(key, raw)) continue
        const approval: Approval = JSON.parse(raw)
        if (approval.id !== id) throw new Error('Invalid workflow identity.')
        this.schedule(approval)
      } catch {
        // An unreadable local review is never a permit. Other workflows remain independent.
      }
    }
    this.refresh()
  }

  stop(restored = false) {
    clearInterval(this.timer)
    this.timer = undefined
    this.pending = undefined
    this.queue.clear()
    this.active.clear()
    if (restored && this.options) rmSync(this.options.approvalPath, { force: true })
  }

  private allowed() {
    return !!this.timer && (this.options?.available?.() ?? true)
  }

  private inspect(input: WorkflowTriggerInput) {
    const plan = this.host.plan(input)
    const trigger = triggerFor(input.trigger, plan.actions.some(action => action.needsDocument))
    const documentId = 'documentId' in trigger ? trigger.documentId : undefined
    const doc = documentId ? this.store.getDocumentSnapshot(documentId) : null
    if (documentId && !doc) throw new Error('Document unavailable.')
    const owners = plan.actions.map((action, i) => ({ pluginId: action.pluginId, grantSetId: plan.grants[i] }))
    return { trigger, owners, title: doc?.path, fingerprint: digest([this.key, plan]), actions: plan.actions, steps: plan.workflow.steps }
  }

  prepare(input: WorkflowTriggerInput): WorkflowAuthorizationReview {
    this.pending = undefined
    if (!this.allowed()) throw new Error('Automatic workflows unavailable.')
    const { trigger, title, fingerprint, actions, steps } = this.inspect(input)
    const { id, version } = input
    const requestId = randomUUID()
    this.pending = { requestId, expires: this.now() + 120_000, title,
      approval: { id, version, nonce: randomUUID(), trigger, fingerprint } }
    return { id, version, trigger, documentTitle: title, actions, steps, requestId }
  }

  resolve(input: { requestId: string; decision: 'confirm' | 'cancel' }) {
    const pending = this.pending
    if (!pending || pending.requestId !== input?.requestId) throw new Error('Review unavailable.')
    this.pending = undefined
    if (input.decision === 'cancel') return
    if (!this.allowed() || input.decision !== 'confirm' || this.now() >= pending.expires || !this.approvals) {
      throw new Error('Review expired.')
    }
    const { approval } = pending
    const current = this.inspect(approval)
    if (current.fingerprint !== approval.fingerprint || current.title !== pending.title) throw new Error('Workflow changed.')
    const key = this.prefix + approval.id
    const raw = JSON.stringify(approval)
    this.active.delete(approval.id)
    this.approvals.update(key, raw)
    this.store.saveSetting(key, raw)
    this.schedule(approval)
  }

  revoke(ref: PluginWorkflowRef) {
    const item = this.active.get(ref.id)
    if (item && item.approval.version !== ref.version) throw new Error('Workflow changed.')
    this.invalidate(ref.id, false, 'revoked')
  }

  invalidate(id: string, remove = false, status: 'revoked' | 'invalidated' = 'invalidated') {
    if (this.pending?.approval.id === id) this.pending = undefined
    const item = this.active.get(id)
    const key = this.prefix + id
    // Either deletion breaks the two-part authorization. A locked local file must
    // never prevent removal of the database record, or vice versa.
    let cleared = false
    try {
      this.approvals?.update(key)
      cleared = !!this.approvals
    } catch { /* Still try the independent database copy. */ }
    try {
      this.store.deleteSetting(key)
    } catch (error) {
      if (!cleared) throw error
    }
    this.active.delete(id)
    if (remove) this.store.deleteSetting(this.key + '.history.' + id)
    else if (item) this.record(id, item.approval.trigger.type, status)
  }

  status(ref: PluginWorkflowRef): WorkflowAutomationStatus {
    const item = this.active.get(ref.id)
    const paused = !this.allowed()
    const enabled = !!item && item.approval.version === ref.version && (paused || this.valid(item))
    const trigger = enabled ? item?.approval.trigger : undefined
    const doc = trigger && 'documentId' in trigger && trigger.documentId
    return { enabled, paused, trigger, nextRunAt: enabled && !paused ? item?.nextRunAt : undefined,
      documentTitle: doc ? this.store.getDocumentSnapshot(doc)?.path : undefined, history: this.history(ref.id) }
  }

  refresh() {
    if (!this.allowed()) return
    // Assistant streaming also emits catalog notifications. Check the in-memory
    // owner first. Execution always verifies both durable receipts and the full plan.
    for (const item of this.active.values()) {
      if (!item.owners?.every(o => this.host.hasGrant(o.pluginId, o.grantSetId))) this.valid(item)
    }
  }

  private schedule(approval: Approval) {
    const trigger = approval.trigger
    const nextRunAt = trigger.type === 'interval' ? this.now() + trigger.minutes * 60_000 : undefined
    this.active.set(approval.id, { approval, nextRunAt })
  }

  private valid(item: Active) {
    const { approval } = item
    if (!this.allowed() || this.active.get(approval.id) !== item) return false
    try {
      const key = this.prefix + approval.id
      const raw = this.store.getSettingPublic(key)
      if (raw && raw === JSON.stringify(approval) && this.approvals?.matches(key, raw)) {
        const checked = this.inspect(approval)
        if (checked.fingerprint === approval.fingerprint) {
          item.owners = checked.owners
          return true
        }
      }
    } catch { /* Missing documents, permissions and actions all fail closed. */ }
    try { this.invalidate(approval.id) } catch { this.active.delete(approval.id) }
    return false
  }

  handleEvent(event: { type: 'document.created' | 'document.updated'; documentId: string; originPluginId?: string }) {
    if (!this.allowed() || event.originPluginId || (event.type !== 'document.created' && event.type !== 'document.updated')) return
    for (const item of this.active.values()) {
      const rule = item.approval.trigger
      if (rule.type === event.type && (!('documentId' in rule) || !rule.documentId || rule.documentId === event.documentId)) {
        this.enqueue(item, event.documentId)
      }
    }
  }

  tick() {
    if (!this.allowed()) return
    const now = this.now()
    for (const item of this.active.values()) {
      const rule = item.approval.trigger
      if (rule.type !== 'interval' || item.nextRunAt === undefined || item.nextRunAt > now) continue
      item.nextRunAt = now + rule.minutes * 60_000
      this.enqueue(item, rule.documentId)
    }
  }

  private enqueue(item: Active, documentId?: string) {
    const key = JSON.stringify([item.approval.nonce, documentId])
    if (this.queue.size >= 100) {
      this.record(item.approval.id, item.approval.trigger.type, 'busy')
      return
    }
    this.queue.set(key, { item, documentId })
    if (this.draining) return
    this.draining = true
    setImmediate(() => { void this.drain() })
  }

  private async drain() {
    try {
      for (const [key, { item, documentId }] of this.queue) {
        this.queue.delete(key)
        const { id, trigger } = item.approval
        if (!this.valid(item)) continue
        const operation = async () => {
          if (this.host.busy()) return this.record(id, trigger.type, 'busy')
          if (documentId && !this.store.getDocumentSnapshot(documentId)) return this.record(id, trigger.type, 'unavailable')
          const result = await this.host.execute(item.approval, documentId, () => this.valid(item))
          this.recordResult(id, trigger.type, result)
        }
        try {
          if (this.options?.admit) await this.options.admit(operation)
          else await operation()
        } catch {
          this.record(id, trigger.type, 'interrupted')
        }
      }
    } finally { this.draining = false }
  }

  recordResult(id: string, source: Source, result: PluginWorkflowProgress[]) {
    const issue = result.find(step => step.state === 'error' || step.state === 'unavailable' || step.state === 'stopped')
    const status = !issue ? 'success' : issue.state === 'error' ? 'failed'
      : issue.state === 'unavailable' ? 'unavailable' : 'interrupted'
    const message = issue?.preview ?? ''
    const reason = /not granted|permission|denied|权限/i.test(message) ? 'permission'
      : /timed? ?out|超时/i.test(message) ? 'timeout' : undefined
    this.record(id, source, status, issue ? issue.index + 1 : undefined, reason)
  }

  private history(id: string): WorkflowRunRecord[] {
    try {
      const records = JSON.parse(this.store.getSettingPublic(this.key + '.history.' + id) ?? '[]')
      if (!Array.isArray(records)) return []
      return records.slice(0, 20).filter(r => r && Number.isSafeInteger(r.time) &&
        ['manual', 'interval', 'document.updated', 'document.created'].includes(r.source)
        && ['success', 'failed', 'unavailable', 'busy', 'revoked', 'invalidated', 'interrupted'].includes(r.status)
        && (r.step === undefined || Number.isInteger(r.step)))
    } catch { return [] }
  }

  private record(id: string, source: Source, status: WorkflowRunRecord['status'], step?: number, reason?: WorkflowRunRecord['reason']) {
    // Do not persist outputs, plugin error text, document contents, paths, or credentials.
    try {
      const records = [{ time: this.now(), source, status, step, reason }, ...this.history(id)].slice(0, 20)
      this.store.saveSetting(this.key + '.history.' + id, JSON.stringify(records))
      this.options?.changed?.(id)
    } catch { console.warn('Workflow history could not be saved.') }
  }
}
