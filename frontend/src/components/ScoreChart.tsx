import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import { formatDate, formatShortDate, shiftIso, todayIso } from '../lib/dates'
import type { LogsArchiveResponse } from '../lib/folioApi'
import { num, pts, t } from '../lib/i18n'
import { dayShort } from '../lib/score'

type Point = LogsArchiveResponse['chart_points'][number]

interface ScoreChartProps {
  points: Point[]
  onOpen: (logId: number) => void
}

const HEIGHT = 240
const TOP = 14
const BOTTOM = 222
const LEFT = 34
const RIGHT = 14
const DAY_MS = 86_400_000

function dayNumber(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`) / DAY_MS
}

function niceStep(span: number): number {
  return [2, 5, 10, 20, 25, 50, 100, 200, 500].find((step) => span / step <= 4) ?? 1000
}

/** Daily scores against the usual level. */
export function ScoreChart({ points, onOpen }: ScoreChartProps) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  /** A finger has no hover: its first tap shows the day, a second one on the same day opens it. */
  const onlyShows = useRef(false)

  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    // Before the first frame, so that the page has its height at once and may be scrolled to a place.
    setWidth(box.clientWidth)
    const observer = new ResizeObserver(() => setWidth(box.clientWidth))
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  const chart = useMemo(() => {
    if (points.length === 0 || width === 0) return null
    const first = dayNumber(points[0].date)
    const days = Math.max(1, dayNumber(points[points.length - 1].date) - first)
    const highest = Math.max(...points.flatMap((p) => [p.total_score, p.baseline_score]), 5)
    const step = niceStep(highest)
    const top = Math.ceil((highest * 1.04) / step) * step

    const toX = (iso: string) =>
      points.length === 1
        ? (LEFT + width - RIGHT) / 2
        : LEFT + ((dayNumber(iso) - first) / days) * (width - LEFT - RIGHT)
    const toY = (value: number) => BOTTOM - (value / top) * (BOTTOM - TOP)

    const dots = points.map((p) => ({ ...p, x: toX(p.date), y: toY(p.total_score) }))
    const line = (pick: (p: Point) => number | null) =>
      dots
        .map((dot) => ({ x: dot.x, value: pick(dot) }))
        .filter((dot) => dot.value !== null && dot.value > 0)
        .map((dot, i) => `${i ? 'L' : 'M'}${dot.x.toFixed(1)} ${toY(dot.value!).toFixed(1)}`)
        .join(' ')

    const tickCount = Math.min(width < 480 ? 3 : 6, days + 1)
    return {
      dots,
      baseline: line((p) => p.baseline_score),
      scores: line((p) => (p.day_type === 'normal' ? p.total_score : null)),
      gridlines: Array.from({ length: top / step + 1 }, (_, i) => ({
        value: i * step,
        y: toY(i * step),
      })),
      ticks:
        points.length === 1
          ? [points[0].date]
          : Array.from({ length: tickCount }, (_, i) =>
              shiftIso(points[0].date, Math.round((i / (tickCount - 1)) * days)),
            ),
    }
  }, [points, width])

  const active = chart && activeIndex !== null ? chart.dots[activeIndex] : undefined

  const handlePointer = (e: PointerEvent<SVGSVGElement>) => {
    if (!chart) return
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    let nearest = 0
    chart.dots.forEach((dot, i) => {
      if (Math.abs(dot.x - x) < Math.abs(chart.dots[nearest].x - x)) nearest = i
    })
    if (e.type === 'pointerdown') {
      onlyShows.current = e.pointerType !== 'mouse' && nearest !== activeIndex
    }
    setActiveIndex(nearest)
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!chart) return
    const last = chart.dots.length - 1
    if (e.key === 'Enter' && active) onOpen(active.id)
    else if (e.key === 'Escape') setActiveIndex(null)
    else if (e.key === 'ArrowLeft') setActiveIndex((i) => Math.max(0, (i ?? last + 1) - 1))
    else if (e.key === 'ArrowRight') setActiveIndex((i) => Math.min(last, (i ?? last - 1) + 1))
    else return
    e.preventDefault()
  }

  return (
    <div className="score-chart">
      <div ref={boxRef} className="score-chart__box" style={{ height: HEIGHT }}>
        {chart && (
          <svg
            width={width}
            height={HEIGHT}
            role="application"
            tabIndex={0}
            aria-label={t('Daily scores. Use the left and right arrow keys to move between days, Enter to open one.')}
            onPointerMove={handlePointer}
            onPointerDown={handlePointer}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') setActiveIndex(null)
            }}
            onBlur={() => setActiveIndex(null)}
            onKeyDown={handleKeyDown}
            onClick={() => {
              if (active && !onlyShows.current) onOpen(active.id)
            }}
          >
            <clipPath id="score-chart-area">
              <rect x={LEFT - 6} y={TOP - 6} width={width - LEFT} height={BOTTOM - TOP + 12} />
            </clipPath>
            {chart.gridlines.map((grid) => (
              <g key={grid.value}>
                <line x1={LEFT} x2={width - RIGHT} y1={grid.y} y2={grid.y} className="score-chart__grid" />
                <text x={LEFT - 10} y={grid.y + 4} textAnchor="end" className="score-chart__scale">
                  {grid.value}
                </text>
              </g>
            ))}
            {active && (
              <line x1={active.x} x2={active.x} y1={TOP} y2={BOTTOM} className="score-chart__cursor" />
            )}
            {/* The key replays the drawing when another period is chosen. */}
            <g key={`${points[0].date}-${points.length}`} clipPath="url(#score-chart-area)">
              <path d={chart.scores} pathLength={1} className="score-chart__scores" />
              <path d={chart.baseline} pathLength={1} className="score-chart__baseline" />
              {chart.dots.map((dot, i) => (
                <circle
                  key={dot.id}
                  cx={dot.x}
                  cy={dot.y}
                  r={i === activeIndex ? 5.5 : chart.dots.length > 60 ? 2.6 : 3.8}
                  className={`score-chart__dot ${
                    dot.day_type !== 'normal'
                      ? 'is-rest'
                      : dot.pace_state === 'above'
                        ? 'is-above'
                        : ''
                  } ${i === activeIndex ? 'is-active' : ''}`}
                />
              ))}
            </g>
          </svg>
        )}
        {active && (
          <div
            className="score-chart__tip"
            style={{
              left: Math.min(Math.max(active.x, 112), Math.max(112, width - 112)),
              top: active.y < 84 ? active.y + 14 : active.y - 14,
              translate: active.y < 84 ? '-50% 0' : '-50% -100%',
            }}
          >
            <span className="score-chart__tip-date">
              {formatDate(active.date, { weekday: 'short', month: 'short', day: 'numeric' })}
              {active.day_type !== 'normal' && ` · ${active.day_type === 'rest' ? t('Rest day') : t('Sick day')}`}
            </span>
            <strong>{active.day_title || t('Evening Entry')}</strong>
            <span>
              {pts(active.total_score)}
              {active.baseline_score > 0 && ` · ${t('usual {n}', { n: num(active.baseline_score) })}`}
            </span>
            {active.comparison && <span>{dayShort(active.comparison, active.date)}</span>}
          </div>
        )}
        <p className="visually-hidden" aria-live="polite">
          {active &&
            t('{date}, {title}, {n} points', {
              date: formatShortDate(active.date),
              title: active.day_title,
              n: num(active.total_score),
            })}
        </p>
      </div>
      <div className="trajectory-xaxis score-chart__axis" aria-hidden="true">
        {chart?.ticks.map((iso) => (
          <span key={iso} className={iso === todayIso() ? 'trajectory-xaxis__today' : ''}>
            {iso === todayIso() ? t('Today') : formatShortDate(iso)}
          </span>
        ))}
      </div>
    </div>
  )
}
