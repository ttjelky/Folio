import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'

import dotSync6 from '../assets/figma/dot-sync-6.svg'
import iconBackArrow from '../assets/figma/icon-back-arrow.svg'
import { ActionMenu } from '../components/ActionMenu'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { AutoTextarea } from '../components/AutoTextarea'
import { ArticleBlocks } from '../components/ArticleBlocks'
import { ItemDialog, type ItemDraft } from '../components/ItemDialog'
import { Modal } from '../components/Modal'
import { LoadError, PageSkeleton } from '../components/PageState'
import { Switch } from '../components/Switch'
import { PillarChip, WorkspaceNav } from '../components/WorkspaceNav'
import { loadArticleDraft, saveArticleDraft } from '../lib/articleDraft'
import type { FolioUser } from '../lib/authApi'
import {
  applyMark,
  backspaceAtStart,
  blockText,
  enterOnEmptyLine,
  slashCommand,
  type BlockType,
  type Edited,
} from '../lib/blockEditing'
import { formatDate, formatShortDate, todayIso } from '../lib/dates'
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
import { entryNumber, many, minutes, pts, t, type Text } from '../lib/i18n'
import { imagesOf, pastedImages, PHOTO_GALLERY, readPhoto, resolvePhotoSrc } from '../lib/photos'
import { changeTone, compareDay, dayShort, itemPoints } from '../lib/score'
import { Stopped, stoppable, useStopKey, type Stoppable } from '../lib/stoppable'
import { useRetry } from '../lib/useRetry'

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

const INSERT_OPTIONS: Array<{ type: BlockType; mark: string; label: Text }> = [
  { type: 'paragraph', mark: '¶', label: 'Paragraph' },
  { type: 'h2', mark: 'H2', label: 'Heading' },
  { type: 'h3', mark: 'H3', label: 'Small heading' },
  { type: 'list', mark: '•', label: 'List' },
  { type: 'quote', mark: '“', label: 'Quote' },
  { type: 'code', mark: '{}', label: 'Code' },
  { type: 'photo', mark: '▣', label: 'Photo' },
]

