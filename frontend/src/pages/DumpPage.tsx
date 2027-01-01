import { lazy, Suspense, useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

import iconCalendarPreview from '../assets/figma/icon-calendar-preview.svg'
import iconPen from '../assets/figma/icon-pen.svg'
import iconRegenerate from '../assets/figma/icon-regenerate.svg'
import iconStampCheck from '../assets/figma/icon-stamp-check.svg'
import { ActionMenu } from '../components/ActionMenu'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { DumpComposer } from '../components/DumpComposer'
import { DayTitle } from '../components/DayTitle'
import { FileGrid, FilePrints } from '../components/DayFiles'
import { DumpFilled } from '../components/DumpFilled'
import { LiveArticle, LiveSheet } from '../components/LiveArticle'
import { RegenerateDialog } from '../components/RegenerateDialog'
import { usePhotoViewer } from '../components/usePhotoViewer'
import { ItemDialog, type ItemDraft } from '../components/ItemDialog'
import { LoadError, PageSkeleton } from '../components/PageState'
import { RichText } from '../components/RichText'
import { AutoTextarea } from '../components/AutoTextarea'
import { Segmented } from '../components/Segmented'
import { useWeekDialog } from '../components/WeekDialog'
import { useYearDialog } from '../components/YearDialog'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import { currentHour, EVENING, formatDate, isDaytime, shiftIso, writingDay } from '../lib/dates'
import { changesSoFar, recallDay, rememberDay } from '../lib/dayMemory'
import { loadDraft, saveDraft } from '../lib/draftStore'
import { showDump, type DumpShow, type DumpStory } from '../lib/dumpIsland'
import { confirmDeleteEntry, describeSource, useRestored } from '../lib/entries'
import { askConfirm, setLeaveGuard, toast, toastError } from '../lib/feedback'
import {
  addChecklistItem,
  addDayFile,
  ApiError,
  appendToDailyLog,
  deleteChecklistItem,
  deleteDayFile,
  deleteDayNote,
  fetchDumpDay,
  keepDayNote,
  parseBrainDump,
  regenerateDailyLog,
  restoreDailyLog,
  syncLogToCalendar,
  undoDelete,
  updateChecklistItem,
  updateDailyLog,
  updateDayNote,
  type ArticleBlock,
  type ChecklistItem,
  type DailyLog,
  type DayFile,
  type DayNote,
  type DayType,
  type Draft,
  type DumpDay,
  type LookBack,
  type Pillar,
  type ProjectChoice,
} from '../lib/folioApi'
import { goToGoogle } from '../lib/google'
import { many, minutes, num, pts, t } from '../lib/i18n'
import { linkTo } from '../lib/links'
import { isOffline, keepForLater, OUTBOX_SENT, sendWaiting, waitingText } from '../lib/outbox'
import { resolvePhotoSrc, shrinkPhoto } from '../lib/photos'
import { dayLong } from '../lib/score'
import { Stopped, stoppable, useStopKey, type Stoppable } from '../lib/stoppable'
import { useRetry } from '../lib/useRetry'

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

/** The server says no to more; this keeps the button from asking. */
const MAX_DAY_FILES = 8

function getGreeting(): string {
  const hour = currentHour()
  if (hour >= 5 && hour < 12) return t('Good morning')
  if (hour >= 12 && hour < EVENING) return t('Good afternoon')
  return t('Good evening')
}

function formatSubtitleDate(isoDate: string): string {
  return formatDate(isoDate, { weekday: 'long', month: 'short', day: 'numeric' })
}

function formatArticleEyebrowDate(isoDate: string): string {
  return formatDate(isoDate, { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()
}

/** What the pill says; it replaces a toast. */
function describeNew(items: ChecklistItem[], isAddition: boolean): string {
  const points = pts(items.reduce((sum, item) => sum + item.points, 0))
  if (isAddition) {
    if (!items.length) return t('Added to your entry')
    return many(items.length, 'Added {n} item, +{points}', 'Added {n} items, +{points}', { points })
  }
  if (!items.length) return t('Your article is ready')
  return many(items.length, '{n} thing done, {points}', '{n} things done, {points}', { points })
}

/** What the field for the notes of an entry holds. */
function notesOf(log: DailyLog): string {
  return log.raw_brain_dump || log.article_markdown
}

/** Whether it is day now; asked again as the time goes by. */
function useDaytime(): boolean {
  const [daytime, setDaytime] = useState(() => isDaytime())
  useEffect(() => {
    const look = () => setDaytime(isDaytime())
    const timer = window.setInterval(look, 30_000)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])
  return daytime
}

/**
 * Without a date in the address this is today, and after midnight still the day that has just ended. A page left open over midnight goes on to the new day
 * once someone comes back to it, but never while something is being written: that belongs to its day.
 */
export default function DumpPage(props: DumpPageProps) {
  const { targetDate, onNavigate } = props
  const [today, setToday] = useState(writingDay)
  const busyRef = useRef(false)

  const goOn = useCallback(() => {
    if (!busyRef.current && document.visibilityState === 'visible') setToday(writingDay())
  }, [])

  useEffect(() => {
    window.addEventListener('focus', goOn)
    document.addEventListener('visibilitychange', goOn)
    return () => {
      window.removeEventListener('focus', goOn)
      document.removeEventListener('visibilitychange', goOn)
    }
  }, [goOn])

  const navigate = (path: string) => {
    if (path === '/app') goOn()
    onNavigate(path)
  }

  const activeDate = targetDate || today
  return <DumpDayPage key={activeDate} {...props} onNavigate={navigate} activeDate={activeDate} busyRef={busyRef} />
}

function DumpDayPage({
  user,
  targetDate,
  activeDate,
  busyRef,
  onUserUpdated,
  onNavigate,
}: DumpPageProps & { activeDate: string; busyRef: RefObject<boolean> }) {
  // A day that was here before is shown at once; the server is asked only for what changed elsewhere.
  const [opened] = useState(() => ({ date: activeDate, day: recallDay(user.id, activeDate) }))
  const [pillars, setPillars] = useState<Pillar[]>(opened.day?.pillars ?? [])
  const [log, setLog] = useState<DailyLog | null>(opened.day?.log ?? null)
  const pageRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const showRef = useRef<DumpShow<unknown> | null>(null)
  const [mode, setMode] = useState<'write' | 'filled' | 'parsed'>(opened.day?.log ? 'filled' : 'write')
  const [draftText, setDraftText] = useState(() => {
    if (!opened.day) return ''
    return opened.day.log ? notesOf(opened.day.log) : loadDraft(user.id, activeDate)
  })
  const [additionText, setAdditionText] = useState(() =>
    opened.day?.log ? loadDraft(user.id, activeDate) : '',
  )
  const [loadingInitial, setLoadingInitial] = useState(!opened.day)
  const [parsing, setParsing] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [writingBig, setWritingBig] = useState(false)
  const editSyncRef = useRef<number | undefined>(undefined)
  const [countedScore, setCountedScore] = useState<number | null>(null)
  const [regenerating, setRegenerating] = useState(false)
  const [regenerateOpen, setRegenerateOpen] = useState(false)
  /** The article while the AI is writing it; `leaving` once the answer is here. */
  const [live, setLive] = useState<{ draft: Draft; leaving: boolean } | null>(null)
  const showDraft = (draft: Draft) => setLive({ draft, leaving: false })
  const articleRef = useRef<HTMLDivElement | null>(null)
  const [articleHeight, setArticleHeight] = useState(0)
  /** What "Try again" repeats. An article of the user's own is only replaced after they have said so. */
  const wishRef = useRef({ wish: '', agreed: false })
  const [syncing, setSyncing] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)

  const [articleTab, setArticleTab] = useState<'article' | 'raw'>('article')
  const [projects, setProjects] = useState<ProjectChoice[]>(opened.day?.projects ?? [])
  const [lookBack, setLookBack] = useState<LookBack | null>(opened.day?.look_back ?? null)
  const { openWeek, weekDialog } = useWeekDialog(onNavigate)
  const { openYear, yearDialog } = useYearDialog(onNavigate)
  /** Quick lines of this day that no entry has taken in yet. */
  const [notes, setNotes] = useState<DayNote[]>(opened.day?.notes ?? [])
  /** Photos and files of this day that no entry has taken in yet, and how many are being sent. */
  const [files, setFiles] = useState<DayFile[]>(opened.day?.files ?? [])
  const [sendingFiles, setSendingFiles] = useState(0)
  const [keeping, setKeeping] = useState(false)
  const isToday = activeDate === writingDay()
  /** By day everything written about today is only kept; the evening makes an entry of it. */
  const onlyKeeps = useDaytime() && isToday
  /** It is not known then whether the day already has an entry. */
  const [loadedOffline, setLoadedOffline] = useState(false)
  /** Notes of this day that wait for a connection. */
  const [waiting, setWaiting] = useState(() => waitingText(user.id, activeDate))
  const [itemDialogOpen, setItemDialogOpen] = useState(false)
  const [editedItem, setEditedItem] = useState<ChecklistItem | null>(null)

  /** The request to the AI that is on its way. */
  const askingRef = useRef<Stoppable<unknown> | null>(null)
  const stopAsking = useCallback(() => askingRef.current?.stop(), [])
  useStopKey(parsing || regenerating, stopAsking)
  const { failed, withoutAi } = useRetry({
    parse: () => void handleParseSubmit(),
    append: () => void handleAppendSubmit(),
    regenerate: () => {
      if (log?.authoring_mode === 'manual' && !wishRef.current.agreed) setRegenerateOpen(true)
      else void handleRegenerate(wishRef.current.wish)
    },
  })
  // A deleted entry is back, or the project of one of its items.
  useRestored(() => setReloadCount((n) => n + 1))

  useEffect(() => {
    const controller = new AbortController()
    const known = reloadCount === 0 && opened.date === activeDate ? opened.day : undefined
    const askedAfter = changesSoFar()
    const show = (day: DumpDay) => {
      setPillars(day.pillars)
      setNotes(day.notes)
      setFiles(day.files)
      setProjects(day.projects)
      setLookBack(day.look_back)
      setLog(day.log)
    }
    const open = (day: DumpDay) => {
      show(day)
      const unsent = loadDraft(user.id, activeDate)
      setDraftText(day.log ? notesOf(day.log) : unsent)
      // With an entry the unsent notes go on in the field for additions.
      if (day.log) setAdditionText((text) => text || unsent)
      setMode(day.log ? 'filled' : 'write')
    }
    setLoadError(null)
    setLoadedOffline(false)
    setLoadingInitial(!known)
    fetchDumpDay(activeDate, controller.signal)
      .then((day) => {
        if (controller.signal.aborted) return
        if (!known) return open(day)
        // Something was sent from this page meanwhile, and its answer is newer than this one.
        if (changesSoFar() !== askedAfter) return
        if (Boolean(day.log) !== Boolean(known.log)) {
          // The entry appeared or was deleted on another device.
          return open(day)
        }
        show(day)
        if (day.log && known.log) {
          const [before, now] = [notesOf(known.log), notesOf(day.log)]
          setDraftText((text) => (text === before ? now : text))
        }
      })
      .catch((err) => {
        // The day is on the page already; whatever is done next will tell what is wrong.
        if (controller.signal.aborted || known) return
        if (isOffline(err)) {
          // Writing works without a connection; the notes leave later (lib/outbox.ts).
          setDraftText(loadDraft(user.id, activeDate))
          setMode('write')
          setLoadedOffline(true)
          return
        }
        setLoadError(err instanceof Error ? err.message : t('Please try again.'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingInitial(false)
      })
    return () => controller.abort()
  }, [activeDate, user.id, reloadCount, opened])

  // Kept up to date with every change made here, for the next time this page opens.
  const isLoaded = !loadingInitial && !loadError && !loadedOffline
  useEffect(() => {
    if (isLoaded) rememberDay(user.id, activeDate, { log, pillars, notes, files, projects, look_back: lookBack })
  }, [isLoaded, user.id, activeDate, log, pillars, notes, files, projects, lookBack])

  // Unsent additions survive a reload too.
  useEffect(() => {
    if (isLoaded && log && mode === 'filled') saveDraft(user.id, activeDate, additionText)
  }, [isLoaded, log, mode, user.id, activeDate, additionText])

  const typed = mode === 'filled' ? additionText : draftText

  // Changed notes of an entry are only on this page until they are saved.
  const hasUnsavedNotes = log !== null && mode !== 'write' && draftText !== notesOf(log)
  useEffect(() => {
    if (!hasUnsavedNotes) return
    setLeaveGuard(() =>
      askConfirm({
        title: t('Leave without saving?'),
        body: t('Your changes to the notes are not saved yet.'),
        confirmLabel: t('Leave'),
        cancelLabel: t('Keep writing'),
        danger: true,
      }),
    )
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => {
      setLeaveGuard(null)
      window.removeEventListener('beforeunload', warn)
    }
  }, [hasUnsavedNotes])

  const isBusy =
    Boolean(typed.trim()) || hasUnsavedNotes || playing || keeping || sendingFiles > 0 || regenerating || syncing || itemDialogOpen
  useEffect(() => {
    busyRef.current = isBusy
    return () => {
      busyRef.current = false
    }
  }, [busyRef, isBusy])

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
      if (isOffline(err) && keepForLater(user.id, activeDate, text, 'note')) {
        setWaiting(waitingText(user.id, activeDate))
        if (mode === 'filled') setAdditionText('')
        else changeDraft('')
        return
      }
      toastError(err, t('Unable to keep this note.'))
    } finally {
      setKeeping(false)
    }
  }

  const handleEditNote = async (note: DayNote, text: string) => {
    const put = (next: string) =>
      setNotes((prev) => prev.map((other) => (other.id === note.id ? { ...other, text: next } : other)))
    put(text)
    try {
      await updateDayNote(note.id, text)
    } catch (err) {
      // An entry has taken it in meanwhile, already with the new words.
      if (err instanceof ApiError && err.status === 404) return
      put(note.text)
      toastError(err, t('Unable to change this note.'), {
        label: t('Try again'),
        onClick: () => void handleEditNote(note, text),
      })
    }
  }

  const handleRemoveNote = async (note: DayNote) => {
    try {
      await deleteDayNote(note.id)
    } catch (err) {
      toastError(err, t('Unable to remove this note.'))
      return
    }
    setNotes((prev) => prev.filter((other) => other.id !== note.id))
    const putBack = async () => {
      try {
        const again = await keepDayNote(note.date, note.text)
        setNotes((prev) => [...prev, again])
      } catch (err) {
        toastError(err, t('Unable to put this note back.'))
      }
    }
    toast(t('Note removed.'), 'info', { label: t('Undo'), onClick: () => void putBack() })
  }

  const handleAddFiles = async (picked: File[]) => {
    const room = MAX_DAY_FILES - (log?.files.length ?? 0) - files.length - sendingFiles
    if (picked.length > room) toast(many(MAX_DAY_FILES, 'A day holds one file.', 'A day holds up to {n} photos and files.'), 'info')
    const taken = picked.slice(0, Math.max(room, 0))
    setSendingFiles((n) => n + taken.length)
    // One after another: they stay in their order, and the server is small.
    for (const file of taken) {
      try {
        // A picture the browser cannot read, such as HEIC, is still a file.
        const photo = file.type.startsWith('image/') ? await shrinkPhoto(file) : null
        const added = await addDayFile(activeDate, photo ?? file, photo !== null)
        setFiles((prev) => [...prev, added])
      } catch (err) {
        toastError(err, t('Unable to add this file.'))
      } finally {
        setSendingFiles((n) => n - 1)
      }
    }
  }

  /** From the prompt bar, or from the entry that has taken it in. */
  const handleRemoveFile = async (file: DayFile) => {
    const from = log?.files.some((other) => other.id === file.id) ? log.id : null
    const change = (next: (list: DayFile[]) => DayFile[]) =>
      from === null ? setFiles(next) : setLog((now) => (now?.id === from ? { ...now, files: next(now.files) } : now))
    let token: string
    try {
      token = (await deleteDayFile(file.id)).undo
    } catch (err) {
      toastError(err, t('Unable to remove this file.'))
      return
    }
    change((list) => list.filter((other) => other.id !== file.id))
    const putBack = async () => {
      try {
        await undoDelete(token)
        change((list) => [...list, file])
      } catch (err) {
        toastError(err, t('Unable to bring it back.'))
      }
    }
    toast(t('File removed.'), 'info', { label: t('Undo'), onClick: () => void putBack() })
  }

  /** What goes to the AI: the kept notes in their order, then what is in the field. */
  const withNotes = (text: string) => [...notes.map((note) => note.text), text].filter(Boolean).join('\n')
  const noteIds = notes.map((note) => note.id)
  const fileIds = files.map((file) => file.id)
  const dropSentFiles = () => setFiles((prev) => prev.filter((file) => !fileIds.includes(file.id)))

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
    asked: Stoppable<T>,
    story: Pick<DumpStory<T>, 'words' | 'summary' | 'onAnswer' | 'isQuestion'>,
  ): Promise<{ answer: T; told: boolean }> => {
    // The cards of the previous notes may still be settling.
    showRef.current?.skip()
    setPlaying(true)
    askingRef.current = asked
    const show: DumpShow<T> = showDump<T>(pageRef.current!, {
      ...story,
      answer: asked.answer,
      onStop: asked.stop,
      isQuestion: (err) => err instanceof Stopped || Boolean(story.isQuestion?.(err)),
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

  /** The AI did not answer, so Folio's rules wrote the entry. Another try rebuilds it from the notes. */
  const showNotice = (notice: string) => {
    if (notice) withoutAi(notice, 'regenerate', () => onNavigate('/app/settings?section=articles'))
  }

  const syncEntry = async (logId: number) => {
    setSyncing(true)
    try {
      const res = await syncLogToCalendar(logId)
      setLog(res.log)
      onUserUpdated(res.user)
      toast(t('Stamped into Google Calendar.'))
    } catch (err) {
      toastError(err, t('Unable to sync to Google Calendar.'))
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
            toastError(err, t('Unable to update Google Calendar.'))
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
      const input = {
        raw_brain_dump: words,
        date: activeDate,
        day_type: log?.day_type ?? 'normal',
        overwrite,
        note_ids: noteIds,
        file_ids: fileIds,
      }
      const asked = stoppable((stop) =>
        parseBrainDump(input, stop, showDraft)
          .then((parsed) => {
            // The entry exists from now on, even if the user has left the page.
            saveDraft(user.id, activeDate, '')
            return parsed
          })
          .finally(() => setLive((now) => now && { ...now, leaving: true })),
      )
      const { answer: res } = await playAnswer(asked, {
        words,
        summary: (parsed) => describeNew(parsed.log.items, false),
        onAnswer: (parsed) => {
          setLog(parsed.log)
          setDraftText(parsed.log.raw_brain_dump)
          setNotes([])
          dropSentFiles()
          setLive(null)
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
      if (err instanceof Stopped) return
      if (err instanceof ApiError && err.code === 'manual_article_exists') {
        const confirmed = await askConfirm({
          title: t('Replace your own article?'),
          body: err.message,
          confirmLabel: t('Replace it'),
          danger: true,
        })
        if (confirmed) await handleParseSubmit(true)
        return
      }
      // Kept notes are on the server already, so only the rest has to wait.
      if (own && keepOffline(err, own)) return changeDraft('')
      failed(err, t('Unable to structure your notes.'), 'parse')
    } finally {
      setLive(null)
    }
  }

  const handleAppendSubmit = async () => {
    const own = additionText.trim()
    if (!log || (!own && notes.length === 0) || parsing || keeping) return
    const words = withNotes(own)
    const known = new Set(log.items.map((item) => item.id))
    const newItems = (updated: DailyLog) => updated.items.filter((item) => !known.has(item.id))
    try {
      const asked = stoppable((stop) =>
        appendToDailyLog(log.id, words, noteIds, fileIds, stop).then((updated) => {
          // They are in the entry from now on, even if the user has left the page.
          saveDraft(user.id, activeDate, '')
          return updated
        }),
      )
      const { answer: updated, told } = await playAnswer(asked, {
        words,
        summary: (answer) => describeNew(newItems(answer), true),
        onAnswer: (answer) => {
          setLog(answer)
          setDraftText(answer.raw_brain_dump)
          setAdditionText('')
          setNotes([])
          dropSentFiles()
          const points = newItems(answer).map((item) => item.points)
          return { from: answer.total_score - points.reduce((sum, value) => sum + value, 0), points }
        },
        isQuestion: isOffline,
      })
      if (updated.notice) showNotice(updated.notice)
      else if (!told) toast(`${describeNew(newItems(updated), true)}.`)
      syncAutomatically(updated.id)
    } catch (err) {
      if (err instanceof Stopped) return
      if (own && keepOffline(err, own)) return setAdditionText('')
      failed(err, t('Unable to add to this entry.'), 'append')
    }
  }

  /** Files join the entry as they are: nothing is rewritten and the score stays. */
  const handleSendFiles = async () => {
    if (!log || files.length === 0 || keeping || parsing) return
    setKeeping(true)
    try {
      setLog(await appendToDailyLog(log.id, '', [], fileIds))
      dropSentFiles()
      toast(t('Added to your entry.'))
    } catch (err) {
      toastError(err, t('Unable to add to this entry.'))
    } finally {
      setKeeping(false)
    }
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
      toastError(err, t('Unable to update the day type.'))
    }
  }

  const handleRename = async (title: string) => {
    if (!log) return
    const { id, day_title: before } = log
    const put = (day_title: string) => setLog((now) => (now?.id === id ? { ...now, day_title } : now))
    put(title)
    try {
      setLog(await updateDailyLog(id, { day_title: title }))
      syncEditsSoon(id)
    } catch (err) {
      put(before)
      toastError(err, t('Unable to change the title.'), {
        label: t('Try again'),
        onClick: () => void handleRename(title),
      })
    }
  }

  const handleRegenerate = async (wish: string) => {
    if (!log || regenerating || parsing) return
    setRegenerating(true)
    setArticleTab('article')
    setArticleHeight(articleRef.current?.offsetHeight ?? 0)
    try {
      const asked = stoppable((stop) =>
        regenerateDailyLog(log.id, draftText.trim() || log.raw_brain_dump, wish, stop, showDraft),
      )
      askingRef.current = asked
      const updated = await asked.answer
      setLog(updated)
      setDraftText(updated.raw_brain_dump)
      wishRef.current = { wish: '', agreed: false }
      showNotice(updated.notice)
      toast(t('Rebuilt from your notes. The items you changed stayed.'), 'done', {
        label: t('Undo'),
        onClick: () => void handleRestore(log.id),
      })
      syncEditsSoon(log.id)
    } catch (err) {
      if (!(err instanceof Stopped)) failed(err, t('Unable to regenerate this entry.'), 'regenerate')
    } finally {
      setRegenerating(false)
      setLive(null)
    }
  }

  const handleRestore = async (logId: number) => {
    try {
      const restored = await restoreDailyLog(logId)
      setLog(restored)
      setDraftText(restored.raw_brain_dump || restored.article_markdown)
      syncEditsSoon(logId)
    } catch (err) {
      toastError(err, t('Unable to put the entry back.'))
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
      toastError(err, t('Unable to update this item.'))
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
      toastError(err, t('Unable to save this item.'))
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
      toastError(err, t('Unable to remove this item.'))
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
        toastError(err, t('Unable to restore this item.'))
      }
    }
    toast(t('Item removed.'), 'info', { label: t('Undo'), onClick: () => void restore() })
  }

  const openItemDialog = (item: ChecklistItem | null) => {
    setEditedItem(item)
    setItemDialogOpen(true)
  }

  const handleDeleteEntry = async () => {
    if (!log || !(await confirmDeleteEntry(log, isToday ? 'today' : 'another day'))) return
    saveDraft(user.id, activeDate, '')
    setLog(null)
    setDraftText('')
    setAdditionText('')
    setMode('write')
  }

  const calendarLabel = syncing
    ? t('Syncing…')
    : !user.google_calendar_connected
      ? user.google_available
        ? t('Connect Calendar')
        : t('Set up Calendar')
      : log?.google_event_id
        ? t('Update Calendar')
        : t('Sync to Calendar')

  const handleCalendar = async () => {
    if (!log || syncing) return
    if (user.google_calendar_connected) return syncEntry(log.id)
    if (!user.google_available) return onNavigate('/app/settings?section=connections')
    try {
      await goToGoogle('/app')
    } catch (err) {
      toastError(err, t('Unable to open Google sign-in.'))
    }
  }

  const handleSaveRawDraft = async () => {
    if (!log) return
    try {
      const saved = await updateDailyLog(log.id, { raw_brain_dump: draftText })
      setLog(saved)
      toast(t('Notes saved. The article stays as it was.'))
    } catch (err) {
      toastError(err, t('Unable to save your notes.'))
    }
  }

  const photos = (log?.blocks ?? []).filter((block) => block.type === 'photo')
  const { print, viewer } = usePhotoViewer(
    photos.map((block) => resolvePhotoSrc(block.image_url)),
    log?.day_title || t('Evening Entry'),
  )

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
          <a {...print(photos.indexOf(block))}>
            <img
              src={resolvePhotoSrc(block.image_url)}
              alt={
                block.caption ||
                t('{title}, photo {n}', { title: log!.day_title || t('Evening Entry'), n: photos.indexOf(block) + 1 })
              }
            />
          </a>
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

  const waitingNote = waiting && t('Your notes are kept here and will be sent once you are online')
  // One line only: what is waiting comes before what is over.
  const yesterday = shiftIso(activeDate, -1)
  const lookBackTo = isToday && loadDraft(user.id, yesterday).trim()
    ? {
        label: t('Unsent notes from {date}', { date: formatSubtitleDate(yesterday) }),
        open: () => onNavigate(`/app?date=${yesterday}`),
      }
    : !lookBack
    ? null
    : lookBack.notes_date
      ? {
          label: t('Notes from {date} are waiting', { date: formatSubtitleDate(lookBack.notes_date) }),
          open: () => onNavigate(`/app?date=${lookBack.notes_date}`),
        }
      : lookBack.year
        ? { label: t('Look back at {year}', { year: lookBack.year }), open: () => openYear(lookBack.year!) }
        : lookBack.week_start
          ? { label: t('Look back at your week'), open: () => openWeek(lookBack.week_start!) }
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
    if (path === '/app' && !targetDate && log) {
      setMode('filled')
      // Nothing is left behind here, so there is nothing to ask about.
      if (hasUnsavedNotes) return
    }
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
                  ? t('Turning your notes into an article…')
                  : waitingNote || (onlyKeeps
                      ? t('Write as you go, and it becomes an article in the evening')
                      : isToday
                      ? t('Dump what you actually did today')
                      : t('Dump what you actually did that day'))}
              </p>
              {lookBackLine}
            </div>

            <DumpComposer
              id="evening-brain-dump"
              label={t('Evening brain-dump')}
              placeholder={t('Shipped the DRF serializer tests for DailyLog, solved 35 NMT math problems, and ran 5km before the rain started...')}
              rows={3}
              value={draftText}
              onChange={changeDraft}
              onSubmit={() => void handleParseSubmit()}
              submitLabel={t('Turn into an article')}
              busy={parsing}
              onStop={stopAsking}
              files={files}
              sendingFiles={sendingFiles}
              hasRoomForFiles={files.length + sendingFiles < MAX_DAY_FILES}
              onAddFiles={(picked) => void handleAddFiles(picked)}
              onRemoveFile={handleRemoveFile}
              pillars={pillars}
              items={[]}
              onNavigate={onNavigate}
              onBigChange={setWritingBig}
              notes={notes}
              keeping={keeping}
              onlyKeeps={onlyKeeps}
              onKeep={() => void handleKeep()}
              onRemoveNote={(note) => void handleRemoveNote(note)}
              onEditNote={(note, text) => void handleEditNote(note, text)}
            >
              <button
                type="button"
                className="dump-manual-btn"
                aria-label={t('Write article manually')}
                title={t('Write article manually')}
                data-node-id="57:93"
                onClick={() => onNavigate(`/app/editor?date=${activeDate}`)}
              >
                <span className="asset-box asset-box--13" aria-hidden="true">
                  <img className="icon" src={iconPen} alt="" />
                </span>
                <span className="write-label">{t('Write article manually')}</span>
              </button>

            </DumpComposer>
            {live && <LiveSheet {...live} />}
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
            headline={user.first_name ? t('Anything else, {name}?', { name: user.first_name }) : t('Anything else?')}
            dateLabel={formatSubtitleDate(activeDate)}
            subtitle={
              parsing
                ? t('Adding it to your entry…')
                : regenerating
                ? t('Writing the article again…')
                : waitingNote ||
                  (onlyKeeps
                    ? t('What you add is kept as notes until the evening')
                    : isToday
                    ? t('Today is saved, and you can keep adding to it')
                    : t('This day is saved, and you can keep adding to it'))
            }
            needsKey={
              user.ai_ready === false &&
              user.llm_provider !== 'local' &&
              log.synthesis_source === 'builtin' &&
              log.authoring_mode !== 'manual' &&
              !log.is_sample
            }
            lookBack={lookBackLine}
            articleLabel={isToday ? t('Today’s article') : t('Article')}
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
              label={t('Add to this entry')}
              placeholder={isToday ? t('Add anything you missed today...') : t('Add anything you missed...')}
              rows={2}
              value={additionText}
              onChange={setAdditionText}
              onSubmit={() => void handleAppendSubmit()}
              submitLabel={t('Add to this entry')}
              busy={parsing}
              onStop={stopAsking}
              files={files}
              sendingFiles={sendingFiles}
              hasRoomForFiles={log.files.length + files.length + sendingFiles < MAX_DAY_FILES}
              onAddFiles={(picked) => void handleAddFiles(picked)}
              onRemoveFile={handleRemoveFile}
              onSendFiles={() => void handleSendFiles()}
              pillars={pillars}
              items={log.items}
              onNavigate={onNavigate}
              onBigChange={setWritingBig}
              notes={notes}
              keeping={keeping}
              onlyKeeps={onlyKeeps}
              onKeep={() => void handleKeep()}
              onRemoveNote={(note) => void handleRemoveNote(note)}
              onEditNote={(note, text) => void handleEditNote(note, text)}
            >
              <button
                type="button"
                className="dump-manual-btn"
                aria-label={t('Edit this dump')}
                onClick={() => {
                  setArticleTab('raw')
                  setMode('parsed')
                }}
              >
                <span className="asset-box asset-box--13" aria-hidden="true">
                  <img className="icon" src={iconPen} alt="" />
                </span>
                <span className="edit-label">{isToday ? t('Edit today’s dump') : t('Edit this dump')}</span>
              </button>
              <button
                type="button"
                className="dump-manual-btn is-danger"
                aria-label={isToday ? t('Delete today’s dump') : t('Delete this dump')}
                title={t('Delete it and write the day again')}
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
                <span className="edit-label">{t('Delete')}</span>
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
                  {t('← Back to overview')}
                </button>
                <div className="parsed-article-topbar" data-node-id="28:111">
                  <span className="parsed-article-date" data-node-id="28:112">
                    {formatArticleEyebrowDate(log.date)}
                  </span>

                  <Segmented
                    label={t('Entry view')}
                    value={articleTab}
                    options={[
                      { value: 'article', label: t('Article') },
                      { value: 'raw', label: t('Raw notes') },
                    ]}
                    onChange={setArticleTab}
                  />
                </div>

                <div className="parsed-title-row" data-node-id="28:118">
                  <DayTitle
                    className="parsed-day-title"
                    title={live?.draft.title || log.day_title || t('Evening Entry')}
                    onRename={(title) => void handleRename(title)}
                  />
                  <a className="parsed-read-full-link" {...linkTo(`/app/articles/${log.id}`, onNavigate)}>
                    {t('Full reader ↗')}
                  </a>
                </div>

                <div className="parsed-divider" data-node-id="28:126" />

                {live ? (
                  <LiveArticle draft={live.draft} height={articleHeight} />
                ) : articleTab === 'article' ? (
                  <div
                    key="article"
                    ref={articleRef}
                    className={`parsed-article-body panel-swap ${regenerating ? 'is-busy' : ''}`}
                    data-node-id="28:127"
                  >
                    {log.blocks.map((block, idx) => renderArticleBlock(block, idx))}
                    {viewer}
                    <FileGrid files={log.files} title={log.day_title || t('Evening Entry')} />
                  </div>
                ) : (
                  <div key="raw" className="parsed-raw-editor panel-swap">
                    <label className="visually-hidden" htmlFor="raw-draft-edit">
                      {t('Raw brain-dump source')}
                    </label>
                    <AutoTextarea
                      id="raw-draft-edit"
                      className="parsed-raw-textarea"
                      rows={5}
                      value={draftText}
                      onValue={setDraftText}
                    />
                    <FilePrints files={log.files} onRemove={handleRemoveFile} />
                    <div className="parsed-raw-actions">
                      <button
                        type="button"
                        className="parsed-action-pill"
                        disabled={draftText === log.raw_brain_dump || !draftText.trim()}
                        onClick={() => void handleSaveRawDraft()}
                      >
                        {t('Save notes')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <footer className="parsed-article-footer" data-node-id="28:134">
                <span className="parsed-footer-meta" data-node-id="28:136">
                  {describeSource(log)} · {many(log.word_count, '{n} word', '{n} words')}
                </span>

                <div className="parsed-footer-actions" data-node-id="28:137">
                  <button
                    type="button"
                    className="parsed-action-pill"
                    title={regenerating ? t('Stop (Esc)') : undefined}
                    aria-haspopup={regenerating ? undefined : 'dialog'}
                    onClick={() => (regenerating ? stopAsking() : setRegenerateOpen(true))}
                    data-node-id="28:138"
                  >
                    <span className="asset-box asset-box--13" aria-hidden="true">
                      {regenerating ? (
                        <svg className="stop-sign" viewBox="0 0 10 10">
                          <rect width="10" height="10" rx="2.4" />
                        </svg>
                      ) : (
                        <img className="icon" src={iconRegenerate} alt="" />
                      )}
                    </span>
                    <span>{regenerating ? t('Stop') : t('Regenerate')}</span>
                  </button>

                  <a
                    className="parsed-action-pill"
                    {...linkTo(`/app/editor/${log.id}`, onNavigate)}
                    data-node-id="28:142"
                  >
                    <span className="asset-box asset-box--13" aria-hidden="true">
                      <img className="icon" src={iconPen} alt="" />
                    </span>
                    <span>{t('Edit article')}</span>
                  </a>

                  <ActionMenu
                    label={t('More actions for this entry')}
                    actions={[
                      {
                        label: t('Delete entry'),
                        icon: 'bin',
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
                      {log.day_type === 'rest' ? t('Rest day · No penalty') : t('Sick day · No penalty')}
                    </span>
                  )}

                  <Segmented
                    label={t('Day type')}
                    value={log.day_type}
                    options={[
                      { value: 'normal', label: t('Normal') },
                      { value: 'rest', label: t('Rest') },
                      { value: 'sick', label: t('Sick') },
                    ]}
                    onChange={(next) => void handleDayTypeChange(next)}
                  />
                </div>

                <p className="daily-score-card__pts" data-node-id="45:107">
                  <AnimatedNumber value={log.total_score} /> {t('pts')}
                </p>

                {log.day_type !== 'normal' ? (
                  <p className="daily-score-card__baseline" data-node-id="45:108">
                    {t('Not compared with other days')}
                  </p>
                ) : (
                  <>
                    <p className="daily-score-card__change">
                      {log.comparison
                        ? dayLong(log.comparison, log.date)
                        : t('No earlier day to compare with yet')}
                    </p>
                    <p className="daily-score-card__baseline" data-node-id="45:108">
                      {log.baseline_score > 0
                        ? t('Your usual: {n} pts', { n: num(log.baseline_score) })
                        : t('Your usual level appears after 7 scored days ({n} so far)', {
                              n: log.pace.calibration_days,
                            })}
                    </p>
                  </>
                )}
              </section>

              {/* Extracted Checklist & Sync Card (Figma node 28:166) */}
              <section className="checklist-sync-card" data-node-id="28:166">
                <div className="checklist-top-group" data-node-id="53:92">
                  <div className="checklist-header" data-node-id="28:167">
                    <h2 className="checklist-header__title" data-node-id="28:168">
                      {t('Accomplished')}
                    </h2>
                    <button
                      type="button"
                      className="checklist-add-btn"
                      onClick={() => openItemDialog(null)}
                      data-node-id="28:169"
                    >
                      {t('+ Add item')}
                    </button>
                  </div>

                  <div className="checklist-items-list" data-node-id="53:93">
                    {log.items.length === 0 && (
                      <p className="today-list__empty">{t('Nothing on the list yet.')}</p>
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
                            {pts(item.points)}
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
                            {t('effort {n}', { n: item.effort })}
                            {item.duration_mins ? ` · ${minutes(item.duration_mins)}` : ''}
                          </span>
                          <ActionMenu
                            label={t('Actions for {name}', { name: item.title })}
                            actions={[
                              { label: t('Edit item'), icon: 'pen', onSelect: () => openItemDialog(item) },
                              {
                                label: t('Remove'),
                                icon: 'bin',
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
                      <img className="icon" src={iconCalendarPreview} alt="" />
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
                      <img className="icon" src={iconStampCheck} alt="" />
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
      <RegenerateDialog
        open={regenerateOpen}
        isOwn={log?.authoring_mode === 'manual'}
        onClose={() => setRegenerateOpen(false)}
        onRun={(wish) => {
          wishRef.current = { wish, agreed: true }
          void handleRegenerate(wish)
        }}
      />
      {weekDialog}
      {yearDialog}
    </div>
  )
}
