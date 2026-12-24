export type Row = { id: string; title: string; path: string; updatedAt: string; parentId: string | null }
export type Chunk = { id: string; text: string; position: number; task: boolean; tags: string[] }
export type Note = Row & { summary: string; links: string[]; chunks: Chunk[] }
export type Query = { query: string; filter: string; focus: string; target: string; page: number; section: number }
export type Result = Row & { snippet: string; tasks: number; degree: number }
export type Node = { id: string; title: string }
export type Edge = { source: string; target: string; kind: 'link' | 'parent' }
export type Snapshot = {
  stats: { total: number; links: number; isolated: number; tasks: number; blocks: number; groups: number }
  hits: Result[]; count: number; page: number; pages: number
  selected: Result | null; passages: Chunk[]; section: number; sections: number
  nodes: Node[]; edges: Edge[]; route: Node[]; tags: string[]
}
export type Command = { op: 'sync'; catalog: Row[]; dirty: string[] }
  | { op: 'batch'; notes: Note[] } | { op: 'build' } | { op: 'query'; query: Query }
export type Pin = { doc: string; block: string; version: string }
export type Project = { id: string; name: string; pins: Pin[] }
export type Evidence = Pin & { title: string; path: string; text: string; position: number; status: 'missing' | 'changed' | 'ok' }
export type Brief = { text: string; refs: number[] }
export type Analysis = { status: 'running' | 'done' | 'failed' | 'cancelled'; message: string; items: Brief[]; key: string }
export type Workspace = {
  projects: { id: string; name: string; count: number }[]
  current: string; evidence: Evidence[]; key: string; ai: string; job: Analysis | null
}
export type Progress = { stage: 'idle' | 'reading' | 'ready' | 'failed'; done: number; total: number; dirty: boolean; revision: number; ms: number }