const PLACEHOLDERS: Partial<Record<BlockType, Text>> = {
  list: 'One item per line…',
  tasks: 'One item per line…',
  code: 'Paste code…',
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

/** Drops empty blocks and turns list text into items. */
function cleanBlocks(blocks: ArticleBlock[]): ArticleBlock[] {
  return blocks
    .filter((block) => block.type === 'photo' || blockText(block).trim())
    .map((block) => {
      if (block.type === 'photo') {
        return { ...block, notes: (block.notes ?? []).map((n) => n.trim()).filter(Boolean) }
      }
      if (block.type !== 'list' && block.type !== 'tasks') return block
      const items = blockText(block)
        .split('\n')
        .map((line) => line.replace(/^[-•]\s*/, '').trim())
        .filter(Boolean)
      return { ...block, text: items.join('\n'), items }
    })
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
  const [blocks, setBlocks] = useState<ArticleBlock[]>([
    { id: 'b-init', type: 'paragraph', text: '' },
  ])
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
  const touch = useCallback(() => {
    changes.current += 1
    setDirty(true)
  }, [])
  const [saving, setSaving] = useState(false)
  const [polishing, setPolishing] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [showInsertMenu, setShowInsertMenu] = useState(false)
  /** The menu under a block after "/", and which of its lines Enter takes. */
  const [slash, setSlash] = useState<{ id: string; start: number; end: number; query: string; line: number } | null>(
    null,
  )
  /** Where a photo dragged over the page would go. */
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null)

  const [projects, setProjects] = useState<Project[]>([])
  const [itemDialogOpen, setItemDialogOpen] = useState(false)
  const [editedItem, setEditedItem] = useState<EditableItem | null>(null)
  /** Which photo block the picker changes; "new" inserts one. */
  const [photoTarget, setPhotoTarget] = useState<string | null>(null)
  const [readingPhoto, setReadingPhoto] = useState(false)

  const [focusedBlockId, setFocusedBlockId] = useState('b-init')
  const focusRequestRef = useRef<{ id: string; at?: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchProjects(controller.signal)
      .then((res) => setProjects(res.projects))
      .catch(() => {
        // Only the project field of the item dialog is missing then.
      })
    return () => controller.abort()
  }, [])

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
        setBlocks([{ id: 'b-init', type: 'paragraph', text: '' }])
        setItems([])
      }
      setDirty(false)
      if (kept) offerDraft(kept, entry)
    }

    const showEntry = (entry: DailyLog) => {
      setSavedLog(entry)
      setDayTitle(entry.day_title)
      setLeadSubtitle(entry.lead_subtitle)
      if (entry.blocks.length > 0) {
        // Older entries may repeat or miss ids, and every block needs its own.
        const seen = new Set<string>()
        const loaded = entry.blocks.map((block) => {
          const id = block.id && !seen.has(block.id) ? block.id : newKey('b')
          seen.add(id)
          return { ...block, id }
        })
        setBlocks(loaded)
        setFocusedBlockId(loaded[loaded.length - 1].id)
      }
      setItems(entry.items.map(toEditableItem))
    }

    const offerDraft = (kept: ArticleDraft, entry: DailyLog | null) => {
      const show = () => {
        setDayTitle(kept.dayTitle)
        setLeadSubtitle(kept.leadSubtitle)
        setBlocks(kept.blocks)
        setFocusedBlockId(kept.blocks.at(-1)?.id ?? '')
        setItems(kept.items)
        touch()
        setIsKept(true)
      }
      const drop = {
        label: t('Discard'),
        onClick: () => {
          void saveArticleDraft(user.id, entry?.date ?? targetDate ?? openedOn, null).then(() =>
            setReloadCount((n) => n + 1),
          )
        },
      }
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
  }, [logId, targetDate, openedOn, reloadCount, touch, user.id])

  // What is written is kept a moment after the last letter, and at once when the page is left.
  const draftRef = useRef<{ date: string; draft: ArticleDraft } | null>(null)
  const keepDraft = useCallback(() => {
    const waiting = draftRef.current
    if (!waiting) return
    draftRef.current = null
    void saveArticleDraft(user.id, waiting.date, waiting.draft).then(setIsKept)
  }, [user.id])
  useEffect(() => {
    if (!dirty || !readyRef.current) return
    setIsKept(false)
    draftRef.current = {
      date: entryDate,
      draft: { base: stateOf(savedLog), dayTitle, leadSubtitle, blocks, items },
    }
    const timer = window.setTimeout(keepDraft, 500)
    return () => window.clearTimeout(timer)
  }, [dirty, entryDate, savedLog, dayTitle, leadSubtitle, blocks, items, keepDraft])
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

  // A new block takes the cursor.
  useEffect(() => {
    if (!focusRequestRef.current) return
    const { id, at } = focusRequestRef.current
    focusRequestRef.current = null
    const field = document.getElementById(`block-${id}`)
    field?.focus()
    if (at !== undefined && (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)) {
      field.setSelectionRange(at, at)
    }
  }, [blocks])

  const editBlocks = (change: (prev: ArticleBlock[]) => ArticleBlock[]) => {
    setBlocks(change)
    touch()
  }

  const updateBlock = (id: string, patch: Partial<ArticleBlock>) =>
    editBlocks((prev) => prev.map((block) => (block.id === id ? { ...block, ...patch } : block)))

  const insertBlock = (type: BlockType, imageUrl?: string) => {
    const block: ArticleBlock =
      type === 'photo'
        ? { id: newKey('b'), type, image_url: imageUrl, layout: 'full', caption: '' }
        : { id: newKey('b'), type, text: '' }
    focusRequestRef.current = { id: block.id }
    setFocusedBlockId(block.id)
    setShowInsertMenu(false)
    editBlocks((prev) => {
      const index = prev.findIndex((b) => b.id === focusedBlockId)
      if (index === -1) return [...prev, block]
      const current = prev[index]
      const next = [...prev]
      if (current.type === 'paragraph' && !blockText(current).trim()) next[index] = block
      else next.splice(index + 1, 0, block)
      return next
    })
  }

  const applyEdit = (edited: Edited) => {
    focusRequestRef.current = edited.focus
    setFocusedBlockId(edited.focus.id)
    setSlash(null)
    editBlocks(() => edited.blocks)
  }

  const slashOptions = slash
    ? INSERT_OPTIONS.filter(({ type, label }) =>
        [t(label), type].some((name) =>
          name.toLowerCase().split(' ').some((word) => word.startsWith(slash.query)),
        ),
      )
    : []

  /** "/head" was a command, not text. */
  const chooseSlash = (type: BlockType) => {
    if (!slash) return
    editBlocks((prev) =>
      prev.map((block) => {
        if (block.id !== slash.id) return block
        const text = blockText(block)
        return { ...block, text: text.slice(0, slash.start) + text.slice(slash.end) }
      }),
    )
    setSlash(null)
    chooseInsert(type)
  }

  const handleBlockKeys = (e: KeyboardEvent<HTMLTextAreaElement>, block: ArticleBlock, index: number) => {
    if (e.nativeEvent.isComposing) return
    if (slash?.id === block.id && slashOptions.length > 0) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (step) {
        e.preventDefault()
        const count = slashOptions.length
        return setSlash({ ...slash, line: (slash.line + step + count) % count })
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        return chooseSlash(slashOptions[slash.line].type)
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        return setSlash(null)
      }
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const { selectionStart: at, selectionEnd, value } = e.currentTarget
    if (at !== selectionEnd) return
    const isHeading = block.type === 'h2' || block.type === 'h3'

    if (e.key === 'Enter' && isHeading) {
      // A heading wraps on its own; Enter goes on to the text under it, together with what is after the cursor.
      e.preventDefault()
      const next = newKey('b')
      return applyEdit({
        blocks: blocks.flatMap((b) =>
          b.id === block.id
            ? [
                { ...b, text: value.slice(0, at) },
                { id: next, type: 'paragraph' as const, text: value.slice(at).trimStart() },
              ]
            : [b],
        ),
        focus: { id: next, at: 0 },
      })
    }
    const edited =
      e.key === 'Backspace' && at === 0
        ? backspaceAtStart(blocks, block.id)
        : e.key === 'Enter'
          ? enterOnEmptyLine(blocks, block.id, at, () => newKey('b'))
          : null
    if (edited) {
      e.preventDefault()
      return applyEdit(edited)
    }

    // The cursor goes from block to block as if they were one text.
    const isUp = (e.key === 'ArrowUp' || e.key === 'ArrowLeft') && at === 0
    const isDown = (e.key === 'ArrowDown' || e.key === 'ArrowRight') && at === value.length
    const neighbour = isUp ? blocks[index - 1] : isDown ? blocks[index + 1] : undefined
    if (!neighbour) return
    e.preventDefault()
    const field = document.getElementById(`block-${neighbour.id}`)
    if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)) return
    field.focus()
    field.setSelectionRange(isUp ? field.value.length : 0, isUp ? field.value.length : 0)
  }

  const handleBlockText = (field: HTMLTextAreaElement, block: ArticleBlock) => {
    const { value, selectionStart: caret } = field
    const isTyped = value.length === blockText(block).length + 1
    const marked = block.type === 'paragraph' && isTyped && applyMark(blocks, block.id, value, caret, () => newKey('b'))
    if (marked) return applyEdit(marked)
    updateBlock(block.id, { text: value })
    const command = block.type === 'paragraph' && slashCommand(value, caret)
    // It opens with the "/" itself and stays while its name is typed; closed with Escape it stays closed.
    const goesOn = command && (command.query === '' ? isTyped : slash?.id === block.id && slash.start === command.start)
    setSlash(command && goesOn ? { id: block.id, start: command.start, end: caret, query: command.query, line: 0 } : null)
  }

  const chooseInsert = (type: BlockType) => {
    if (type === 'photo') {
      setShowInsertMenu(false)
      setPhotoTarget('new')
    } else {
      insertBlock(type)
    }
  }

  const removeBlock = (id: string) => {
    const before = blocks
    const index = before.findIndex((block) => block.id === id)
    editBlocks((prev) => {
      const rest = prev.filter((block) => block.id !== id)
      return rest.length > 0 ? rest : [{ id: newKey('b'), type: 'paragraph', text: '' }]
    })
    const removed = before[index]
    if (removed && (removed.type === 'photo' || blockText(removed).trim())) {
      toast(t('Block removed.'), 'info', {
        label: t('Undo'),
        // Only the block comes back; what was written since then stays.
        onClick: () => editBlocks((prev) => [...prev.slice(0, index), removed, ...prev.slice(index)]),
      })
    }
  }

  const moveBlock = (id: string, step: -1 | 1) =>
    editBlocks((prev) => {
      const index = prev.findIndex((block) => block.id === id)
      const target = index + step
      if (target < 0 || target >= prev.length) return prev
      const next = [...prev]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })

  /** Wraps the selected text, or unwraps it when it already carries the mark. */
  const applyInlineFormat = (mark: '**' | '*' | '`') => {
    const field = document.activeElement
    const block = blocks.find((b) => field?.id === `block-${b.id}`)
    if (!(field instanceof HTMLTextAreaElement) || !block || block.type === 'h2' || block.type === 'h3') {
      toast(t('Select some text in a paragraph first.'), 'info')
      return
    }
    const { selectionStart: start, selectionEnd: end, value } = field
    const selected = value.slice(start, end)
    const wrapped =
      value.slice(start - mark.length, start) === mark && value.slice(end, end + mark.length) === mark
    const next = wrapped
      ? value.slice(0, start - mark.length) + selected + value.slice(end + mark.length)
      : value.slice(0, start) + mark + selected + mark + value.slice(end)
    const shift = wrapped ? -mark.length : mark.length
    updateBlock(block.id, { text: next })
    requestAnimationFrame(() => field.setSelectionRange(start + shift, end + shift))
  }

  const choosePhoto = (imageUrl: string) => {
    if (photoTarget === 'new') insertBlock('photo', imageUrl)
    else if (photoTarget) updateBlock(photoTarget, { image_url: imageUrl })
    setPhotoTarget(null)
  }

  /** Photos that were dropped or pasted, each in a block of its own. */
  const addPhotos = async (files: File[], place: { id: string; after: boolean }) => {
    if (photoTarget !== null) return handleUploadPhoto(files[0])
    try {
      const photos = (await Promise.all(files.map(readPhoto))).map(
        (image_url): ArticleBlock => ({ id: newKey('b'), type: 'photo', image_url, layout: 'full', caption: '' }),
      )
      editBlocks((prev) => {
        const index = prev.findIndex((block) => block.id === place.id)
        const at = index < 0 ? prev.length : index + (place.after ? 1 : 0)
        const next = [...prev.slice(0, at), ...photos, ...prev.slice(at)]
        // An empty paragraph was only waiting for something to be put there.
        return next.filter(
          (block) => block.id !== place.id || block.type !== 'paragraph' || Boolean(blockText(block).trim()),
        )
      })
      focusRequestRef.current = { id: photos.at(-1)!.id }
    } catch (err) {
      toastError(err, t('Unable to add this photo.'))
    }
  }

  const handleDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    // Otherwise the browser leaves the page to show the file.
    e.preventDefault()
    const rows = [...document.querySelectorAll<HTMLElement>('.manual-blocks-list > [data-block]')]
    const row = rows.find((node) => e.clientY < node.getBoundingClientRect().bottom) ?? rows.at(-1)
    if (loading || previewing || photoTarget !== null || !row) return setDropAt(null)
    const box = row.getBoundingClientRect()
    const place = { id: row.dataset.block!, after: e.clientY > box.top + box.height / 2 }
    if (dropAt?.id !== place.id || dropAt.after !== place.after) setDropAt(place)
  }

  const handleDrop = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    const place = dropAt ?? { id: focusedBlockId, after: true }
    setDropAt(null)
    const files = imagesOf(e.dataTransfer)
    if (files.length > 0 && !loading && !loadError && !previewing) void addPhotos(files, place)
  }

  const handleUploadPhoto = async (file: File) => {
    setReadingPhoto(true)
    try {
      choosePhoto(await readPhoto(file))
    } catch (err) {
      toastError(err, t('Unable to add this photo.'))
    } finally {
      setReadingPhoto(false)
    }
  }

  // Polishing takes a while, and Undo must bring back what was on the page at its end.
  const written = useRef({ blocks, dayTitle, leadSubtitle })
  useEffect(() => {
    written.current = { blocks, dayTitle, leadSubtitle }
  })

  const collectPlainText = () =>
    [dayTitle, leadSubtitle, ...blocks.filter((b) => b.type !== 'photo').map(blockText)]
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
      const before = written.current
      if (!before.dayTitle.trim()) setDayTitle(polished.day_title)
      if (!before.leadSubtitle.trim()) setLeadSubtitle(polished.lead_subtitle)
      editBlocks((prev) => [
        ...polished.article_blocks.map((block) => ({ ...block, id: newKey('b') })),
        ...prev.filter((block) => block.type === 'photo'),
      ])
      toast(t('Article polished.'), 'done', {
        label: t('Undo'),
        onClick: () => {
          editBlocks(() => before.blocks)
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
        article_blocks: cleanBlocks(blocks),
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
    [blocks, dayTitle, entryDate, items, leadSubtitle, onNavigate, onUserUpdated, savedLog, syncToCalendar, user.id],
  )

  const handleShortcuts = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const key = e.key.toLowerCase()
    if (key === 's') {
      e.preventDefault()
      if (!saving && !loading && loadError === null) void persist(false)
    } else if ((key === 'b' || key === 'i') && e.target instanceof HTMLTextAreaElement) {
      e.preventDefault()
      applyInlineFormat(key === 'b' ? '**' : '*')
    }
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

  // Keeps the text selection while a toolbar button is pressed.
  const keepSelection = (e: MouseEvent) => e.preventDefault()

  const renderTools = (block: ArticleBlock, index: number, name: 'photo' | 'heading' | 'quote' | 'block') => (
    <div className="block-tools">
      <button
        type="button"
        aria-label={t('Move {name} up', { name: t(name) })}
        title={t('Move up')}
        disabled={index === 0}
        onClick={() => moveBlock(block.id, -1)}
      >
        ↑
      </button>
      <button
        type="button"
        aria-label={t('Move {name} down', { name: t(name) })}
        title={t('Move down')}
        disabled={index === blocks.length - 1}
        onClick={() => moveBlock(block.id, 1)}
      >
        ↓
      </button>
      <button
        type="button"
        className="is-danger"
        aria-label={t('Remove {name}', { name: t(name) })}
        title={t('Remove')}
        onClick={() => removeBlock(block.id)}
      >
        ×
      </button>
    </div>
  )

  const rowProps = (block: ArticleBlock) => ({
    'data-block': block.id,
    'data-drop': dropAt?.id === block.id ? (dropAt.after ? 'after' : 'before') : undefined,
  })

  const renderBlock = (block: ArticleBlock, index: number): ReactNode => {
    const fieldId = `block-${block.id}`

    if (block.type === 'photo') {
      const figure = blocks.slice(0, index + 1).filter((b) => b.type === 'photo').length
      const isSplit = block.layout === 'split'
      return (
        <div
          key={block.id}
          {...rowProps(block)}
          className="manual-photo-block"
          onFocus={() => setFocusedBlockId(block.id)}
          data-node-id="57:152"
        >
          <div className="manual-photo-block__controls" data-node-id="57:153">
            <span className="manual-photo-block__label">{t('FIG. {n}', { n: String(figure).padStart(2, '0') })}</span>
            <div className="manual-photo-block__btns">
              <button
                type="button"
                aria-pressed={!isSplit}
                className={`manual-photo-pill ${isSplit ? '' : 'is-active'}`}
                onClick={() => updateBlock(block.id, { layout: 'full' })}
              >
                {t('Full width')}
              </button>
              <button
                type="button"
                aria-pressed={isSplit}
                className={`manual-photo-pill ${isSplit ? 'is-active' : ''}`}
                onClick={() => updateBlock(block.id, { layout: 'split' })}
              >
                {t('With notes')}
              </button>
              <button
                type="button"
                className="manual-photo-pill"
                onClick={() => setPhotoTarget(block.id)}
              >
                {t('Change photo')}
              </button>
              {renderTools(block, index, 'photo')}
            </div>
          </div>
          <div className={`manual-photo-block__preview ${isSplit ? 'is-split' : ''}`}>
            <img src={resolvePhotoSrc(block.image_url)} alt={block.caption || ''} />
            {isSplit && (
              <AutoTextarea
                className="manual-photo-block__split-notes"
                rows={5}
                aria-label={t('Notes beside the photo')}
                placeholder={t('Notes beside the photo, one per line…')}
                value={(block.notes ?? []).join('\n')}
                onValue={(notes) => updateBlock(block.id, { notes: notes.split('\n') })}
              />
            )}
          </div>
          <input
            id={fieldId}
            type="text"
            className="manual-photo-block__caption"
            aria-label={t('Photo caption')}
            placeholder={t('Add a caption…')}
            value={block.caption ?? ''}
            onChange={(e) => updateBlock(block.id, { caption: e.target.value })}
          />
        </div>
      )
    }

    if (block.type === 'h2' || block.type === 'h3') {
      return (
        <div key={block.id} {...rowProps(block)} className="manual-heading-row" data-node-id="57:148">
          <span className="manual-heading-tag">{block.type.toUpperCase()}</span>
          <textarea
            id={fieldId}
            rows={1}
            className={`manual-heading-input manual-heading-input--${block.type}`}
            aria-label={t('Heading')}
            placeholder={t('Heading…')}
            value={block.text ?? ''}
            onFocus={() => setFocusedBlockId(block.id)}
            onChange={(e) => updateBlock(block.id, { text: e.target.value.replace(/\n+/g, ' ') })}
            onKeyDown={(e) => handleBlockKeys(e, block, index)}
          />
          {renderTools(block, index, 'heading')}
        </div>
      )
    }

    const isQuote = block.type === 'quote'
    const isPlain = block.type === 'paragraph'
    return (
      <div key={block.id} {...rowProps(block)} className={isQuote ? 'manual-quote-row' : 'manual-para-row'}>
        {isQuote ? (
          <span className="reader-callout__bar" aria-hidden="true" />
        ) : (
          !isPlain && (
            <span className="manual-heading-tag">
              {block.type === 'code' ? t('CODE') : t('LIST')}
            </span>
          )
        )}
        <textarea
          id={fieldId}
          className={
            isQuote
              ? 'manual-quote-input'
              : `manual-para-input ${block.type === 'code' ? 'manual-para-input--code' : ''}`
          }
          rows={isPlain || isQuote ? 2 : 3}
          aria-label={isQuote ? t('Quote') : isPlain ? t('Paragraph') : block.type}
          placeholder={
            isQuote
              ? t('A line worth remembering…')
              : t(PLACEHOLDERS[block.type] ?? 'Write, or type / to add a block…')
          }
          value={blockText(block)}
          onFocus={() => setFocusedBlockId(block.id)}
          aria-controls={slash?.id === block.id ? 'slash-list' : undefined}
          aria-activedescendant={slash?.id === block.id ? `slash-${slashOptions[slash.line]?.type}` : undefined}
          onChange={(e) => handleBlockText(e.target, block)}
          onKeyDown={(e) => handleBlockKeys(e, block, index)}
          onBlur={() => setSlash(null)}
        />
        {renderTools(block, index, isQuote ? 'quote' : 'block')}
        {slash?.id === block.id && slashOptions.length > 0 && (
          <div
            id="slash-list"
            ref={(node) => node?.scrollIntoView({ block: 'nearest' })}
            className="slash-list"
            role="listbox"
            aria-label={t('Insert block')}
            onMouseDown={keepSelection}
          >
            {slashOptions.map((option, line) => (
              <div
                key={option.type}
                id={`slash-${option.type}`}
                role="option"
                aria-selected={line === slash.line}
                className="slash-list__row"
                onMouseMove={() => line !== slash.line && setSlash({ ...slash, line })}
                onClick={() => chooseSlash(option.type)}
              >
                <strong>{option.mark}</strong> {t(option.label)}
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className="manual-editor-page"
      data-node-id="57:97"
      onKeyDown={handleShortcuts}
      onDragOver={handleDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null)
      }}
      onDrop={handleDrop}
      onPaste={(e) => {
        const files = pastedImages(e.clipboardData)
        if (files.length === 0 || loading || loadError || previewing) return
        e.preventDefault()
        void addPhotos(files, { id: focusedBlockId, after: true })
      }}
    >
      <WorkspaceNav active="dump" onNavigate={onNavigate} />

      <header className="editor-topbar" data-node-id="57:98">
        <div className="editor-topbar__left" data-node-id="57:99">
          <button
            type="button"
            className="reader-back-btn"
            onClick={() => onNavigate(`/app?date=${entryDate}`)}
            data-node-id="57:100"
          >
            <span className="asset-box asset-box--14" aria-hidden="true">
              <img className="icon" src={iconBackArrow} alt="" />
            </span>
            <span>{t('Dump')}</span>
          </button>
          <span
            className={`editor-save-indicator ${dirty ? 'is-dirty' : ''}`}
            role="status"
            data-node-id="57:104"
          >
            <span className="asset-box asset-box--6" aria-hidden="true">
              <img className="icon" src={dotSync6} alt="" />
            </span>
            <span>{status}</span>
          </span>
        </div>

        <div className="editor-topbar__actions" data-node-id="57:112">
          <button
            type="button"
            className={`editor-preview-btn ${previewing ? 'is-on' : ''}`}
            aria-pressed={previewing}
            disabled={loading || loadError !== null}
            onClick={() => setPreviewing((prev) => !prev)}
            data-node-id="57:113"
          >
            {previewing ? t('Edit') : t('Preview')}
          </button>
          <button
            type="button"
            className="editor-preview-btn"
            title="Ctrl/Cmd + S"
            disabled={saving || !dirty}
            onClick={() => void persist(false)}
          >
            {t('Save')}
          </button>
          <button
            type="button"
            className="editor-publish-btn"
            disabled={saving || loading || loadError !== null}
            onClick={() => void persist(true)}
            data-node-id="57:115"
          >
            {syncToCalendar ? t('Publish & sync') : t('Publish')}
          </button>
        </div>
      </header>

      {loading ? (
        <PageSkeleton shape="article" />
      ) : loadError ? (
        <LoadError message={loadError} onRetry={() => setReloadCount((n) => n + 1)} />
      ) : previewing ? (
        <main className="editor-preview panel-swap">
          <article className="reader-editorial-col">
            <header className="reader-hero-header">
              <p className="reader-hero-eyebrow">{t('PREVIEW · {date}', { date: formatShortDate(entryDate) })}</p>
              <h1 className="reader-display-title">{dayTitle || t('Evening Entry')}</h1>
              {leadSubtitle && <p className="reader-lead-subtitle">{leadSubtitle}</p>}
            </header>
            <div className="parsed-divider" />
            <div className="reader-blocks-flow">
              <ArticleBlocks blocks={cleanBlocks(blocks)} title={dayTitle || t('Evening Entry')} />
            </div>
          </article>
        </main>
      ) : (
        <>
          <div
            className="rich-toolbar"
            role="toolbar"
            aria-label={t('Formatting')}
            onMouseDown={keepSelection}
            data-node-id="57:117"
          >
            <button
              type="button"
              className="rich-toolbar__btn rich-toolbar__btn--bold"
              title={t('Bold (Ctrl/Cmd + B)')}
              aria-label={t('Bold')}
              onClick={() => applyInlineFormat('**')}
            >
              {t('B')}
            </button>
            <button
              type="button"
              className="rich-toolbar__btn rich-toolbar__btn--italic"
              title={t('Italic (Ctrl/Cmd + I)')}
              aria-label={t('Italic')}
              onClick={() => applyInlineFormat('*')}
            >
              {t('I')}
            </button>
            <button
              type="button"
              className="rich-toolbar__btn rich-toolbar__btn--mono"
              title={t('Inline code')}
              aria-label={t('Inline code')}
              onClick={() => applyInlineFormat('`')}
            >
              {'</>'}
            </button>
            <span className="rich-toolbar__sep" aria-hidden="true" />
            {INSERT_OPTIONS.filter((option) => option.type !== 'paragraph').map((option) => (
              <button
                key={option.type}
                type="button"
                className={`rich-toolbar__btn ${
                  option.type === 'photo' ? 'rich-toolbar__btn--photo' : ''
                }`}
                onClick={() => chooseInsert(option.type)}
              >
                {option.type === 'photo' ? t('+ Photo') : t(option.label)}
              </button>
            ))}
            <button
              type="button"
              className="rich-toolbar__btn rich-toolbar__btn--ai"
              disabled={extracting}
              title={polishing ? t('Stop (Esc)') : undefined}
              onClick={() => (polishing ? stopAsking() : void handlePolish())}
            >
              {polishing ? `${t('Polishing…')} · ${t('Stop')}` : t('Polish with AI')}
            </button>
          </div>

          <main className="manual-workspace" data-node-id="57:141">
            <section
              className={`manual-sheet ${polishing ? 'is-busy' : ''}`}
              data-node-id="57:142"
            >
              <p className="manual-sheet__eyebrow" data-node-id="57:143">
                {formatDate(entryDate, {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                  year: 'numeric',
                }).toUpperCase()}{' '}
                ·{' '}
                {savedLog ? t('ENTRY #{n}', { n: entryNumber(savedLog.entry_number) }) : t('NEW ENTRY')}
              </p>

              <label className="visually-hidden" htmlFor="manual-day-title">
                {t('Day title')}
              </label>
              <textarea
                id="manual-day-title"
                rows={1}
                className="manual-sheet__title-input"
                placeholder={t('Name this day')}
                autoComplete="off"
                maxLength={160}
                value={dayTitle}
                onChange={(e) => {
                  setDayTitle(e.target.value.replace(/\n/g, ' '))
                  touch()
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                  e.preventDefault()
                  document.getElementById('manual-lead-subtitle')?.focus()
                }}
                data-node-id="57:144"
              />

              <label className="visually-hidden" htmlFor="manual-lead-subtitle">
                {t('Lead summary')}
              </label>
              <textarea
                id="manual-lead-subtitle"
                className="manual-sheet__lead-input"
                rows={1}
                maxLength={320}
                placeholder={t('Sum it up in a sentence…')}
                value={leadSubtitle}
                onChange={(e) => {
                  setLeadSubtitle(e.target.value)
                  touch()
                }}
                data-node-id="57:146"
              />

              <div className="parsed-divider" data-node-id="57:147" />

              <div className="manual-blocks-list">{blocks.map(renderBlock)}</div>

              <div className="slash-prompt-wrap">
                <button
                  type="button"
                  className="slash-prompt-bar"
                  aria-expanded={showInsertMenu}
                  onClick={() => setShowInsertMenu((prev) => !prev)}
                  data-node-id="57:173"
                >
                  <span className="slash-keycap">/</span>
                  <span>{t('Add a heading, photo, quote or list')}</span>
                </button>
                {showInsertMenu && (
                  <div
                    className="slash-menu-grid"
                    role="group"
                    aria-label={t('Insert block')}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') return setShowInsertMenu(false)
                      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
                      if (!step) return
                      e.preventDefault()
                      const buttons = [...e.currentTarget.querySelectorAll('button')]
                      const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
                      buttons[(at + step + buttons.length) % buttons.length].focus()
                    }}
                  >
                    {INSERT_OPTIONS.map((option, i) => (
                      <button
                        key={option.type}
                        type="button"
                        autoFocus={i === 0}
                        onClick={() => chooseInsert(option.type)}
                      >
                        <strong>{option.mark}</strong> {t(option.label)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <aside className="manual-sidebar" data-node-id="57:177">
              <section className={`live-score-card ${changeTone(comparison)}`} data-node-id="57:178">
                <p className="live-score-card__eyebrow">{t('DAY SCORE · FROM THE ITEMS BELOW')}</p>
                <div className="live-score-card__values">
                  <span className="live-score-card__delta">
                    <AnimatedNumber value={totalPoints} /> {t('pts')}
                  </span>
                  <span className="live-score-card__pts">
                    {comparison
                      ? dayShort(comparison, entryDate)
                      : dayType === 'normal'
                        ? t('Nothing to compare yet')
                        : t('Not compared')}
                  </span>
                </div>
              </section>

              <section className="manual-checklist-card" data-node-id="57:183">
                <div className="manual-checklist-card__head">
                  <h2 className="manual-checklist-card__title">{t('Accomplished items')}</h2>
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

                <div className="manual-checklist-card__list">
                  {items.length === 0 && (
                    <p className="manual-checklist-empty">
                      {t('Nothing yet. Add items yourself, or let Folio find them in your text.')}
                    </p>
                  )}
                  {items.map((item) => (
                    <div
                      key={item.key}
                      className={`checklist-task-card ${item.is_completed ? '' : 'is-unchecked'}`}
                    >
                      <label className="checklist-task-card__row">
                        <input
                          type="checkbox"
                          className="folio-check"
                          checked={item.is_completed}
                          onChange={() => {
                            setItems((prev) =>
                              prev.map((x) =>
                                x.key === item.key ? { ...x, is_completed: !x.is_completed } : x,
                              ),
                            )
                            touch()
                          }}
                        />
                        <span className="checklist-task-card__title">
                          <span className="done-text">{item.title}</span>
                        </span>
                        <span className="checklist-task-card__pts">
                          {pts(pointsOf(item))}
                        </span>
                      </label>
                      <div className="checklist-task-card__meta">
                        <PillarChip
                          name={item.pillar_name}
                          weight={item.pillar_weight}
                          theme={item.pillar_theme}
                          size="xs"
                        />
                        <span className="checklist-duration-mono">
                          {t('effort {n}', { n: item.effort })}
                          {item.duration_mins ? ` · ${minutes(item.duration_mins)}` : ''}
                        </span>
                        <ActionMenu
                          label={t('Actions for {name}', { name: item.title })}
                          actions={[
                            {
                              label: t('Edit item'),
                              onSelect: () => {
                                setEditedItem(item)
                                setItemDialogOpen(true)
                              },
                            },
                            { label: t('Remove'), danger: true, onSelect: () => handleRemoveItem(item) },
                          ]}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  className="manual-extract-ai-btn"
                  disabled={polishing}
                  title={extracting ? t('Stop (Esc)') : undefined}
                  onClick={() => (extracting ? stopAsking() : void handleExtractItems())}
                  data-node-id="57:212"
                >
                  {extracting
                    ? `${t('Reading your text…')} · ${t('Stop')}`
                    : items.length > 0
                      ? t('Replace with items from my text')
                      : t('Find items in my text')}
                </button>
              </section>

              <section className="publish-options-card" data-node-id="57:214">
                <div className="publish-options-card__row">
                  <span className="publish-options-card__label">{t('Sync to Google Calendar')}</span>
                  <Switch
                    label={t('Sync to Google Calendar')}
                    checked={syncToCalendar}
                    disabled={!user.google_calendar_connected}
                    onChange={setSyncToCalendar}
                  />
                </div>
                <p className="publish-options-card__hint">
                  {user.google_calendar_connected ? (
                    t('Adds an event on {date}', { date: formatShortDate(entryDate) })
                  ) : (
                    <button
                      type="button"
                      className="inline-link"
                      onClick={() => onNavigate('/app/settings?section=connections')}
                    >
                      {t('Connect Google Calendar in Settings')}
                    </button>
                  )}
                </p>
              </section>
            </aside>
          </main>
        </>
      )}

      <ItemDialog
        open={itemDialogOpen}
        item={editedItem}
        pillars={pillars}
        projects={projects}
        onClose={() => setItemDialogOpen(false)}
        onSave={handleSaveItem}
      />

      <Modal
        open={photoTarget !== null}
        title={t('Choose a photo')}
        onClose={() => setPhotoTarget(null)}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              onClick={() => setPhotoTarget(null)}
            >
              {t('Cancel')}
            </button>
            <button
              type="button"
              className="onb-continue-btn"
              data-autofocus
              disabled={readingPhoto}
              onClick={() => fileInputRef.current?.click()}
            >
              {readingPhoto ? t('Preparing photo…') : t('Upload your own')}
            </button>
          </>
        }
      >
        <div className="photo-picker" role="group" aria-label={t('Folio pictures')}>
          {PHOTO_GALLERY.map((photo) => (
            <button
              key={photo.key}
              type="button"
              aria-label={t(photo.label)}
              onClick={() => choosePhoto(photo.key)}
            >
              <img src={photo.src} alt="" />
            </button>
          ))}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void handleUploadPhoto(file)
            e.target.value = ''
          }}
        />
      </Modal>
    </div>
  )
}
