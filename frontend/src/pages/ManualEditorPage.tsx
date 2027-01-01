import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'

import iconBackArrow from '../assets/figma/icon-back-arrow.svg'
import { ActionMenu } from '../components/ActionMenu'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { AutoTextarea } from '../components/AutoTextarea'
import { ArticleEditor, type ArticleEditorHandle } from '../components/editor/ArticleEditor'
import { ItemDialog, type ItemDraft } from '../components/ItemDialog'
import { LoadError, PageSkeleton } from '../components/PageState'
import { Switch } from '../components/Switch'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import { loadArticleDraft, saveArticleDraft } from '../lib/articleDraft'
import type { FolioUser } from '../lib/authApi'
import { formatDate, formatShortDate, todayIso } from '../lib/dates'
import { confirmDeleteEntry } from '../lib/entries'
import { askConfirm, setLeaveGuard, toast, toastError } from '../lib/feedback'
import {
  extractItemsPreview,
  fetchLogByDate,
  fetchLogDetail,
  fetchPillars,
  fetchProjects,
  polishManualArticle,
  saveManualLog,
  syncLogToCalendar,
  updateDailyLog,
  type ArticleBlock,
  type ChecklistItem,
  type DailyLog,
  type Pillar,
  type PillarTheme,
  type Project,
} from '../lib/folioApi'
import { entryNumber, many, minutes, pts, t } from '../lib/i18n'
import { linkTo } from '../lib/links'
import { changeTone, compareDay, dayShort, itemPoints } from '../lib/score'
import { isMod, MOD, useShortcut } from '../lib/shortcuts'
import { Stopped, stoppable, useStopKey, type Stoppable } from '../lib/stoppable'
import { useRetry } from '../lib/useRetry'
import '../editor.css'

