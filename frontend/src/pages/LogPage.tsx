import { useEffect, useMemo, useState } from 'react'

import iconArrowUpRight from '../assets/figma/icon-arrow-up-right.svg'
import iconSearch from '../assets/figma/icon-search.svg'
import { getPillarGlyphSrc, PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import {
  fetchLogsArchive,
  fetchPillars,
  loadDemoNotebook,
  type DailyLog,
  type LogsArchiveResponse,
  type Pillar,
} from '../lib/folioApi'

interface LogPageProps {
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

function formatSinceDate(firstIso: string | null): string {
  if (!firstIso) return 'No entries yet'
  const full = new Date(`${firstIso}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
  return `Since ${full}`
}

function formatShortDate(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function formatBoxDate(iso: string): string {
  return formatShortDate(iso).toUpperCase()
}

function formatRowEyebrow(iso: string, entryNumber: number): string {
  const dow = new Date(`${iso}T12:00:00`)
    .toLocaleDateString('en-US', { weekday: 'long' })
    .toUpperCase()
  return `${dow} · ENTRY #${String(entryNumber).padStart(3, '0')}`
}

function formatMonthGroupKey(iso: string): string {
  return new Date(`${iso}T12:00:00`)
    .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    .toUpperCase()
}

export default function LogPage({ onUserUpdated, onNavigate }: LogPageProps) {
  const [pillars, setPillars] = useState<Pillar[]>([])
  const [archive, setArchive] = useState<LogsArchiveResponse | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [selectedPillar, setSelectedPillar] = useState<string>('all')
  const [range, setRange] = useState<'30d' | '90d' | 'all'>('30d')
  const [loading, setLoading] = useState(true)
  const [seeding, setSeeding] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchQuery.trim()), 200)
    return () => window.clearTimeout(timer)
  }, [searchQuery])

  useEffect(() => {
    const controller = new AbortController()
    fetchPillars(controller.signal)
      .then(setPillars)
      .catch(() => {})
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    fetchLogsArchive(
      { q: debouncedQuery, pillar: selectedPillar, range },
      controller.signal,
    )
      .then(setArchive)
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [debouncedQuery, selectedPillar, range])

  const handleLoadSample = async () => {
    setSeeding(true)
    try {
      const res = await loadDemoNotebook()
      onUserUpdated(res.user)
      setPillars(res.pillars)
      const refreshed = await fetchLogsArchive({ range })
      setArchive(refreshed)
    } catch {
      // ignore
    } finally {
      setSeeding(false)
    }
  }

  const groupedByMonth = useMemo(() => {
    const groups: Array<{ monthLabel: string; items: DailyLog[] }> = []
    if (!archive) return groups
    for (const lg of archive.logs) {
      const key = formatMonthGroupKey(lg.date)
      const last = groups[groups.length - 1]
      if (last && last.monthLabel === key) {
        last.items.push(lg)
      } else {
        groups.push({ monthLabel: key, items: [lg] })
      }
    }
    return groups
  }, [archive])

  const chartGeometry = useMemo(() => {
    const pts = archive?.chart_points ?? []
    const width = 806
    const padX = 42
    const topY = 26
    const botY = 128

    if (pts.length === 0) {
      return { dots: [], baselinePath: '', xLabels: [] }
    }

    const allVals = pts.flatMap((p) => [p.total_score, p.baseline_score]).filter((v) => v > 0)
    const minVal = Math.max(0, Math.min(...allVals, 8) - 3)
    const maxVal = Math.max(...allVals, 18) + 2
    const span = Math.max(1, maxVal - minVal)

    const toX = (idx: number) =>
      pts.length === 1 ? width / 2 : padX + (idx / (pts.length - 1)) * (width - padX * 2)
    const toY = (val: number) => botY - ((val - minVal) / span) * (botY - topY)

    const dots = pts.map((p, i) => ({
      ...p,
      cx: toX(i),
      cy: toY(p.total_score),
      by: toY(p.baseline_score || archive?.summary.baseline_28d || p.total_score),
      isLatest: i === pts.length - 1,
    }))

    const baselinePath = dots
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${d.cx.toFixed(1)} ${d.by.toFixed(1)}`)
      .join(' ')

    const labelCount = Math.min(6, dots.length)
    const xLabels: Array<{ label: string; isLatest: boolean }> = []
    for (let i = 0; i < labelCount; i += 1) {
      const idx =
        labelCount === 1 ? 0 : Math.round((i / (labelCount - 1)) * (dots.length - 1))
      const pt = dots[idx]
      xLabels.push({
        label: pt.isLatest && pt.label === 'Today' ? `${formatShortDate(pt.date)} (Today)` : pt.label,
        isLatest: pt.isLatest,
      })
    }

    return { dots, baselinePath, xLabels }
  }, [archive])

  const summary = archive?.summary

  return (
    <div className="ws-page ws-page--log" data-node-id="31:74">
      <WorkspaceNav active="log" onNavigate={onNavigate} />

      {/* Log Header Bar (Figma node 31:94) */}
      <div className="log-header-bar" data-node-id="31:94">
        <div className="log-title-group" data-node-id="31:95">
          <h1 className="log-page-title" data-node-id="31:96">
            Log
          </h1>
          {summary && (
            <span className="log-meta-pill" data-node-id="31:97">
              {summary.total_dumps} {summary.total_dumps === 1 ? 'dump' : 'dumps'}
            </span>
          )}
        </div>

        <search className="log-search-filters" data-node-id="31:99">
          <div className="log-search-box" data-node-id="31:100">
            <span className="asset-box asset-box--15" aria-hidden="true">
              <img src={iconSearch} alt="" />
            </span>
            <label className="visually-hidden" htmlFor="log-archive-search">
              Search dumps or titles
            </label>
            <input
              id="log-archive-search"
              type="search"
              name="q"
              className="log-search-input"
              placeholder="Search dumps or titles…"
              autoComplete="off"
              spellCheck={false}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="log-filter-pills" role="group" aria-label="Filter by Focus Pillar">
            <button
              type="button"
              aria-pressed={selectedPillar === 'all'}
              className={`log-filter-pill ${selectedPillar === 'all' ? 'is-active' : ''}`}
              onClick={() => setSelectedPillar('all')}
              data-node-id="31:105"
            >
              All
            </button>

            {pillars.map((p) => {
              const active = selectedPillar === String(p.id)
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  className={`log-filter-pill ${active ? 'is-active' : ''}`}
                  onClick={() => setSelectedPillar(active ? 'all' : String(p.id))}
                >
                  <span className="asset-box asset-box--7" aria-hidden="true">
                    <img src={getPillarGlyphSrc(p.theme, '7')} alt="" />
                  </span>
                  <span>{p.name}</span>
                </button>
              )
            })}
          </div>
        </search>
      </div>

      {/* Progress Overview Row (Figma node 31:119) */}
      {summary && (
        <section className="log-overview-row" data-node-id="31:119">
          <div className="trajectory-card" data-node-id="31:120">
            <div className="trajectory-card__header" data-node-id="31:121">
              <h2 className="trajectory-card__title">Daily Score &amp; Baseline</h2>

              <div className="trajectory-card__controls" data-node-id="31:125">
                <span className="trajectory-legend trajectory-legend--baseline">
                  <span className="trajectory-legend__line trajectory-legend__line--green" />
                  <span>28d baseline ({summary.baseline_28d.toFixed(1)})</span>
                </span>

                <span className="trajectory-legend">
                  <span className="trajectory-legend__line trajectory-legend__line--ink" />
                  <span>Daily score</span>
                </span>

                <div
                  className="timeframe-toggle"
                  role="group"
                  aria-label="Chart timeframe"
                  data-node-id="31:132"
                >
                  {(['30d', '90d', 'all'] as const).map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      aria-pressed={range === tf}
                      className={`timeframe-btn ${range === tf ? 'is-active' : ''}`}
                      onClick={() => setRange(tf)}
                    >
                      {tf.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="trajectory-chart-box" data-node-id="47:102">
              {chartGeometry.dots.length === 0 ? (
                <div className="trajectory-chart-empty">
                  <span>Your daily score trajectory will appear after your first evening dump.</span>
                </div>
              ) : (
                <svg
                  viewBox="0 0 806 146"
                  className="trajectory-svg"
                  role="img"
                  aria-label="Daily score versus 28-day rolling baseline chart"
                >
                  {[25, 65, 104, 140].map((gy) => (
                    <line
                      key={gy}
                      x1="18"
                      y1={gy}
                      x2="788"
                      y2={gy}
                      stroke="#E7E5E0"
                      strokeWidth="1"
                    />
                  ))}

                  {chartGeometry.baselinePath && (
                    <path
                      d={chartGeometry.baselinePath}
                      fill="none"
                      stroke="#116944"
                      strokeWidth="2.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {chartGeometry.dots.map((d) => {
                    const isAbove = d.total_score >= d.baseline_score
                    const isRestOrLight =
                      d.day_type !== 'normal' || d.delta_percent <= -12
                    return (
                      <g
                        key={d.id}
                        className="trajectory-dot-group"
                        onClick={() => onNavigate(`/app/articles/${d.id}`)}
                      >
                        <title>{`${d.label}: ${d.day_title} (${d.total_score.toFixed(1)} pts)`}</title>
                        {d.isLatest && (
                          <circle cx={d.cx} cy={d.cy} r={8} fill="#C9F0DD" />
                        )}
                        <circle
                          cx={d.cx}
                          cy={d.cy}
                          r={d.isLatest ? 4.5 : 4.2}
                          fill={
                            isRestOrLight
                              ? '#FFFFFF'
                              : isAbove
                                ? '#116944'
                                : '#57534E'
                          }
                          stroke={
                            isRestOrLight
                              ? '#69635B'
                              : isAbove
                                ? '#116944'
                                : '#57534E'
                          }
                          strokeWidth={isRestOrLight ? '1.8' : '0'}
                        />
                      </g>
                    )
                  })}
                </svg>
              )}
            </div>

            {chartGeometry.xLabels.length > 0 && (
              <div className="trajectory-xaxis" data-node-id="31:149">
                {chartGeometry.xLabels.map((xl, idx) => (
                  <span
                    key={idx}
                    className={xl.isLatest ? 'trajectory-xaxis__today' : ''}
                  >
                    {xl.label}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Right KPI Card: Calibrating (<14 days, Figma 47:125) OR 28-Day Baseline (Figma 47:92) */}
          <div className="progress-kpi-card" data-node-id="31:156">
            {summary.is_calibrating ? (
              <div className="kpi-black-tile kpi-black-tile--calibrating" data-node-id="47:125">
                <span className="kpi-black-tile__eyebrow">CALIBRATING BASELINE</span>
                <span className="kpi-black-tile__value">
                  {summary.calibration_days} / 14 days
                </span>
                <div className="calibration-track" aria-hidden="true">
                  <div
                    className="calibration-track__fill"
                    style={{
                      width: `${Math.max(6, (summary.calibration_days / 14) * 100)}%`,
                    }}
                  />
                </div>
                <p className="kpi-black-tile__sub">
                  Pace appears after 14 normal days
                </p>
              </div>
            ) : (
              <div className="kpi-black-tile" data-node-id="47:92">
                <span className="kpi-black-tile__eyebrow">28-DAY BASELINE</span>
                <div className="kpi-black-tile__row">
                  <span className="kpi-black-tile__value">
                    {summary.baseline_28d.toFixed(1)}
                  </span>
                  <span className="kpi-black-tile__unit">pts/day</span>
                </div>
                <p className="kpi-black-tile__sub">Rolling average of 28 normal days</p>
              </div>
            )}

            <div className="kpi-light-tile" data-node-id="47:98">
              <span className="kpi-light-tile__eyebrow">DAYS LOGGED</span>
              <span className="kpi-light-tile__value">{summary.total_dumps}</span>
              <p className="kpi-light-tile__sub">
                {formatSinceDate(summary.first_log_date)}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Archive Feed or Empty State (Figma node 31:178 / 47:142) */}
      {loading && !archive ? (
        <main className="studio-loading">
          <p className="eyebrow-mono">LOADING ARCHIVE…</p>
        </main>
      ) : groupedByMonth.length === 0 ? (
        <section className="empty-archive-card" data-node-id="47:142">
          <p className="eyebrow-mono">
            {debouncedQuery || selectedPillar !== 'all' ? 'NO MATCHING ENTRIES' : 'EMPTY ARCHIVE'}
          </p>
          <h2 className="empty-archive-card__title">
            {debouncedQuery || selectedPillar !== 'all'
              ? 'No dumps matched your filter'
              : 'Your archive starts tonight'}
          </h2>
          <p className="empty-archive-card__copy">
            {debouncedQuery || selectedPillar !== 'all'
              ? 'Try clearing the search query or switching back to All Focus Pillars.'
              : 'Write your first evening brain-dump. Folio turns it into a readable article and tracks your natural pace over time.'}
          </p>
          <div className="empty-archive-card__actions">
            {debouncedQuery || selectedPillar !== 'all' ? (
              <button
                type="button"
                className="empty-archive-cta"
                onClick={() => {
                  setSearchQuery('')
                  setSelectedPillar('all')
                }}
              >
                Clear filters
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="empty-archive-cta"
                  onClick={() => onNavigate('/app')}
                  data-node-id="47:146"
                >
                  Write tonight&apos;s dump →
                </button>
                <button
                  type="button"
                  className="empty-archive-cta"
                  disabled={seeding}
                  onClick={() => void handleLoadSample()}
                >
                  {seeding ? 'Loading showcase…' : 'Load sample 20-day archive'}
                </button>
              </>
            )}
          </div>
        </section>
      ) : (
        <div className="log-archive-sections" data-node-id="31:178">
          {groupedByMonth.map((group) => (
            <section key={group.monthLabel} className="log-month-group">
              <div className="log-month-header" data-node-id="31:175">
                <span>
                  {group.monthLabel} · {group.items.length} LOGGED{' '}
                  {group.items.length === 1 ? 'DAY' : 'DAYS'}
                </span>
              </div>

              <div className="log-feed-list">
                {group.items.map((entry) => {
                  const isAbove = entry.pace.state === 'above'
                  return (
                    <article
                      key={entry.id}
                      className="archive-row-card"
                      onClick={() => onNavigate(`/app/articles/${entry.id}`)}
                      data-node-id="31:179"
                    >
                      <div
                        className={`archive-score-box ${
                          isAbove ? 'archive-score-box--above' : 'archive-score-box--neutral'
                        }`}
                        data-node-id="31:180"
                      >
                        <span className="archive-score-box__date">
                          {formatBoxDate(entry.date)}
                        </span>
                        <span className="archive-score-box__pts">
                          {entry.total_score.toFixed(1)} pts
                        </span>
                        <span className="archive-score-box__pace">
                          {entry.pace.short_label}
                        </span>
                      </div>

                      <div className="archive-entry-body" data-node-id="31:184">
                        <span className="archive-entry-eyebrow">
                          {formatRowEyebrow(entry.date, entry.entry_number)}
                        </span>
                        <h3 className="archive-entry-title">
                          {entry.day_title || 'Evening Entry'}
                        </h3>
                        <p className="archive-entry-excerpt">{entry.excerpt}</p>

                        <div className="archive-entry-meta" data-node-id="31:188">
                          {entry.pillars_used.map((p) => (
                            <PillarChip
                              key={p.id}
                              name={p.name}
                              weight={p.weight}
                              theme={p.theme}
                              size="sm"
                            />
                          ))}
                          <span className="archive-entry-counts">
                            · {entry.items.length}{' '}
                            {entry.items.length === 1 ? 'item' : 'items'}
                            {entry.total_duration_mins > 0
                              ? ` · ${entry.total_duration_mins}m`
                              : ''}
                          </span>
                        </div>
                      </div>

                      <a
                        href={`/app/articles/${entry.id}`}
                        className="archive-read-btn"
                        onClick={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          onNavigate(`/app/articles/${entry.id}`)
                        }}
                        data-node-id="31:202"
                      >
                        <span>Read article</span>
                        <span className="asset-box asset-box--14" aria-hidden="true">
                          <img src={iconArrowUpRight} alt="" />
                        </span>
                      </a>
                    </article>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
