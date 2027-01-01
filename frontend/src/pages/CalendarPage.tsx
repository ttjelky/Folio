import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'

import iconArrowUpRight from '../assets/figma/icon-arrow-up-right.svg'
import iconCalendarSync from '../assets/figma/icon-calendar-sync.svg'
import iconCheck16 from '../assets/figma/icon-check-16.svg'
import iconNext17 from '../assets/figma/icon-next-17.svg'
import iconNextMonth from '../assets/figma/icon-next-month.svg'
import iconPrev17 from '../assets/figma/icon-prev-17.svg'
import iconPrevMonth from '../assets/figma/icon-prev-month.svg'
import { ArticleBlocks } from '../components/ArticleBlocks'
import { DaySheet, type SheetSnap } from '../components/DaySheet'
import { Modal } from '../components/Modal'
import { LoadError, PageSkeleton } from '../components/PageState'
import { useWeekDialog } from '../components/WeekDialog'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { formatDate, shiftIso, todayIso } from '../lib/dates'
import { useRestored } from '../lib/entries'
import { toastError } from '../lib/feedback'
import {
  fetchCalendarMonth,
  fetchLogDetail,
  type ArticleBlock,
  type CalendarDayCell,
  type CalendarMonthResponse,
  type CalendarWeekRow,
  type ChecklistItem,
} from '../lib/folioApi'
import { goToGoogle } from '../lib/google'
import { many, num, pts, t, type Text } from '../lib/i18n'
import { linkTo } from '../lib/links'
import { blankMonth, monthTitle, startOfMonth } from '../lib/blankMonth'
import { changesSoFar, recallMonth, rememberMonth } from '../lib/dayMemory'
import { useMonthGlide } from '../lib/monthGlide'
import { amount, dayLong, dayShort, weekLong } from '../lib/score'

interface CalendarPageProps {
  user: FolioUser
  onNavigate: (path: string) => void
}

const DESKTOP_DOW: Text[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']

function formatInspectorDate(isoDate: string): string {
  return formatDate(isoDate, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()
}

function dayLabel(day: CalendarDayCell): string {
  const date = formatDate(day.date, { weekday: 'long', month: 'long', day: 'numeric' })
  return day.log
    ? t('{date}: {title}, {n} points', { date, title: day.log.day_title, n: num(day.log.total_score) })
    : date
}

function ItemTile({ item }: { item: ChecklistItem }) {
  return (
    <div className={`cal-task-tile ${item.is_completed ? '' : 'is-unchecked'}`} data-node-id="21:447">
      <div className="cal-task-tile__row">
        <span className="asset-box asset-box--16" aria-hidden="true">
          {item.is_completed && <img className="icon" src={iconCheck16} alt="" />}
        </span>
        <span className="cal-task-tile__title">{item.title}</span>
      </div>
      <div className="cal-task-tile__meta">
        <PillarChip
          name={item.pillar_name}
          weight={item.pillar_weight}
          theme={item.pillar_theme}
          size="xs"
        />
      </div>
    </div>
  )
}

/** Shows as many rows as the card has room for; the last child is the button for all of them. */
function showRowsThatFit(list: HTMLElement) {
  const rows = [...list.children] as HTMLElement[]
  const more = rows.pop()!
  for (const row of [...rows, more]) row.hidden = false
  const top = list.getBoundingClientRect().top
  const ends = rows.map((row) => row.getBoundingClientRect().bottom - top)
  // Half a pixel of slack: heights are fractions.
  const room = list.clientHeight + 0.5
  const all = (ends.at(-1) ?? 0) <= room
  more.hidden = all
  if (all) return
  const gap = parseFloat(getComputedStyle(list).rowGap) || 0
  const roomForRows = room - more.offsetHeight - gap
  rows.forEach((row, i) => {
    row.hidden = i > 0 && ends[i] > roomForRows
  })
}

function DayItems({ items, onShowAll }: { items: ChecklistItem[]; onShowAll: () => void }) {
  const listRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const fit = () => showRowsThatFit(list)
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(list)
    let shown = true
    void document.fonts.ready.then(() => shown && fit())
    return () => {
      shown = false
      observer.disconnect()
    }
  }, [items])

  return (
    <div ref={listRef} className="cal-inspector-items__list cal-inspector-items__list--fitted">
      {items.map((item, idx) => (
        <ItemTile key={item.id ?? idx} item={item} />
      ))}
      <button type="button" className="today-list__more" aria-haspopup="dialog" onClick={onShowAll}>
        {t('Show all {n}', { n: items.length })}
      </button>
    </div>
  )
}

