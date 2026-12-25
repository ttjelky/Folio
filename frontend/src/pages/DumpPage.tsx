import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import iconCalendarPreview from '../assets/figma/icon-calendar-preview.svg'
import iconPen from '../assets/figma/icon-pen.svg'
import iconRegenerate from '../assets/figma/icon-regenerate.svg'
import iconStampCheck from '../assets/figma/icon-stamp-check.svg'
import { ActionMenu } from '../components/ActionMenu'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { DumpComposer } from '../components/DumpComposer'
import { DumpFilled } from '../components/DumpFilled'
import { ItemDialog, type ItemDraft } from '../components/ItemDialog'
import { LoadError, PageSkeleton } from '../components/PageState'
import { RichText } from '../components/RichText'
import { AutoTextarea } from '../components/AutoTextarea'
import { Segmented } from '../components/Segmented'
import { useWeekDialog } from '../components/WeekDialog'
import { useYearDialog } from '../components/YearDialog'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { currentHour, formatDate, todayIso } from '../lib/dates'
import { loadDraft, saveDraft } from '../lib/draftStore'
import { showDump, type DumpShow, type DumpStory } from '../lib/dumpIsland'
import { confirmDeleteEntry, describeSource } from '../lib/entries'
import { askConfirm, toast, toastError } from '../lib/feedback'
import {
  addChecklistItem,
  ApiError,
  appendToDailyLog,
  deleteChecklistItem,
  deleteDayNote,
  fetchDayNotes,
  fetchLogByDate,
  fetchLookBack,
  fetchPillars,
  fetchProjects,
  keepDayNote,
  parseBrainDump,
  regenerateDailyLog,
  restoreDailyLog,
  syncLogToCalendar,
  updateChecklistItem,
  updateDailyLog,
  type ArticleBlock,
  type ChecklistItem,
  type DailyLog,
  type DayNote,
  type DayType,
  type LookBack,
  type Pillar,
  type Project,
} from '../lib/folioApi'
import { goToGoogle } from '../lib/google'
import { isOffline, keepForLater, OUTBOX_SENT, sendWaiting, waitingText } from '../lib/outbox'
import { resolvePhotoSrc } from '../lib/photos'
import { dayLong } from '../lib/score'
import { useDictation } from '../lib/useDictation'

// The physics engine is only needed on this page, so it stays out of the main bundle.
const DeskObjects = lazy(() =>
  // They are only decoration: without a connection the page works without them.
  import('../components/DeskObjects').catch(() => ({ default: () => <></> })),
)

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

function getGreeting(): string {
  const hour = currentHour()
  if (hour >= 5 && hour < 12) return 'Good morning'
  if (hour >= 12 && hour < 17) return 'Good afternoon'
  return 'Good evening'
}

function formatSubtitleDate(isoDate: string): string {
  return formatDate(isoDate, { weekday: 'long', month: 'short', day: 'numeric' })
}

