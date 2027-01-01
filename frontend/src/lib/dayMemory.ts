import type {
  CalendarMonthResponse,
  DailyLog,
  DumpDay,
  LogsArchiveResponse,
  Pillar,
  ProjectsListResponse,
} from './folioApi'

/**
 * The days the Dump page has already shown since Folio was opened, so that coming back shows them at
 * once while the page asks the server again. They are kept in the memory of this tab only.
 */
const days = new Map<string, DumpDay>()
/** The months of the Calendar, so that they turn without waiting for the server. */
const months = new Map<string, CalendarMonthResponse>()
/** What the other pages have shown, each in its usual view. Another user empties all of this (App.tsx). */
interface Shown {
  log: LogsArchiveResponse
  pillars: Pillar[]
  projects: ProjectsListResponse
  [article: `article-${number}`]: DailyLog
}
let shown: Partial<Shown> = {}
let changes = 0

const keyFor = (userId: number, date: string) => `${userId}:${date}`

export function recallDay(userId: number, date: string): DumpDay | undefined {
  return days.get(keyFor(userId, date))
}

export function rememberDay(userId: number, date: string, day: DumpDay) {
  days.set(keyFor(userId, date), day)
}

export function recallMonth(userId: number, year: number, month: number): CalendarMonthResponse | undefined {
  return months.get(keyFor(userId, `${year}-${month}`))
}

export function rememberMonth(userId: number, data: CalendarMonthResponse) {
  months.set(keyFor(userId, `${data.year}-${data.month}`), data)
}

export function recall<K extends keyof Shown>(what: K): Shown[K] | undefined {
  return shown[what]
}

/** `askedAfter` is `changesSoFar()` from before the request: an answer older than a change is not kept. */
export function remember<K extends keyof Shown>(what: K, answer: Shown[K], askedAfter: number) {
  if (askedAfter === changes) shown = { ...shown, [what]: answer }
}

/** Called around every request that changes something: what was remembered may no longer be true. */
export function forgetDays() {
  changes += 1
  days.clear()
  months.clear()
  shown = {}
}

/** An answer asked for before the latest change may be older than what is on the page. */
export function changesSoFar(): number {
  return changes
}