interface ManualEditorPageProps {
  user: FolioUser
  logId?: number
  targetDate?: string
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

interface EditableItem extends ItemDraft {
  key: string
  /** Only of an item that is already saved. */
  id?: number
  pillar_name: string
  pillar_theme: PillarTheme
  pillar_weight: number
  project_name: string | null
  is_completed: boolean
}

/** Everything that is not saved yet, kept in this browser. */
interface ArticleDraft {
  /** The state of the entry it was written from; empty for a new one. */
  base: string
  dayTitle: string
  leadSubtitle: string
  blocks: ArticleBlock[]
  items: EditableItem[]
}

/** Tells whether an entry was saved elsewhere since. */
function stateOf(entry: DailyLog | null): string {
  return entry ? JSON.stringify([entry.id, entry.day_title, entry.lead_subtitle, entry.blocks.length, entry.article_markdown]) : ''
}

let keyCounter = 0
function newKey(prefix: string): string {
  keyCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${keyCounter}`
}

function toEditableItem(item: ChecklistItem): EditableItem {
  return {
    key: newKey('item'),
    id: item.id,
    pillar_id: item.pillar_id,
    pillar_name: item.pillar_name,
    pillar_theme: item.pillar_theme,
    pillar_weight: item.pillar_weight,
    project_id: item.project_id,
    project_name: item.project_name,
    title: item.title,
    effort: item.effort,
    duration_mins: item.duration_mins,
    is_completed: item.is_completed,
  }
}

export default function ManualEditorPage({
  user,
  logId,
  targetDate,
  onUserUpdated,
  onNavigate,
}: ManualEditorPageProps) {
  const [savedLog, setSavedLog] = useState<DailyLog | null>(null)
  // The day does not change under someone who writes past midnight.
  const [openedOn] = useState(todayIso)
  const entryDate = savedLog?.date ?? targetDate ?? openedOn
  const [previous, setPrevious] = useState<{ score: number | null; date: string | null }>({
    score: null,
    date: null,
  })
  const [pillars, setPillars] = useState<Pillar[]>([])

  const [dayTitle, setDayTitle] = useState('')
  const [leadSubtitle, setLeadSubtitle] = useState('')
  /** The text the editor starts from; what is written since is only in the editor. */
  const [start, setStart] = useState<{ key: number; blocks: ArticleBlock[] }>({ key: 0, blocks: [] })
  const showBlocks = useCallback(
    (blocks: ArticleBlock[]) => setStart((prev) => ({ key: prev.key + 1, blocks })),
    [],
  )
  const articleRef = useRef<ArticleEditorHandle | null>(null)
  const leadRef = useRef<HTMLDivElement | null>(null)
  const [items, setItems] = useState<EditableItem[]>([])
  const [syncToCalendar, setSyncToCalendar] = useState(
    user.google_calendar_connected && (user.auto_sync_calendar ?? true),
  )

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadCount, setReloadCount] = useState(0)
  const [dirty, setDirty] = useState(false)
  /** The unsaved changes are safe in this browser. */
  const [isKept, setIsKept] = useState(false)
  /** Nothing is kept before the page knows what is saved. */
  const readyRef = useRef(false)
  /** Counts the changes, so that saving knows whether there were more of them meanwhile. */
  const changes = useRef(0)
  const [change, setChange] = useState(0)
  const touch = useCallback(() => {
    changes.current += 1
    setChange(changes.current)
    setDirty(true)
  }, [])
  const [saving, setSaving] = useState(false)
  /** Reads what is to be kept, when it is time to. */
  const draftRef = useRef<{ date: string; read: () => ArticleDraft } | null>(null)
  const [polishing, setPolishing] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [projects, setProjects] = useState<Project[]>([])
  const [itemDialogOpen, setItemDialogOpen] = useState(false)
  const [editedItem, setEditedItem] = useState<EditableItem | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetchProjects(controller.signal)
      .then((res) => setProjects(res.projects))
      .catch(() => {
        // Only the project field of the item dialog is missing then.
      })
    return () => controller.abort()
  }, [])

  /** Forgets what is not saved and shows the entry as it is. */
  const discard = useCallback(
    (date: string) => {
      draftRef.current = null
      setDirty(false)
      setLeaveGuard(null)
      void saveArticleDraft(user.id, date, null).then(() => setReloadCount((n) => n + 1))
    },
    [user.id],
  )

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    readyRef.current = false
    setLoading(true)
    setLoadError(null)

    const loadData = async () => {
      const [loadedPillars, { entry, before }] = await Promise.all([
        fetchPillars(signal),
        logId
          ? fetchLogDetail(logId, signal).then((log) => ({ entry: log, before: log }))
          : fetchLogByDate(targetDate ?? openedOn, signal).then((res) => ({
              entry: res.log,
              before: res.previous,
            })),
      ])
      const kept = await loadArticleDraft<ArticleDraft>(user.id, entry?.date ?? targetDate ?? openedOn)
      if (signal.aborted) return
      setPillars(loadedPillars)
      setPrevious({ score: before.previous_score, date: before.previous_date })
      if (entry) showEntry(entry)
      else if (reloadCount > 0) {
        setDayTitle('')
        setLeadSubtitle('')
        showBlocks([])
        setItems([])
      }
      setDirty(false)
      if (kept) offerDraft(kept, entry)
    }

    const showEntry = (entry: DailyLog) => {
      setSavedLog(entry)
      setDayTitle(entry.day_title)
      setLeadSubtitle(entry.lead_subtitle)
      showBlocks(entry.blocks)
      setItems(entry.items.map(toEditableItem))
    }

    const offerDraft = (kept: ArticleDraft, entry: DailyLog | null) => {
      const show = () => {
        setDayTitle(kept.dayTitle)
        setLeadSubtitle(kept.leadSubtitle)
        showBlocks(kept.blocks)
        setItems(kept.items)
        touch()
        setIsKept(true)
      }
      const drop = { label: t('Discard'), onClick: () => discard(entry?.date ?? targetDate ?? openedOn) }
      if (kept.base === stateOf(entry)) {
        show()
        toast(t('Your unsaved changes are back.'), 'info', drop)
      } else {
        // Written over a newer entry they would take away what was saved on another device.
        toast(t('This entry has changed since you left unsaved text here.'), 'info', [
          { label: t('Bring it back'), onClick: show },
          drop,
        ])
      }
    }

    loadData()
      .then(() => {
        readyRef.current = true
      })
      .catch((err) => {
        if (!signal.aborted) setLoadError(err instanceof Error ? err.message : t('Please try again.'))
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [logId, targetDate, openedOn, reloadCount, touch, showBlocks, discard, user.id])

  // What is written is kept a moment after the last letter, and at once when the page is left.
  const keepDraft = useCallback(() => {
    const waiting = draftRef.current
    if (!waiting) return
    draftRef.current = null
    void saveArticleDraft(user.id, waiting.date, waiting.read()).then(setIsKept)
  }, [user.id])
  useEffect(() => {
    if (!dirty || !readyRef.current) return
    setIsKept(false)
    // Held here, because the page lets go of the editor before it asks for the last words.
    const article = articleRef.current
    draftRef.current = {
      date: entryDate,
      read: () => ({
        base: stateOf(savedLog),
        dayTitle,
        leadSubtitle,
        blocks: article?.blocks() ?? start.blocks,
        items,
      }),
    }
    const timer = window.setTimeout(keepDraft, 500)
    return () => window.clearTimeout(timer)
  }, [dirty, entryDate, savedLog, dayTitle, leadSubtitle, change, start, items, keepDraft])
  useEffect(() => {
    const onHide = () => document.hidden && keepDraft()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', keepDraft)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', keepDraft)
      keepDraft()
    }
  }, [keepDraft])

  // Leaving with unsaved text always asks first: the article does not have it yet.
  useEffect(() => {
    if (!dirty) return
    setLeaveGuard(() =>
      askConfirm({
        title: t('Leave without saving?'),
        body: isKept
          ? t('Your latest changes are not in the article yet. They stay in this browser until you come back.')
          : t('Your latest changes to this article are not saved yet.'),
        confirmLabel: t('Leave'),
        cancelLabel: t('Keep writing'),
        danger: true,
      }),
    )
    // Nothing is lost with the tab once it is kept.
    const warn = (e: BeforeUnloadEvent) => {
      if (!isKept) e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      setLeaveGuard(null)
      window.removeEventListener('beforeunload', warn)
    }
  }, [dirty, isKept])

  // Polishing takes a while, and Undo must bring back what was on the page at its end.
  const written = useRef({ dayTitle, leadSubtitle })
  useEffect(() => {
    written.current = { dayTitle, leadSubtitle }
  })

  const readBlocks = useCallback(() => articleRef.current?.blocks() ?? [], [])

  const collectPlainText = () =>
    [dayTitle, leadSubtitle, ...readBlocks().map((block) => block.text ?? '')]
      .map((text) => text.trim())
      .filter(Boolean)
      .join('\n')

  /** The AI request of this page that is on its way. */
  const askingRef = useRef<Stoppable<unknown> | null>(null)
  const stopAsking = useCallback(() => askingRef.current?.stop(), [])
  useStopKey(polishing || extracting, stopAsking)
  useEffect(() => stopAsking, [stopAsking])
  const { failed } = useRetry({ polish: () => void handlePolish(), extract: () => void handleExtractItems() })
  const ask = <T,>(request: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const asked = stoppable(({ signal }) => request(signal), { saves: false })
    askingRef.current = asked
    return asked.answer
  }

  const handlePolish = async () => {
    if (polishing || extracting) return
    const text = collectPlainText()
    if (!text) {
      toast(t('Write a few lines first.'), 'info')
      return
    }
    setPolishing(true)
    try {
      const polished = await ask((signal) => polishManualArticle(text, signal))
      const before = { ...written.current, blocks: readBlocks() }
      if (!before.dayTitle.trim()) setDayTitle(polished.day_title)
      if (!before.leadSubtitle.trim()) setLeadSubtitle(polished.lead_subtitle)
      articleRef.current?.replace([
        ...polished.article_blocks,
        ...before.blocks.filter((block) => block.type === 'photo'),
      ])
      touch()
      toast(t('Article polished.'), 'done', {
        label: t('Undo'),
        onClick: () => {
          articleRef.current?.replace(before.blocks)
          touch()
          setDayTitle(before.dayTitle)
          setLeadSubtitle(before.leadSubtitle)
        },
      })
    } catch (err) {
      if (!(err instanceof Stopped)) failed(err, t('Unable to polish this article.'), 'polish')
    } finally {
      setPolishing(false)
    }
  }

  const putItemsBack = (before: EditableItem[]) => {
    setItems(before)
    touch()
  }

  const handleExtractItems = async () => {
    if (polishing || extracting) return
    const text = collectPlainText()
    if (!text) {
      toast(t('Write something in your article first.'), 'info')
      return
    }
    const before = items
    setExtracting(true)
    try {
      const extracted = await ask((signal) => extractItemsPreview(text, signal))
      if (extracted.items.length === 0) {
        toast(t('No accomplishments found in the text.'), 'info')
        return
      }
      setItems(extracted.items.map((item) => ({ ...toEditableItem(item), is_completed: true })))
      touch()
      toast(
        extracted.notice ||
          many(extracted.items.length, 'Found {n} item in your text.', 'Found {n} items in your text.'),
        extracted.notice ? 'info' : 'done',
        before.length > 0 ? { label: t('Undo'), onClick: () => putItemsBack(before) } : [],
      )
    } catch (err) {
      if (!(err instanceof Stopped)) failed(err, t('Unable to extract items.'), 'extract')
    } finally {
      setExtracting(false)
    }
  }

  const handleSaveItem = (draft: ItemDraft) => {
    const pillar = pillars.find((p) => p.id === draft.pillar_id)
    // An item may keep a pillar that has been removed since; then only the draft changes.
    const keepsPillar = !pillar && editedItem !== null && editedItem.pillar_id === draft.pillar_id
    const details = {
      ...draft,
      pillar_name: pillar?.name ?? (keepsPillar ? editedItem.pillar_name : t('General')),
      pillar_theme: pillar?.theme ?? (keepsPillar ? editedItem.pillar_theme : ('eng' as const)),
      pillar_weight: pillar?.weight ?? (keepsPillar ? editedItem.pillar_weight : 1),
      project_name: projects.find((p) => p.id === draft.project_id)?.name ?? null,
    }
    setItems((prev) =>
      editedItem
        ? prev.map((item) => (item.key === editedItem.key ? { ...item, ...details } : item))
        : [...prev, { ...details, key: newKey('item'), is_completed: true }],
    )
    touch()
  }

  const handleRemoveItem = (item: EditableItem) => {
    const index = items.findIndex((x) => x.key === item.key)
    setItems((prev) => prev.filter((x) => x.key !== item.key))
    touch()
    const putBack = () => {
      setItems((prev) => [...prev.slice(0, index), item, ...prev.slice(index)])
      touch()
    }
    toast(t('Item removed.'), 'info', { label: t('Undo'), onClick: putBack })
  }

  const persist = useCallback(
    async (openAfter: boolean) => {
      const content = {
        day_title: dayTitle.trim() || t('Evening Entry'),
        lead_subtitle: leadSubtitle.trim(),
        authoring_mode: 'manual' as const,
        article_blocks: readBlocks(),
        items: items.map(({ id, pillar_id, project_id, title, effort, duration_mins, is_completed }) => ({
          id,
          pillar_id,
          project_id,
          title,
          effort,
          duration_mins,
          is_completed,
        })),
        is_published: true,
      }
      if (!dayTitle.trim() && content.article_blocks.length === 0 && items.length === 0) {
        toast(t('There is nothing to save yet.'), 'info')
        return
      }
      const savedChanges = changes.current
      setSaving(true)
      try {
        const saved = savedLog
          ? await updateDailyLog(savedLog.id, content)
          : await saveManualLog({ ...content, date: entryDate })
        setSavedLog(saved)
        // The saved items have ids now; under them they stay the same items when saved again.
        const ids = new Map(items.map((item, index) => [item.key, saved.items[index]?.id]))
        if (saved.items.length === items.length) {
          setItems((prev) => prev.map((item) => (ids.has(item.key) ? { ...item, id: ids.get(item.key) } : item)))
        }
        // Whatever was typed while this was on its way is still not saved.
        const isAllSaved = () => changes.current === savedChanges
        if (isAllSaved()) {
          setDirty(false)
          draftRef.current = null
          void saveArticleDraft(user.id, entryDate, null)
          setLeaveGuard(null)
        }

        let syncProblem = ''
        if (syncToCalendar) {
          try {
            onUserUpdated((await syncLogToCalendar(saved.id)).user)
          } catch (err) {
            syncProblem = err instanceof Error ? err.message : t('Google Calendar did not answer.')
          }
        }
        if (syncProblem) toast(t('Saved in Folio, but not in Google Calendar. {problem}', { problem: syncProblem }), 'error')
        else toast(syncToCalendar ? t('Saved and stamped into Google Calendar.') : t('Entry saved.'))
        if (openAfter && isAllSaved()) onNavigate(`/app/articles/${saved.id}`)
      } catch (err) {
        toastError(err, t('Unable to save this article.'))
      } finally {
        setSaving(false)
      }
    },
    [readBlocks, dayTitle, entryDate, items, leadSubtitle, onNavigate, onUserUpdated, savedLog, syncToCalendar, user.id],
  )

  const isReady = !loading && loadError === null
  useShortcut((e) => {
    if (!isMod(e, 'KeyS')) return false
    if (isReady && !saving && !polishing) void persist(false)
    return true
  })

  const openArticle = () => savedLog && onNavigate(`/app/articles/${savedLog.id}`)

  const handleDiscard = async () => {
    const confirmed = await askConfirm({
      title: t('Discard your changes?'),
      body: savedLog
        ? t('The article goes back to how it was last saved.')
        : t('Everything written here will be gone.'),
      confirmLabel: t('Discard'),
      cancelLabel: t('Keep writing'),
      danger: true,
    })
    if (confirmed) discard(entryDate)
  }

  const handleDelete = async () => {
    if (!savedLog || !(await confirmDeleteEntry(savedLog))) return
    draftRef.current = null
    setLeaveGuard(null)
    void saveArticleDraft(user.id, entryDate, null)
    onNavigate(`/app?date=${entryDate}`)
  }

  const focusField = (box: HTMLElement | null) => {
    const field = box?.querySelector('textarea')
    field?.focus()
    field?.setSelectionRange(field.value.length, field.value.length)
  }

  /** The title, the sentence under it and the text are one page for the cursor. */
  const goBetween = (e: KeyboardEvent<HTMLTextAreaElement>, up: (() => void) | null, down: () => void) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const { selectionStart: at, selectionEnd: end, value } = e.currentTarget
    const isDown = e.key === 'Enter' || (e.key === 'ArrowDown' && at === value.length)
    const isUp = up && ((e.key === 'ArrowUp' && at === 0) || (e.key === 'Backspace' && end === 0))
    if (!isDown && !isUp) return
    e.preventDefault()
    if (isDown) down()
    else up?.()
  }

  const pointsOf = (item: EditableItem) =>
    itemPoints(item.effort, item.duration_mins, item.pillar_weight)
  const totalPoints = items.reduce(
    (sum, item) => (item.is_completed ? sum + pointsOf(item) : sum),
    0,
  )
  const dayType = savedLog?.day_type ?? 'normal'
  const comparison =
    dayType === 'normal' ? compareDay(totalPoints, previous.score, previous.date) : null

  const status = saving
    ? t('Saving…')
    : dirty
      ? t('Unsaved changes')
      : savedLog
        ? t('All changes saved')
        : t('New entry')

  const backPath = logId ? `/app/articles/${logId}` : `/app?date=${entryDate}`

  return (
    <div className="reader-page ed-page">
      <WorkspaceNav active="dump" onNavigate={onNavigate} />

      <header className="reader-topbar">
        <div className="reader-topbar__left">
          <a className="reader-back-btn" {...linkTo(backPath, onNavigate)}>
            <span className="asset-box asset-box--14" aria-hidden="true">
              <img className="icon" src={iconBackArrow} alt="" />
            </span>
            <span>{logId ? t('Article') : t('Dump')}</span>
          </a>
          {/* Seen on the button beside the menu: Publish, Save or Done. */}
          <span className="ed-status visually-hidden" role="status">
            {status}
          </span>
        </div>

        <div className="reader-topbar__right">
          <button
            type="button"
            className="ed-save-btn"
            title={savedLog && !dirty ? undefined : t('Saves and opens the article')}
            disabled={saving || !isReady || polishing}
            onClick={() => (savedLog && !dirty ? openArticle() : void persist(true))}
          >
            {!savedLog ? t('Publish') : dirty ? t('Save') : t('Done')}
          </button>
          <ActionMenu
            label={t('More actions for this entry')}
            actions={[
              { label: t('Save and keep writing'), icon: 'save', keys: `${MOD} S`, onSelect: () => void persist(false) },
              ...(dirty ? [{ label: t('Discard changes'), icon: 'undo' as const, onSelect: () => void handleDiscard() }] : []),
              ...(savedLog
                ? [{ label: t('Delete entry'), icon: 'bin' as const, danger: true, onSelect: () => void handleDelete() }]
                : []),
            ]}
          />
        </div>
      </header>

      {loading ? (
        <PageSkeleton shape="article" />
      ) : loadError ? (
        <LoadError message={loadError} onRetry={() => setReloadCount((n) => n + 1)} />
      ) : (
        <main className="ed-layout">
          <article className="ed-sheet">
            <header className="reader-hero-header">
              <p className="reader-hero-eyebrow">
                {formatDate(entryDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).toUpperCase()}
                {savedLog && (
                  <span className="phone-hide"> · {t('ENTRY #{n}', { n: entryNumber(savedLog.entry_number) })}</span>
                )}
              </p>
              <AutoTextarea
                autoFocus={!savedLog && !dayTitle && window.matchMedia('(hover: hover)').matches}
                oneLine
                className="ed-plain reader-display-title"
                aria-label={t('Day title')}
                placeholder={t('Name this day')}
                autoComplete="off"
                maxLength={160}
                readOnly={polishing}
                value={dayTitle}
                onValue={(text) => {
                  setDayTitle(text)
                  touch()
                }}
                onKeyDown={(e) => goBetween(e, null, () => focusField(leadRef.current))}
              />
              <div ref={leadRef}>
                <AutoTextarea
                  oneLine
                  className="ed-plain reader-lead-subtitle"
                  aria-label={t('Lead summary')}
                  placeholder={t('Sum it up in a sentence…')}
                  maxLength={320}
                  readOnly={polishing}
                  value={leadSubtitle}
                  onValue={(text) => {
                    setLeadSubtitle(text)
                    touch()
                  }}
                  onKeyDown={(e) =>
                    goBetween(
                      e,
                      () => focusField(e.currentTarget.closest('header')),
                      () => articleRef.current?.focus(),
                    )
                  }
                />
              </div>
            </header>
            <div className="parsed-divider" />

            <ArticleEditor
              key={start.key}
              ref={articleRef}
              initial={start.blocks}
              busy={polishing}
              onChange={touch}
              onLeaveUp={() => focusField(leadRef.current)}
            >
              <button
                type="button"
                className="ed-ai-btn"
                disabled={extracting}
                title={polishing ? t('Stop (Esc)') : undefined}
                onClick={() => (polishing ? stopAsking() : void handlePolish())}
              >
                {polishing ? `${t('Polishing…')} · ${t('Stop')}` : t('Polish with AI')}
              </button>
            </ArticleEditor>
          </article>

          <aside className="ed-side">
            <section className={`ed-score ${changeTone(comparison)}`}>
              <h2 className="ed-side__title">{t('Day score')}</h2>
              <p className="ed-score__points">
                <AnimatedNumber value={totalPoints} /> <span>{t('pts')}</span>
              </p>
              <p className="ed-score__change">
                {comparison
                  ? dayShort(comparison, entryDate)
                  : dayType === 'normal'
                    ? t('Nothing to compare yet')
                    : t('Not compared')}
              </p>
            </section>

            <section>
              <div className="ed-side__head">
                <h2 className="ed-side__title">{t('Accomplished items')}</h2>
                <button
                  type="button"
                  className="checklist-add-btn"
                  onClick={() => {
                    setEditedItem(null)
                    setItemDialogOpen(true)
                  }}
                >
                  {t('+ Add')}
                </button>
              </div>

              {items.length === 0 && (
                <p className="ed-side__hint">
                  {t('Nothing yet. Add items yourself, or let Folio find them in your text.')}
                </p>
              )}
              <ul className="ed-items">
                {items.map((item) => (
                  <li key={item.key} className={`ed-item ${item.is_completed ? '' : 'is-unchecked'}`}>
                    <input
                      type="checkbox"
                      className="folio-check"
                      aria-label={item.title}
                      checked={item.is_completed}
                      onChange={() => {
                        setItems((prev) =>
                          prev.map((x) => (x.key === item.key ? { ...x, is_completed: !x.is_completed } : x)),
                        )
                        touch()
                      }}
                    />
                    <button
                      type="button"
                      className="ed-item__open"
                      aria-label={t('Edit {name}', { name: item.title })}
                      onClick={() => {
                        setEditedItem(item)
                        setItemDialogOpen(true)
                      }}
                    >
                      <span className="done-text">{item.title}</span>
                      <span className="ed-item__meta">
                        <PillarChip
                          name={item.pillar_name}
                          weight={item.pillar_weight}
                          theme={item.pillar_theme}
                          size="xs"
                        />
                        <span>
                          {pts(pointsOf(item))}
                          {item.duration_mins ? ` · ${minutes(item.duration_mins)}` : ''}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ed-item__remove"
                      aria-label={t('Remove {name}', { name: item.title })}
                      title={t('Remove')}
                      onClick={() => handleRemoveItem(item)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>

              <button
                type="button"
                className="ed-ai-btn"
                disabled={polishing}
                title={extracting ? t('Stop (Esc)') : undefined}
                onClick={() => (extracting ? stopAsking() : void handleExtractItems())}
              >
                {extracting
                  ? `${t('Reading your text…')} · ${t('Stop')}`
                  : items.length > 0
                    ? t('Replace with items from my text')
                    : t('Find items in my text')}
              </button>
            </section>

            <section>
              <div className="ed-side__head">
                <h2 className="ed-side__title">{t('Google Calendar')}</h2>
                <Switch
                  label={t('Sync to Google Calendar')}
                  checked={syncToCalendar}
                  disabled={!user.google_calendar_connected}
                  onChange={(on) => {
                    setSyncToCalendar(on)
                    // Only saving sends the entry there.
                    if (on) touch()
                  }}
                />
              </div>
              <p className="ed-side__hint">
                {user.google_calendar_connected ? (
                  t('Adds an event on {date}', { date: formatShortDate(entryDate) })
                ) : (
                  <a className="inline-link" {...linkTo('/app/settings?section=connections', onNavigate)}>
                    {t('Connect Google Calendar in Settings')}
                  </a>
                )}
              </p>
            </section>
          </aside>
        </main>
      )}

      <ItemDialog
        open={itemDialogOpen}
        item={editedItem}
        pillars={pillars}
        projects={projects}
        onClose={() => setItemDialogOpen(false)}
        onSave={handleSaveItem}
      />
    </div>
  )
}
