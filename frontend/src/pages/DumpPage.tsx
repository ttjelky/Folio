import { lazy, Suspense, useEffect, useId, useRef, useState, type FormEvent } from 'react'

import imgCardMoodyTulips from '../assets/figma/card-moody-tulips.png'
import imgCardSunburstRisograph from '../assets/figma/card-sunburst-risograph.png'
import iconCalendarPreview from '../assets/figma/icon-calendar-preview.svg'
import iconCheck18 from '../assets/figma/icon-check-18.svg'
import iconPen from '../assets/figma/icon-pen.svg'
import iconRegenerate from '../assets/figma/icon-regenerate.svg'
import iconStampCheck from '../assets/figma/icon-stamp-check.svg'
import { DumpComposer } from '../components/DumpComposer'
import { DumpFilled } from '../components/DumpFilled'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import {
  addChecklistItem,
  appendToDailyLog,
  deleteChecklistItem,
  fetchLogByDate,
  fetchPillars,
  parseBrainDump,
  regenerateDailyLog,
  syncLogToCalendar,
  updateChecklistItem,
  updateDailyLog,
  type ArticleBlock,
  type DailyLog,
  type DayType,
  type Pillar,
} from '../lib/folioApi'

// The physics engine is only needed on this page, so it stays out of the main bundle.
const DeskObjects = lazy(() => import('../components/DeskObjects'))

interface DumpPageProps {
  user: FolioUser
  targetDate?: string
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

const SAMPLE_PROMPTS = [
  'Shipped the DRF serializer tests for DailyLog in 90m, solved 35 NMT math problems without checking solutions, and ran 5km before the rain started.',
  'Built the Calendar heatmap grid and weekly sparklines, read two chapters of linear algebra, and did a 30m mobility session.',
  'Закрив серіалізатори Django для DailyLog, розв’язав 35 задач з математики НМТ і пробіг 5 км перед дощем.',
]

function localTodayIso(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function getGreeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

function formatSubtitleDate(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00`)
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
}

function formatArticleEyebrowDate(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00`)
  return d
    .toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    })
    .toUpperCase()
}

