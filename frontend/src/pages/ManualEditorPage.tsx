import {
  useCallback,
  useEffect,
  useRef,
  useState,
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
import type { FolioUser } from '../lib/authApi'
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
import { PHOTO_GALLERY, readPhoto, resolvePhotoSrc } from '../lib/photos'
import { changeTone, compareDay, dayShort, itemPoints } from '../lib/score'

interface ManualEditorPageProps {
  user: FolioUser
  logId?: number
  targetDate?: string
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

interface EditableItem extends ItemDraft {
  key: string
  pillar_name: string
  pillar_theme: PillarTheme
  pillar_weight: number
  project_name: string | null
  is_completed: boolean
}

type BlockType = ArticleBlock['type']

const INSERT_OPTIONS: Array<{ type: BlockType; mark: string; label: string }> = [
  { type: 'paragraph', mark: '¶', label: 'Paragraph' },
  { type: 'h2', mark: 'H2', label: 'Heading' },
  { type: 'h3', mark: 'H3', label: 'Small heading' },
  { type: 'list', mark: '•', label: 'List' },
  { type: 'quote', mark: '“', label: 'Quote' },
  { type: 'code', mark: '{}', label: 'Code' },
  { type: 'photo', mark: '▣', label: 'Photo' },
]

const PLACEHOLDERS: Partial<Record<BlockType, string>> = {
  list: 'One item per line…',
  tasks: 'One item per line…',
  code: 'Paste code…',
}

let keyCounter = 0
function newKey(prefix: string): string {
  keyCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${keyCounter}`
}

function toEditableItem(item: ChecklistItem): EditableItem {
  return {
    key: newKey('item'),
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

function blockText(block: ArticleBlock): string {
  return block.text ?? (block.items ?? []).join('\n')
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
  const entryDate = savedLog?.date ?? targetDate ?? todayIso()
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
  const [saving, setSaving] = useState(false)
  const [polishing, setPolishing] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [showInsertMenu, setShowInsertMenu] = useState(false)

  const [projects, setProjects] = useState<Project[]>([])
  const [itemDialogOpen, setItemDialogOpen] = useState(false)
  const [editedItem, setEditedItem] = useState<EditableItem | null>(null)
  /** Which photo block the picker changes; "new" inserts one. */
  const [photoTarget, setPhotoTarget] = useState<string | null>(null)
  const [readingPhoto, setReadingPhoto] = useState(false)

  const [focusedBlockId, setFocusedBlockId] = useState('b-init')
  const focusRequestRef = useRef<string | null>(null)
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
    setLoading(true)
    setLoadError(null)

    const loadData = async () => {
      const [loadedPillars, { entry, before }] = await Promise.all([
        fetchPillars(signal),
        logId
          ? fetchLogDetail(logId, signal).then((log) => ({ entry: log, before: log }))
          : fetchLogByDate(targetDate ?? todayIso(), signal).then((res) => ({
              entry: res.log,
              before: res.previous,
            })),
      ])
      setPillars(loadedPillars)
      setPrevious({ score: before.previous_score, date: before.previous_date })
      if (!entry) return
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

    loadData()
      .then(() => setDirty(false))
      .catch((err) => {
        if (!signal.aborted) setLoadError(err instanceof Error ? err.message : 'Please try again.')
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [logId, targetDate, reloadCount])

  // Leaving with unsaved text always asks first.
  useEffect(() => {
    if (!dirty) return
    setLeaveGuard(() =>
      askConfirm({
        title: 'Leave without saving?',
        body: 'Your latest changes to this article are not saved yet.',
        confirmLabel: 'Leave',
        cancelLabel: 'Keep writing',
        danger: true,
      }),
    )
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => {
      setLeaveGuard(null)
      window.removeEventListener('beforeunload', warn)
    }
  }, [dirty])

  // A new block takes the cursor.
  useEffect(() => {
    if (!focusRequestRef.current) return
    document.getElementById(`block-${focusRequestRef.current}`)?.focus()
    focusRequestRef.current = null
  }, [blocks])

  const editBlocks = (change: (prev: ArticleBlock[]) => ArticleBlock[]) => {
    setBlocks(change)
    setDirty(true)
  }

  const updateBlock = (id: string, patch: Partial<ArticleBlock>) =>
    editBlocks((prev) => prev.map((block) => (block.id === id ? { ...block, ...patch } : block)))

  const insertBlock = (type: BlockType, imageUrl?: string) => {
    const block: ArticleBlock =
      type === 'photo'
        ? { id: newKey('b'), type, image_url: imageUrl, layout: 'full', caption: '' }
        : { id: newKey('b'), type, text: '' }
    focusRequestRef.current = block.id
    setFocusedBlockId(block.id)
    setShowInsertMenu(false)
    editBlocks((prev) => {
      const index = prev.findIndex((b) => b.id === focusedBlockId)
      if (index === -1) return [...prev, block]
      const current = prev[index]
      // The "/" that opened the menu is a command, not text.
      const text = current.type === 'photo' ? '' : blockText(current).replace(/\/$/, '')
      const next = [...prev]
      if (current.type === 'paragraph' && !text.trim()) next[index] = block
      else {
        if (current.type !== 'photo') next[index] = { ...current, text }
        next.splice(index + 1, 0, block)
      }
      return next
    })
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
    editBlocks((prev) => {
      const rest = prev.filter((block) => block.id !== id)
      return rest.length > 0 ? rest : [{ id: newKey('b'), type: 'paragraph', text: '' }]
    })
    const removed = before.find((block) => block.id === id)
    if (removed && (removed.type === 'photo' || blockText(removed).trim())) {
      toast('Block removed.', 'info', { label: 'Undo', onClick: () => setBlocks(before) })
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
      toast('Select some text in a paragraph first.', 'info')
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

  const handleUploadPhoto = async (file: File) => {
    setReadingPhoto(true)
    try {
      choosePhoto(await readPhoto(file))
    } catch (err) {
      toastError(err, 'Unable to add this photo.')
    } finally {
      setReadingPhoto(false)
    }
  }

  const collectPlainText = () =>
    [dayTitle, leadSubtitle, ...blocks.filter((b) => b.type !== 'photo').map(blockText)]
      .map((text) => text.trim())
      .filter(Boolean)
      .join('\n')

  const handlePolish = async () => {
    const text = collectPlainText()
    if (!text) {
      toast('Write a few lines first.', 'info')
      return
    }
    const before = { blocks, dayTitle, leadSubtitle }
    setPolishing(true)
    try {
      const polished = await polishManualArticle(text)
      if (!dayTitle.trim()) setDayTitle(polished.day_title)
      if (!leadSubtitle.trim()) setLeadSubtitle(polished.lead_subtitle)
      editBlocks((prev) => [
        ...polished.article_blocks.map((block) => ({ ...block, id: newKey('b') })),
        ...prev.filter((block) => block.type === 'photo'),
      ])
      toast('Article polished.', 'done', {
        label: 'Undo',
        onClick: () => {
          setBlocks(before.blocks)
          setDayTitle(before.dayTitle)
          setLeadSubtitle(before.leadSubtitle)
        },
      })
    } catch (err) {
      toastError(err, 'Unable to polish this article.')
    } finally {
      setPolishing(false)
    }
  }

  const handleExtractItems = async () => {
    const text = collectPlainText()
    if (!text) {
      toast('Write something in your article first.', 'info')
      return
    }
    const before = items
    setExtracting(true)
    try {
      const extracted = await extractItemsPreview(text)
      if (extracted.items.length === 0) {
        toast('No accomplishments found in the text.', 'info')
        return
      }
      setItems(extracted.items.map((item) => ({ ...toEditableItem(item), is_completed: true })))
      setDirty(true)
      const count = `${extracted.items.length} ${extracted.items.length === 1 ? 'item' : 'items'}`
      toast(
        extracted.notice || `Found ${count} in your text.`,
        extracted.notice ? 'info' : 'done',
        before.length > 0 ? { label: 'Undo', onClick: () => setItems(before) } : undefined,
      )
    } catch (err) {
      toastError(err, 'Unable to extract items.')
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
      pillar_name: pillar?.name ?? (keepsPillar ? editedItem.pillar_name : 'General'),
      pillar_theme: pillar?.theme ?? (keepsPillar ? editedItem.pillar_theme : ('eng' as const)),
      pillar_weight: pillar?.weight ?? (keepsPillar ? editedItem.pillar_weight : 1),
      project_name: projects.find((p) => p.id === draft.project_id)?.name ?? null,
    }
    setItems((prev) =>
      editedItem
        ? prev.map((item) => (item.key === editedItem.key ? { ...item, ...details } : item))
        : [...prev, { ...details, key: newKey('item'), is_completed: true }],
    )
    setDirty(true)
  }

  const handleRemoveItem = (item: EditableItem) => {
    const before = items
    setItems((prev) => prev.filter((x) => x.key !== item.key))
    setDirty(true)
    toast('Item removed.', 'info', { label: 'Undo', onClick: () => setItems(before) })
  }

  const persist = useCallback(
    async (openAfter: boolean) => {
      const content = {
        day_title: dayTitle.trim() || 'Evening Entry',
        lead_subtitle: leadSubtitle.trim(),
        authoring_mode: 'manual' as const,
        article_blocks: cleanBlocks(blocks),
        items: items.map(({ pillar_id, project_id, title, effort, duration_mins, is_completed }) => ({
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
        toast('There is nothing to save yet.', 'info')
        return
      }
      setSaving(true)
      try {
        const saved = savedLog
          ? await updateDailyLog(savedLog.id, content)
          : await saveManualLog({ ...content, date: entryDate })
        setSavedLog(saved)
        setDirty(false)
        setLeaveGuard(null)

        let syncProblem = ''
        if (syncToCalendar) {
          try {
            onUserUpdated((await syncLogToCalendar(saved.id)).user)
          } catch (err) {
            syncProblem = err instanceof Error ? err.message : 'Google Calendar did not answer.'
          }
        }
        if (syncProblem) toast(`Saved in Folio, but not in Google Calendar. ${syncProblem}`, 'error')
        else toast(syncToCalendar ? 'Saved and stamped into Google Calendar.' : 'Entry saved.')
        if (openAfter) onNavigate(`/app/articles/${saved.id}`)
      } catch (err) {
        toastError(err, 'Unable to save this article.')
      } finally {
        setSaving(false)
      }
    },
    [blocks, dayTitle, entryDate, items, leadSubtitle, onNavigate, onUserUpdated, savedLog, syncToCalendar],
  )

  const handleShortcuts = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const key = e.key.toLowerCase()
    if (key === 's') {
      e.preventDefault()
      if (!saving) void persist(false)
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
    ? 'Saving…'
    : dirty
      ? 'Unsaved changes'
      : savedLog
        ? 'All changes saved'
        : 'New entry'

  // Keeps the text selection while a toolbar button is pressed.
  const keepSelection = (e: MouseEvent) => e.preventDefault()

  const renderTools = (block: ArticleBlock, index: number, name: string) => (
    <div className="block-tools">
      <button
        type="button"
        aria-label={`Move ${name} up`}
        title="Move up"
        disabled={index === 0}
        onClick={() => moveBlock(block.id, -1)}
      >
        ↑
      </button>
      <button
        type="button"
        aria-label={`Move ${name} down`}
        title="Move down"
        disabled={index === blocks.length - 1}
        onClick={() => moveBlock(block.id, 1)}
      >
        ↓
      </button>
      <button
        type="button"
        className="is-danger"
        aria-label={`Remove ${name}`}
        title="Remove"
        onClick={() => removeBlock(block.id)}
      >
        ×
      </button>
    </div>
  )

  const renderBlock = (block: ArticleBlock, index: number): ReactNode => {
    const fieldId = `block-${block.id}`

    if (block.type === 'photo') {
      const figure = blocks.slice(0, index + 1).filter((b) => b.type === 'photo').length
      const isSplit = block.layout === 'split'
      return (
        <div
          key={block.id}
          className="manual-photo-block"
          onFocus={() => setFocusedBlockId(block.id)}
          data-node-id="57:152"
        >
          <div className="manual-photo-block__controls" data-node-id="57:153">
            <span className="manual-photo-block__label">FIG. {String(figure).padStart(2, '0')}</span>
            <div className="manual-photo-block__btns">
              <button
                type="button"
                aria-pressed={!isSplit}
                className={`manual-photo-pill ${isSplit ? '' : 'is-active'}`}
                onClick={() => updateBlock(block.id, { layout: 'full' })}
              >
                Full width
              </button>
              <button
                type="button"
                aria-pressed={isSplit}
                className={`manual-photo-pill ${isSplit ? 'is-active' : ''}`}
                onClick={() => updateBlock(block.id, { layout: 'split' })}
              >
                With notes
              </button>
              <button
                type="button"
                className="manual-photo-pill"
                onClick={() => setPhotoTarget(block.id)}
              >
                Change photo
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
                aria-label="Notes beside the photo"
                placeholder="Notes beside the photo, one per line…"
                value={(block.notes ?? []).join('\n')}
                onValue={(notes) => updateBlock(block.id, { notes: notes.split('\n') })}
              />
            )}
          </div>
          <input
            id={fieldId}
            type="text"
            className="manual-photo-block__caption"
            aria-label="Photo caption"
            placeholder="Add a caption…"
            value={block.caption ?? ''}
            onChange={(e) => updateBlock(block.id, { caption: e.target.value })}
          />
        </div>
      )
    }

    if (block.type === 'h2' || block.type === 'h3') {
      return (
        <div key={block.id} className="manual-heading-row" data-node-id="57:148">
          <span className="manual-heading-tag">{block.type.toUpperCase()}</span>
          <textarea
            id={fieldId}
            rows={1}
            className={`manual-heading-input manual-heading-input--${block.type}`}
            aria-label="Heading"
            placeholder="Heading…"
            value={block.text ?? ''}
            onFocus={() => setFocusedBlockId(block.id)}
            onChange={(e) => updateBlock(block.id, { text: e.target.value.replace(/\n+/g, ' ') })}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              // A heading wraps on its own; Enter goes on to the text under it.
              e.preventDefault()
              insertBlock('paragraph')
            }}
          />
          {renderTools(block, index, 'heading')}
        </div>
      )
    }

    const isQuote = block.type === 'quote'
    const isPlain = block.type === 'paragraph'
    return (
      <div key={block.id} className={isQuote ? 'manual-quote-row' : 'manual-para-row'}>
        {isQuote ? (
          <span className="reader-callout__bar" aria-hidden="true" />
        ) : (
          !isPlain && (
            <span className="manual-heading-tag">
              {block.type === 'code' ? 'CODE' : 'LIST'}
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
          aria-label={isQuote ? 'Quote' : isPlain ? 'Paragraph' : block.type}
          placeholder={
            isQuote
              ? 'A line worth remembering…'
              : (PLACEHOLDERS[block.type] ?? 'Write, or type / to add a block…')
          }
          value={blockText(block)}
          onFocus={() => setFocusedBlockId(block.id)}
          onChange={(e) => {
            const { value } = e.target
            // Only a "/" that starts a word: dates and links must not open the menu.
            if (isPlain) setShowInsertMenu(/(^|\s)\/$/.test(value))
            updateBlock(block.id, { text: value })
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowInsertMenu(false)
          }}
        />
        {renderTools(block, index, isQuote ? 'quote' : 'block')}
      </div>
    )
  }

  return (
    <div className="manual-editor-page" data-node-id="57:97" onKeyDown={handleShortcuts}>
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
              <img src={iconBackArrow} alt="" />
            </span>
            <span>Dump</span>
          </button>
          <span
            className={`editor-save-indicator ${dirty ? 'is-dirty' : ''}`}
            role="status"
            data-node-id="57:104"
          >
            <span className="asset-box asset-box--6" aria-hidden="true">
              <img src={dotSync6} alt="" />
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
            {previewing ? 'Edit' : 'Preview'}
          </button>
          <button
            type="button"
            className="editor-preview-btn"
            title="Ctrl/Cmd + S"
            disabled={saving || !dirty}
            onClick={() => void persist(false)}
          >
            Save
          </button>
          <button
            type="button"
            className="editor-publish-btn"
            disabled={saving || loading || loadError !== null}
            onClick={() => void persist(true)}
            data-node-id="57:115"
          >
            {syncToCalendar ? 'Publish & sync' : 'Publish'}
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
              <p className="reader-hero-eyebrow">PREVIEW · {formatShortDate(entryDate)}</p>
              <h1 className="reader-display-title">{dayTitle || 'Evening Entry'}</h1>
              {leadSubtitle && <p className="reader-lead-subtitle">{leadSubtitle}</p>}
            </header>
            <div className="parsed-divider" />
            <div className="reader-blocks-flow">
              <ArticleBlocks blocks={cleanBlocks(blocks)} />
            </div>
          </article>
        </main>
      ) : (
        <>
          <div
            className="rich-toolbar"
            role="toolbar"
            aria-label="Formatting"
            onMouseDown={keepSelection}
            data-node-id="57:117"
          >
            <button
              type="button"
              className="rich-toolbar__btn rich-toolbar__btn--bold"
              title="Bold (Ctrl/Cmd + B)"
              aria-label="Bold"
              onClick={() => applyInlineFormat('**')}
            >
              B
            </button>
            <button
              type="button"
              className="rich-toolbar__btn rich-toolbar__btn--italic"
              title="Italic (Ctrl/Cmd + I)"
              aria-label="Italic"
              onClick={() => applyInlineFormat('*')}
            >
              I
            </button>
            <button
              type="button"
              className="rich-toolbar__btn rich-toolbar__btn--mono"
              title="Inline code"
              aria-label="Inline code"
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
                {option.type === 'photo' ? '+ Photo' : option.label}
              </button>
            ))}
            <button
              type="button"
              className="rich-toolbar__btn rich-toolbar__btn--ai"
              disabled={polishing}
              onClick={() => void handlePolish()}
            >
              {polishing ? 'Polishing…' : 'Polish with AI'}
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
                {savedLog ? `ENTRY #${String(savedLog.entry_number).padStart(3, '0')}` : 'NEW ENTRY'}
              </p>

              <label className="visually-hidden" htmlFor="manual-day-title">
                Day title
              </label>
              <textarea
                id="manual-day-title"
                rows={1}
                className="manual-sheet__title-input"
                placeholder="Name this day"
                autoComplete="off"
                maxLength={160}
                value={dayTitle}
                onChange={(e) => {
                  setDayTitle(e.target.value.replace(/\n/g, ' '))
                  setDirty(true)
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                  e.preventDefault()
                  document.getElementById('manual-lead-subtitle')?.focus()
                }}
                data-node-id="57:144"
              />

              <label className="visually-hidden" htmlFor="manual-lead-subtitle">
                Lead summary
              </label>
              <textarea
                id="manual-lead-subtitle"
                className="manual-sheet__lead-input"
                rows={1}
                maxLength={320}
                placeholder="Sum it up in a sentence…"
                value={leadSubtitle}
                onChange={(e) => {
                  setLeadSubtitle(e.target.value)
                  setDirty(true)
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
                  <span>Add a heading, photo, quote or list</span>
                </button>
                {showInsertMenu && (
                  <div className="slash-menu-grid" role="group" aria-label="Insert block">
                    {INSERT_OPTIONS.map((option) => (
                      <button
                        key={option.type}
                        type="button"
                        onClick={() => chooseInsert(option.type)}
                      >
                        <strong>{option.mark}</strong> {option.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <aside className="manual-sidebar" data-node-id="57:177">
              <section className={`live-score-card ${changeTone(comparison)}`} data-node-id="57:178">
                <p className="live-score-card__eyebrow">DAY SCORE · FROM THE ITEMS BELOW</p>
                <div className="live-score-card__values">
                  <span className="live-score-card__delta">
                    <AnimatedNumber value={totalPoints} /> pts
                  </span>
                  <span className="live-score-card__pts">
                    {comparison
                      ? dayShort(comparison, entryDate)
                      : dayType === 'normal'
                        ? 'Nothing to compare yet'
                        : 'Not compared'}
                  </span>
                </div>
              </section>

              <section className="manual-checklist-card" data-node-id="57:183">
                <div className="manual-checklist-card__head">
                  <h2 className="manual-checklist-card__title">Accomplished items</h2>
                  <button
                    type="button"
                    className="checklist-add-btn"
                    onClick={() => {
                      setEditedItem(null)
                      setItemDialogOpen(true)
                    }}
                  >
                    + Add
                  </button>
                </div>

                <div className="manual-checklist-card__list">
                  {items.length === 0 && (
                    <p className="manual-checklist-empty">
                      Nothing yet. Add items yourself, or let Folio find them in your text.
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
                            setDirty(true)
                          }}
                        />
                        <span className="checklist-task-card__title">
                          <span className="done-text">{item.title}</span>
                        </span>
                        <span className="checklist-task-card__pts">
                          {pointsOf(item).toFixed(1)} pts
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
                          effort {item.effort}
                          {item.duration_mins ? ` · ${item.duration_mins}m` : ''}
                        </span>
                        <ActionMenu
                          label={`Actions for ${item.title}`}
                          actions={[
                            {
                              label: 'Edit item',
                              onSelect: () => {
                                setEditedItem(item)
                                setItemDialogOpen(true)
                              },
                            },
                            { label: 'Remove', danger: true, onSelect: () => handleRemoveItem(item) },
                          ]}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  className="manual-extract-ai-btn"
                  disabled={extracting}
                  onClick={() => void handleExtractItems()}
                  data-node-id="57:212"
                >
                  {extracting
                    ? 'Reading your text…'
                    : items.length > 0
                      ? 'Replace with items from my text'
                      : 'Find items in my text'}
                </button>
              </section>

              <section className="publish-options-card" data-node-id="57:214">
                <div className="publish-options-card__row">
                  <span className="publish-options-card__label">Sync to Google Calendar</span>
                  <Switch
                    label="Sync to Google Calendar"
                    checked={syncToCalendar}
                    disabled={!user.google_calendar_connected}
                    onChange={setSyncToCalendar}
                  />
                </div>
                <p className="publish-options-card__hint">
                  {user.google_calendar_connected ? (
                    `Adds an event on ${formatShortDate(entryDate)}`
                  ) : (
                    <button
                      type="button"
                      className="inline-link"
                      onClick={() => onNavigate('/app/settings')}
                    >
                      Connect Google Calendar in Settings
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
        title="Choose a photo"
        onClose={() => setPhotoTarget(null)}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              onClick={() => setPhotoTarget(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="onb-continue-btn"
              data-autofocus
              disabled={readingPhoto}
              onClick={() => fileInputRef.current?.click()}
            >
              {readingPhoto ? 'Preparing photo…' : 'Upload your own'}
            </button>
          </>
        }
      >
        <div className="photo-picker" role="group" aria-label="Folio pictures">
          {PHOTO_GALLERY.map((photo) => (
            <button
              key={photo.key}
              type="button"
              aria-label={photo.label}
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