function formatArticleEyebrowDate(isoDate: string): string {
  return formatDate(isoDate, { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()
}

/** What the pill says; it replaces a toast. */
function describeNew(items: ChecklistItem[], isAddition: boolean): string {
  const points = items.reduce((sum, item) => sum + item.points, 0).toFixed(1)
  if (isAddition) {
    if (!items.length) return 'Added to your entry'
    return `Added ${items.length} ${items.length === 1 ? 'item' : 'items'}, +${points} pts`
  }
  if (!items.length) return 'Your article is ready'
  return `${items.length} ${items.length === 1 ? 'thing' : 'things'} done, ${points} pts`
}

function joinText(before: string, added: string): string {
  return before.trim() ? `${before.trim()} ${added}` : added
}

export default function DumpPage({
  user,
  targetDate,
  onUserUpdated,
  onNavigate,
}: DumpPageProps) {
  const activeDate = targetDate || todayIso()
  const [pillars, setPillars] = useState<Pillar[]>([])
  const [log, setLog] = useState<DailyLog | null>(null)
  const pageRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const showRef = useRef<DumpShow<unknown> | null>(null)
  const [mode, setMode] = useState<'write' | 'filled' | 'parsed'>('write')
  const [draftText, setDraftText] = useState('')
  const [additionText, setAdditionText] = useState('')
  const [loadingInitial, setLoadingInitial] = useState(true)
  const [parsing, setParsing] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [writingBig, setWritingBig] = useState(false)
  const editSyncRef = useRef<number | undefined>(undefined)
  const [countedScore, setCountedScore] = useState<number | null>(null)
  const [regenerating, setRegenerating] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)

  const [articleTab, setArticleTab] = useState<'article' | 'raw'>('article')
  const [projects, setProjects] = useState<Project[]>([])
  const [lookBack, setLookBack] = useState<LookBack | null>(null)
  const { openWeek, weekDialog } = useWeekDialog(onNavigate)
  const { openYear, yearDialog } = useYearDialog(onNavigate)
  /** Quick lines of this day that no entry has taken in yet. */
  const [notes, setNotes] = useState<DayNote[]>([])
  const [keeping, setKeeping] = useState(false)
  /** It is not known then whether the day already has an entry. */
  const [loadedOffline, setLoadedOffline] = useState(false)
  /** Notes of this day that wait for a connection. */
  const [waiting, setWaiting] = useState(() => waitingText(user.id, activeDate))
  const [itemDialogOpen, setItemDialogOpen] = useState(false)
  const [editedItem, setEditedItem] = useState<ChecklistItem | null>(null)

  const { listening, toggle: toggleDictation } = useDictation((said) => {
    if (mode === 'filled') setAdditionText((prev) => joinText(prev, said))
    else changeDraft(joinText(draftText, said))
  })

  useEffect(() => {
    const controller = new AbortController()
    setLoadingInitial(true)
    setLoadError(null)
    Promise.all([fetchPillars(controller.signal), fetchLogByDate(activeDate, controller.signal)])
      .then(([loadedPillars, dateResult]) => {
        setPillars(loadedPillars)
        setLoadedOffline(false)
        if (dateResult.exists && dateResult.log) {
          setLog(dateResult.log)
          setDraftText(dateResult.log.raw_brain_dump || dateResult.log.article_markdown)
          setMode('filled')
        } else {
          setLog(null)
          setDraftText(loadDraft(user.id, activeDate))
          setMode('write')
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        if (isOffline(err)) {
          // Writing works without a connection; the notes leave later (lib/outbox.ts).
          setDraftText(loadDraft(user.id, activeDate))
          setMode('write')
          setLoadedOffline(true)
          return
        }
        setLoadError(err instanceof Error ? err.message : 'Please try again.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingInitial(false)
      })
    return () => controller.abort()
  }, [activeDate, user.id, reloadCount])

  // Small extras: the page is complete without them.
  useEffect(() => {
    const controller = new AbortController()
    fetchProjects(controller.signal)
      .then((res) => setProjects(res.projects))
      .catch(() => {})
    if (!targetDate) fetchLookBack(controller.signal).then(setLookBack).catch(() => {})
    return () => controller.abort()
  }, [targetDate, reloadCount])

  useEffect(() => {
    const controller = new AbortController()
    fetchDayNotes(activeDate, controller.signal)
      .then(setNotes)
      .catch((err) => {
        if (!controller.signal.aborted && !isOffline(err)) toastError(err, 'Unable to load your kept notes.')
      })
    return () => controller.abort()
  }, [activeDate, reloadCount])

  const typed = mode === 'filled' ? additionText : draftText

  const handleKeep = async () => {
    const text = typed.trim()
    if (!text || keeping || parsing) return
    setKeeping(true)
    try {
      const note = await keepDayNote(activeDate, text)
      setNotes((prev) => [...prev, note])
      // Something may have been typed meanwhile.
      const rest = (now: string) => (now.trim().startsWith(text) ? now.trim().slice(text.length).trim() : now)
      if (mode === 'filled') setAdditionText(rest)
      else {
        setDraftText(rest)
        saveDraft(user.id, activeDate, '')
      }
    } catch (err) {
      toastError(err, 'Unable to keep this note.')
    } finally {
      setKeeping(false)
    }
  }

  const handleRemoveNote = async (note: DayNote) => {
    try {
      await deleteDayNote(note.id)
    } catch (err) {
      toastError(err, 'Unable to remove this note.')
      return
    }
    setNotes((prev) => prev.filter((other) => other.id !== note.id))
    const putBack = async () => {
      try {
        const again = await keepDayNote(note.date, note.text)
        setNotes((prev) => [...prev, again])
      } catch (err) {
        toastError(err, 'Unable to put this note back.')
      }
    }
    toast('Note removed.', 'info', { label: 'Undo', onClick: () => void putBack() })
  }

  /** What goes to the AI: the kept notes in their order, then what is in the field. */
  const withNotes = (text: string) => [...notes.map((note) => note.text), text].filter(Boolean).join('\n')
  const noteIds = notes.map((note) => note.id)

  // Sent notes change this day. What is being written now moves on to the field for additions.
  const showsOldDay = !playing && (mode === 'write' || (mode === 'filled' && !additionText.trim()))
  useEffect(() => {
    const onSent = () => {
      setWaiting(waitingText(user.id, activeDate))
      if (!showsOldDay) return
      if (mode === 'write') setAdditionText(draftText)
      setReloadCount((n) => n + 1)
    }
    window.addEventListener(OUTBOX_SENT, onSent)
    return () => window.removeEventListener(OUTBOX_SENT, onSent)
  }, [user.id, activeDate, showsOldDay, mode, draftText])

  /** Without a connection the notes are kept here; false when this was another error. */
  const keepOffline = (err: unknown, words: string): boolean => {
    if (!isOffline(err) || !keepForLater(user.id, activeDate, words)) return false
    setWaiting(waitingText(user.id, activeDate))
    return true
  }

  useEffect(() => () => showRef.current?.close(), [])

  /** Sends notes to the AI while the prompt bar plays the island (lib/dumpIsland.ts). */
  const playAnswer = async <T,>(
    story: Pick<DumpStory<T>, 'words' | 'answer' | 'summary' | 'onAnswer' | 'isQuestion'>,
  ): Promise<{ answer: T; told: boolean }> => {
    // The cards of the previous notes may still be settling.
    showRef.current?.skip()
    setPlaying(true)
    const show: DumpShow<T> = showDump<T>(pageRef.current!, {
      ...story,
      onWait: () => flushSync(() => setParsing(true)),
      onAnswer: (answer) => {
        let result = { from: 0, points: [] as number[] }
        flushSync(() => {
          result = story.onAnswer(answer)
          setCountedScore(result.from)
          setParsing(false)
        })
        return result
      },
      onFail: () => flushSync(() => setParsing(false)),
      onScore: setCountedScore,
      onEnd: () => {
        if (showRef.current === show) setPlaying(false)
      },
    })
    showRef.current = show
    return { answer: await show.result, told: show.told() }
  }

  /** Unsent notes of a day without an entry survive a reload. */
  const changeDraft = (text: string) => {
    setDraftText(text)
    if (!log) saveDraft(user.id, activeDate, text)
  }

  const showNotice = (notice: string) => {
    if (!notice) return
    toast(notice, 'info', { label: 'AI settings', onClick: () => onNavigate('/app/settings') })
  }

  const syncEntry = async (logId: number) => {
    setSyncing(true)
    try {
      const res = await syncLogToCalendar(logId)
      setLog(res.log)
      onUserUpdated(res.user)
      toast('Stamped into Google Calendar.')
    } catch (err) {
      toastError(err, 'Unable to sync to Google Calendar.')
    } finally {
      setSyncing(false)
    }
  }

  const syncAutomatically = (logId: number) => {
    if (user.google_calendar_connected && user.auto_sync_calendar) void syncEntry(logId)
  }

  /** Small edits reach Google quietly, together, once the user pauses. */
  const syncEditsSoon = (logId: number) => {
    if (!user.google_calendar_connected || !user.auto_sync_calendar) return
    window.clearTimeout(editSyncRef.current)
    editSyncRef.current = window.setTimeout(() => {
      syncLogToCalendar(logId)
        .then(({ log: synced }) =>
          setLog((current) =>
            current?.id === logId
              ? { ...current, google_event_id: synced.google_event_id, synced_at: synced.synced_at }
              : current,
          ),
        )
        .catch((err: unknown) => {
          // The entry may have been deleted in the meantime.
          if (!(err instanceof ApiError && err.status === 404)) {
            toastError(err, 'Unable to update Google Calendar.')
          }
        })
    }, 1500)
  }

  const handleParseSubmit = async (overwrite = false) => {
    const own = draftText.trim()
    if ((!own && notes.length === 0) || parsing || keeping) return
    const words = withNotes(own)
    if (loadedOffline && own && keepForLater(user.id, activeDate, own)) {
      changeDraft('')
      setWaiting(waitingText(user.id, activeDate))
      void sendWaiting(user.id)
      return
    }
    try {
      const { answer: res } = await playAnswer({
        words,
        answer: parseBrainDump({
          raw_brain_dump: words,
          date: activeDate,
          day_type: log?.day_type ?? 'normal',
          overwrite,
          note_ids: noteIds,
        }).then((parsed) => {
          // The entry exists from now on, even if the user has left the page.
          saveDraft(user.id, activeDate, '')
          return parsed
        }),
        summary: (parsed) => describeNew(parsed.log.items, false),
        onAnswer: (parsed) => {
          setLog(parsed.log)
          setDraftText(parsed.log.raw_brain_dump)
          setNotes([])
          setMode('filled')
          setArticleTab('article')
          return { from: 0, points: parsed.log.items.map((item) => item.points) }
        },
        isQuestion: (err) =>
          isOffline(err) || (err instanceof ApiError && err.code === 'manual_article_exists'),
      })
      showNotice(res.notice)
      syncAutomatically(res.log.id)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'manual_article_exists') {
        const confirmed = await askConfirm({
          title: 'Replace your own article?',
          body: err.message,
          confirmLabel: 'Replace it',
          danger: true,
        })
        if (confirmed) await handleParseSubmit(true)
        return
      }
      // Kept notes are on the server already, so only the rest has to wait.
      if (own && keepOffline(err, own)) return changeDraft('')
      toastError(err, 'Unable to structure your notes.')
    }
  }

  const handleAppendSubmit = async () => {
    const own = additionText.trim()
    if (!log || (!own && notes.length === 0) || parsing || keeping) return
    const words = withNotes(own)
    const known = new Set(log.items.map((item) => item.id))
    const newItems = (updated: DailyLog) => updated.items.filter((item) => !known.has(item.id))
    try {
      const { answer: updated, told } = await playAnswer({
        words,
        answer: appendToDailyLog(log.id, words, noteIds),
        summary: (answer) => describeNew(newItems(answer), true),
        onAnswer: (answer) => {
          setLog(answer)
          setDraftText(answer.raw_brain_dump)
          setAdditionText('')
          setNotes([])
          const points = newItems(answer).map((item) => item.points)
          return { from: answer.total_score - points.reduce((sum, value) => sum + value, 0), points }
        },
        isQuestion: isOffline,
      })
      if (updated.notice) showNotice(updated.notice)
      else if (!told) toast(`${describeNew(newItems(updated), true)}.`)
      syncAutomatically(updated.id)
    } catch (err) {
      if (own && keepOffline(err, own)) return setAdditionText('')
      toastError(err, 'Unable to add to this entry.')
    }
  }

  const handleInsertSamplePrompt = () => {
    changeDraft(SAMPLE_PROMPTS[Math.floor(Math.random() * SAMPLE_PROMPTS.length)])
  }

  const handleDayTypeChange = async (nextType: DayType) => {
    if (!log) return
    const previous = log
    setLog({ ...log, day_type: nextType })
    try {
      setLog(await updateDailyLog(log.id, { day_type: nextType }))
      syncEditsSoon(log.id)
    } catch (err) {
      setLog(previous)
      toastError(err, 'Unable to update the day type.')
    }
  }

  const handleRegenerate = async () => {
    if (!log || regenerating) return
    if (log.authoring_mode === 'manual') {
      const confirmed = await askConfirm({
        title: 'Replace your own article?',
        body: 'You wrote this article yourself. Regenerating replaces its text; the items you changed stay.',
        confirmLabel: 'Regenerate',
        danger: true,
      })
      if (!confirmed) return
    }
    setRegenerating(true)
    try {
      const updated = await regenerateDailyLog(log.id, draftText.trim() || log.raw_brain_dump)
      setLog(updated)
      setDraftText(updated.raw_brain_dump)
      setArticleTab('article')
      showNotice(updated.notice)
      toast('Rebuilt from your notes. The items you changed stayed.', 'done', {
        label: 'Undo',
        onClick: () => void handleRestore(log.id),
      })
      syncEditsSoon(log.id)
    } catch (err) {
      toastError(err, 'Unable to regenerate this entry.')
    } finally {
      setRegenerating(false)
    }
  }

  const handleRestore = async (logId: number) => {
    try {
      const restored = await restoreDailyLog(logId)
      setLog(restored)
      setDraftText(restored.raw_brain_dump || restored.article_markdown)
      syncEditsSoon(logId)
    } catch (err) {
      toastError(err, 'Unable to put the entry back.')
    }
  }

  const handleToggleItem = async (item: ChecklistItem) => {
    if (!log || item.id === undefined) return
    const flip = (current: DailyLog | null, completed: boolean) =>
      current && {
        ...current,
        items: current.items.map((x) => (x.id === item.id ? { ...x, is_completed: completed } : x)),
      }
    // The tick must follow the finger; the score follows from the server.
    setLog((current) => flip(current, !item.is_completed))
    try {
      setLog(await updateChecklistItem(log.id, item.id, { is_completed: !item.is_completed }))
      syncEditsSoon(log.id)
    } catch (err) {
      setLog((current) => flip(current, item.is_completed))
      toastError(err, 'Unable to update this item.')
    }
  }

  const handleSaveItem = async (draft: ItemDraft) => {
    if (!log) return
    try {
      setLog(
        editedItem?.id
          ? await updateChecklistItem(log.id, editedItem.id, draft)
          : await addChecklistItem(log.id, draft),
      )
      syncEditsSoon(log.id)
    } catch (err) {
      toastError(err, 'Unable to save this item.')
      throw err
    }
  }

  const handleDeleteItem = async (item: ChecklistItem) => {
    if (!log || item.id === undefined) return
    const logId = log.id
    try {
      setLog(await deleteChecklistItem(logId, item.id))
      syncEditsSoon(logId)
    } catch (err) {
      toastError(err, 'Unable to remove this item.')
      return
    }
    const restore = async () => {
      try {
        const updated = await addChecklistItem(logId, item)
        const restored = updated.items.at(-1)
        setLog(
          !item.is_completed && restored?.id
            ? await updateChecklistItem(logId, restored.id, { is_completed: false })
            : updated,
        )
        syncEditsSoon(logId)
      } catch (err) {
        toastError(err, 'Unable to restore this item.')
      }
    }
    toast('Item removed.', 'info', { label: 'Undo', onClick: () => void restore() })
  }

  const openItemDialog = (item: ChecklistItem | null) => {
    setEditedItem(item)
    setItemDialogOpen(true)
  }

  const handleDeleteEntry = async () => {
    if (!log || !(await confirmDeleteEntry(log, isToday ? 'today’s dump' : 'this dump'))) return
    setLog(null)
    setDraftText('')
    setAdditionText('')
    setMode('write')
  }

  const calendarLabel = syncing
    ? 'Syncing…'
    : !user.google_calendar_connected
      ? user.google_available
        ? 'Connect Calendar'
        : 'Set up Calendar'
      : log?.google_event_id
        ? 'Update Calendar'
        : 'Sync to Calendar'

  const handleCalendar = async () => {
    if (!log || syncing) return
    if (user.google_calendar_connected) return syncEntry(log.id)
    if (!user.google_available) return onNavigate('/app/settings')
    try {
      await goToGoogle('/app')
    } catch (err) {
      toastError(err, 'Unable to open Google sign-in.')
    }
  }

  const handleSaveRawDraft = async () => {
    if (!log) return
    try {
      setLog(await updateDailyLog(log.id, { raw_brain_dump: draftText }))
      toast('Notes saved. The article stays as it was.')
    } catch (err) {
      toastError(err, 'Unable to save your notes.')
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
          “<RichText text={block.text} />”
        </blockquote>
      )
    }
    if (block.type === 'list' || block.type === 'tasks') {
      const listItems = block.items ?? (block.text ? block.text.split('\n') : [])
      return (
        <ul key={block.id || index} className="parsed-article__list">
          {listItems.map((li, i) => (
            <li key={i}>
              <RichText text={li} />
            </li>
          ))}
        </ul>
      )
    }
    if (block.type === 'photo') {
      return (
        <figure key={block.id || index} className="parsed-article__figure">
          <img src={resolvePhotoSrc(block.image_url)} alt={block.caption || ''} />
          {block.caption && <figcaption>{block.caption}</figcaption>}
        </figure>
      )
    }
    if (block.type === 'code') {
      return (
        <pre key={block.id || index} className="reader-code-block">
          <code>{block.text}</code>
        </pre>
      )
    }
    return (
      <p key={block.id || index} className="parsed-article__para">
        <RichText text={block.text} />
      </p>
    )
  }

  const isToday = activeDate === todayIso()
  const waitingNote = waiting && 'Your notes are kept here and will be sent once you are online'
  // One line only: what is waiting comes before what is over.
  const lookBackTo = !lookBack
    ? null
    : lookBack.notes_date
      ? {
          label: `Notes from ${formatDate(lookBack.notes_date, { weekday: 'long', month: 'short', day: 'numeric' })} are waiting`,
          open: () => onNavigate(`/app?date=${lookBack.notes_date}`),
        }
      : lookBack.year
        ? { label: `Look back at ${lookBack.year}`, open: () => openYear(lookBack.year!) }
        : lookBack.week_start
          ? { label: 'Look back at your week', open: () => openWeek(lookBack.week_start!) }
          : lookBack.memory
            ? {
                label: `${lookBack.memory.label}: ${lookBack.memory.day_title}`,
                open: () => onNavigate(`/app/articles/${lookBack.memory!.id}`),
              }
            : null
  const lookBackLine = isToday && lookBackTo && (
    <button
      type="button"
      className="text-btn hero-look-back"
      disabled={playing}
      onClick={lookBackTo.open}
    >
      {lookBackTo.label}
    </button>
  )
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
    <div ref={pageRef} className={`ws-page ${pageClass} ${writingBig ? 'ws-page--writing' : ''}`} data-node-id={mode === 'parsed' ? '28:90' : '4:2'}>
      <WorkspaceNav active="dump" onNavigate={handleNavigate} />

      {loadingInitial ? (
        <PageSkeleton shape="hero" />
      ) : loadError ? (
        <LoadError message={loadError} onRetry={() => setReloadCount((n) => n + 1)} />
      ) : mode === 'write' ? (
        /* ====================================================================
           01 / TodayStudio — Write (Hero) (Figma node 4:2)
           ==================================================================== */
          <main className="hero-studio-center" ref={contentRef} data-node-id="4:19">
            <div className="hero-studio-header" data-node-id="4:20">
              <h1 className="hero-studio-headline" data-node-id="4:21">
                {getGreeting()}
                {user.first_name && `, ${user.first_name}`}
              </h1>
              <p className="hero-studio-subtitle" data-node-id="4:22">
                {formatSubtitleDate(activeDate)} ·{' '}
                {parsing
                  ? 'Turning your notes into an article…'
                  : waitingNote || `Dump what you actually did ${isToday ? 'today' : 'that day'}`}
              </p>
              {lookBackLine}
            </div>

            <DumpComposer
              id="evening-brain-dump"
              label="Evening brain-dump"
              placeholder="Shipped the DRF serializer tests for DailyLog, solved 35 NMT math problems, and ran 5km before the rain started..."
              rows={3}
              value={draftText}
              onChange={changeDraft}
              onSubmit={() => void handleParseSubmit()}
              submitLabel="Turn into an article"
              busy={parsing}
              addLabel="Insert an example"
              addDisabled={Boolean(draftText.trim())}
              onAdd={handleInsertSamplePrompt}
              listening={listening}
              onVoice={toggleDictation}
              pillars={pillars}
              onNavigate={onNavigate}
              onBigChange={setWritingBig}
              notes={notes}
              keeping={keeping}
              onKeep={() => void handleKeep()}
              onRemoveNote={(note) => void handleRemoveNote(note)}
            >
              <button
                type="button"
                className="dump-manual-btn"
                data-node-id="57:93"
                onClick={() => onNavigate(`/app/editor?date=${activeDate}`)}
              >
                <span className="asset-box asset-box--13" aria-hidden="true">
                  <img src={iconPen} alt="" />
                </span>
                <span>Write article manually</span>
              </button>

            </DumpComposer>
          </main>
      ) : mode === 'filled' ? (
        /* ====================================================================
           02 / TodayStudio — the day already has an entry
           ==================================================================== */
        log && (
          <DumpFilled
            key={log.id}
            log={log}
            score={countedScore ?? log.total_score}
            cardsRef={contentRef}
            headline={user.first_name ? `Anything else, ${user.first_name}?` : 'Anything else?'}
            dateLabel={formatSubtitleDate(activeDate)}
            subtitle={
              parsing
                ? 'Adding it to your entry…'
                : waitingNote ||
                  `${isToday ? 'Today' : 'This day'} is saved, and you can keep adding to it`
            }
            lookBack={lookBackLine}
            articleLabel={isToday ? 'Today’s article' : 'Article'}
            syncing={syncing}
            calendarLabel={calendarLabel}
            onToggleItem={(item) => void handleToggleItem(item)}
            onEditItem={openItemDialog}
            onRemoveItem={(item) => void handleDeleteItem(item)}
            onAddItem={() => openItemDialog(null)}
            onSync={() => void handleCalendar()}
            onNavigate={onNavigate}
          >
            <DumpComposer
              id="add-to-entry"
              shrinksWhenSent
              label="Add to this entry"
              placeholder={isToday ? 'Add anything you missed today...' : 'Add anything you missed...'}
              rows={2}
              value={additionText}
              onChange={setAdditionText}
              onSubmit={() => void handleAppendSubmit()}
              submitLabel="Add to this entry"
              busy={parsing}
              addLabel="Add an accomplished item"
              onAdd={() => openItemDialog(null)}
              listening={listening}
              onVoice={toggleDictation}
              pillars={pillars}
              onNavigate={onNavigate}
              onBigChange={setWritingBig}
              notes={notes}
              keeping={keeping}
              onKeep={() => void handleKeep()}
              onRemoveNote={(note) => void handleRemoveNote(note)}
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
              <button
                type="button"
                className="dump-manual-btn is-danger"
                aria-label={isToday ? 'Delete today’s dump' : 'Delete this dump'}
                title="Delete it and write the day again"
                disabled={parsing}
                onClick={() => void handleDeleteEntry()}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.6 9h6.8l.6-9M6.8 7.2v3.6M9.2 7.2v3.6" />
                </svg>
                <span className="edit-label">Delete</span>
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

                  <Segmented
                    label="Entry view"
                    value={articleTab}
                    options={[
                      { value: 'article', label: 'Article' },
                      { value: 'raw', label: 'Raw notes' },
                    ]}
                    onChange={setArticleTab}
                  />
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
                  <div
                    key="article"
                    className={`parsed-article-body panel-swap ${regenerating ? 'is-busy' : ''}`}
                    data-node-id="28:127"
                  >
                    {log.blocks.map((block, idx) => renderArticleBlock(block, idx))}
                  </div>
                ) : (
                  <div key="raw" className="parsed-raw-editor panel-swap">
                    <label className="visually-hidden" htmlFor="raw-draft-edit">
                      Raw brain-dump source
                    </label>
                    <AutoTextarea
                      id="raw-draft-edit"
                      className="parsed-raw-textarea"
                      rows={5}
                      value={draftText}
                      onValue={setDraftText}
                    />
                    <div className="parsed-raw-actions">
                      <button
                        type="button"
                        className="parsed-action-pill"
                        disabled={draftText === log.raw_brain_dump || !draftText.trim()}
                        onClick={() => void handleSaveRawDraft()}
                      >
                        Save notes
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <footer className="parsed-article-footer" data-node-id="28:134">
                <span className="parsed-footer-meta" data-node-id="28:136">
                  {describeSource(log)} · {log.word_count} {log.word_count === 1 ? 'word' : 'words'}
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

                  <ActionMenu
                    label="More actions for this entry"
                    actions={[
                      {
                        label: 'Delete entry',
                        danger: true,
                        onSelect: () => void handleDeleteEntry(),
                      },
                    ]}
                  />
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

                  <Segmented
                    label="Day type"
                    value={log.day_type}
                    options={[
                      { value: 'normal', label: 'Normal' },
                      { value: 'rest', label: 'Rest' },
                      { value: 'sick', label: 'Sick' },
                    ]}
                    onChange={(next) => void handleDayTypeChange(next)}
                  />
                </div>

                <p className="daily-score-card__pts" data-node-id="45:107">
                  <AnimatedNumber value={log.total_score} /> pts
                </p>

                {log.day_type !== 'normal' ? (
                  <p className="daily-score-card__baseline" data-node-id="45:108">
                    Not compared with other days
                  </p>
                ) : (
                  <>
                    <p className="daily-score-card__change">
                      {log.comparison
                        ? dayLong(log.comparison, log.date)
                        : 'No earlier day to compare with yet'}
                    </p>
                    <p className="daily-score-card__baseline" data-node-id="45:108">
                      {log.baseline_score > 0
                        ? `Your usual: ${log.baseline_score.toFixed(1)} pts`
                        : `Your usual level appears after 7 scored days (${log.pace.calibration_days} so far)`}
                    </p>
                  </>
                )}
              </section>

              {/* Extracted Checklist & Sync Card (Figma node 28:166) */}
              <section className="checklist-sync-card" data-node-id="28:166">
                <div className="checklist-top-group" data-node-id="53:92">
                  <div className="checklist-header" data-node-id="28:167">
                    <h2 className="checklist-header__title" data-node-id="28:168">
                      Accomplished
                    </h2>
                    <button
                      type="button"
                      className="checklist-add-btn"
                      onClick={() => openItemDialog(null)}
                      data-node-id="28:169"
                    >
                      + Add item
                    </button>
                  </div>

                  <div className="checklist-items-list" data-node-id="53:93">
                    {log.items.length === 0 && (
                      <p className="today-list__empty">Nothing on the list yet.</p>
                    )}
                    {log.items.map((item) => (
                      <div
                        key={item.id ?? item.title}
                        className={`checklist-task-card ${item.is_completed ? '' : 'is-unchecked'}`}
                        data-node-id="28:171"
                      >
                        <label className="checklist-task-card__row" data-node-id="28:172">
                          <input
                            type="checkbox"
                            className="folio-check"
                            checked={item.is_completed}
                            onChange={() => void handleToggleItem(item)}
                          />
                          <span className="checklist-task-card__title">
                            <span className="done-text">{item.title}</span>
                          </span>
                          <span className="checklist-task-card__pts">
                            {item.points.toFixed(1)} pts
                          </span>
                        </label>
                        <div className="checklist-task-card__meta" data-node-id="28:177">
                          <PillarChip
                            name={item.pillar_name}
                            weight={item.pillar_weight}
                            theme={item.pillar_theme}
                            size="sm"
                          />
                          <span className="checklist-duration-mono">
                            effort {item.effort}
                            {item.duration_mins ? ` · ${item.duration_mins}m` : ''}
                          </span>
                          <ActionMenu
                            label={`Actions for ${item.title}`}
                            actions={[
                              { label: 'Edit item', onSelect: () => openItemDialog(item) },
                              {
                                label: 'Remove',
                                danger: true,
                                onSelect: () => void handleDeleteItem(item),
                              },
                            ]}
                          />
                        </div>
                      </div>
                    ))}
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
                    className={`stamp-sync-btn ${
                      log.google_event_id && user.google_calendar_connected ? 'is-synced' : ''
                    }`}
                    disabled={syncing}
                    onClick={() => void handleCalendar()}
                    data-node-id="28:225"
                  >
                    {/* A new key restarts the stamp animation after each sync. */}
                    <span
                      key={log.synced_at ?? 'never'}
                      className={`asset-box asset-box--17 ${log.google_event_id ? 'stamp-icon' : ''}`}
                      aria-hidden="true"
                    >
                      <img src={iconStampCheck} alt="" />
                    </span>
                    <span>{calendarLabel}</span>
                  </button>
                </div>
              </section>
            </aside>
          </main>
        )
      )}

      {/* One desk for both screens, so that the objects stay when an entry appears. */}
      {!loadingInitial && !loadError && mode !== 'parsed' && (
        <Suspense fallback={null}>
          <DeskObjects aboveRef={contentRef} contentKey={mode} held={playing || writingBig} />
        </Suspense>
      )}

      <ItemDialog
        open={itemDialogOpen}
        item={editedItem}
        pillars={pillars}
        projects={projects}
        onClose={() => setItemDialogOpen(false)}
        onSave={handleSaveItem}
      />
      {weekDialog}
      {yearDialog}
    </div>
  )
}
