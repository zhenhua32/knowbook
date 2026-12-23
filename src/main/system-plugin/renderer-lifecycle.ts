import type { SystemPluginRendererActivationInput } from './manager'

type Entry = Readonly<SystemPluginRendererActivationInput>

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function newPage<Frame>() {
  return {
    frame: null as Frame | null,
    loaded: deferred<Frame>(),
    retired: deferred<void>(),
    committed: new Map<string, string>()
  }
}

type Page<Frame> = ReturnType<typeof newPage<Frame>>

/** One registry per top-level document. A WebContents can outlive many registries. */
export class PluginRendererLifecycle<Frame extends object> {
  private page = newPage<Frame>()
  private readonly staged = new Map<string, { input: Entry; page?: Page<Frame> }>()

  constructor(
    private readonly activateFrame: (frame: Frame, input: Entry) => Promise<void>,
    private readonly commitFrame: (frame: Frame, pluginId: string, revisionHash: string) => Promise<void>
  ) {}

  invalidate(): void {
    this.page.retired.resolve()
    this.page = newPage<Frame>()
  }

  get frame(): Frame | null { return this.page.frame }

  /** Pair startup's prepare and commit even if a reload replaces the registry between them. */
  async activate(input: Entry): Promise<void> {
    const stage = { input }
    this.staged.set(input.pluginId, stage)
    await this.prepare(stage)
  }

  private async prepare(stage: { input: Entry; page?: Page<Frame> }): Promise<void> {
    const { input } = stage
    while (this.staged.get(input.pluginId) === stage) {
      const page = this.page
      const frame = await Promise.race([page.loaded.promise, page.retired.promise])
      if (!frame || page !== this.page) continue
      if (this.staged.get(input.pluginId) !== stage) break
      await Promise.race([this.activateFrame(frame, input), page.retired.promise])
      if (page !== this.page) continue
      if (this.staged.get(input.pluginId) !== stage) break
      stage.page = page
      return
    }
    throw new Error('Renderer activation was cancelled.')
  }

  async commit(pluginId: string, revisionHash: string): Promise<void> {
    const stage = this.staged.get(pluginId)
    if (!stage || stage.input.revisionHash !== revisionHash) throw new Error('Renderer revision is not staged.')
    while (this.staged.get(pluginId) === stage) {
      const page = this.page
      if (stage.page !== page || !page.frame) {
        await this.prepare(stage)
        continue
      }
      await Promise.race([this.commitFrame(page.frame, pluginId, revisionHash), page.retired.promise])
      if (page !== this.page) continue
      if (this.staged.get(pluginId) !== stage) break
      page.committed.set(pluginId, revisionHash)
      this.staged.delete(pluginId)
      return
    }
    throw new Error('Renderer commit was cancelled.')
  }

  deactivate(pluginId: string): void {
    this.staged.delete(pluginId)
    this.page.committed.delete(pluginId)
  }

  /** Only the first load notification for a document may start a replay. */
  async loaded(frame: Frame, synchronize: (isCurrent: () => boolean, restore: (entry: Entry) => Promise<void>) => Promise<void>): Promise<void> {
    const page = this.page
    if (page.frame) return
    page.frame = frame
    page.loaded.resolve(frame)
    const isCurrent = () => this.page === page
    await synchronize(isCurrent, async input => {
      if (!isCurrent() || page.committed.get(input.pluginId) === input.revisionHash) return
      await Promise.race([this.activateFrame(frame, input), page.retired.promise])
      if (!isCurrent()) return
      await Promise.race([this.commitFrame(frame, input.pluginId, input.revisionHash), page.retired.promise])
      if (isCurrent()) page.committed.set(input.pluginId, input.revisionHash)
    })
  }
}
