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

function nowParts(): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: userTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date())
  return Object.fromEntries(parts.map((part) => [part.type, part.value]))
}

export function todayIso(): string {
  const { year, month, day } = nowParts()
  return `${year}-${month}-${day}`
}

export function currentHour(): number {
  return Number(nowParts().hour)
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
