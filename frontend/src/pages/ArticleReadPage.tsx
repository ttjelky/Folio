import { useEffect, useMemo, useState } from 'react'

import dotSync6 from '../assets/figma/dot-sync-6.svg'
import iconBackArrow from '../assets/figma/icon-back-arrow.svg'
import iconCheck16 from '../assets/figma/icon-check-16.svg'
import iconPen from '../assets/figma/icon-pen.svg'
import { ActionMenu } from '../components/ActionMenu'
import { ArticleBlocks } from '../components/ArticleBlocks'
import { LoadError, PageSkeleton } from '../components/PageState'
import type { WorkspaceTab } from '../components/NavLinks'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import { formatDate, formatShortDate, todayIso } from '../lib/dates'
import { confirmDeleteEntry, describeSource } from '../lib/entries'
import { fetchLogDetail, type DailyLog } from '../lib/folioApi'
import { amount, changeTone, dayLong, dayShort } from '../lib/score'

interface ArticleReadPageProps {
  logId: number
  backLabel?: string
  backPath?: string
  onNavigate: (path: string) => void
}

function formatMonthBreadcrumb(isoDate: string, entryNumber: number): string {
  const monthYear = formatDate(isoDate, { month: 'long', year: 'numeric' })
  return `${monthYear}  /  Entry #${String(entryNumber).padStart(3, '0')}`
}

function formatHeroDate(isoDate: string): string {
  return formatDate(isoDate, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).toUpperCase()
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
  const [activeTocId, setActiveTocId] = useState<string>('')
  const [reloadCount, setReloadCount] = useState(0)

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
  }, [logId, reloadCount])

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

  // The outline follows the section that is being read.
  useEffect(() => {
    if (tocSections.length === 0) return
    let frame = 0
    const update = () => {
      frame = 0
      const atEnd =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      const passed = tocSections.filter((section) => {
        const top = document.getElementById(section.id)?.getBoundingClientRect().top
        return top !== undefined && top < 180
      })
      const current = atEnd && window.scrollY > 0 ? tocSections.at(-1) : passed.at(-1)
      setActiveTocId((current ?? tocSections[0]).id)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [tocSections])

  const scrollToAnchor = (anchorId: string) => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document
      .getElementById(anchorId)
      ?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' })
  }

  const handleDelete = async () => {
    if (log && (await confirmDeleteEntry(log))) onNavigate(backPath)
  }

  return (
    <div className="reader-page" data-node-id="55:92">
      <WorkspaceNav active={backLabel.toLowerCase() as WorkspaceTab} onNavigate={onNavigate} />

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
            {log.comparison ? (
              <span
                className={`reader-score-pill ${changeTone(log.comparison)}`}
                title={dayLong(log.comparison, log.date)}
                data-node-id="55:106"
              >
                <span className="asset-box asset-box--6" aria-hidden="true">
                  <img src={dotSync6} alt="" />
                </span>
                <span>
                  {log.total_score.toFixed(1)} pts
                  <span className="reader-score-pill__delta">
                    {' '}
                    · {log.comparison.points ? amount(log.comparison) : 'same'}
                  </span>
                </span>
              </span>
            ) : (
              <span className="reader-score-pill is-neutral">
                <span className="asset-box asset-box--6" aria-hidden="true">
                  <img src={dotSync6} alt="" />
                </span>
                <span>{log.total_score.toFixed(1)} pts</span>
              </span>
            )}

            <button
              type="button"
              className="reader-edit-btn"
              aria-label="Edit"
              onClick={() => onNavigate(`/app/editor/${log.id}`)}
              data-node-id="55:109"
            >
              <span className="asset-box asset-box--13" aria-hidden="true">
                <img src={iconPen} alt="" />
              </span>
              <span className="reader-edit-btn__label">Edit</span>
            </button>
            <ActionMenu
              label="More actions for this entry"
              actions={[
                {
                  label: 'Open in Dump',
                  onSelect: () => onNavigate(`/app?date=${log.date}`),
                },
                { label: 'Delete entry', danger: true, onSelect: () => void handleDelete() },
              ]}
            />
          </div>
        )}
      </header>

      {loading ? (
        <PageSkeleton shape="article" />
      ) : error || !log ? (
        <LoadError
          message={error ?? 'This entry does not exist.'}
          onRetry={() => setReloadCount((n) => n + 1)}
        />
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
                  aria-current={activeTocId === sec.id ? 'true' : undefined}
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
                {log.day_type !== 'normal'
                  ? `${log.pace.label}, not compared`
                  : log.baseline_score > 0
                    ? `${log.baseline_score.toFixed(1)} pts is your usual`
                    : 'Still learning your pace'}
              </p>
              <p>{describeSource(log)}</p>
              <p>{log.google_event_id ? 'Synced to Google Calendar' : 'Saved in Folio'}</p>
            </div>
          </aside>

          {/* Main 780px Editorial Column */}
          <article className="reader-editorial-col" data-node-id="55:130">
            <header className="reader-hero-header" data-node-id="55:131">
              <p className="reader-hero-eyebrow" data-node-id="55:132">
                {formatHeroDate(log.date)}
                <span className="phone-hide">
                  {' '}
                  · ENTRY #{String(log.entry_number).padStart(3, '0')} · {log.read_time_mins} MIN READ
                </span>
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
              <ArticleBlocks blocks={log.blocks} />
            </div>

            {/* Accomplished Summary Card */}
            <section
              id="sec-accomplished"
              className="reader-accomplished-card"
              data-node-id="55:187"
            >
              <div className="reader-accomplished-card__head" data-node-id="55:188">
                <h2 className="reader-accomplished-card__title">
                  Accomplished on {formatShortDate(log.date)} · {log.items.length}{' '}
                  {log.items.length === 1 ? 'item' : 'items'}
                </h2>
                <span className={`reader-accomplished-card__score ${changeTone(log.comparison)}`}>
                  {log.total_score.toFixed(1)} pts
                  {log.comparison && ` · ${dayShort(log.comparison, log.date)}`}
                </span>
              </div>

              <div className="reader-accomplished-card__list">
                {log.items.map((item, idx) => (
                  <div key={item.id ?? idx} className={`reader-accomplished-row ${item.is_completed ? '' : 'is-unchecked'}`}>
                    <div className="reader-accomplished-row__left">
                      <span className="asset-box asset-box--16" aria-hidden="true">
                        {item.is_completed && <img src={iconCheck16} alt="" />}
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
                    ← PREVIOUS · {formatShortDate(log.prev_entry.date).toUpperCase()}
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
                    NEXT · {formatShortDate(log.next_entry.date).toUpperCase()} →
                  </span>
                  <span className="reader-neighbor-card__title">{log.next_entry.day_title}</span>
                </button>
              ) : log.date === todayIso() ? null : (
                <button
                  type="button"
                  className="reader-neighbor-card reader-neighbor-card--right"
                  onClick={() => onNavigate('/app')}
                >
                  <span className="reader-neighbor-card__eyebrow">NEXT · TODAY →</span>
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
