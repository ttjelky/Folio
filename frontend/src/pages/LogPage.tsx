import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'

import iconArrowUpRight from '../assets/figma/icon-arrow-up-right.svg'
import iconSearch from '../assets/figma/icon-search.svg'
import { ActionMenu } from '../components/ActionMenu'
import { AutoTextarea } from '../components/AutoTextarea'
import { Highlight } from '../components/Highlight'
import { LoadError, PageSkeleton } from '../components/PageState'
import { ScoreChart } from '../components/ScoreChart'
import { Segmented } from '../components/Segmented'
import { useWeekDialog } from '../components/WeekDialog'
import { getPillarGlyphSrc, PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import { useYearDialog } from '../components/YearDialog'
import type { FolioUser } from '../lib/authApi'
import { formatDate, formatShortDate, todayIso } from '../lib/dates'
import { changesSoFar } from '../lib/dayMemory'
import { confirmDeleteEntry, useRestored } from '../lib/entries'
import { toast, toastError } from '../lib/feedback'
import {
  askArchive,
  fetchEarlierLogs,
  fetchLogsArchive,
  fetchPillars,
  loadDemoNotebook,
  type ArchiveLog,
  type Exchange,
  type Found,
  type LogsArchiveResponse,
  type Pillar,
} from '../lib/folioApi'
import { linkTo, opensElsewhere } from '../lib/links'
import { keepLogView, recallLogView, type LogView } from '../lib/logView'
import { entryNumber, many, minutes, num, pts, t, type Text } from '../lib/i18n'
import { dayShort, weekShort } from '../lib/score'
import { isPlain, useShortcut } from '../lib/shortcuts'

interface LogPageProps {
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

const RANGES = [
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: 'all', label: 'ALL' },
] as const

const FOUND_IN: Record<Found['where'], Text | null> = {
  article: null,
  item: 'On the list:',
  notes: 'In the notes:',
}

function formatSinceDate(firstIso: string | null): string {
  if (!firstIso) return t('No entries yet')
  return t('Since {date}', {
    date: formatDate(firstIso, { month: 'short', day: 'numeric', year: 'numeric' }),
  })
}

function formatRowEyebrow(iso: string, entry: number): string {
  return `${formatDate(iso, { weekday: 'long' }).toUpperCase()} · ${t('ENTRY #{n}', { n: entryNumber(entry) })}`
}

function formatMonthGroupKey(iso: string): string {
  return formatDate(iso, { month: 'long', year: 'numeric' }).toUpperCase()
}

export default function LogPage({ onUserUpdated, onNavigate: leaveFor }: LogPageProps) {
  const [before] = useState(recallLogView)
  const [pillars, setPillars] = useState<Pillar[]>([])
  /** The same days as before, unless something was changed in between. */
  const known = before.archive && before.changes === changesSoFar() ? before.archive : null
  const [archive, setArchive] = useState<LogsArchiveResponse | null>(known)
  const [searchQuery, setSearchQuery] = useState(before.query)
  const [debouncedQuery, setDebouncedQuery] = useState(before.query.endsWith('?') ? '' : before.query)
  const [selectedPillar, setSelectedPillar] = useState<string>(before.pillar)
  const [range, setRange] = useState<LogView['range']>(before.range)
  const [loading, setLoading] = useState(!known)
  const [seeding, setSeeding] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)
  const [thread, setThread] = useState<Exchange[]>(before.thread)
  /** The days on the page are those of the last answer. */
  const answer = thread.at(-1) ?? null
  const [further, setFurther] = useState('')
  /** The question that is being answered. */
  const [asked, setAsked] = useState<string | null>(null)
  const asking = asked !== null
  const askRef = useRef<AbortController | null>(null)
  /** Coming back from an article must find the same days again. */
  const onNavigate = (path: string) => {
    const isArticle = path.startsWith('/app/articles/')
    keepLogView(
      isArticle
        ? {
            query: searchQuery.trim(),
            pillar: selectedPillar,
            range,
            scroll: window.scrollY,
            through: reached.current.through,
            archive: loading ? null : archive,
            changes: changesSoFar(),
            thread,
          }
        : null,
    )
    leaveFor(path)
  }
  const { openWeek, weekDialog } = useWeekDialog(onNavigate)
  const { openYear, yearDialog } = useYearDialog(onNavigate)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const earlierRef = useRef<AbortController | null>(null)
  const earlierBtn = useRef<HTMLButtonElement | null>(null)
  /** The oldest day on the page and the filter it was loaded for, so that a reload keeps the place. */
  const reached = useRef({
    filter: `${before.pillar} ${before.query.endsWith('?') ? '' : before.query}`,
    through: before.through,
  })
  /** Where the page was when an article was opened from it. */
  const scrollBack = useRef(before.scroll)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const reload = useCallback(() => setReloadCount((n) => n + 1), [])
  useRestored(reload)
  /** A question does not filter while it is typed; it is asked with Enter. */
  const isQuestion = searchQuery.trim().endsWith('?')

  useEffect(() => {
    const next = isQuestion ? '' : searchQuery.trim()
    const timer = window.setTimeout(() => setDebouncedQuery(next), 200)
    return () => window.clearTimeout(timer)
  }, [searchQuery, isQuestion])

  useEffect(() => () => askRef.current?.abort(), [])

  useLayoutEffect(() => {
    if (!archive || !scrollBack.current) return
    // Before the page is painted, but after the chart has learned its size.
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: scrollBack.current, behavior: 'instant' })
      scrollBack.current = 0
    })
    return () => cancelAnimationFrame(frame)
  }, [archive])

  useShortcut((e) => {
    // The key of the slash in another layout too.
    if (!isPlain(e) || e.shiftKey || (e.key !== '/' && e.code !== 'Slash')) return false
    searchRef.current?.focus()
    searchRef.current?.select()
    return true
  })

  const changeQuery = (text: string) => {
    askRef.current?.abort()
    setAsked(null)
    setThread([])
    setFurther('')
    setSearchQuery(text)
  }

  const choosePillar = (pillar: string) => {
    // An answer is about the whole archive, so the days of the pillar take its place.
    if (thread.length || asking) changeQuery('')
    setSelectedPillar(pillar)
  }

  /** `earlier` is the conversation the question goes on from. */
  const ask = async (question: string, earlier: Exchange[]) => {
    if (!question || asking) return
    const { signal } = (askRef.current = new AbortController())
    setAsked(question)
    if (earlier.length) setFurther('')
    try {
      const res = await askArchive(question, earlier, signal)
      setThread([...earlier, { question, answer: res.answer, logs: res.logs }])
      if (res.notice) toast(res.notice, 'info')
    } catch (err) {
      if (signal.aborted) return
      if (earlier.length) setFurther((text) => text || question)
      toastError(err, t('Unable to answer this question.'))
    } finally {
      if (!signal.aborted) setAsked(null)
    }
  }

  const askAtOnce = useEffectEvent(() => {
    if (before.ask) void ask(before.query, [])
  })
  useEffect(() => askAtOnce(), [])

  const handleAsk = (e: FormEvent) => {
    e.preventDefault()
    if (isQuestion) void ask(searchQuery.trim(), [])
  }

  useEffect(() => {
    const controller = new AbortController()
    fetchPillars(controller.signal)
      .then(setPillars)
      .catch(() => {
        // Only the filter buttons are missing then; the archive request reports a real outage.
      })
    return () => controller.abort()
  }, [reloadCount])

  useEffect(() => {
    const controller = new AbortController()
    earlierRef.current?.abort()
    setLoadingEarlier(false)
    // Days that are already here are only looked at again.
    const isKnown =
      known && !reloadCount && selectedPillar === before.pillar && range === before.range && reached.current.filter === `${selectedPillar} ${debouncedQuery}`
    if (!isKnown) setLoading(true)
    const filter = `${selectedPillar} ${debouncedQuery}`
    if (reached.current.filter !== filter) reached.current = { filter, through: '' }
    fetchLogsArchive(
      { q: debouncedQuery, pillar: selectedPillar, range, through: reached.current.through },
      controller.signal,
    )
      .then((res) => {
        setArchive(res)
        setLoadError(null)
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : t('Please try again.'))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [debouncedQuery, selectedPillar, range, reloadCount])

  const nextBefore = archive?.next_before ?? null

  const showEarlier = useCallback(async () => {
    if (!nextBefore) return
    const { signal } = (earlierRef.current = new AbortController())
    setLoadingEarlier(true)
    try {
      const page = await fetchEarlierLogs(
        { q: debouncedQuery, pillar: selectedPillar, before: nextBefore },
        signal,
      )
      if (signal.aborted) return
      reached.current.through = page.logs.at(-1)?.date ?? nextBefore
      setArchive(
        (prev) => prev && { ...prev, logs: [...prev.logs, ...page.logs], next_before: page.next_before },
      )
    } catch (err) {
      if (!signal.aborted) toastError(err, t('Unable to load earlier days.'))
    } finally {
      if (!signal.aborted) setLoadingEarlier(false)
    }
  }, [nextBefore, debouncedQuery, selectedPillar])

  useEffect(() => () => earlierRef.current?.abort(), [])

  // Earlier days load by themselves near the end of the list; the button is there for the keyboard
  // and for another try.
  useEffect(() => {
    const button = earlierBtn.current
    if (!button || loading) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        void showEarlier()
      },
      { rootMargin: '600px' },
    )
    observer.observe(button)
    return () => observer.disconnect()
  }, [showEarlier, loading, answer])

  const handleLoadSample = async () => {
    setSeeding(true)
    try {
      const res = await loadDemoNotebook()
      onUserUpdated(res.user)
      setPillars(res.pillars)
      reload()
      toast(t('Sample days added. You can remove them in Settings.'))
    } catch (err) {
      toastError(err, t('Unable to load the sample notebook.'))
    } finally {
      setSeeding(false)
    }
  }

  const handleDelete = async (entry: ArchiveLog) => {
    if (!(await confirmDeleteEntry(entry))) return
    setThread((prev) => prev.map((said) => ({ ...said, logs: said.logs.filter((lg) => lg.id !== entry.id) })))
    reload()
  }

  const isFiltered = Boolean(debouncedQuery) || selectedPillar !== 'all'

  const groupedByMonth = useMemo(() => {
    const groups: Array<{ monthLabel: string; items: ArchiveLog[] }> = []
    if (!archive) return groups
    // An answer names its days by relevance; the list goes by date.
    const found = answer && [...answer.logs].sort((a, b) => b.date.localeCompare(a.date))
    for (const lg of found ?? archive.logs) {
      const key = formatMonthGroupKey(lg.date)
      const last = groups[groups.length - 1]
      if (last && last.monthLabel === key) {
        last.items.push(lg)
      } else {
        groups.push({ monthLabel: key, items: [lg] })
      }
    }
    return groups
  }, [archive, answer])

  const summary = archive?.summary

  return (
    <div className="ws-page ws-page--log" data-node-id="31:74">
      <WorkspaceNav active="log" onNavigate={onNavigate} />

      {/* Log Header Bar (Figma node 31:94) */}
      <div className="log-header-bar" data-node-id="31:94">
        <div className="log-title-group" data-node-id="31:95">
          <h1 className="log-page-title" data-node-id="31:96">
            {t('Log')}
          </h1>
          {summary && (
            <span className="log-meta-pill" data-node-id="31:97">
              {many(summary.total_dumps, '{n} dump', '{n} dumps')}
            </span>
          )}
        </div>

        <search className="log-search-filters" data-node-id="31:99">
          <form
            className="log-search-box"
            role="none"
            onSubmit={handleAsk}
            data-node-id="31:100"
          >
            <span className="asset-box asset-box--15" aria-hidden="true">
              <img className="icon" src={iconSearch} alt="" />
            </span>
            <label className="visually-hidden" htmlFor="log-archive-search">
              {t('Search your days, or ask a question')}
            </label>
            <input
              ref={searchRef}
              id="log-archive-search"
              type="search"
              name="q"
              className="log-search-input"
              placeholder={t('Search, or ask a question?')}
              autoComplete="off"
              spellCheck={false}
              value={searchQuery}
              onChange={(e) => changeQuery(e.target.value)}
            />
            {isQuestion && !answer && (
              <button type="submit" className="text-btn" disabled={asking}>
                {asking ? t('Asking…') : t('Ask')}
              </button>
            )}
          </form>

          <div className="log-filter-pills" role="group" aria-label={t('Filter by Focus Pillar')}>
            <button
              type="button"
              aria-pressed={selectedPillar === 'all'}
              className={`log-filter-pill ${selectedPillar === 'all' ? 'is-active' : ''}`}
              onClick={() => choosePillar('all')}
              data-node-id="31:105"
            >
              {t('All')}
            </button>

            {pillars.map((p) => {
              const active = selectedPillar === String(p.id)
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  className={`log-filter-pill ${active ? 'is-active' : ''}`}
                  onClick={() => choosePillar(active ? 'all' : String(p.id))}
                >
                  <span className="asset-box asset-box--7" aria-hidden="true">
                    <img className="icon" src={getPillarGlyphSrc(p.theme, '7')} alt="" />
                  </span>
                  <span>{p.name}</span>
                </button>
              )
            })}
          </div>
        </search>
      </div>

      {/* Progress Overview Row (Figma node 31:119) */}
      {answer && (
        <section className="log-thread panel-swap" aria-label={t('Answer')}>
          {thread.map((said, i) => (
            <div key={i} className={`log-exchange ${said === answer && !asking ? '' : 'is-earlier'}`}>
              {i > 0 && <p className="log-exchange__question">{said.question}</p>}
              <p className="log-answer" role={said === answer ? 'status' : undefined}>
                {said.answer}
              </p>
            </div>
          ))}
          {asked && (
            <div className="log-exchange">
              <p className="log-exchange__question">{asked}</p>
              <p className="log-answer is-waiting">{t('Asking…')}</p>
            </div>
          )}
          <form
            className="log-further"
            onSubmit={(e) => {
              e.preventDefault()
              void ask(further.trim(), thread)
            }}
          >
            <AutoTextarea
              className="log-further__field"
              oneLine
              aria-label={t('Ask further')}
              placeholder={t('Ask further…')}
              maxLength={500}
              value={further}
              onValue={setFurther}
            />
            {further.trim() && (
              <button type="submit" className="text-btn" disabled={asking}>
                {t('Ask')}
              </button>
            )}
          </form>
        </section>
      )}
      {summary && archive && !answer && (
        <section className="log-overview-row" data-node-id="31:119">
          <div className="trajectory-card" data-node-id="31:120">
            <div className="trajectory-card__header" data-node-id="31:121">
              <h2 className="trajectory-card__title">{t('Daily Score')}</h2>

              <div className="trajectory-card__controls" data-node-id="31:125">
                {archive.chart_points.some((point) => point.baseline_score > 0) && (
                  <span className="trajectory-legend trajectory-legend--baseline">
                    <span className="trajectory-legend__line trajectory-legend__line--green" />
                    <span>{t('Your usual')}</span>
                  </span>
                )}

                <span className="trajectory-legend">
                  <span className="trajectory-legend__line trajectory-legend__line--ink" />
                  <span>{t('Daily score')}</span>
                </span>

                <Segmented
                  label={t('Chart period')}
                  value={range}
                  options={RANGES.map(({ value, label }) => ({ value, label: t(label) }))}
                  onChange={setRange}
                />
              </div>
            </div>

            {archive.chart_points.length === 0 ? (
              <div className="trajectory-chart-empty">
                <span>
                  {archive.summary.total_dumps > 0
                    ? t('No matching days in this period.')
                    : t('Your daily scores will appear here after your first dump.')}
                </span>
              </div>
            ) : (
              <ScoreChart
                points={archive.chart_points}
                onOpen={(id) => onNavigate(`/app/articles/${id}`)}
              />
            )}
          </div>

          {/* Calibration progress (Figma 47:125), then the baseline (Figma 47:92) */}
          <div className="progress-kpi-card" data-node-id="31:156">
            {summary.baseline_score <= 0 ? (
              <div className="kpi-black-tile kpi-black-tile--calibrating" data-node-id="47:125">
                <span className="kpi-black-tile__eyebrow">{t('LEARNING YOUR PACE')}</span>
                <span className="kpi-black-tile__value">
                  {t('{n} / 7 days', { n: summary.calibration_days })}
                </span>
                <div className="calibration-track" aria-hidden="true">
                  <div
                    className="calibration-track__fill"
                    style={{
                      width: `${(summary.calibration_days / 7) * 100}%`,
                    }}
                  />
                </div>
                <p className="kpi-black-tile__sub">
                  {t('Your usual level appears after 7 scored days')}
                </p>
              </div>
            ) : (
              <div className="kpi-black-tile" data-node-id="47:92">
                <span className="kpi-black-tile__eyebrow">{t('YOUR USUAL')}</span>
                <div className="kpi-black-tile__row">
                  <span className="kpi-black-tile__value">
                    {num(summary.baseline_score)}
                  </span>
                  <span className="kpi-black-tile__unit">{t('pts/day')}</span>
                </div>
                <p className="kpi-black-tile__sub">{t('Average of 7 scored days before today')}</p>
              </div>
            )}

            <div className="kpi-light-tile">
              <span className="kpi-light-tile__eyebrow">{t('THIS WEEK')}</span>
              <span className="kpi-light-tile__value">
                {summary.this_week.scored_days > 0
                  ? num(summary.this_week.avg_pts_per_day)
                  : '—'}
                <span className="kpi-light-tile__unit"> {t('pts/day')}</span>
              </span>
              <p
                className={`kpi-light-tile__sub ${summary.this_week.comparison ? '' : 'phone-hide'}`}
              >
                {summary.this_week.comparison
                  ? weekShort(summary.this_week.comparison, true)
                  : summary.this_week.scored_days > 0
                    ? t('Compared after 3 scored days in both weeks')
                    : t('No scored days yet')}
              </p>
              {summary.this_week.scored_days > 0 && (
                <button
                  type="button"
                  className="text-btn"
                  aria-haspopup="dialog"
                  onClick={() => openWeek(todayIso())}
                >
                  {t('Look back')}
                </button>
              )}
            </div>

            <div className="kpi-light-tile" data-node-id="47:98">
              <span className="kpi-light-tile__eyebrow">{t('DAYS LOGGED')}</span>
              <span className="kpi-light-tile__value">{summary.total_dumps}</span>
              <p className="kpi-light-tile__sub">
                {formatSinceDate(summary.first_log_date)}
              </p>
              {summary.total_dumps > 0 && (
                <button
                  type="button"
                  className="text-btn"
                  aria-haspopup="dialog"
                  onClick={() => openYear(Number((archive.logs[0]?.date ?? todayIso()).slice(0, 4)))}
                >
                  {t('Your year')}
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Archive Feed or Empty State (Figma node 31:178 / 47:142) */}
      {loadError ? (
        <LoadError message={loadError} onRetry={reload} />
      ) : loading && !archive ? (
        <PageSkeleton shape="list" />
      ) : answer && groupedByMonth.length === 0 ? null : groupedByMonth.length === 0 ? (
        <section className="empty-archive-card" data-node-id="47:142">
          <p className="eyebrow-mono">
            {isFiltered ? t('NO MATCHING ENTRIES') : t('EMPTY ARCHIVE')}
          </p>
          <h2 className="empty-archive-card__title">
            {isFiltered
              ? t('No dumps matched your filter')
              : t('Your archive starts tonight')}
          </h2>
          <p className="empty-archive-card__copy">
            {isFiltered
              ? t('Try clearing the search query or switching back to All Focus Pillars.')
              : t('Write your first evening brain-dump. Folio turns it into a readable article and tracks your natural pace over time.')}
          </p>
          <div className="empty-archive-card__actions">
            {isFiltered ? (
              <button
                type="button"
                className="empty-archive-cta"
                onClick={() => {
                  changeQuery('')
                  setSelectedPillar('all')
                }}
              >
                {t('Clear filters')}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="empty-archive-cta"
                  onClick={() => onNavigate('/app')}
                  data-node-id="47:146"
                >
                  {t('Write tonight’s dump →')}
                </button>
                <button
                  type="button"
                  className="empty-archive-cta"
                  disabled={seeding}
                  onClick={() => void handleLoadSample()}
                >
                  {seeding ? t('Loading…') : t('Load 20 sample days')}
                </button>
              </>
            )}
          </div>
        </section>
      ) : (
        <div
          className={`log-archive-sections ${loading ? 'is-refreshing' : ''}`}
          data-node-id="31:178"
        >
          {groupedByMonth.map((group) => (
            <section key={group.monthLabel} className="log-month-group">
              <div className="log-month-header" data-node-id="31:175">
                <span>
                  {group.monthLabel} · {' '}
                  {answer
                    ? many(group.items.length, '{n} DAY', '{n} DAYS')
                    : many(group.items.length, '{n} LOGGED DAY', '{n} LOGGED DAYS')}
                </span>
              </div>

              <div className="log-feed-list">
                {group.items.map((entry) => {
                  const isStronger = (entry.comparison?.points ?? 0) > 0
                  return (
                    <article
                      key={entry.id}
                      className="archive-row-card"
                      onClick={(e) => {
                        const path = `/app/articles/${entry.id}`
                        if (opensElsewhere(e)) window.open(path, '_blank', 'noopener')
                        else onNavigate(path)
                      }}
                      data-node-id="31:179"
                    >
                      <div
                        className={`archive-score-box ${
                          isStronger ? 'archive-score-box--above' : 'archive-score-box--neutral'
                        }`}
                        data-node-id="31:180"
                      >
                        <span className="archive-score-box__date">
                          {formatShortDate(entry.date).toUpperCase()}
                        </span>
                        <span className="archive-score-box__pts">
                          {pts(entry.total_score)}
                        </span>
                        <span className="archive-score-box__pace">
                          {entry.comparison
                            ? dayShort(entry.comparison, entry.date)
                            : entry.day_type === 'normal'
                              ? entry.total_score > 0
                                ? t('First day')
                                : t('No points')
                              : entry.pace.short_label}
                        </span>
                      </div>

                      <div className="archive-entry-body" data-node-id="31:184">
                        <span className="archive-entry-eyebrow">
                          {formatRowEyebrow(entry.date, entry.entry_number)}
                        </span>
                        <h3 className="archive-entry-title">
                          <a {...linkTo(`/app/articles/${entry.id}`, onNavigate)}>
                            <Highlight text={entry.day_title || t('Evening Entry')} words={debouncedQuery} />
                          </a>
                          {entry.is_sample && <span className="sample-tag">{t('Sample')}</span>}
                        </h3>
                        <p className={`archive-entry-excerpt ${entry.found ? 'is-found' : ''}`}>
                          {entry.found && FOUND_IN[entry.found.where] && (
                            <span className="found-in">{t(FOUND_IN[entry.found.where]!)} </span>
                          )}
                          <Highlight text={entry.found?.text ?? entry.excerpt} words={debouncedQuery} />
                        </p>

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
                            · {many(entry.items.length, '{n} item', '{n} items')}
                            {entry.total_duration_mins > 0
                              ? ` · ${minutes(entry.total_duration_mins)}`
                              : ''}
                          </span>
                        </div>
                      </div>

                      <span className="archive-read-btn" aria-hidden="true" data-node-id="31:202">
                        <span>{t('Read article')}</span>
                        <span className="asset-box asset-box--14">
                          <img className="icon" src={iconArrowUpRight} alt="" />
                        </span>
                      </span>
                      <ActionMenu
                        label={t('Actions for {name}', { name: entry.day_title || t('this entry') })}
                        actions={[
                          {
                            label: t('Edit article'),
                            onSelect: () => onNavigate(`/app/editor/${entry.id}`),
                          },
                          {
                            label: t('Delete entry'),
                            danger: true,
                            onSelect: () => void handleDelete(entry),
                          },
                        ]}
                      />
                    </article>
                  )
                })}
              </div>
            </section>
          ))}
          {nextBefore && !answer && (
            <button
              ref={earlierBtn}
              type="button"
              className="text-btn log-earlier-btn"
              disabled={loadingEarlier}
              onClick={() => void showEarlier()}
            >
              {loadingEarlier ? t('Loading…') : t('Show earlier days')}
            </button>
          )}
        </div>
      )}
      {weekDialog}
      {yearDialog}
    </div>
  )
}
