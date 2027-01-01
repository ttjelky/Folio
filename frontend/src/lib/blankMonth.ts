import { formatDate, shiftIso, todayIso } from './dates'
import type { CalendarMonthResponse, CalendarWeekRow } from './folioApi'

const DAY_MS = 86_400_000
const at = (iso: string) => new Date(`${iso}T12:00:00Z`)

export const startOfMonth = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}-01`

export const monthTitle = (year: number, month: number) =>
  formatDate(startOfMonth(year, month), { month: 'long', year: 'numeric' })

/** Thursday decides the number of a week, as on the server. */
function weekNumber(thursday: string): number {
  const firstDay = at(`${thursday.slice(0, 4)}-01-01`)
  return Math.floor((at(thursday).getTime() - firstDay.getTime()) / DAY_MS / 7) + 1
}

/** The grid of a month with its dates alone, in the shape of the server's answer, to show at once. */
export function blankMonth(year: number, month: number): CalendarMonthResponse {
  const first = startOfMonth(year, month)
  const inMonth = (iso: string) => iso.slice(0, 7) === first.slice(0, 7)
  const today = todayIso()
  const weeks: CalendarWeekRow[] = []
  let monday = shiftIso(first, -((at(first).getUTCDay() + 6) % 7))
  do {
    const start = monday
    const number = weekNumber(shiftIso(start, 3))
    weeks.push({
      week_number: number,
      week_label: `W${String(number).padStart(2, '0')}`,
      date_range_label: '',
      logged_days: 0,
      scored_days: 0,
      total_pts: 0,
      avg_pts_per_day: 0,
      comparison: null,
      sparkline: [],
      days: Array.from({ length: 7 }, (_, i) => {
        const date = shiftIso(start, i)
        return {
          date,
          day: Number(date.slice(8)),
          weekday: '',
          in_month: inMonth(date),
          is_today: date === today,
          is_future: date > today,
          heatmap: 'empty' as const,
          log: null,
        }
      }),
    })
    monday = shiftIso(monday, 7)
  } while (inMonth(monday))
  return { year, month, month_name: monthTitle(year, month), today, weeks, isBlank: true }
}
