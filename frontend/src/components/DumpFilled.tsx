import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react'

import iconStampCheck from '../assets/figma/icon-stamp-check.svg'
import type { ChecklistItem, DailyLog } from '../lib/folioApi'
import { resolvePhotoSrc } from '../lib/photos'
import { ActionMenu } from './ActionMenu'
import { AnimatedNumber } from './AnimatedNumber'
import { getPillarGlyphSrc } from './WorkspaceNav'

// The physics engine is only needed here, so it stays out of the main bundle.
const DeskObjects = lazy(() => import('./DeskObjects'))

interface DumpFilledProps {
  log: DailyLog
  headline: string
  dateLabel: string
  subtitle: string
  articleLabel: string
  syncing: boolean
  calendarLabel: string
  onToggleItem: (item: ChecklistItem) => void
  onEditItem: (item: ChecklistItem) => void
  onRemoveItem: (item: ChecklistItem) => void
  onAddItem: () => void
  onSync: () => void
  onDelete: () => void
  onNavigate: (path: string) => void
  /** The prompt bar. */
  children: ReactNode
}

function getThumbSrc(log: DailyLog): string | null {
  const photo = log.blocks.find((block) => block.type === 'photo')
  return photo ? resolvePhotoSrc(photo.image_url) : null
}

/** 02 / Dump — the day already has an entry: add to it, or open what is there. */
export function DumpFilled({
  log,
  headline,
  dateLabel,
  subtitle,
  articleLabel,
  syncing,
  calendarLabel,
  onToggleItem,
  onEditItem,
  onRemoveItem,
  onAddItem,
  onSync,
  onDelete,
  onNavigate,
  children,
}: DumpFilledProps) {
  const cardsRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const itemCountRef = useRef(log.items.length)
  const articlePath = `/app/articles/${log.id}`
  const thumbSrc = getThumbSrc(log)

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

        {children}

        <div className="today-cards" ref={cardsRef}>
          <article className="today-card today-card--article">
            <div className="today-card__head">
              <p className="today-card__label">{articleLabel}</p>
              <ActionMenu
                label="More actions for this entry"
                actions={[{ label: 'Delete entry', danger: true, onSelect: onDelete }]}
              />
            </div>
            <div className={`today-article__main ${thumbSrc ? '' : 'has-no-photo'}`}>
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
              {thumbSrc && <img className="today-article__thumb" src={thumbSrc} alt="" />}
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
                title={log.baseline_score > 0 ? 'Score / your 7-day baseline' : 'Score'}
              >
                <AnimatedNumber value={log.total_score} />
                {log.baseline_score > 0 && ` / ${log.baseline_score.toFixed(1)}`} pts
              </span>
            </div>
            {log.items.length > 0 ? (
              <ul className="today-list" ref={listRef}>
                {log.items.map((item) => (
                  <li key={item.id} className="today-list__row">
                    <label>
                      <input
                        type="checkbox"
                        className="folio-check"
                        checked={item.is_completed}
                        onChange={() => onToggleItem(item)}
                      />
                      <span className="done-task">
                        <span className="done-text">{item.title}</span>
                      </span>
                      <span className={`done-pillar done-pillar--${item.pillar_theme}`}>
                        <img src={getPillarGlyphSrc(item.pillar_theme)} alt="" />
                        {item.pillar_name} {item.pillar_weight.toFixed(1)}x
                      </span>
                    </label>
                    <ActionMenu
                      label={`Actions for ${item.title}`}
                      actions={[
                        { label: 'Edit item', onSelect: () => onEditItem(item) },
                        { label: 'Remove', danger: true, onSelect: () => onRemoveItem(item) },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="today-list__empty">Nothing on the list yet.</p>
            )}
            <div className="today-card__foot">
              <button type="button" className="solid-btn" disabled={syncing} onClick={onSync}>
                <span
                  key={log.synced_at ?? 'never'}
                  className={`asset-box ${log.google_event_id ? 'stamp-icon' : ''}`}
                  aria-hidden="true"
                >
                  <img src={iconStampCheck} alt="" />
                </span>
                {calendarLabel}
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
