import { getLanguage } from './i18n'

/** All dates follow the timezone from the user's settings, the same one the server uses for "today". */
let userTimezone: string | undefined

export function setUserTimezone(name: string | undefined) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name })
    userTimezone = name
  } catch {
    userTimezone = undefined
  }
}

/** Browsers still report the zone under its old spelling. */
export function currentZoneName(name: string): string {
  return name === 'Europe/Kiev' ? 'Europe/Kyiv' : name
}

export function browserTimezone(): string {
  return currentZoneName(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
}

function partsOf(moment = new Date()): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: userTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(moment)
  return Object.fromEntries(parts.map((part) => [part.type, part.value]))
}

export function todayIso(): string {
  return dayOf(new Date())
}

/** The day of a moment in the user's timezone. */
export function dayOf(moment: Date): string {
  const { year, month, day } = partsOf(moment)
  return `${year}-${month}-${day}`
}

export function currentHour(): number {
  return Number(partsOf().hour)
}

/** From here until the evening Dump only collects notes; the entry is written in the evening or at night. */
const MORNING = 5
export const EVENING = 17

export function isDaytime(hour = currentHour()): boolean {
  return hour >= MORNING && hour < EVENING
}

/** The day Dump writes about: after midnight it is still the one that has just ended. */
export function writingDay(): string {
  return currentHour() < MORNING ? shiftIso(todayIso(), -1) : todayIso()
}

/** Formats a calendar date (YYYY-MM-DD). Noon keeps it on the same day in every timezone. */
export function formatDate(iso: string, options: Intl.DateTimeFormatOptions): string {
  const date = new Date(`${iso}T12:00:00`)
  if (getLanguage() === 'en') return date.toLocaleDateString('en-US', options)
  // "субота, 26 груд. 2026 р." becomes "Субота, 26 груд. 2026": here a date always stands on its own.
  const text = date.toLocaleDateString('uk-UA', options).replace(/\s*р\.$/, '')
  return text[0].toUpperCase() + text.slice(1)
}

export function formatShortDate(iso: string): string {
  return formatDate(iso, { month: 'short', day: 'numeric' })
}

export function shiftIso(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
