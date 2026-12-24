import { useEffect, useMemo, useState } from 'react'

import iconArrowUpRight from '../assets/figma/icon-arrow-up-right.svg'
import iconCalendarSync from '../assets/figma/icon-calendar-sync.svg'
import iconCheck16 from '../assets/figma/icon-check-16.svg'
import iconNext17 from '../assets/figma/icon-next-17.svg'
import iconNextMonth from '../assets/figma/icon-next-month.svg'
import iconPrev17 from '../assets/figma/icon-prev-17.svg'
import iconPrevMonth from '../assets/figma/icon-prev-month.svg'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import {
  fetchCalendarMonth,
  initGoogleCalendar,
  type CalendarDayCell,
  type CalendarMonthResponse,
  type CalendarWeekRow,
} from '../lib/folioApi'

interface CalendarPageProps {
  user: FolioUser
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

const DESKTOP_DOW = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']
const MOBILE_DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

function formatInspectorDate(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00`)
  return d
    .toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    })
    .toUpperCase()
}

export default function CalendarPage({
  user,
  onUserUpdated,
  onNavigate,
}: CalendarPageProps) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [data, setData] = useState<CalendarMonthResponse | null>(null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [connectingCal, setConnectingCal] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    fetchCalendarMonth(year, month, controller.signal)
      .then((res) => {
        setData(res)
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
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [year, month])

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

  const goPrevMonth = () => {
    setSelectedDate(null)
    if (month === 1) {
      setYear((y) => y - 1)
      setMonth(12)
    } else {
      setMonth((m) => m - 1)
    }
  }

  const goNextMonth = () => {
    setSelectedDate(null)
    if (month === 12) {
      setYear((y) => y + 1)
      setMonth(1)
    } else {
      setMonth((m) => m + 1)
    }
  }

  const goToday = () => {
    const t = new Date()
    setYear(t.getFullYear())
    setMonth(t.getMonth() + 1)
    if (data?.today) {
      setSelectedDate(data.today)
    }
  }

  const handleConnectGoogleCalendar = async () => {
    if (connectingCal) return
    setConnectingCal(true)
    try {
      const res = await initGoogleCalendar(user.email)
      onUserUpdated(res.user)
      setData((prev) =>
        prev
          ? {
              ...prev,
              google_calendar_synced: true,
              google_calendar_id: res.google_calendar_id,
            }
          : prev,
      )
    } catch {
      // handled silently
    } finally {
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
          {data?.google_calendar_synced || user.google_calendar_id ? (
            <div className="gcal-sync-pill" data-node-id="21:126">
              <span className="asset-box asset-box--15" aria-hidden="true">
                <img src={iconCalendarSync} alt="" />
              </span>
              <span className="gcal-sync-pill__name">Google Calendar</span>
              <span className="gcal-sync-pill__state">Synced</span>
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
                {connectingCal ? 'Connecting…' : 'Connect Google Calendar'}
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
              {data?.google_calendar_synced || user.google_calendar_id
                ? 'Google Calendar synced'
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

      {loading && !data ? (
        <main className="studio-loading">
          <p className="eyebrow-mono">LOADING CALENDAR…</p>
        </main>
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

                <div className="cal-weeks-stack">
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
                            aria-pressed={isSelected}
                            onClick={() => setSelectedDate(d.date)}
                            onDoubleClick={() => {
                              if (d.log) {
                                onNavigate(`/app/articles/${d.log.id}`)
                              } else {
                                onNavigate(`/app?date=${d.date}`)
                              }
                            }}
                          >
                            <div className="cal-cell__top">
                              <span
                                className={`cal-cell__num ${
                                  d.is_today && !isSelected ? 'cal-cell__num--today-pill' : ''
                                }`}
                              >
                                {d.day}
                              </span>
                              {d.is_today && isSelected && (
                                <span className="cal-cell__today-tag">TODAY</span>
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
                              aria-label={`${wk.week_label} daily scores sparkline`}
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
                  <>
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

                      <div className="cal-inspector-items__list">
                        {selectedLog.items.slice(0, 4).map((item, idx) => (
                          <div key={item.id ?? idx} className="cal-task-tile" data-node-id="21:447">
                            <div className="cal-task-tile__row">
                              <span className="asset-box asset-box--16" aria-hidden="true">
                                <img src={iconCheck16} alt="" />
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
                        ))}
                      </div>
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
                          {week.total_pts.toFixed(1)} total pts · 28-day baseline{' '}
                          {data.baseline_28d.toFixed(1)} pts
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  cell && (
                    <div className="cal-inspector-empty">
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
                          : 'Missed days never break your archive or penalize your 28-day rolling baseline. You can still backfill an evening entry anytime.'}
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

              <div className="cal-mobile-weeks">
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
                            onClick={() => setSelectedDate(d.date)}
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
                <section className="cal-bottom-sheet" data-node-id="23:186">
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
                      <div className="cal-inspector-items__list">
                        {selectedLog.items.slice(0, 3).map((item, idx) => (
                          <div key={item.id ?? idx} className="cal-task-tile">
                            <span className="cal-task-tile__title">{item.title}</span>
                            <div className="cal-task-tile__meta cal-task-tile__meta--flush">
                              <PillarChip
                                name={item.pillar_name}
                                weight={item.pillar_weight}
                                theme={item.pillar_theme}
                                size="xs"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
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
    </div>
  )
}
