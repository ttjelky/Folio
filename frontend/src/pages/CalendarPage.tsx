import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import iconArrowUpRight from '../assets/figma/icon-arrow-up-right.svg'
import iconCalendarSync from '../assets/figma/icon-calendar-sync.svg'
import iconCheck16 from '../assets/figma/icon-check-16.svg'
import iconNext17 from '../assets/figma/icon-next-17.svg'
import iconNextMonth from '../assets/figma/icon-next-month.svg'
import iconPrev17 from '../assets/figma/icon-prev-17.svg'
import iconPrevMonth from '../assets/figma/icon-prev-month.svg'
import { Modal } from '../components/Modal'
import { LoadError, PageSkeleton } from '../components/PageState'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { formatDate, shiftIso, todayIso } from '../lib/dates'
import { toastError } from '../lib/feedback'
import {
  fetchCalendarMonth,
  type CalendarDayCell,
  type CalendarMonthResponse,
  type CalendarWeekRow,
  type ChecklistItem,
} from '../lib/folioApi'
import { goToGoogle } from '../lib/google'

interface CalendarPageProps {
  user: FolioUser
  onNavigate: (path: string) => void
}

const DESKTOP_DOW = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']
const MOBILE_DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

function formatInspectorDate(isoDate: string): string {
  return formatDate(isoDate, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()
}

/** With more items than this the last row becomes a button that shows all of them, as on Dump. */
const ROWS_THAT_FIT = 3

function ItemTile({ item }: { item: ChecklistItem }) {
  return (
    <div className={`cal-task-tile ${item.is_completed ? '' : 'is-unchecked'}`} data-node-id="21:447">
      <div className="cal-task-tile__row">
        <span className="asset-box asset-box--16" aria-hidden="true">
          {item.is_completed && <img src={iconCheck16} alt="" />}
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

function DayItems({ items, onShowAll }: { items: ChecklistItem[]; onShowAll: () => void }) {
  const hasMore = items.length > ROWS_THAT_FIT
  return (
    <div className="cal-inspector-items__list">
      {(hasMore ? items.slice(0, ROWS_THAT_FIT - 1) : items).map((item, idx) => (
        <ItemTile key={item.id ?? idx} item={item} />
      ))}
      {hasMore && (
        <button
          type="button"
          className="today-list__more"
          aria-haspopup="dialog"
          onClick={onShowAll}
        >
          Show all {items.length}
        </button>
      )}
    </div>
  )
}

export default function CalendarPage({ user, onNavigate }: CalendarPageProps) {
  const [year, setYear] = useState(() => Number(todayIso().slice(0, 4)))
  const [month, setMonth] = useState(() => Number(todayIso().slice(5, 7)))
  const [direction, setDirection] = useState<'next' | 'prev'>('next')
  const [data, setData] = useState<CalendarMonthResponse | null>(null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [allOpen, setAllOpen] = useState(false)
  const [connectingCal, setConnectingCal] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)
  const weeksRef = useRef<HTMLDivElement | null>(null)
  const focusSelectedRef = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    fetchCalendarMonth(year, month, controller.signal)
      .then((res) => {
        setData(res)
        setLoadError(null)
        const allCells = res.weeks.flatMap((w) => w.days)
        const todayCell = allCells.find((c) => c.date === res.today && c.in_month)
        const latestLogged = [...allCells]
          .reverse()
          .find((c) => c.in_month && c.log !== null)
        const firstInMonth = allCells.find((c) => c.in_month)
        setSelectedDate((prev) => {
          if (prev && allCells.some((c) => c.date === prev)) return prev
          return (
            (todayCell?.log ? todayCell.date : null) ??
            latestLogged?.date ??
            todayCell?.date ??
            firstInMonth?.date ??
            null
          )
        })
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Please try again.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [year, month, reloadCount])

  // Arrow keys move the selection; the focus has to follow it, also into another month.
  useEffect(() => {
    if (!focusSelectedRef.current || !selectedDate) return
    const target = weeksRef.current?.querySelector<HTMLElement>(`[data-date="${selectedDate}"]`)
    if (target) {
      focusSelectedRef.current = false
      target.focus()
    }
  }, [selectedDate, data])

  const selectedContext = useMemo((): {
    cell: CalendarDayCell | null
    week: CalendarWeekRow | null
  } => {
    if (!data || !selectedDate) return { cell: null, week: null }
    for (const wk of data.weeks) {
      const found = wk.days.find((d) => d.date === selectedDate)
      if (found) return { cell: found, week: wk }
    }
    return { cell: null, week: null }
  }, [data, selectedDate])

  const showMonth = (iso: string, select: string | null) => {
    const nextYear = Number(iso.slice(0, 4))
    const nextMonth = Number(iso.slice(5, 7))
    if (nextYear !== year || nextMonth !== month) {
      setDirection(nextYear * 12 + nextMonth > year * 12 + month ? 'next' : 'prev')
      setYear(nextYear)
      setMonth(nextMonth)
    }
    setSelectedDate(select)
  }

  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`
  const goPrevMonth = () => showMonth(shiftIso(monthStart, -1), null)
  const goNextMonth = () => showMonth(shiftIso(monthStart, 31), null)
  const goToday = () => showMonth(todayIso(), todayIso())

  const openDay = (day: CalendarDayCell) => {
    if (day.log) onNavigate(`/app/articles/${day.log.id}`)
    else if (!day.is_future) onNavigate(`/app?date=${day.date}`)
  }

  /** The first click shows the day in the panel, a click on the selected day opens it. */
  const handleDayClick = (day: CalendarDayCell) => {
    if (day.date === selectedDate) openDay(day)
    else setSelectedDate(day.date)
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
    if (!user.google_available) return onNavigate('/app/settings')
    setConnectingCal(true)
    try {
      await goToGoogle('/app/calendar')
    } catch (err) {
      toastError(err, 'Unable to open Google sign-in.')
      setConnectingCal(false)
    }
  }

  const cell = selectedContext.cell
  const week = selectedContext.week
  const selectedLog = cell?.log ?? null

  const renderBadge = () => {
    if (!selectedLog) return null
    if (selectedLog.day_type !== 'normal') {
      return selectedLog.day_type === 'rest' ? 'Rest day' : 'Sick day'
    }
    if (selectedLog.baseline_score <= 0) {
      return `${selectedLog.total_score.toFixed(1)} pts`
    }
    const sign = selectedLog.delta_percent >= 0 ? '+' : ''
    const prefix =
      selectedLog.pace.state === 'above'
        ? 'Above usual'
        : selectedLog.pace.state === 'lighter'
          ? 'Lighter'
          : 'Steady pace'
    return (
      <>
        <span>{prefix}</span>
        <span>
          {sign}
          {selectedLog.delta_percent.toFixed(1)}%
        </span>
      </>
    )
  }

  return (
    <div className="ws-page ws-page--calendar" data-node-id="21:90">
      <WorkspaceNav active="calendar" onNavigate={onNavigate} />

      {/* Desktop Calendar Header Bar (Figma node 21:108) */}
      <div className="cal-header-bar" data-node-id="21:108">
        <div className="cal-month-switcher" data-node-id="21:109">
          <h1 className="cal-month-title" data-node-id="21:110">
            {data?.month_name ?? 'Calendar'}
          </h1>

          <div className="cal-month-arrows" data-node-id="21:111">
            <button
              type="button"
              className="cal-arrow-btn"
              aria-label="Previous month"
              onClick={goPrevMonth}
              data-node-id="21:112"
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img src={iconPrevMonth} alt="" />
              </span>
            </button>
            <button
              type="button"
              className="cal-arrow-btn"
              aria-label="Next month"
              onClick={goNextMonth}
              data-node-id="21:115"
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img src={iconNextMonth} alt="" />
              </span>
            </button>
          </div>

          <button
            type="button"
            className="cal-today-pill"
            onClick={goToday}
            data-node-id="21:118"
          >
            Today
          </button>
        </div>

        <div className="cal-status-wrap" data-node-id="21:120">
          {user.google_calendar_connected ? (
            <div className="gcal-sync-pill" data-node-id="21:126">
              <span className="asset-box asset-box--15" aria-hidden="true">
                <img src={iconCalendarSync} alt="" />
              </span>
              <span className="gcal-sync-pill__name">Google Calendar</span>
              <span className="gcal-sync-pill__state">Connected</span>
            </div>
          ) : (
            <button
              type="button"
              className="gcal-sync-pill gcal-sync-pill--connect"
              disabled={connectingCal}
              onClick={() => void handleConnectGoogleCalendar()}
            >
              <span className="asset-box asset-box--15" aria-hidden="true">
                <img src={iconCalendarSync} alt="" />
              </span>
              <span className="gcal-sync-pill__name">
                {connectingCal
                  ? 'Opening Google…'
                  : user.google_available
                    ? 'Connect Google Calendar'
                    : 'Google Calendar is not set up'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Mobile Calendar Header (Figma node 23:92) */}
      <div className="cal-mobile-header" data-node-id="23:92">
        <div className="cal-mobile-header__left">
          <h1 className="cal-mobile-title">{data?.month_name ?? 'Calendar'}</h1>
          <div className="cal-mobile-sync">
            <span>
              {user.google_calendar_connected
                ? 'Google Calendar connected'
                : 'Google Calendar not connected'}
            </span>
          </div>
        </div>
        <div className="cal-mobile-arrows">
          <button
            type="button"
            className="cal-mobile-arrow-btn"
            aria-label="Previous month"
            onClick={goPrevMonth}
          >
            <span className="asset-box asset-box--17" aria-hidden="true">
              <img src={iconPrev17} alt="" />
            </span>
          </button>
          <button
            type="button"
            className="cal-mobile-arrow-btn"
            aria-label="Next month"
            onClick={goNextMonth}
          >
            <span className="asset-box asset-box--17" aria-hidden="true">
              <img src={iconNext17} alt="" />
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
                      {dow}
                    </div>
                  ))}
                  <div className="cal-weekday-cell cal-weekday-cell--avg">WEEK AVG</div>
                </div>

                <div
                  key={`${data.year}-${data.month}`}
                  ref={weeksRef}
                  className={`cal-weeks-stack month-turn month-turn--${direction} ${
                    loading ? 'is-refreshing' : ''
                  }`}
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
                            aria-label={`${formatDate(d.date, {
                              weekday: 'long',
                              month: 'long',
                              day: 'numeric',
                            })}${
                              d.log
                                ? `: ${d.log.day_title}, ${d.log.total_score.toFixed(1)} points`
                                : ''
                            }`}
                            title={
                              isSelected && !d.is_future
                                ? d.log
                                  ? 'Open article'
                                  : 'Write this day'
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
                                  {d.log.total_score.toFixed(1)}
                                </span>
                              ) : (
                                d.is_today &&
                                isSelected && <span className="cal-cell__today-tag">TODAY</span>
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
                            <span className="cal-week-summary__label">{wk.week_label}</span>
                            <span className="cal-week-summary__avg">
                              {wk.avg_pts_per_day.toFixed(1)} pts/d
                            </span>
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
                          <span className="cal-week-summary__empty-label">{wk.week_label}</span>
                        )}
                      </div>
                    </div>
                  ))}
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
                        {renderBadge()}
                      </span>
                    </div>

                    <div className="cal-inspector-preview" data-node-id="21:435">
                      <h2 className="cal-inspector-title">{selectedLog.day_title}</h2>
                      <p className="cal-inspector-excerpt">{selectedLog.excerpt}</p>
                    </div>

                    <button
                      type="button"
                      className="cal-open-article-btn"
                      onClick={() => onNavigate(`/app/articles/${selectedLog.id}`)}
                      data-node-id="21:438"
                    >
                      <span>Open full article</span>
                      <span className="asset-box asset-box--15" aria-hidden="true">
                        <img src={iconArrowUpRight} alt="" />
                      </span>
                    </button>

                    <div className="parsed-divider" data-node-id="21:442" />

                    <div className="cal-inspector-items" data-node-id="21:443">
                      <div className="cal-inspector-items__head" data-node-id="21:444">
                        <span className="cal-inspector-items__label">Accomplished</span>
                        <span className="cal-inspector-items__pts">
                          {selectedLog.total_score.toFixed(1)}
                          {selectedLog.baseline_score > 0
                            ? ` / ${selectedLog.baseline_score.toFixed(1)} pts`
                            : ' pts'}
                        </span>
                      </div>

                      <DayItems items={selectedLog.items} onShowAll={() => setAllOpen(true)} />
                    </div>

                    {week && (
                      <div className="cal-week-box" data-node-id="21:483">
                        <div className="cal-week-box__top">
                          <span className="cal-week-box__title">
                            Week {week.week_number} ({week.date_range_label})
                          </span>
                          <span className="cal-week-box__avg">
                            {week.avg_pts_per_day.toFixed(1)} pts/d
                          </span>
                        </div>
                        <p className="cal-week-box__sub">
                          {week.logged_days} logged {week.logged_days === 1 ? 'day' : 'days'} ·{' '}
                          {week.total_pts.toFixed(1)} total pts · 7-day baseline{' '}
                          {data.baseline_7d.toFixed(1)} pts
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  cell && (
                    <div key={cell.date} className="cal-inspector-empty panel-swap">
                      <div className="cal-inspector-top">
                        <span className="cal-inspector-date">{formatInspectorDate(cell.date)}</span>
                        <span className="meta-mono">
                          {cell.is_today ? 'TODAY' : cell.is_future ? 'UPCOMING' : 'UNLOGGED'}
                        </span>
                      </div>
                      <h2 className="cal-inspector-title">No brain-dump logged</h2>
                      <p className="cal-inspector-excerpt">
                        {cell.is_future
                          ? 'Folio never asks you to plan future tasks — come back in the evening to log what you actually did.'
                          : 'Missed days never break your archive or penalize your 7-day baseline. You can still backfill an evening entry anytime.'}
                      </p>
                      {!cell.is_future && (
                        <button
                          type="button"
                          className="cal-open-article-btn"
                          onClick={() => onNavigate(`/app?date=${cell.date}`)}
                        >
                          <span>Write evening dump for {formatInspectorDate(cell.date)} →</span>
                        </button>
                      )}
                      {week && (
                        <div className="cal-week-box">
                          <div className="cal-week-box__top">
                            <span className="cal-week-box__title">
                              Week {week.week_number} ({week.date_range_label})
                            </span>
                            <span className="cal-week-box__avg">
                              {week.logged_days > 0
                                ? `${week.avg_pts_per_day.toFixed(1)} pts/d`
                                : '—'}
                            </span>
                          </div>
                          <p className="cal-week-box__sub">
                            {week.logged_days} logged {week.logged_days === 1 ? 'day' : 'days'} ·{' '}
                            {week.total_pts.toFixed(1)} total pts
                          </p>
                        </div>
                      )}
                    </div>
                  )
                )}
              </aside>
            </main>

            {/* Mobile Calendar Grid & Bottom Sheet (Figma node 23:90) */}
            <div className="cal-mobile-layout" data-node-id="23:90">
              <div className="cal-mobile-dow" data-node-id="23:105">
                {MOBILE_DOW.map((d, i) => (
                  <span key={i} className="cal-mobile-dow__cell">
                    {d}
                  </span>
                ))}
              </div>

              <div key={`m-${data.year}-${data.month}`} className={`cal-mobile-weeks month-turn month-turn--${direction}`}>
                {data.weeks.map((wk) => (
                  <div key={wk.week_label} className="cal-mobile-week">
                    <div className="cal-mobile-ribbon">
                      <span
                        className={`cal-mobile-ribbon__text ${
                          wk.logged_days > 0 ? 'has-score' : ''
                        }`}
                      >
                        {wk.week_label}
                        {wk.logged_days > 0 ? ` · ${wk.avg_pts_per_day.toFixed(1)} pts/d` : ''}
                      </span>
                    </div>
                    <div className="cal-mobile-days-row">
                      {wk.days.map((d) => {
                        const isSelected = d.date === selectedDate
                        return (
                          <button
                            key={d.date}
                            type="button"
                            className={`cal-mobile-day cal-cell--${d.heatmap} ${
                              isSelected ? 'is-selected' : ''
                            } ${!d.in_month ? 'is-outside' : ''}`}
                            aria-pressed={isSelected}
                            aria-label={formatDate(d.date, { month: 'long', day: 'numeric' })}
                            onClick={() => handleDayClick(d)}
                          >
                            {d.day}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {cell && (
                <section key={cell.date} className="cal-bottom-sheet panel-swap" data-node-id="23:186">
                  <span className="cal-bottom-sheet__handle" aria-hidden="true" />
                  <div className="cal-inspector-top">
                    <span className="cal-inspector-date">{formatInspectorDate(cell.date)}</span>
                    {selectedLog && (
                      <span className="cal-growth-badge">{renderBadge()}</span>
                    )}
                  </div>

                  {selectedLog ? (
                    <>
                      <div className="cal-bottom-sheet__article">
                        <h2 className="cal-inspector-title">{selectedLog.day_title}</h2>
                        <p className="cal-inspector-excerpt">{selectedLog.excerpt}</p>
                      </div>
                      <button
                        type="button"
                        className="cal-open-article-btn"
                        onClick={() => onNavigate(`/app/articles/${selectedLog.id}`)}
                      >
                        <span>Open full article</span>
                        <span className="asset-box asset-box--15" aria-hidden="true">
                          <img src={iconArrowUpRight} alt="" />
                        </span>
                      </button>
                      <DayItems items={selectedLog.items} onShowAll={() => setAllOpen(true)} />
                    </>
                  ) : (
                    <div className="cal-bottom-sheet__article">
                      <h2 className="cal-inspector-title">No entry logged</h2>
                      {!cell.is_future && (
                        <button
                          type="button"
                          className="cal-open-article-btn"
                          onClick={() => onNavigate(`/app?date=${cell.date}`)}
                        >
                          <span>Write evening dump →</span>
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}
            </div>
          </>
        )
      )}

      <Modal
        open={allOpen}
        title="Accomplished"
        onClose={() => setAllOpen(false)}
        actions={
          <button type="button" className="onb-continue-btn" onClick={() => setAllOpen(false)}>
            Done
          </button>
        }
      >
        <div className="cal-inspector-items__list cal-inspector-items__list--all">
          {selectedLog?.items.map((item, idx) => <ItemTile key={item.id ?? idx} item={item} />)}
        </div>
      </Modal>
    </div>
  )
}
