import { useEffect, useMemo, useState } from 'react'

import dotSync6 from '../assets/figma/dot-sync-6.svg'
import iconBackArrow from '../assets/figma/icon-back-arrow.svg'
import iconCheck16 from '../assets/figma/icon-check-16.svg'
import iconPen from '../assets/figma/icon-pen.svg'
import { ActionMenu } from '../components/ActionMenu'
import { ArticleBlocks } from '../components/ArticleBlocks'
import { FileGrid } from '../components/DayFiles'
import { DaySticker } from '../components/DaySticker'
import { DayTitle } from '../components/DayTitle'
import { LoadError, PageSkeleton } from '../components/PageState'
import type { WorkspaceTab } from '../components/NavLinks'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { copyArticle } from '../lib/copyText'
import { formatDate, formatShortDate, todayIso } from '../lib/dates'
import { changesSoFar, recall, remember } from '../lib/dayMemory'
import { confirmDeleteEntry, describeSource } from '../lib/entries'
import { toastError } from '../lib/feedback'
import { fetchLogDetail, syncLogToCalendar, updateDailyLog, type DailyLog } from '../lib/folioApi'
import { entryNumber, many, minutes, num, pts, t } from '../lib/i18n'
import { linkTo } from '../lib/links'
import { isOffline } from '../lib/outbox'
import { isPlain, useShortcut } from '../lib/shortcuts'
import { amount, changeTone, dayLong, dayShort } from '../lib/score'

interface ArticleReadPageProps {
  user: FolioUser
  logId: number
  backLabel?: string
  backPath?: string
  /** The page the reader came from. */
  tab?: WorkspaceTab
  onNavigate: (path: string) => void
}

