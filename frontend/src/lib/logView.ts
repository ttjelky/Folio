/**
 * What the Log was showing when an article was opened from it, so that coming back finds the same days.
 * It stays in the memory of this tab: a search is the user's own words and does not belong in an address,
 * which servers write to their logs.
 */
export interface LogView {
  query: string
  pillar: string
  range: '30d' | '90d' | 'all'
}

const FRESH: LogView = { query: '', pillar: 'all', range: '30d' }
let view = FRESH

export function recallLogView(): LogView {
  return view
}

export function keepLogView(next: LogView | null) {
  view = next ?? FRESH
}
