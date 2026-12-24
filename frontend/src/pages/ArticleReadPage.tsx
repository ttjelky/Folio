import { useEffect, useMemo, useState } from 'react'

import imgCardMoodyTulips from '../assets/figma/card-moody-tulips.png'
import imgCardSunburstRisograph from '../assets/figma/card-sunburst-risograph.png'
import imgCardTerrierInClouds from '../assets/figma/card-terrier-in-clouds.png'
import dotSync6 from '../assets/figma/dot-sync-6.svg'
import iconBackArrow from '../assets/figma/icon-back-arrow.svg'
import iconCheck16 from '../assets/figma/icon-check-16.svg'
import iconPen from '../assets/figma/icon-pen.svg'
import { PillarChip } from '../components/WorkspaceNav'
import { fetchLogDetail, type ArticleBlock, type DailyLog } from '../lib/folioApi'

interface ArticleReadPageProps {
  logId: number
  backLabel?: string
  backPath?: string
  onNavigate: (path: string) => void
}

function formatMonthBreadcrumb(isoDate: string, entryNumber: number): string {
  const d = new Date(`${isoDate}T12:00:00`)
  const monthYear = d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  return `${monthYear}  /  Entry #${String(entryNumber).padStart(3, '0')}`
}

function formatHeroEyebrow(isoDate: string, entryNumber: number, readMins: number): string {
  const d = new Date(`${isoDate}T12:00:00`)
  const full = d
    .toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    })
    .toUpperCase()
  return `${full} · ENTRY #${String(entryNumber).padStart(3, '0')} · ${readMins} MIN READ`
}

