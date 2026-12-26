import { formatShortDate, shiftIso, todayIso } from './dates'
import { num, t } from './i18n'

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
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${num(Math.abs(value))}`
}

/** "+18.0%", or "×3.2" when that reads better than "+215.4%". */
export function amount(change: Comparison): string {
  if (change.percent <= 100) return `${signed(change.percent)}%`
  return `×${num((change.previous_score + change.points) / change.previous_score)}`
}

/** The date stays in one piece when the line wraps. */
function dateName(change: DayComparison): string {
  return formatShortDate(change.previous_date).replaceAll(' ', '\u00a0')
}

function isYesterday(change: DayComparison, date: string): boolean {
  return date === todayIso() && change.previous_date === shiftIso(date, -1)
}

/** "+18.0% vs yesterday" */
export function dayShort(change: DayComparison, date: string): string {
  const values = { amount: amount(change), date: dateName(change) }
  if (isYesterday(change, date)) {
    return change.points === 0 ? t('Same as yesterday') : t('{amount} vs yesterday', values)
  }
  return change.points === 0 ? t('Same as {date}', values) : t('{amount} vs {date}', values)
}

/** "Stronger than yesterday: +4.5 pts (+18.0%)" */
export function dayLong(change: DayComparison, date: string): string {
  if (change.points === 0) return dayShort(change, date)
  const values = { amount: amount(change), date: dateName(change), points: signed(change.points) }
  if (isYesterday(change, date)) {
    return change.points > 0
      ? t('Stronger than yesterday: {points} pts ({amount})', values)
      : t('Weaker than yesterday: {points} pts ({amount})', values)
  }
  return change.points > 0
    ? t('Stronger than {date}: {points} pts ({amount})', values)
    : t('Weaker than {date}: {points} pts ({amount})', values)
}

/** Only a rise is green; a weaker day stays neutral. */
export function changeTone(change: Comparison | null): string {
  return change && change.points > 0 ? 'is-stronger' : 'is-neutral'
}

export function weekShort(change: Comparison, isThisWeek: boolean): string {
  const values = { amount: amount(change) }
  if (isThisWeek) {
    return change.points === 0 ? t('Same as last week') : t('{amount} vs last week', values)
  }
  return change.points === 0 ? t('Same as the week before') : t('{amount} vs the week before', values)
}

export function weekLong(change: Comparison, isThisWeek: boolean): string {
  if (change.points === 0) return weekShort(change, isThisWeek)
  const values = { amount: amount(change), points: signed(change.points) }
  if (isThisWeek) {
    return change.points > 0
      ? t('Stronger than last week: {points} pts/day ({amount})', values)
      : t('Weaker than last week: {points} pts/day ({amount})', values)
  }
  return change.points > 0
    ? t('Stronger than the week before: {points} pts/day ({amount})', values)
    : t('Weaker than the week before: {points} pts/day ({amount})', values)
}