export default function DumpPage({
  user,
  targetDate,
  onUserUpdated,
  onNavigate,
}: DumpPageProps) {
  const activeDate = targetDate || localTodayIso()
  const [pillars, setPillars] = useState<Pillar[]>([])
  const [log, setLog] = useState<DailyLog | null>(null)
  const writeRef = useRef<HTMLElement | null>(null)
  const [mode, setMode] = useState<'write' | 'filled' | 'parsed'>('write')
  const [draftText, setDraftText] = useState('')
  const [additionText, setAdditionText] = useState('')
  const [loadingInitial, setLoadingInitial] = useState(true)
  const [parsing, setParsing] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [syncStatus, setSyncStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [articleTab, setArticleTab] = useState<'article' | 'raw'>('article')
  const [expandedItemId, setExpandedItemId] = useState<number | null>(null)
  const [listening, setListening] = useState(false)

  // Add item modal dialog
  const addDialogRef = useRef<HTMLDialogElement | null>(null)
  const addDialogTitleId = useId()
  const [newItemTitle, setNewItemTitle] = useState('')
  const [newItemPillarId, setNewItemPillarId] = useState<number | ''>('')
  const [newItemEffort, setNewItemEffort] = useState(3)
  const [newItemDuration, setNewItemDuration] = useState('45')

  useEffect(() => {
    const controller = new AbortController()
    setLoadingInitial(true)
    setAdditionText('')
    setError(null)
    setSyncStatus(null)
    Promise.all([fetchPillars(controller.signal), fetchLogByDate(activeDate, controller.signal)])
      .then(([loadedPillars, dateResult]) => {
        setPillars(loadedPillars)
        if (loadedPillars[0]) {
          setNewItemPillarId(loadedPillars[0].id)
        }
        if (dateResult.exists && dateResult.log) {
          setLog(dateResult.log)
          setDraftText(dateResult.log.raw_brain_dump || dateResult.log.article_markdown)
          setMode('filled')
          setExpandedItemId(dateResult.log.items[0]?.id ?? null)
        } else {
          setLog(null)
          setDraftText('')
          setMode('write')
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingInitial(false)
        }
      })
    return () => controller.abort()
  }, [activeDate])

  const handleParseSubmit = async () => {
    if (!draftText.trim() || parsing) return
    setParsing(true)
    setError(null)
    setSyncStatus(null)
    try {
      const res = await parseBrainDump({
        raw_brain_dump: draftText.trim(),
        date: activeDate,
        day_type: log?.day_type ?? 'normal',
      })
      setLog(res.log)
      setMode('filled')
      setArticleTab('article')
      setExpandedItemId(res.log.items[0]?.id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse your brain-dump.')
    } finally {
      setParsing(false)
    }
  }

  const handleAppendSubmit = async () => {
    if (!log || !additionText.trim() || parsing) return
    setParsing(true)
    setError(null)
    setSyncStatus(null)
    try {
      const updated = await appendToDailyLog(log.id, additionText.trim())
      setLog(updated)
      setDraftText(updated.raw_brain_dump)
      setAdditionText('')
      setSyncStatus('Added to your entry.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add to this entry.')
    } finally {
      setParsing(false)
    }
  }

  const handleVoiceDictation = () => {
    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition
    if (!SpeechRec) {
      setError('Browser speech dictation is unavailable here — type your evening notes directly.')
      return
    }
    if (listening) return
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const recognition = new (SpeechRec as any)()
      recognition.lang = navigator.language || 'en-US'
      recognition.interimResults = false
      setListening(true)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recognition.onresult = (event: any) => {
        const transcript = event.results?.[0]?.[0]?.transcript
        if (typeof transcript === 'string' && transcript.trim()) {
          const setText = mode === 'filled' ? setAdditionText : setDraftText
          setText((prev) => (prev.trim() ? `${prev.trim()} ${transcript.trim()}` : transcript.trim()))
        }
      }
      recognition.onend = () => setListening(false)
      recognition.onerror = () => setListening(false)
      recognition.start()
    } catch {
      setListening(false)
    }
  }

  const handleInsertSamplePrompt = () => {
    const next = SAMPLE_PROMPTS[Math.floor(Math.random() * SAMPLE_PROMPTS.length)]
    setDraftText(next)
  }

  const handleDayTypeChange = async (nextType: DayType) => {
    if (!log || log.day_type === nextType) return
    try {
      const updated = await updateDailyLog(log.id, { day_type: nextType })
      setLog(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update day type.')
    }
  }

  const handleRegenerate = async () => {
    if (!log || regenerating) return
    setRegenerating(true)
    setError(null)
    try {
      const updated = await regenerateDailyLog(log.id, draftText.trim() || log.raw_brain_dump)
      setLog(updated)
      setExpandedItemId(updated.items[0]?.id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to regenerate entry.')
    } finally {
      setRegenerating(false)
    }
  }

  const handleToggleItem = async (itemId: number, currentCompleted: boolean) => {
    if (!log) return
    try {
      const updated = await updateChecklistItem(log.id, itemId, {
        is_completed: !currentCompleted,
      })
      setLog(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update item.')
    }
  }

  const handleCycleEffort = async (itemId: number, currentEffort: number) => {
    if (!log) return
    const nextEffort = currentEffort >= 5 ? 1 : currentEffort + 1
    try {
      const updated = await updateChecklistItem(log.id, itemId, { effort: nextEffort })
      setLog(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update effort.')
    }
  }

  const handleCyclePillar = async (itemId: number, currentPillarId: number | null) => {
    if (!log || pillars.length === 0) return
    const idx = pillars.findIndex((p) => p.id === currentPillarId)
    const nextPillar = pillars[(idx + 1) % pillars.length]
    try {
      const updated = await updateChecklistItem(log.id, itemId, { pillar_id: nextPillar.id })
      setLog(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch pillar.')
    }
  }

  const handleDeleteItem = async (itemId: number) => {
    if (!log) return
    try {
      const updated = await deleteChecklistItem(log.id, itemId)
      setLog(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove item.')
    }
  }

  const handleAddItemSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!log || !newItemTitle.trim()) return
    try {
      const durNum = Number(newItemDuration)
      const updated = await addChecklistItem(log.id, {
        title: newItemTitle.trim(),
        pillar_id: typeof newItemPillarId === 'number' ? newItemPillarId : (pillars[0]?.id ?? null),
        effort: newItemEffort,
        duration_mins: durNum > 0 ? durNum : null,
      })
      setLog(updated)
      setNewItemTitle('')
      addDialogRef.current?.close()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add item.')
    }
  }

  const handleStampAndSync = async () => {
    if (!log || syncing) return
    setSyncing(true)
    setError(null)
    try {
      const res = await syncLogToCalendar(log.id)
      setLog(res.log)
      onUserUpdated(res.user)
      setSyncStatus(`Synced to Folio — Daily Log (${res.sync.event_summary})`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sync to Google Calendar.')
    } finally {
      setSyncing(false)
    }
  }

  const handleSaveRawDraft = async () => {
    if (!log) return
    try {
      const updated = await updateDailyLog(log.id, { raw_brain_dump: draftText })
      setLog(updated)
      setSyncStatus('Raw brain-dump saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save raw draft.')
    }
  }

  const renderArticleBlock = (block: ArticleBlock, index: number) => {
    if (block.type === 'h2' || block.type === 'h3') {
      return (
        <h3 key={block.id || index} className="parsed-article__subhead">
          {block.text}
        </h3>
      )
    }
    if (block.type === 'quote') {
      return (
        <blockquote key={block.id || index} className="parsed-article__quote">
          “{block.text}”
        </blockquote>
      )
    }
    if (block.type === 'list' || block.type === 'tasks') {
      const listItems = block.items ?? (block.text ? block.text.split('\n') : [])
      return (
        <ul key={block.id || index} className="parsed-article__list">
          {listItems.map((li, i) => (
            <li key={i}>{li}</li>
          ))}
        </ul>
      )
    }
    if (block.type === 'photo') {
      const src = block.image_url === 'sunburst' ? imgCardSunburstRisograph : imgCardMoodyTulips
      return (
        <figure key={block.id || index} className="parsed-article__figure">
          <img src={src} alt={block.caption || ''} />
          {block.caption && <figcaption>{block.caption}</figcaption>}
        </figure>
      )
    }
    return (
      <p key={block.id || index} className="parsed-article__para">
        {block.text}
      </p>
    )
  }

  const isToday = activeDate === localTodayIso()
  const pageClass = {
    write: 'ws-page--hero-studio',
    filled: 'ws-page--hero-studio ws-page--filled',
    parsed: 'ws-page--parsed-studio',
  }[mode]

  // "Dump" in the nav also leads back from the detailed view, where the URL is the same.
  const handleNavigate = (path: string) => {
    if (path === '/app' && !targetDate && log) setMode('filled')
    onNavigate(path)
  }

  return (
    <div className={`ws-page ${pageClass}`} data-node-id={mode === 'parsed' ? '28:90' : '4:2'}>
      <WorkspaceNav active="dump" onNavigate={handleNavigate} />

      {loadingInitial ? (
        <main className="studio-loading">
          <p className="eyebrow-mono">OPENING TODAYSTUDIO…</p>
        </main>
      ) : mode === 'write' ? (
        /* ====================================================================
           01 / TodayStudio — Write (Hero) (Figma node 4:2)
           ==================================================================== */
        <>
          <main className="hero-studio-center" ref={writeRef} data-node-id="4:19">
            <div className="hero-studio-header" data-node-id="4:20">
              <h1 className="hero-studio-headline" data-node-id="4:21">
                {getGreeting()}, {user.first_name || 'Oleksii'}
              </h1>
              <p className="hero-studio-subtitle" data-node-id="4:22">
                {formatSubtitleDate(activeDate)} · Dump what you actually did today
              </p>
            </div>

            {error && (
              <p className="studio-alert" role="alert">
                {error}
              </p>
            )}

            <DumpComposer
              id="evening-brain-dump"
              label="Evening brain-dump"
              placeholder="Shipped the DRF serializer tests for DailyLog, solved 35 NMT math problems, and ran 5km before the rain started..."
              rows={3}
              value={draftText}
              onChange={setDraftText}
              onSubmit={() => void handleParseSubmit()}
              submitLabel="Parse and structure evening brain-dump"
              busy={parsing}
              addLabel="Insert sample evening brain-dump"
              onAdd={handleInsertSamplePrompt}
              listening={listening}
              onVoice={handleVoiceDictation}
              pillars={pillars}
              onNavigate={onNavigate}
            >
              <button
                type="button"
                className="dump-manual-btn"
                data-node-id="57:93"
                onClick={() =>
                  onNavigate(log ? `/app/editor/${log.id}` : `/app/editor?date=${activeDate}`)
                }
              >
                <span className="asset-box asset-box--13" aria-hidden="true">
                  <img src={iconPen} alt="" />
                </span>
                <span>Write article manually</span>
              </button>

              {log && (
                <button type="button" className="dump-manual-btn" onClick={() => setMode('parsed')}>
                  <span>View parsed entry →</span>
                </button>
              )}
            </DumpComposer>
          </main>

          <Suspense fallback={null}>
            <DeskObjects aboveRef={writeRef} />
          </Suspense>
        </>
      ) : mode === 'filled' ? (
        /* ====================================================================
           02 / TodayStudio — the day already has an entry
           ==================================================================== */
        log && (
          <DumpFilled
            key={log.id}
            log={log}
            headline={user.first_name ? `Anything else, ${user.first_name}?` : 'Anything else?'}
            dateLabel={formatSubtitleDate(activeDate)}
            subtitle={
              parsing
                ? 'Adding it to your entry…'
                : `${isToday ? 'Today' : 'This day'} is saved, and you can keep adding to it`
            }
            articleLabel={isToday ? 'Today’s article' : 'Article'}
            error={error}
            status={syncStatus}
            syncing={syncing}
            onToggleItem={(item) => {
              if (item.id !== undefined) void handleToggleItem(item.id, item.is_completed)
            }}
            onAddItem={() => addDialogRef.current?.showModal()}
            onSync={() => void handleStampAndSync()}
            onNavigate={onNavigate}
          >
            <DumpComposer
              id="add-to-entry"
              label="Add to this entry"
              placeholder={isToday ? 'Add anything you missed today...' : 'Add anything you missed...'}
              rows={2}
              value={additionText}
              onChange={setAdditionText}
              onSubmit={() => void handleAppendSubmit()}
              submitLabel="Add to this entry"
              busy={parsing}
              addLabel="Add an accomplished item"
              onAdd={() => addDialogRef.current?.showModal()}
              listening={listening}
              onVoice={handleVoiceDictation}
              pillars={pillars}
              onNavigate={onNavigate}
            >
              <button
                type="button"
                className="dump-manual-btn"
                aria-label="Edit this dump"
                onClick={() => {
                  setArticleTab('raw')
                  setMode('parsed')
                }}
              >
                <span className="asset-box asset-box--13" aria-hidden="true">
                  <img src={iconPen} alt="" />
                </span>
                <span className="edit-label">{isToday ? 'Edit today’s dump' : 'Edit this dump'}</span>
              </button>
            </DumpComposer>
          </DumpFilled>
        )
      ) : (
        /* ====================================================================
           TodayStudio — Parsed Entry & Checklist, the detailed editor (Figma node 28:90)
           ==================================================================== */
        log && (
          <main className="parsed-workspace" data-node-id="28:108">
            {error && (
              <p className="studio-alert studio-alert--full" role="alert">
                {error}
              </p>
            )}
            {syncStatus && (
              <p className="studio-toast studio-toast--full" role="status">
                {syncStatus}
              </p>
            )}

            <article className="parsed-article-card" data-node-id="28:109">
              <div className="parsed-article-content" data-node-id="28:110">
                <button
                  type="button"
                  className="text-btn parsed-back-btn"
                  onClick={() => setMode('filled')}
                >
                  ← Back to overview
                </button>
                <div className="parsed-article-topbar" data-node-id="28:111">
                  <span className="parsed-article-date" data-node-id="28:112">
                    {formatArticleEyebrowDate(log.date)}
                  </span>

                  <div
                    className="parsed-view-toggle"
                    role="tablist"
                    aria-label="Entry view mode"
                    data-node-id="28:113"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={articleTab === 'article'}
                      className={`parsed-view-tab ${articleTab === 'article' ? 'is-active' : ''}`}
                      onClick={() => setArticleTab('article')}
                      data-node-id="28:114"
                    >
                      Article
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={articleTab === 'raw'}
                      className={`parsed-view-tab ${articleTab === 'raw' ? 'is-active' : ''}`}
                      onClick={() => setArticleTab('raw')}
                      data-node-id="28:116"
                    >
                      Raw draft
                    </button>
                  </div>
                </div>

                <div className="parsed-title-row" data-node-id="28:118">
                  <h1 className="parsed-day-title" data-node-id="28:120">
                    {log.day_title || 'Evening Entry'}
                  </h1>
                  <button
                    type="button"
                    className="parsed-read-full-link"
                    onClick={() => onNavigate(`/app/articles/${log.id}`)}
                  >
                    Full reader ↗
                  </button>
                </div>

                <div className="parsed-divider" data-node-id="28:126" />

                {articleTab === 'article' ? (
                  <div className="parsed-article-body" data-node-id="28:127">
                    {log.blocks.map((block, idx) => renderArticleBlock(block, idx))}
                  </div>
                ) : (
                  <div className="parsed-raw-editor">
                    <label className="visually-hidden" htmlFor="raw-draft-edit">
                      Raw brain-dump source
                    </label>
                    <textarea
                      id="raw-draft-edit"
                      className="parsed-raw-textarea"
                      rows={9}
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                    />
                    <div className="parsed-raw-actions">
                      <button
                        type="button"
                        className="parsed-action-pill"
                        onClick={() => setMode('write')}
                      >
                        Open in Hero Studio
                      </button>
                      <button
                        type="button"
                        className="parsed-action-pill"
                        onClick={() => void handleSaveRawDraft()}
                      >
                        Save raw text
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <footer className="parsed-article-footer" data-node-id="28:134">
                <span className="parsed-footer-meta" data-node-id="28:136">
                  Structured from {log.word_count}-word brain dump · Editable
                </span>

                <div className="parsed-footer-actions" data-node-id="28:137">
                  <button
                    type="button"
                    className="parsed-action-pill"
                    disabled={regenerating}
                    onClick={() => void handleRegenerate()}
                    data-node-id="28:138"
                  >
                    <span className="asset-box asset-box--13" aria-hidden="true">
                      <img src={iconRegenerate} alt="" />
                    </span>
                    <span>{regenerating ? 'Regenerating…' : 'Regenerate'}</span>
                  </button>

                  <button
                    type="button"
                    className="parsed-action-pill"
                    onClick={() => onNavigate(`/app/editor/${log.id}`)}
                    data-node-id="28:142"
                  >
                    <span className="asset-box asset-box--13" aria-hidden="true">
                      <img src={iconPen} alt="" />
                    </span>
                    <span>Edit article</span>
                  </button>
                </div>
              </footer>
            </article>

            <aside className="parsed-rail" data-node-id="28:146">
              {/* Daily Score & Day Type Card (Figma node 28:147 + 07 / UI States) */}
              <section className="daily-score-card" data-node-id="28:147">
                <div className="daily-score-card__top" data-node-id="45:96">
                  {log.day_type === 'normal' ? (
                    <span
                      className={`pace-badge pace-badge--${log.pace.state}`}
                      data-node-id="45:97"
                    >
                      {log.pace.label}
                    </span>
                  ) : (
                    <span className="pace-badge pace-badge--rest">
                      {log.day_type === 'rest' ? 'Rest day · No penalty' : 'Sick day · No penalty'}
                    </span>
                  )}

                  <div
                    className="day-type-selector"
                    role="group"
                    aria-label="Day type"
                    data-node-id="45:100"
                  >
                    {(['normal', 'rest', 'sick'] as DayType[]).map((dt) => (
                      <button
                        key={dt}
                        type="button"
                        aria-pressed={log.day_type === dt}
                        className={`day-type-btn ${log.day_type === dt ? 'is-active' : ''}`}
                        onClick={() => void handleDayTypeChange(dt)}
                      >
                        {dt[0].toUpperCase() + dt.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="daily-score-card__pts" data-node-id="45:107">
                  {log.total_score.toFixed(1)} pts
                </p>

                {log.day_type !== 'normal' ? (
                  <p className="daily-score-card__baseline" data-node-id="45:108">
                    Excluded from 28-day rolling baseline · Logged-days count intact
                  </p>
                ) : log.baseline_score > 0 ? (
                  <p className="daily-score-card__baseline" data-node-id="45:108">
                    28-day baseline: {log.baseline_score.toFixed(1)} pts ·{' '}
                    {log.delta_percent >= 0 ? `+${log.delta_percent.toFixed(1)}%` : `${log.delta_percent.toFixed(1)}%`}
                  </p>
                ) : (
                  <p className="daily-score-card__baseline" data-node-id="45:108">
                    Calibrating baseline: {log.pace.calibration_days} / 14 normal days logged
                  </p>
                )}
              </section>

              {/* Extracted Checklist & Sync Card (Figma node 28:166) */}
              <section className="checklist-sync-card" data-node-id="28:166">
                <div className="checklist-top-group" data-node-id="53:92">
                  <div className="checklist-header" data-node-id="28:167">
                    <h2 className="checklist-header__title" data-node-id="28:168">
                      Extracted Checklist
                    </h2>
                    <button
                      type="button"
                      className="checklist-add-btn"
                      onClick={() => addDialogRef.current?.showModal()}
                      data-node-id="28:169"
                    >
                      + Add item
                    </button>
                  </div>

                  <div className="checklist-items-list" data-node-id="53:93">
                    {log.items.map((item) => {
                      const itemId = item.id ?? 0
                      const isExpanded = expandedItemId === itemId
                      return (
                        <div
                          key={itemId || item.title}
                          className={`checklist-task-card ${isExpanded ? 'is-expanded' : ''} ${
                            !item.is_completed ? 'is-unchecked' : ''
                          }`}
                          onMouseEnter={() => setExpandedItemId(itemId)}
                          onClick={() => setExpandedItemId(itemId)}
                          data-node-id="28:171"
                        >
                          <div className="checklist-task-card__row" data-node-id="28:172">
                            <div className="checklist-task-card__left">
                              <button
                                type="button"
                                className={`checklist-check-btn ${
                                  item.is_completed ? 'is-checked' : ''
                                }`}
                                aria-label={`Mark "${item.title}" as ${
                                  item.is_completed ? 'incomplete' : 'complete'
                                }`}
                                aria-pressed={item.is_completed}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (item.id) void handleToggleItem(item.id, item.is_completed)
                                }}
                              >
                                {item.is_completed ? (
                                  <span className="asset-box asset-box--18" aria-hidden="true">
                                    <img src={iconCheck18} alt="" />
                                  </span>
                                ) : (
                                  <span className="checklist-unchecked-circle" aria-hidden="true" />
                                )}
                              </button>
                              <span className="checklist-task-card__title">{item.title}</span>
                            </div>

                            <span className="checklist-task-card__pts">
                              {item.points.toFixed(1)} pts
                            </span>
                          </div>

                          {isExpanded && (
                            <div className="checklist-task-card__meta" data-node-id="28:177">
                              <PillarChip
                                name={item.pillar_name}
                                weight={item.pillar_weight}
                                theme={item.pillar_theme}
                                size="sm"
                                title="Click to cycle Focus Pillar"
                                onClick={
                                  item.id
                                    ? () => void handleCyclePillar(item.id!, item.pillar_id)
                                    : undefined
                                }
                              />

                              <div className="checklist-task-card__controls" data-node-id="28:182">
                                {item.duration_mins && (
                                  <span className="checklist-duration-mono">
                                    {item.duration_mins}m
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="checklist-effort-pill"
                                  title="Click to adjust effort (1–5)"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    if (item.id) void handleCycleEffort(item.id, item.effort)
                                  }}
                                >
                                  Effort {item.effort}
                                </button>
                                {item.id && (
                                  <button
                                    type="button"
                                    className="checklist-remove-btn"
                                    aria-label={`Remove ${item.title}`}
                                    title="Remove item"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleDeleteItem(item.id!)
                                    }}
                                  >
                                    ×
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>

                <div className="sync-footer-group" data-node-id="53:94">
                  <div className="parsed-divider" data-node-id="28:219" />
                  <div className="gcal-event-preview" data-node-id="28:220">
                    <span className="asset-box asset-box--15" aria-hidden="true">
                      <img src={iconCalendarPreview} alt="" />
                    </span>
                    <span className="gcal-event-preview__text">{log.calendar_event_preview}</span>
                  </div>

                  <button
                    type="button"
                    className={`stamp-sync-btn ${log.google_event_id ? 'is-synced' : ''}`}
                    disabled={syncing}
                    onClick={() => void handleStampAndSync()}
                    data-node-id="28:225"
                  >
                    <span className="asset-box asset-box--17" aria-hidden="true">
                      <img src={iconStampCheck} alt="" />
                    </span>
                    <span>
                      {syncing
                        ? 'Stamping to Google Calendar…'
                        : log.google_event_id
                          ? 'Stamped & Synced · Update Calendar'
                          : 'Stamp & Sync to Calendar'}
                    </span>
                  </button>
                </div>
              </section>
            </aside>
          </main>
        )
      )}

      {/* Add Checklist Item Modal */}
      <dialog
        ref={addDialogRef}
        className="folio-dialog"
        aria-labelledby={addDialogTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <form className="folio-dialog__body" onSubmit={(e) => void handleAddItemSubmit(e)}>
          <h1 id={addDialogTitleId} className="folio-dialog__title">
            Add accomplished item
          </h1>
          <div className="auth-field">
            <label className="auth-label" htmlFor="new-item-title">
              What did you accomplish?
            </label>
            <input
              id="new-item-title"
              name="title"
              type="text"
              className="auth-input"
              placeholder="e.g. Shipped Calendar day inspector"
              required
              autoFocus
              value={newItemTitle}
              onChange={(e) => setNewItemTitle(e.target.value)}
            />
          </div>
          <div className="folio-dialog__row">
            <div className="auth-field">
              <label className="auth-label" htmlFor="new-item-pillar">
                Focus Pillar
              </label>
              <select
                id="new-item-pillar"
                name="pillar_id"
                className="auth-input"
                value={newItemPillarId}
                onChange={(e) => setNewItemPillarId(Number(e.target.value))}
              >
                {pillars.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.weight.toFixed(1)}x)
                  </option>
                ))}
              </select>
            </div>
            <div className="auth-field">
              <label className="auth-label" htmlFor="new-item-effort">
                Effort (1–5)
              </label>
              <select
                id="new-item-effort"
                name="effort"
                className="auth-input"
                value={newItemEffort}
                onChange={(e) => setNewItemEffort(Number(e.target.value))}
              >
                {[1, 2, 3, 4, 5].map((ef) => (
                  <option key={ef} value={ef}>
                    Effort {ef}
                  </option>
                ))}
              </select>
            </div>
            <div className="auth-field">
              <label className="auth-label" htmlFor="new-item-duration">
                Minutes
              </label>
              <input
                id="new-item-duration"
                name="duration_mins"
                type="text"
                inputMode="numeric"
                className="auth-input"
                value={newItemDuration}
                onChange={(e) => setNewItemDuration(e.target.value)}
              />
            </div>
          </div>
          <div className="folio-dialog__actions">
            <button
              type="button"
              className="btn-secondary-outline"
              onClick={() => addDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="onb-continue-btn">
              Add to checklist
            </button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