function formatMonthBreadcrumb(isoDate: string, entry: number): string {
  const monthYear = formatDate(isoDate, { month: 'long', year: 'numeric' })
  return `${monthYear}  /  ${t('Entry #{n}', { n: entryNumber(entry) })}`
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
  user,
  logId,
  backLabel = t('Calendar'),
  backPath = '/app/calendar',
  tab = 'calendar',
  onNavigate,
}: ArticleReadPageProps) {
  const [log, setLog] = useState<DailyLog | null>(() => recall(`article-${logId}`) ?? null)
  const [loading, setLoading] = useState(!log)
  const [error, setError] = useState<string | null>(null)
  const [activeTocId, setActiveTocId] = useState<string>('')
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    // An article read before is only looked at again.
    const isKnown = recall(`article-${logId}`) !== undefined
    const askedAfter = changesSoFar()
    setLoading(!isKnown)
    setError(null)
    fetchLogDetail(logId, controller.signal)
      .then((data) => {
        // Something was changed meanwhile, and the page shows it already.
        if (isKnown && askedAfter !== changesSoFar()) return
        setLog(data)
        remember(`article-${logId}`, data, askedAfter)
      })
      .catch((err) => {
        // Without a connection the known text stays; an entry that is gone does not.
        if (!controller.signal.aborted && !(isKnown && isOffline(err))) {
          setError(err instanceof Error ? err.message : t('Entry not found.'))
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
      title: t('Accomplished checklist ({n})', { n: log.items.length }),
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

  const handleRename = async (title: string) => {
    if (!log) return
    const before = log.day_title
    const put = (day_title: string) => setLog((now) => now && { ...now, day_title })
    put(title)
    try {
      await updateDailyLog(log.id, { day_title: title })
    } catch (err) {
      put(before)
      toastError(err, t('Unable to change the title.'), {
        label: t('Try again'),
        onClick: () => void handleRename(title),
      })
      return
    }
    if (!log.google_event_id || !user.google_calendar_connected || !user.auto_sync_calendar) return
    syncLogToCalendar(log.id).catch((err) => toastError(err, t('Unable to update Google Calendar.')))
  }

  useShortcut((e) => {
    const next = { ArrowLeft: log?.prev_entry, ArrowRight: log?.next_entry }[e.key]
    if (!next || !isPlain(e) || e.shiftKey) return false
    onNavigate(`/app/articles/${next.id}`)
    return true
  })

  const handleDelete = async () => {
    if (log && (await confirmDeleteEntry(log))) onNavigate(backPath)
  }

  return (
    <div className="reader-page" data-node-id="55:92">
      <WorkspaceNav active={tab} onNavigate={onNavigate} />

      <header className="reader-topbar" data-node-id="55:93">
        <div className="reader-topbar__left" data-node-id="55:94">
          <a className="reader-back-btn" {...linkTo(backPath, onNavigate)} data-node-id="55:95">
            <span className="asset-box asset-box--14" aria-hidden="true">
              <img className="icon" src={iconBackArrow} alt="" />
            </span>
            <span>{backLabel}</span>
          </a>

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
                  <img className="icon" src={dotSync6} alt="" />
                </span>
                <span>
                  {pts(log.total_score)}
                  <span className="reader-score-pill__delta">
                    {' '}
                    · {log.comparison.points ? amount(log.comparison) : t('same')}
                  </span>
                </span>
              </span>
            ) : (
              <span className="reader-score-pill is-neutral">
                <span className="asset-box asset-box--6" aria-hidden="true">
                  <img className="icon" src={dotSync6} alt="" />
                </span>
                <span>{pts(log.total_score)}</span>
              </span>
            )}

            <a
              className="reader-edit-btn"
              aria-label={t('Edit')}
              {...linkTo(`/app/editor/${log.id}`, onNavigate)}
              data-node-id="55:109"
            >
              <span className="asset-box asset-box--13" aria-hidden="true">
                <img className="icon" src={iconPen} alt="" />
              </span>
              <span className="reader-edit-btn__label">{t('Edit')}</span>
            </a>
            <ActionMenu
              label={t('More actions for this entry')}
              actions={[
                { label: t('Copy'), icon: 'copy', onSelect: () => void copyArticle(log) },
                { label: t('Copy as Markdown'), icon: 'markdown', onSelect: () => void copyArticle(log, true) },
                {
                  label: t('Open in Dump'),
                  icon: 'open',
                  onSelect: () => onNavigate(`/app?date=${log.date}`),
                },
                { label: t('Delete entry'), icon: 'bin', danger: true, onSelect: () => void handleDelete() },
              ]}
            />
          </div>
        )}
      </header>

      {loading ? (
        <PageSkeleton shape="article" />
      ) : error || !log ? (
        <LoadError
          message={error ?? t('This entry does not exist.')}
          onRetry={() => setReloadCount((n) => n + 1)}
        />
      ) : (
        <main className="reader-container" data-node-id="55:113">
          {/* Left sticky Table of Contents */}
          <aside className="reader-toc" aria-label={t('Article outline')} data-node-id="55:114">
            <p className="reader-toc__heading" data-node-id="55:115">
              {t('IN THIS ENTRY')}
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
              <p>{t('{n} pts earned', { n: num(log.total_score) })}</p>
              <p>
                {log.day_type !== 'normal'
                  ? t('{label}, not compared', { label: log.pace.label })
                  : log.baseline_score > 0
                    ? t('{n} pts is your usual', { n: num(log.baseline_score) })
                    : t('Still learning your pace')}
              </p>
              <p>{describeSource(log)}</p>
              <p>{log.google_event_id ? t('Synced to Google Calendar') : t('Saved in Folio')}</p>
            </div>
          </aside>

          {/* Main 780px Editorial Column */}
          <article className="reader-editorial-col" data-node-id="55:130">
            <header className="reader-hero-header" data-node-id="55:131">
              <p className="reader-hero-eyebrow" data-node-id="55:132">
                {formatHeroDate(log.date)}
                <span className="phone-hide">
                  {' '}
                  · {t('ENTRY #{n}', { n: entryNumber(log.entry_number) })} ·{' '}
                {t('{n} MIN READ', { n: log.read_time_mins })}
                </span>
              </p>
              <DayTitle
                className="reader-display-title"
                title={log.day_title || t('Evening Entry')}
                onRename={(title) => void handleRename(title)}
              />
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
              <ArticleBlocks blocks={log.blocks} title={log.day_title || t('Evening Entry')} />
            </div>
            <FileGrid files={log.files} title={log.day_title || t('Evening Entry')} />

            {/* Accomplished Summary Card */}
            <section
              id="sec-accomplished"
              className="reader-accomplished-card"
              data-node-id="55:187"
            >
              <div className="reader-accomplished-card__head" data-node-id="55:188">
                <h2 className="reader-accomplished-card__title">
                  {t('Accomplished on {date}', { date: formatShortDate(log.date) })} ·{' '}
                  {many(log.items.length, '{n} item', '{n} items')}
                </h2>
                <DaySticker log={log} />
                <span className={`reader-accomplished-card__score ${changeTone(log.comparison)}`}>
                  {pts(log.total_score)}
                  {log.comparison && ` · ${dayShort(log.comparison, log.date)}`}
                </span>
              </div>

              <div className="reader-accomplished-card__list">
                {log.items.map((item, idx) => (
                  <div key={item.id ?? idx} className={`reader-accomplished-row ${item.is_completed ? '' : 'is-unchecked'}`}>
                    <div className="reader-accomplished-row__left">
                      <span className="asset-box asset-box--16" aria-hidden="true">
                        {item.is_completed && <img className="icon" src={iconCheck16} alt="" />}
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
                        {item.duration_mins ? `${minutes(item.duration_mins)} · ` : ''}
                        {pts(item.points)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Prev / Next Entry Footer */}
            <footer className="reader-neighbors-footer" data-node-id="55:227">
              {log.prev_entry ? (
                <a
                  className="reader-neighbor-card"
                  {...linkTo(`/app/articles/${log.prev_entry.id}`, onNavigate)}
                  data-node-id="55:228"
                >
                  <span className="reader-neighbor-card__eyebrow">
                    ← {t('PREVIOUS')} · {formatShortDate(log.prev_entry.date).toUpperCase()}
                  </span>
                  <span className="reader-neighbor-card__title">{log.prev_entry.day_title}</span>
                </a>
              ) : (
                <div />
              )}

              {log.next_entry ? (
                <a
                  className="reader-neighbor-card reader-neighbor-card--right"
                  {...linkTo(`/app/articles/${log.next_entry.id}`, onNavigate)}
                  data-node-id="55:231"
                >
                  <span className="reader-neighbor-card__eyebrow">
                    {t('NEXT')} · {formatShortDate(log.next_entry.date).toUpperCase()} →
                  </span>
                  <span className="reader-neighbor-card__title">{log.next_entry.day_title}</span>
                </a>
              ) : log.date === todayIso() ? null : (
                <a
                  className="reader-neighbor-card reader-neighbor-card--right"
                  {...linkTo('/app', onNavigate)}
                >
                  <span className="reader-neighbor-card__eyebrow">{t('NEXT · TODAY →')}</span>
                  <span className="reader-neighbor-card__title">{t('Log evening dump')}</span>
                </a>
              )}
            </footer>
          </article>
        </main>
      )}
    </div>
  )
}
