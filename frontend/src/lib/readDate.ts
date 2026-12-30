import { shiftIso, todayIso } from './dates'

/** Beginnings of the month names; "жовтня" and "жовтень" share theirs. */
const MONTHS = [
  ['jan', 'січ'], ['feb', 'лют'], ['mar', 'бер'], ['apr', 'кві'], ['may', 'тра'], ['jun', 'чер'],
  ['jul', 'лип'], ['aug', 'сер'], ['sep', 'вер'], ['oct', 'жов'], ['nov', 'лис'], ['dec', 'гру'],
]
const DAYS_AGO: Record<string, number> = { today: 0, yesterday: 1, сьогодні: 0, вчора: 1, учора: 1, позавчора: 2 }

/** A day typed in words or numbers; without a year the latest one. Null for the future and for anything else. */
export function readDate(typed: string): string | null {
  const text = typed.trim().toLowerCase().replace(/\s*(р\.?|року)$/, '')
  const today = todayIso()
  if (text in DAYS_AGO) return shiftIso(today, -DAYS_AGO[text])

  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (match) return fits(match[1], match[2], match[3], today)
  match = text.match(/^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?\.?$/)
  if (match) return fits(match[3], match[2], match[1], today)
  match = text.match(/^(\d{1,2})\s+(\p{L}{3,})\.?(?:,?\s+(\d{4}))?$/u)
  const named = match ? [match[1], match[2], match[3]] : text.match(/^(\p{L}{3,})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/u)
  if (!named) return null
  const [day, word, year] = match ? named : [named[2], named[1], named[3]]
  const month = MONTHS.findIndex((names) => names.includes(word.slice(0, 3))) + 1
  return month ? fits(year, String(month), day, today) : null
}

function fits(year: string | undefined, month: string, day: string, today: string): string | null {
  const rest = `${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  const thisYear = Number(today.slice(0, 4))
  const full = year && (year.length === 2 ? `20${year}` : year)
  const iso = full ? `${full}-${rest}` : `${thisYear}-${rest}` <= today ? `${thisYear}-${rest}` : `${thisYear - 1}-${rest}`
  // February 30 would move on to March.
  const exists = !Number.isNaN(Date.parse(iso)) && shiftIso(iso, 0) === iso
  return exists && iso <= today && iso >= '2000' ? iso : null
}