/** The text of the day inside the phone sheet; it is loaded once the sheet opens. */
function DayArticle({ logId, title }: { logId: number; title: string }) {
  const [blocks, setBlocks] = useState<ArticleBlock[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchLogDetail(logId, controller.signal)
      .then((log) => {
        setBlocks(log.blocks)
        setError(null)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : t('Please try again.'))
      })
    return () => controller.abort()
  }, [logId, attempt])

  if (error) return <LoadError message={error} onRetry={() => setAttempt((n) => n + 1)} />
  if (!blocks) return <p className="cal-inspector-excerpt">{t('Loading the article…')}</p>
  if (blocks.length === 0) return null
  return (
    <div className="reader-blocks-flow cal-bottom-sheet__text">
      <ArticleBlocks blocks={blocks} title={title} />
    </div>
  )
}

/** The day that was chosen here before an article was opened. */
function dayFromAddress(): string | null {
  const day = new URLSearchParams(window.location.search).get('date') ?? ''
  return /^2[01]\d\d-(0[1-9]|1[0-2])-\d\d$/.test(day) ? day : null
}

/** The day to show of a month: the one chosen before, today, or the latest with an entry. */
function dayToShow(month: CalendarMonthResponse, chosen: string | null): string | null {
  const cells = month.weeks.flatMap((w) => w.days)
  if (chosen && cells.some((c) => c.date === chosen)) return chosen
  const own = cells.filter((c) => c.in_month)
  const today = own.find((c) => c.date === month.today)
  const latest = own.findLast((c) => c.log !== null)
  return (today?.log ? today : (latest ?? today ?? own[0]))?.date ?? null
}

interface DayContext {
  cell: CalendarDayCell | null
  week: CalendarWeekRow | null
}

