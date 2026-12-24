import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react'

import iconStampCheck from '../assets/figma/icon-stamp-check.svg'
import thumbSunburst from '../assets/desk/sunburst.webp'
import thumbTerrier from '../assets/desk/terrier.webp'
import thumbTulips from '../assets/desk/tulips.webp'
import type { ChecklistItem, DailyLog } from '../lib/folioApi'
import { getPillarGlyphSrc } from './WorkspaceNav'

// The physics engine is only needed here, so it stays out of the main bundle.
const DeskObjects = lazy(() => import('./DeskObjects'))

interface DumpFilledProps {
  log: DailyLog
  headline: string
  dateLabel: string
  subtitle: string
  articleLabel: string
  error: string | null
  status: string | null
  syncing: boolean
  onToggleItem: (item: ChecklistItem) => void
  onAddItem: () => void
  onSync: () => void
  onNavigate: (path: string) => void
  /** The prompt bar. */
  children: ReactNode
}

function getThumbSrc(log: DailyLog): string {
  const url = log.blocks.find((block) => block.type === 'photo')?.image_url
  if (!url || url === 'sunburst') return thumbSunburst
  if (/^(data:|https?:|\/)/.test(url)) return url
  return url === 'terrier' ? thumbTerrier : thumbTulips
}

function formatScore(log: DailyLog): string {
  const total = log.total_score.toFixed(1)
  return log.baseline_score > 0 ? `${total} / ${log.baseline_score.toFixed(1)} pts` : `${total} pts`
}

/** 02 / Dump — the day already has an entry: add to it, or open what is there. */
export function DumpFilled({
  log,
  headline,
  dateLabel,
  subtitle,
  articleLabel,
  error,
  status,
  syncing,
  onToggleItem,
  onAddItem,
  onSync,
  onNavigate,
  children,
}: DumpFilledProps) {
  const cardsRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const itemCountRef = useRef(log.items.length)
  const articlePath = `/app/articles/${log.id}`

  // New items land at the end of the list, which may be scrolled out of view.
  useEffect(() => {
    const list = listRef.current
    if (list && log.items.length > itemCountRef.current) list.scrollTop = list.scrollHeight
    itemCountRef.current = log.items.length
  }, [log.items.length])

  return (
    <>
      <main className="filled-center">
        <div className="hero-studio-header">
          <h1 className="hero-studio-headline">{headline}</h1>
          <p className="hero-studio-subtitle">
            {dateLabel}
            <span className="subtitle-more"> · {subtitle}</span>
          </p>
        </div>

        {error && (
          <p className="studio-alert" role="alert">
            {error}
          </p>
        )}
        <p className="visually-hidden" role="status">
          {status}
        </p>

        {children}

        <div className="today-cards" ref={cardsRef}>
          <article className="today-card today-card--article">
            <div className="today-card__head">
              <p className="today-card__label">{articleLabel}</p>
            </div>
            <div className="today-article__main">
              <div>
                <h2 className="today-article__title">
                  <a
                    href={articlePath}
                    onClick={(e) => {
                      e.preventDefault()
                      onNavigate(articlePath)
                    }}
                  >
                    {log.day_title || 'Evening Entry'}
                  </a>
                </h2>
                <p className="today-article__excerpt">{log.excerpt}</p>
              </div>
              <img className="today-article__thumb" src={getThumbSrc(log)} alt="" />
            </div>
            <div className="today-card__foot">
              <button type="button" className="soft-btn" onClick={() => onNavigate(articlePath)}>
                Read article
              </button>
              <button
                type="button"
                className="text-btn"
                onClick={() => onNavigate(`/app/editor/${log.id}`)}
              >
                Edit
              </button>
            </div>
          </article>

          <section className="today-card" aria-labelledby="accomplished-title">
            <div className="today-card__head">
              <h2 className="done-title" id="accomplished-title">
                Accomplished
              </h2>
              <span
                className="done-score"
                title={log.baseline_score > 0 ? 'Score / your baseline' : 'Score'}
              >
                {formatScore(log)}
              </span>
            </div>
            {log.items.length > 0 ? (
              <ul className="today-list" ref={listRef}>
                {log.items.map((item) => (
                  <li key={item.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={item.is_completed}
                        onChange={() => onToggleItem(item)}
                      />
                      <span className="done-task">{item.title}</span>
                      <span className={`done-pillar done-pillar--${item.pillar_theme}`}>
                        <img src={getPillarGlyphSrc(item.pillar_theme)} alt="" />
                        {item.pillar_name} {item.pillar_weight.toFixed(1)}x
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="today-list__empty">Nothing on the list yet.</p>
            )}
            <div className="today-card__foot">
              <button type="button" className="solid-btn" disabled={syncing} onClick={onSync}>
                <span className="asset-box" aria-hidden="true">
                  <img src={iconStampCheck} alt="" />
                </span>
                {syncing ? 'Syncing…' : log.google_event_id ? 'Update Calendar' : 'Sync to Calendar'}
              </button>
              <button type="button" className="text-btn" onClick={onAddItem}>
                Add item
              </button>
            </div>
          </section>
        </div>
      </main>

      <Suspense fallback={null}>
        <DeskObjects aboveRef={cardsRef} />
      </Suspense>
    </>
  )
}