function formatShortMonDay(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00`)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function resolvePhotoSrc(imageKey?: string): string {
  if (!imageKey || imageKey === 'tulips') return imgCardMoodyTulips
  if (imageKey === 'sunburst') return imgCardSunburstRisograph
  if (imageKey === 'terrier') return imgCardTerrierInClouds
  if (imageKey.startsWith('http') || imageKey.startsWith('data:') || imageKey.startsWith('/')) {
    return imageKey
  }
  return imgCardMoodyTulips
}

export default function ArticleReadPage({
  logId,
  backLabel = 'Calendar',
  backPath = '/app/calendar',
  onNavigate,
}: ArticleReadPageProps) {
  const [log, setLog] = useState<DailyLog | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeTocId, setActiveTocId] = useState<string>('sec-01')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    fetchLogDetail(logId, controller.signal)
      .then((data) => {
        setLog(data)
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Entry not found.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [logId])

  const tocSections = useMemo(() => {
    if (!log) return []
    const items: Array<{ id: string; num: string; title: string }> = []
    let counter = 1
    log.blocks.forEach((b, idx) => {
      if ((b.type === 'h2' || b.type === 'h3') && b.text) {
        const num = String(counter).padStart(2, '0')
        items.push({
          id: `sec-block-${idx}`,
          num,
          title: b.text,
        })
        counter += 1
      }
    })
    items.push({
      id: 'sec-accomplished',
      num: String(counter).padStart(2, '0'),
      title: `Accomplished checklist (${log.items.length})`,
    })
    return items
  }, [log])

  useEffect(() => {
    if (tocSections[0]) {
      setActiveTocId(tocSections[0].id)
    }
  }, [tocSections])

  const scrollToAnchor = (anchorId: string) => {
    setActiveTocId(anchorId)
    const el = document.getElementById(anchorId)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  let headingCounter = 0

  const renderEditorialBlock = (block: ArticleBlock, idx: number) => {
    if (block.type === 'h2' || block.type === 'h3') {
      headingCounter += 1
      const num = String(headingCounter).padStart(2, '0')
      const secId = `sec-block-${idx}`
      return (
        <div key={block.id || idx} id={secId} className="reader-subtopic-head">
          <span className="reader-subtopic-num">{num}</span>
          <h2 className="reader-subtopic-title">{block.text}</h2>
        </div>
      )
    }

    if (block.type === 'quote') {
      return (
        <aside key={block.id || idx} className="reader-callout" data-node-id="55:155">
          <span className="reader-callout__bar" aria-hidden="true" />
          <p className="reader-callout__text">“{block.text}”</p>
        </aside>
      )
    }

    if (block.type === 'code') {
      return (
        <pre key={block.id || idx} className="reader-code-block">
          <code>{block.text}</code>
        </pre>
      )
    }

    if (block.type === 'list' || block.type === 'tasks') {
      const listItems = block.items ?? (block.text ? block.text.split('\n') : [])
      return (
        <ul key={block.id || idx} className="reader-bullet-list">
          {listItems.map((item, i) => (
            <li key={i}>
              <span className="reader-bullet-dot" aria-hidden="true">
                •
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )
    }

    if (block.type === 'photo') {
      const photoSrc = resolvePhotoSrc(block.image_url)
      if (block.layout === 'split') {
        const notes = block.notes ?? []
        return (
          <div key={block.id || idx} className="reader-photo-split" data-node-id="55:166">
            <figure className="reader-photo-split__fig">
              <div className="reader-photo-split__img-wrap">
                <img src={photoSrc} alt={block.caption || ''} />
              </div>
              {block.caption && (
                <figcaption className="reader-figcaption">{block.caption}</figcaption>
              )}
            </figure>
            <div className="reader-photo-split__notes">
              {block.note_intro && (
                <p className="reader-photo-split__intro">{block.note_intro}</p>
              )}
              {notes.length > 0 && (
                <ul className="reader-bullet-list">
                  {notes.map((n, i) => (
                    <li key={i}>
                      <span className="reader-bullet-dot" aria-hidden="true">
                        •
                      </span>
                      <span>{n}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )
      }

      return (
        <figure key={block.id || idx} className="reader-photo-full" data-node-id="55:158">
          <div className="reader-photo-full__img-wrap">
            <img src={photoSrc} alt={block.caption || ''} />
          </div>
          {block.caption && <figcaption className="reader-figcaption">{block.caption}</figcaption>}
        </figure>
      )
    }

    return (
      <p key={block.id || idx} className="reader-paragraph">
        {block.text}
      </p>
    )
  }

  return (
    <div className="reader-page" data-node-id="55:92">
      <header className="reader-topbar" data-node-id="55:93">
        <div className="reader-topbar__left" data-node-id="55:94">
          <button
            type="button"
            className="reader-back-btn"
            onClick={() => onNavigate(backPath)}
            data-node-id="55:95"
          >
            <span className="asset-box asset-box--14" aria-hidden="true">
              <img src={iconBackArrow} alt="" />
            </span>
            <span>{backLabel}</span>
          </button>

          {log && (
            <span className="reader-breadcrumb" data-node-id="55:99">
              {formatMonthBreadcrumb(log.date, log.entry_number)}
            </span>
          )}
        </div>

        {log && (
          <div className="reader-topbar__right" data-node-id="55:105">
            {log.day_type === 'normal' && log.baseline_7d_score > 0 ? (
              <span className="reader-score-pill" data-node-id="55:106">
                <span className="asset-box asset-box--6" aria-hidden="true">
                  <img src={dotSync6} alt="" />
                </span>
                <span>
                  {log.delta_7d_percent >= 0
                    ? `+${log.delta_7d_percent.toFixed(1)}%`
                    : `${log.delta_7d_percent.toFixed(1)}%`}{' '}
                  vs 7d avg
                </span>
              </span>
            ) : (
              <span className="reader-score-pill">
                <span className="asset-box asset-box--6" aria-hidden="true">
                  <img src={dotSync6} alt="" />
                </span>
                <span>{log.total_score.toFixed(1)} pts</span>
              </span>
            )}

            <button
              type="button"
              className="reader-edit-btn"
              onClick={() => onNavigate(`/app/editor/${log.id}`)}
              data-node-id="55:109"
            >
              <span className="asset-box asset-box--13" aria-hidden="true">
                <img src={iconPen} alt="" />
              </span>
              <span>Edit</span>
            </button>
          </div>
        )}
      </header>

      {loading ? (
        <main className="studio-loading">
          <p className="eyebrow-mono">LOADING ARTICLE…</p>
        </main>
      ) : error || !log ? (
        <main className="studio-loading">
          <p className="auth-form-error" role="alert">
            {error ?? 'Article not found.'}
          </p>
          <button
            type="button"
            className="btn-secondary-outline"
            onClick={() => onNavigate('/app/log')}
          >
            Back to Log Archive
          </button>
        </main>
      ) : (
        <main className="reader-container" data-node-id="55:113">
          {/* Left sticky Table of Contents */}
          <aside className="reader-toc" aria-label="Article outline" data-node-id="55:114">
            <p className="reader-toc__heading" data-node-id="55:115">
              IN THIS ENTRY
            </p>
            <div className="reader-toc__list">
              {tocSections.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  className={`reader-toc__item ${activeTocId === sec.id ? 'is-active' : ''}`}
                  onClick={() => scrollToAnchor(sec.id)}
                >
                  <span className="reader-toc__num">{sec.num}</span>
                  <span className="reader-toc__label">{sec.title}</span>
                </button>
              ))}
            </div>
            <div className="parsed-divider" />
            <div className="reader-toc__stats" data-node-id="55:129">
              <p>{log.total_score.toFixed(1)} pts earned</p>
              <p>
                {log.baseline_7d_score > 0
                  ? `${log.baseline_7d_score.toFixed(1)} pts 7d baseline`
                  : 'Baseline calibrating'}
              </p>
              <p>{log.google_event_id ? 'Synced to Google Calendar' : 'Saved in Folio'}</p>
            </div>
          </aside>

          {/* Main 780px Editorial Column */}
          <article className="reader-editorial-col" data-node-id="55:130">
            <header className="reader-hero-header" data-node-id="55:131">
              <p className="reader-hero-eyebrow" data-node-id="55:132">
                {formatHeroEyebrow(log.date, log.entry_number, log.read_time_mins)}
              </p>
              <h1 className="reader-display-title" data-node-id="55:133">
                {log.day_title || 'Evening Entry'}
              </h1>
              {log.lead_subtitle && (
                <p className="reader-lead-subtitle" data-node-id="55:134">
                  {log.lead_subtitle}
                </p>
              )}
              {log.pillars_used.length > 0 && (
                <div className="reader-pillar-tags" data-node-id="55:135">
                  {log.pillars_used.map((p) => (
                    <PillarChip
                      key={p.id}
                      name={p.name}
                      weight={p.weight}
                      theme={p.theme}
                      size="md"
                    />
                  ))}
                </div>
              )}
            </header>

            <div className="parsed-divider" data-node-id="55:148" />

            <div className="reader-blocks-flow">
              {log.blocks.map((b, idx) => renderEditorialBlock(b, idx))}
            </div>

            {/* Accomplished Summary Card */}
            <section
              id="sec-accomplished"
              className="reader-accomplished-card"
              data-node-id="55:187"
            >
              <div className="reader-accomplished-card__head" data-node-id="55:188">
                <h2 className="reader-accomplished-card__title">
                  Accomplished on {formatShortMonDay(log.date)} · {log.items.length}{' '}
                  {log.items.length === 1 ? 'item' : 'items'}
                </h2>
                <span className="reader-accomplished-card__score">
                  {log.total_score.toFixed(1)} pts
                  {log.baseline_score > 0
                    ? ` / ${log.baseline_score.toFixed(1)} baseline (${
                        log.delta_percent >= 0
                          ? `+${log.delta_percent.toFixed(1)}%`
                          : `${log.delta_percent.toFixed(1)}%`
                      })`
                    : ''}
                </span>
              </div>

              <div className="reader-accomplished-card__list">
                {log.items.map((item, idx) => (
                  <div key={item.id ?? idx} className="reader-accomplished-row">
                    <div className="reader-accomplished-row__left">
                      <span className="asset-box asset-box--16" aria-hidden="true">
                        <img src={iconCheck16} alt="" />
                      </span>
                      <span className="reader-accomplished-row__title">{item.title}</span>
                    </div>
                    <div className="reader-accomplished-row__right">
                      <PillarChip
                        name={item.pillar_name}
                        weight={item.pillar_weight}
                        theme={item.pillar_theme}
                        size="sm"
                      />
                      <span className="reader-accomplished-row__pts">
                        {item.duration_mins ? `${item.duration_mins}m · ` : ''}
                        {item.points.toFixed(1)} pts
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Prev / Next Entry Footer */}
            <footer className="reader-neighbors-footer" data-node-id="55:227">
              {log.prev_entry ? (
                <button
                  type="button"
                  className="reader-neighbor-card"
                  onClick={() => onNavigate(`/app/articles/${log.prev_entry!.id}`)}
                  data-node-id="55:228"
                >
                  <span className="reader-neighbor-card__eyebrow">
                    ← PREVIOUS · {formatShortMonDay(log.prev_entry.date).toUpperCase()}
                  </span>
                  <span className="reader-neighbor-card__title">{log.prev_entry.day_title}</span>
                </button>
              ) : (
                <div />
              )}

              {log.next_entry ? (
                <button
                  type="button"
                  className="reader-neighbor-card reader-neighbor-card--right"
                  onClick={() => onNavigate(`/app/articles/${log.next_entry!.id}`)}
                  data-node-id="55:231"
                >
                  <span className="reader-neighbor-card__eyebrow">
                    NEXT · {formatShortMonDay(log.next_entry.date).toUpperCase()} →
                  </span>
                  <span className="reader-neighbor-card__title">{log.next_entry.day_title}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="reader-neighbor-card reader-neighbor-card--right"
                  onClick={() => onNavigate('/app')}
                >
                  <span className="reader-neighbor-card__eyebrow">NEXT · TODAYSTUDIO →</span>
                  <span className="reader-neighbor-card__title">Log evening dump</span>
                </button>
              )}
            </footer>
          </article>
        </main>
      )}
    </div>
  )
}