export default function CalendarPage({ user, onNavigate: leaveFor }: CalendarPageProps) {
  const [opened] = useState(dayFromAddress)
  const [year, setYear] = useState(() => Number((opened ?? todayIso()).slice(0, 4)))
  const [month, setMonth] = useState(() => Number((opened ?? todayIso()).slice(5, 7)))
  const [direction, setDirection] = useState<'next' | 'prev'>('next')
  const [data, setData] = useState<CalendarMonthResponse | null>(() => recallMonth(user.id, year, month) ?? null)
  const [selectedDate, setSelectedDate] = useState<string | null>(() => (data ? dayToShow(data, opened) : opened))
  const [loading, setLoading] = useState(true)
  const [allOpen, setAllOpen] = useState(false)
  /** Coming back from an article must show the same month and day again. */
  const onNavigate = (path: string) => {
    if (path !== '/app/calendar' && selectedDate) {
      window.history.replaceState({}, '', `/app/calendar?date=${selectedDate}`)
    }
    leaveFor(path)
  }
  const { openWeek, weekDialog } = useWeekDialog(onNavigate)
  const [connectingCal, setConnectingCal] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)
  useRestored(() => setReloadCount((n) => n + 1))
  const [sheet, setSheet] = useState<SheetSnap>('closed')
  const [peek, setPeek] = useState(0)
  const mobileWeeksRef = useRef<HTMLDivElement | null>(null)
  const weeksRef = useRef<HTMLDivElement | null>(null)
  const monthsRef = useRef<HTMLDivElement | null>(null)
  const focusSelectedRef = useRef(false)

  const turned = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    const load = async (y: number, m: number) => {
      const before = changesSoFar()
      const res = await fetchCalendarMonth(y, m, signal)
      if (before === changesSoFar()) rememberMonth(user.id, res)
      return res
    }
    const start = async () => {
      try {
        const res = await load(year, month)
        setData(res)
        setLoadError(null)
        setSelectedDate((prev) => dayToShow(res, prev))
      } catch (err) {
        if (!signal.aborted) setLoadError(err instanceof Error ? err.message : t('Please try again.'))
        return
      } finally {
        if (!signal.aborted) setLoading(false)
      }
      // The months on both sides, one after another: they are the likeliest to be turned to.
      const first = startOfMonth(year, month)
      for (const day of [shiftIso(first, -1), shiftIso(first, 31)]) {
        const [y, m] = [Number(day.slice(0, 4)), Number(day.slice(5, 7))]
        if (!recallMonth(user.id, y, m)) await load(y, m)
      }
    }
    // Months passed by on the way to another one are not asked for.
    const timer = window.setTimeout(() => void start().catch(() => {}), turned.current ? 120 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [year, month, reloadCount, user.id])

  // Arrow keys move the selection; the focus has to follow it, also into another month.
  useEffect(() => {
    if (!focusSelectedRef.current || !selectedDate) return
    const target = weeksRef.current?.querySelector<HTMLElement>(`[data-date="${selectedDate}"]`)
    if (target) {
      focusSelectedRef.current = false
      target.focus()
    }
  }, [selectedDate, data])

  // The half-open sheet covers the lower weeks: bring the chosen one above it.
  useEffect(() => {
    const scroller = mobileWeeksRef.current
    if (sheet !== 'half' || !scroller || !selectedDate) return
    const row = scroller
      .querySelector(`[data-date="${selectedDate}"]`)
      ?.closest<HTMLElement>('.cal-mobile-week')
    if (!row) return
    const view = scroller.getBoundingClientRect()
    const box = row.getBoundingClientRect()
    const bottom = Math.min(view.bottom, window.innerHeight - peek) - 8
    const shift = box.top < view.top ? box.top - view.top : Math.max(0, box.bottom - bottom)
    if (shift === 0) return
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    scroller.scrollBy({ top: shift, behavior: calm ? 'auto' : 'smooth' })
  }, [sheet, peek, selectedDate])

  const found = useMemo((): DayContext => {
    const week = data?.weeks.find((w) => w.days.some((d) => d.date === selectedDate))
    if (!week || data?.isBlank) return { cell: null, week: null }
    return { cell: week.days.find((d) => d.date === selectedDate) ?? null, week }
  }, [data, selectedDate])
  // The panel keeps its last day until the month that was turned to is here.
  const [lastFound, setLastFound] = useState(found)
  if (found.cell && found !== lastFound) setLastFound(found)
  const selectedContext = data?.isBlank && !selectedDate ? lastFound : found

  const showMonth = (iso: string, select: string | null) => {
    const nextYear = Number(iso.slice(0, 4))
    const nextMonth = Number(iso.slice(5, 7))
    if (nextYear !== year || nextMonth !== month) {
      setDirection(nextYear * 12 + nextMonth > year * 12 + month ? 'next' : 'prev')
      setYear(nextYear)
      setMonth(nextMonth)
      // At once, from memory or with the dates alone; the server's answer fills it in.
      const known = recallMonth(user.id, nextYear, nextMonth)
      setData(known ?? blankMonth(nextYear, nextMonth))
      setLoadError(null)
      turned.current = true
      if (known && !select) return setSelectedDate(dayToShow(known, null))
    }
    setSelectedDate(select)
  }

  const monthStart = startOfMonth(year, month)
  const title = monthTitle(year, month)
  const goPrevMonth = () => showMonth(shiftIso(monthStart, -1), null)
  const goNextMonth = () => showMonth(shiftIso(monthStart, 31), null)
  const goToday = () => showMonth(todayIso(), todayIso())

  const step = direction === 'next' ? 1 : -1
  useMonthGlide(monthsRef, { shown: loadError ?? data, ready: Boolean(data) && !loadError, step })
  useMonthGlide(mobileWeeksRef, {
    shown: loadError ?? data,
    ready: Boolean(data) && !loadError,
    step,
    onTurn: (to) => turnMobileMonth(to > 0 ? goNextMonth : goPrevMonth),
  })

  const openDay = (day: CalendarDayCell) => {
    if (day.log) onNavigate(`/app/articles/${day.log.id}`)
    else if (!day.is_future) onNavigate(`/app?date=${day.date}`)
  }

  /** The first click shows the day in the panel, a click on the selected day opens it. */
  const handleDayClick = (day: CalendarDayCell) => {
    if (day.date === selectedDate) openDay(day)
    else setSelectedDate(day.date)
  }

  /** On a phone a day opens its sheet, and the same day again puts it away. */
  const handleMobileDayClick = (day: CalendarDayCell) => {
    setSheet(day.date === selectedDate && sheet !== 'closed' ? 'closed' : 'half')
    setSelectedDate(day.date)
  }

  const turnMobileMonth = (turn: () => void) => {
    setSheet('closed')
    turn()
  }

  const handleGridKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
    if (!step || !selectedDate) return
    e.preventDefault()
    const next = shiftIso(selectedDate, step)
    focusSelectedRef.current = true
    showMonth(next, next)
  }

  const handleConnectGoogleCalendar = async () => {
    if (!user.google_available) return onNavigate('/app/settings?section=connections')
    setConnectingCal(true)
    try {
      await goToGoogle('/app/calendar')
    } catch (err) {
      toastError(err, t('Unable to open Google sign-in.'))
      setConnectingCal(false)
    }
  }

  const cell = selectedContext.cell
  const week = selectedContext.week
  const selectedLog = cell?.log ?? null

  const dayChange = selectedLog?.comparison && (
    <p className="cal-day-change">{dayLong(selectedLog.comparison, cell?.date ?? data?.today ?? todayIso())}</p>
  )
  const isThisWeek = Boolean(week?.days.some((d) => d.is_today))
  const weekBox = week && (
    <div className="cal-week-box" data-node-id="21:483">
      <div className="cal-week-box__top">
        <span className="cal-week-box__title">
          {t('Week {n} ({range})', { n: week.week_number, range: week.date_range_label })}
        </span>
        <span className="cal-week-box__avg">
          {week.scored_days > 0 ? t('{n} pts/day', { n: num(week.avg_pts_per_day) }) : '—'}
        </span>
      </div>
      {week.comparison && (
        <p className="cal-week-box__change">{weekLong(week.comparison, isThisWeek)}</p>
      )}
      <p className="cal-week-box__sub">
        {many(week.scored_days, '{points} in {n} scored day', '{points} in {n} scored days', {
          points: pts(week.total_pts),
        })}
        {!week.comparison && week.scored_days > 0 && t(' · compared after 3 scored days in both weeks')}
      </p>
      {week.scored_days > 0 && (
        <button
          type="button"
          className="text-btn cal-week-box__more"
          aria-haspopup="dialog"
          onClick={() => openWeek(week.days[0].date)}
        >
          {t('Look back at this week')}
        </button>
      )}
    </div>
  )

  return (
    <div className="ws-page ws-page--calendar" data-node-id="21:90">
      <WorkspaceNav active="calendar" onNavigate={onNavigate} />

      {/* Desktop Calendar Header Bar (Figma node 21:108) */}
      <div className="cal-header-bar" data-node-id="21:108">
        <div className="cal-month-switcher" data-node-id="21:109">
          <h1 className="cal-month-title" data-node-id="21:110">
            <span key={title} className={`month-name month-name--${direction}`}>
              {title}
            </span>
            {/* As wide as the longest month, so that the arrows never move. */}
            {Array.from({ length: 12 }, (_, i) => (
              <span key={i} className="cal-month-title__room" data-month={monthTitle(year, i + 1)} aria-hidden="true" />
            ))}
          </h1>

          <div className="cal-month-arrows" data-node-id="21:111">
            <button
              type="button"
              className="cal-arrow-btn"
              aria-label={t('Previous month')}
              onClick={goPrevMonth}
              data-node-id="21:112"
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img className="icon" src={iconPrevMonth} alt="" />
              </span>
            </button>
            <button
              type="button"
              className="cal-arrow-btn"
              aria-label={t('Next month')}
              onClick={goNextMonth}
              data-node-id="21:115"
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img className="icon" src={iconNextMonth} alt="" />
              </span>
            </button>
          </div>

          <button
            type="button"
            className="cal-today-pill"
            onClick={goToday}
            data-node-id="21:118"
          >
            {t('Today')}
          </button>
        </div>

        <div className="cal-status-wrap" data-node-id="21:120">
          {user.google_calendar_connected ? (
            <div className="gcal-sync-pill" data-node-id="21:126">
              <span className="asset-box asset-box--15" aria-hidden="true">
                <img className="icon" src={iconCalendarSync} alt="" />
              </span>
              <span className="gcal-sync-pill__name">{t('Google Calendar')}</span>
              <span className="gcal-sync-pill__state">{t('Connected')}</span>
            </div>
          ) : (
            <button
              type="button"
              className="gcal-sync-pill gcal-sync-pill--connect"
              disabled={connectingCal}
              onClick={() => void handleConnectGoogleCalendar()}
            >
              <span className="asset-box asset-box--15" aria-hidden="true">
                <img className="icon" src={iconCalendarSync} alt="" />
              </span>
              <span className="gcal-sync-pill__name">
                {connectingCal
                  ? t('Opening Google…')
                  : user.google_available
                    ? t('Connect Google Calendar')
                    : t('Google Calendar is not set up')}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Mobile Calendar Header (Figma node 23:92) */}
      <div className="cal-mobile-header" data-node-id="23:92">
        <div className="cal-mobile-header__left">
          <h1 className="cal-mobile-title">
            <span key={title} className={`month-name month-name--${direction}`}>
              {title.replace(/ \d+$/, '')}
            </span>
            <span className="cal-mobile-title__year"> {year}</span>
          </h1>
          <div className="cal-mobile-sync">
            <span>
              {user.google_calendar_connected
                ? t('Google Calendar connected')
                : t('Google Calendar not connected')}
            </span>
          </div>
        </div>
        <div className="cal-mobile-arrows">
          {monthStart.slice(0, 7) !== todayIso().slice(0, 7) && (
            <button
              type="button"
              className="text-btn cal-mobile-today"
              onClick={() => turnMobileMonth(goToday)}
            >
              {t('Today')}
            </button>
          )}
          <button
            type="button"
            className="cal-mobile-arrow-btn"
            aria-label={t('Previous month')}
            onClick={() => turnMobileMonth(goPrevMonth)}
          >
            <span className="asset-box asset-box--17" aria-hidden="true">
              <img className="icon" src={iconPrev17} alt="" />
            </span>
          </button>
          <button
            type="button"
            className="cal-mobile-arrow-btn"
            aria-label={t('Next month')}
            onClick={() => turnMobileMonth(goNextMonth)}
          >
            <span className="asset-box asset-box--17" aria-hidden="true">
              <img className="icon" src={iconNext17} alt="" />
            </span>
          </button>
        </div>
      </div>

      {loadError ? (
        <LoadError message={loadError} onRetry={() => setReloadCount((n) => n + 1)} />
      ) : loading && !data ? (
        <PageSkeleton shape="split" />
      ) : (
        data && (
          <>
            {/* Desktop Calendar Main Layout (Figma node 21:133) */}
            <main className="cal-main-layout" data-node-id="21:133">
              <section className="cal-grid-card" aria-label={data.month_name} data-node-id="21:134">
                <div className="cal-weekday-row" data-node-id="21:164">
                  {DESKTOP_DOW.map((dow) => (
                    <div key={dow} className="cal-weekday-cell">
                      {t(dow)}
                    </div>
                  ))}
                  <div className="cal-weekday-cell cal-weekday-cell--avg">{t('WEEK AVG')}</div>
                </div>

                <div ref={monthsRef} className="cal-months">
                  <div
                    key={`${data.year}-${data.month}`}
                    ref={weeksRef}
                    className="cal-weeks-stack"
                    onKeyDown={handleGridKeyDown}
                  >
                    {data.weeks.map((wk) => (
                      <div key={wk.week_label} className="cal-week-row" data-node-id="21:181">
                        {wk.days.map((d) => {
                          const isSelected = d.date === selectedDate
                          return (
                            <button
                              key={d.date}
                              type="button"
                              className={`cal-cell cal-cell--${d.heatmap} ${
                                !d.in_month ? 'is-outside' : ''
                              } ${isSelected ? 'is-selected' : ''} ${d.is_today ? 'is-today' : ''}`}
                              data-date={d.date}
                              tabIndex={isSelected ? 0 : -1}
                              aria-pressed={isSelected}
                              aria-label={dayLabel(d)}
                              title={
                                isSelected && !d.is_future
                                  ? d.log
                                    ? t('Open article')
                                    : t('Write this day')
                                  : undefined
                              }
                              onClick={() => handleDayClick(d)}
                            >
                              <div className="cal-cell__top">
                                <span
                                  className={`cal-cell__num ${
                                    d.is_today && !isSelected ? 'cal-cell__num--today-pill' : ''
                                  }`}
                                >
                                  {d.day}
                                </span>
                                {d.log ? (
                                  <span className="cal-cell__pts">
                                    {num(d.log.total_score)}
                                  </span>
                                ) : (
                                  d.is_today &&
                                  isSelected && <span className="cal-cell__today-tag">{t('TODAY')}</span>
                                )}
                              </div>

                              {d.log && (
                                <span className="cal-cell__title">{d.log.day_title}</span>
                              )}
                            </button>
                          )
                        })}

                        {/* 8th Column: Week Summary & 7-bar Sparkline (Figma node 21:258) */}
                        <div
                          className={`cal-week-summary ${
                            wk.logged_days > 0 ? 'has-logs' : 'is-empty'
                          } ${wk === week ? 'is-selected' : ''}`}
                          data-node-id="21:258"
                        >
                          {wk.logged_days > 0 ? (
                            <>
                              <span className="cal-week-summary__label">{t('W{n}', { n: String(wk.week_number).padStart(2, '0') })}</span>
                              <span className="cal-week-summary__avg">
                                {wk.scored_days > 0 ? (
                                  <>
                                    {num(wk.avg_pts_per_day)}
                                    <span className="cal-week-summary__unit"> {t('pts/d')}</span>
                                  </>
                                ) : (
                                  '—'
                                )}
                              </span>
                              {wk.comparison && (
                                <span className="cal-week-summary__change">
                                  {amount(wk.comparison)}
                                </span>
                              )}
                              <div
                                className="cal-sparkline"
                                aria-hidden="true"
                                data-node-id="21:265"
                              >
                                {wk.sparkline.map((bar) => (
                                  <span
                                    key={bar.date}
                                    className={`cal-sparkline__bar ${
                                      bar.has_log ? 'is-filled' : 'is-muted'
                                    }`}
                                    style={{ height: `${bar.height_px}px` }}
                                  />
                                ))}
                              </div>
                            </>
                          ) : (
                            <span className="cal-week-summary__empty-label">{t('W{n}', { n: String(wk.week_number).padStart(2, '0') })}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* Selected Day Inspector Card (Figma node 21:429) */}
              <aside className="cal-inspector-card" data-node-id="21:429">
                {cell && selectedLog ? (
                  <div key={cell.date} className="cal-inspector-day panel-swap">
                    <div className="cal-inspector-top" data-node-id="21:430">
                      <span className="cal-inspector-date">{formatInspectorDate(cell.date)}</span>
                      <span
                        className={`cal-growth-badge cal-growth-badge--${selectedLog.pace.state}`}
                        data-node-id="21:432"
                      >
                        {selectedLog.pace.label}
                      </span>
                    </div>

                    <div className="cal-inspector-preview" data-node-id="21:435">
                      <h2 className="cal-inspector-title">{selectedLog.day_title}</h2>
                      <p className="cal-inspector-excerpt">{selectedLog.excerpt}</p>
                    </div>

                    <a
                      className="cal-open-article-btn"
                      {...linkTo(`/app/articles/${selectedLog.id}`, onNavigate)}
                      data-node-id="21:438"
                    >
                      <span>{t('Open full article')}</span>
                      <span className="asset-box asset-box--15" aria-hidden="true">
                        <img className="icon" src={iconArrowUpRight} alt="" />
                      </span>
                    </a>

                    <div className="parsed-divider" data-node-id="21:442" />

                    <div className="cal-inspector-items" data-node-id="21:443">
                      <div className="cal-inspector-items__head" data-node-id="21:444">
                        <span className="cal-inspector-items__label">{t('Accomplished')}</span>
                        <span className="cal-inspector-items__pts">
                          {pts(selectedLog.total_score)}
                        </span>
                      </div>
                      {dayChange}

                      <DayItems items={selectedLog.items} onShowAll={() => setAllOpen(true)} />
                    </div>

                    {weekBox}
                  </div>
                ) : (
                  cell && (
                    <div key={cell.date} className="cal-inspector-empty panel-swap">
                      <div className="cal-inspector-top">
                        <span className="cal-inspector-date">{formatInspectorDate(cell.date)}</span>
                        <span className="meta-mono">
                          {cell.is_today ? t('TODAY') : cell.is_future ? t('UPCOMING') : t('UNLOGGED')}
                        </span>
                      </div>
                      <h2 className="cal-inspector-title">{t('No brain-dump logged')}</h2>
                      <p className="cal-inspector-excerpt">
                        {cell.is_future
                          ? t('Folio never asks you to plan future tasks — come back in the evening to log what you actually did.')
                          : t('Missed days never break your archive or lower your week’s average. You can still backfill an evening entry anytime.')}
                      </p>
                      {!cell.is_future && (
                        <button
                          type="button"
                          className="cal-open-article-btn"
                          onClick={() => onNavigate(`/app?date=${cell.date}`)}
                        >
                          <span>{t('Write evening dump for {date} →', { date: formatInspectorDate(cell.date) })}</span>
                        </button>
                      )}
                      {weekBox}
                    </div>
                  )
                )}
              </aside>
            </main>

            {/* Mobile Calendar Grid & Bottom Sheet (Figma node 23:90) */}
            <div
              className={`cal-mobile-layout is-sheet-${sheet}`}
              style={{ '--peek': `${peek}px`, '--weeks': data.weeks.length } as CSSProperties}
              data-node-id="23:90"
            >
              <div className="cal-mobile-dow" data-node-id="23:105">
                {DESKTOP_DOW.map((dow) => (
                  <span key={dow} className="cal-mobile-dow__cell">
                    {t(dow)[0]}
                  </span>
                ))}
              </div>

              <div ref={mobileWeeksRef} className="cal-mobile-scroll">
                <div
                  key={`m-${data.year}-${data.month}`}
                  className="cal-mobile-weeks"
                >
                  {data.weeks.map((wk) => (
                    <div key={wk.week_label} className="cal-mobile-week">
                      <span
                        className={`cal-mobile-ribbon__text ${
                          wk.logged_days > 0 ? 'has-score' : ''
                        }`}
                      >
                        {wk.scored_days > 0 && t('{n} pts/day', { n: num(wk.avg_pts_per_day) })}
                        {wk.comparison && ` · ${amount(wk.comparison)}`}
                      </span>
                      <div className="cal-mobile-days-row">
                        {wk.days.map((d) => {
                          const isSelected = sheet !== 'closed' && d.date === selectedDate
                          return (
                            <button
                              key={d.date}
                              type="button"
                              className={`cal-mobile-day cal-cell--${d.heatmap} ${
                                isSelected ? 'is-selected' : ''
                              } ${d.is_today ? 'is-today' : ''} ${!d.in_month ? 'is-outside' : ''}`}
                              data-date={d.date}
                              aria-pressed={isSelected}
                              aria-label={dayLabel(d)}
                              onClick={() => handleMobileDayClick(d)}
                            >
                              <span className="cal-mobile-day__num">{d.day}</span>
                              {d.log && (
                                <span className="cal-mobile-day__pts">
                                  {num(d.log.total_score)}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {cell && (
                <DaySheet
                  snap={sheet}
                  onSnap={setSheet}
                  peek={peek}
                  onPeek={setPeek}
                  label={formatInspectorDate(cell.date)}
                  contentKey={cell.date}
                  head={
                    <>
                      <span className="cal-inspector-date">{formatInspectorDate(cell.date)}</span>
                      {selectedLog && selectedLog.day_type !== 'normal' && (
                        <span
                          className={`cal-growth-badge cal-growth-badge--${selectedLog.pace.state}`}
                        >
                          {selectedLog.pace.label}
                        </span>
                      )}
                    </>
                  }
                >
                  {selectedLog ? (
                    <>
                      <h2 className="cal-inspector-title">{selectedLog.day_title}</h2>
                      <p className="cal-day-change">
                        {pts(selectedLog.total_score)}
                        {selectedLog.comparison &&
                          ` · ${dayShort(selectedLog.comparison, cell.date)}`}
                      </p>
                      <div className="cal-inspector-items__list">
                        {selectedLog.items.map((item, idx) => (
                          <ItemTile key={item.id ?? idx} item={item} />
                        ))}
                      </div>
                      {sheet !== 'closed' && <DayArticle logId={selectedLog.id} title={selectedLog.day_title} />}
                      {week && week.scored_days > 0 && weekBox}
                      <a
                        className="cal-open-article-btn"
                        {...linkTo(`/app/articles/${selectedLog.id}`, onNavigate)}
                      >
                        <span>{t('Open article page')}</span>
                        <span className="asset-box asset-box--15" aria-hidden="true">
                          <img className="icon" src={iconArrowUpRight} alt="" />
                        </span>
                      </a>
                    </>
                  ) : (
                    <>
                      <h2 className="cal-inspector-title">{t('No entry logged')}</h2>
                      {cell.is_future ? (
                        <p className="cal-inspector-excerpt">
                          {t('Come back in the evening to log what you actually did.')}
                        </p>
                      ) : (
                        <button
                          type="button"
                          className="cal-open-article-btn"
                          onClick={() => onNavigate(`/app?date=${cell.date}`)}
                        >
                          <span>{t('Write evening dump →')}</span>
                        </button>
                      )}
                      {week && week.scored_days > 0 && weekBox}
                    </>
                  )}
                </DaySheet>
              )}
            </div>
          </>
        )
      )}

      <Modal
        open={allOpen}
        title={t('Accomplished')}
        onClose={() => setAllOpen(false)}
        actions={
          <button type="button" className="onb-continue-btn" onClick={() => setAllOpen(false)}>
            {t('Done')}
          </button>
        }
      >
        <div className="cal-inspector-items__list cal-inspector-items__list--all">
          {selectedLog?.items.map((item, idx) => <ItemTile key={item.id ?? idx} item={item} />)}
        </div>
      </Modal>
      {weekDialog}
    </div>
  )
}
