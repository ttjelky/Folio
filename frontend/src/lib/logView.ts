import type { Exchange, LogsArchiveResponse } from './folioApi'

/**
 * What the Log was showing when an article was opened from it, so that coming back finds the same days
 * in the same place. It stays in the memory of this tab: a search is the user's own words and does not
 * belong in an address, which servers write to their logs.
 */
export interface LogView {
  query: string
  pillar: string
  range: '30d' | '90d' | 'all'
  /** How far down the page was. */
  scroll: number
  /** The oldest day that was loaded. */
  through: string
  /** The days themselves, shown at once unless something has changed since (`changes`). */
  archive: LogsArchiveResponse | null
  changes: number
  /** The query is a question from the quick search, to be asked at once. */
  ask: boolean
  /** Questions with their answers. */
  thread: Exchange[]
}

const FRESH: LogView = {
  query: '',
  pillar: 'all',
  range: '30d',
  scroll: 0,
  through: '',
  archive: null,
  changes: 0,
  ask: false,
  thread: [],
}
let view = FRESH

export function recallLogView(): LogView {
  return view
}

export function keepLogView(next: Partial<LogView> | null) {
  view = { ...FRESH, ...next }
}
