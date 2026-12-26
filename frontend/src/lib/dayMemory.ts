import type { DumpDay } from './folioApi'

/**
 * The days the Dump page has already shown since Folio was opened, so that coming back shows them at
 * once while the page asks the server again. They are kept in the memory of this tab only.
 */
const days = new Map<string, DumpDay>()
let changes = 0

const keyFor = (userId: number, date: string) => `${userId}:${date}`

export function recallDay(userId: number, date: string): DumpDay | undefined {
  return days.get(keyFor(userId, date))
}

export function rememberDay(userId: number, date: string, day: DumpDay) {
  days.set(keyFor(userId, date), day)
}

/** Called around every request that changes something: what was remembered may no longer be true. */
export function forgetDays() {
  changes += 1
  days.clear()
}

/** An answer asked for before the latest change may be older than what is on the page. */
export function changesSoFar(): number {
  return changes
}
