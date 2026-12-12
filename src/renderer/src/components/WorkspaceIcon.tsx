const paths = {
  folder: 'M3 5h7l2 2h9v12H3ZM3 10h18',
  bookmark: 'M6 3h12v18l-6-4-6 4V3Z',
  appearance: 'M12 3C6 3 2 7 2 12s4 9 9 9c3 0 3-2 2-4s0-3 2-3h3c3 0 4-1 4-4 0-4-5-7-10-7ZM7 12h.5m2-4H10m4-1h.5m3 3h.5',
  controls: 'M3 6h10m4 0h4M3 12h4m4 0h10M3 18h10m4 0h4M13 4h4v4h-4zM7 10h4v4H7zM13 16h4v4h-4z',
  sync: 'M3 10a9 9 0 0 1 16-3l2 2m0-6v6h-6m6 5a9 9 0 0 1-16 3l-2-2m0 6v-6h6',
  update: 'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5',
  document: 'M6 3h8l5 5v13H5V3h1Zm8 0v6h5M8.5 13h7m-7 4h5',
  outline: 'M8.5 5h12m-12 7h12m-12 7h12M3.5 5H4m-.5 7H4m-.5 7H4',
  search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 5 5',
  book: 'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14',
  pen: 'm15 5 4 4m-2-6 4 4L8 20l-5 1 1-5L17 3Z',
  rich: 'M4 8V4h16v4m-8-4v16m-4 0h8',
  markdown: 'M2 6h20v13H2zM5.5 15v-5.5L8 13l2.5-3.5V15M17 9.5V15m-2.5-2.5L17 15l2.5-2.5',
  check: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l2.7 2.7L16 9.4',
  save: 'M4 4h12l4 4v12H4zM8 4v6h7V4M8 20v-6h8v6',
  restore: 'M3 4v6h6M3.5 10a8.5 8.5 0 1 1 1.1 7M12 7.5V12l3 2',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  chevron: 'm6 9 6 6 6-6',
  strong: 'M6.5 4h7a4 4 0 1 1 0 8h-7zm0 8H15a4 4 0 1 1 0 8H6.5z',
  em: 'M10 4h9M5 20h9m.5-16-5 16',
  strike: 'M17 6c-2-3.5-10-3-10 1.5 0 2.6 2.4 3.6 5 4.5m5 3.5c0 5-8 6-11 2M3 12h18',
  underline: 'M6.5 4v7a5.5 5.5 0 1 0 11 0V4M4 20h16',
  highlight: 'm16 3 5 5-10 10-5-5Zm-9 11-4 4 2 2 4-4m4.5 4.5H21',
  code: 'm7 7-5 5 5 5m10-10 5 5-5 5m-3-14-4 18',
  textColor: 'm6 16 6-13 6 13m-9.5-5.5h7',
  backgroundColor: 'm5.5 4 11 11m-3 3H7a4 4 0 0 1-2.8-6.8L12 3.5l8 8-6.5 6.5Zm-9-6.5H20',
  link: 'm9.5 14.5 5-5m-3.1-2.8 2-2a4.25 4.25 0 0 1 6 6l-2 2m-4.8 4.6-2 2a4.25 4.25 0 1 1-6-6l2-2',
  columns: 'M4 4h16c1 0 1 1 1 2v12c0 1 0 2-1 2H4c-1 0-1-1-1-2V6c0-1 0-2 1-2Zm8 0v16',
  table: 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1Zm-1 5h18M3 14.5h18M10 9v11',
  blocks: 'M3 3h7v7H3zM14 14h7v7h-7zM3 14h7v7H3zM17.5 3v7M14 6.5h7',
  sparkles: 'M10 3c1.5 6 2.5 7.5 8 9-5.5 1.5-6.5 3-8 9-1.5-6-2.5-7.5-8-9 5.5-1.5 6.5-3 8-9ZM19 2v6m-3-3h6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l4 2',
  database: 'M4 6a8 3.5 0 1 0 16 0A8 3.5 0 1 0 4 6Zm0 0v12a8 3.5 0 0 0 16 0V6m0 6a8 3.5 0 0 1-16 0',
  open: 'M5 19 19 5M6 5h13v13',
  send: 'm3 3 18 9-18 9 3-9-3-9Zm3 9h15',
  copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  undo: 'M4 4v7h7m-7 0 4-4a7.5 7.5 0 1 1 0 11',
  redo: 'M20 4v7h-7m7 0-4-4a7.5 7.5 0 1 0 0 11',
  panel: 'M3 4h18v16H3ZM15 4v16',
  wide: 'M3 12h18M7 8l-4 4 4 4m10-8 4 4-4 4',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 5v6m4-6v6',
  warning: 'M12 3 2 21h20L12 3ZM12 10v4m0 3.5v.1',
  plus: 'M12 4v16M4 12h16',
  lock: 'M5 10h14v11H5Zm3 0V7a4 4 0 0 1 8 0v3m-4 4v3',
  filter: 'M3 5h18m-15 7h12m-9 7h6',
  sort: 'M7 20V4L3 8m4-4 4 4m6-4v16l4-4m-4 4-4-4',
  group: 'M4 5h16M8 10h12M8 15h12M4 20h16',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  close: 'm6 6 12 12M18 6 6 18'
} as const

export type WorkspaceIconName = keyof typeof paths

export function WorkspaceIcon({ name, size = 16 }: { name: WorkspaceIconName; size?: number }) {
  return (
    <svg className="workspace-icon" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth={name === 'strong' ? 2.7 : 1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
      {name === 'textColor' || name === 'backgroundColor'
        ? <path d="M4 21h16" stroke={name === 'textColor' ? 'var(--kb-accent)' : '#e3a338'} strokeWidth="3" />
        : null}
    </svg>
  )
}
