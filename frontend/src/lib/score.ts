import { formatShortDate, shiftIso, todayIso } from './dates'

/** Change against the previous scored day or week. Null when there is nothing to compare with. */
export interface Comparison {
  previous_score: number
  points: number
  percent: number
}

export interface DayComparison extends Comparison {
  previous_date: string
}

// The same formula as `item_points` in backend/journal/models.py, for previews before saving.
const EFFORT_POINTS = [1, 2, 3, 5, 8]

// toFixed treats halves like `round1` on the server; Math.round does not for negative numbers.
const round = (value: number) => Number(value.toFixed(1))

/** Points of an item before its pillar weight: harder work counts more, and so do hours past the second. */
export function basePoints(effort: number, minutes: number | null): number {
  return EFFORT_POINTS[effort - 1] + Math.floor(Math.max(0, (minutes ?? 0) - 120) / 30)
}

export function itemPoints(effort: number, minutes: number | null, weight: number): number {
  return round(basePoints(effort, minutes) * weight)
}

export function compareDay(
  score: number,
  previousScore: number | null,
  previousDate: string | null,
): DayComparison | null {
  if (score <= 0 || !previousScore || !previousDate) return null
  return {
    previous_score: previousScore,
    previous_date: previousDate,
    points: round(score - previousScore),
    percent: round(((score - previousScore) / previousScore) * 100),
  }
}

export function signed(value: number): string {
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}`
}

/** "+18.0%", or "×3.2" when that reads better than "+215.4%". */
export function amount(change: Comparison): string {
  if (change.percent <= 100) return `${signed(change.percent)}%`
  return `×${((change.previous_score + change.points) / change.previous_score).toFixed(1)}`
}

function previousDayName(change: DayComparison, date: string): string {
  const isYesterday = date === todayIso() && change.previous_date === shiftIso(date, -1)
  return isYesterday ? 'yesterday' : formatShortDate(change.previous_date)
}

function short(change: Comparison, name: string): string {
  if (change.points === 0) return `Same as ${name}`
  // The date stays in one piece when the line wraps.
  return `${amount(change)} vs ${name.replace(/ (?=\d)/, '\u00a0')}`
}

function long(change: Comparison, name: string, unit: string): string {
  if (change.points === 0) return `Same as ${name}`
  const verdict = change.points > 0 ? 'Stronger' : 'Weaker'
  return `${verdict} than ${name}: ${signed(change.points)} ${unit} (${amount(change)})`
}

/** "+18.0% vs yesterday" */
export function dayShort(change: DayComparison, date: string): string {
  return short(change, previousDayName(change, date))
}

/** "Stronger than yesterday: +4.5 pts (+18.0%)" */
export function dayLong(change: DayComparison, date: string): string {
  return long(change, previousDayName(change, date), 'pts')
}

/** Only a rise is green; a weaker day stays neutral. */
export function changeTone(change: Comparison | null): string {
  return change && change.points > 0 ? 'is-stronger' : 'is-neutral'
}

export function weekShort(change: Comparison, isThisWeek: boolean): string {
  return short(change, isThisWeek ? 'last week' : 'the week before')
}

export function weekLong(change: Comparison, isThisWeek: boolean): string {
  return long(change, isThisWeek ? 'last week' : 'the week before', 'pts/day')
}
