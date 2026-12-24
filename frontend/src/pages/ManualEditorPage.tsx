import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import imgCardMoodyTulips from '../assets/figma/card-moody-tulips.png'
import imgCardSunburstRisograph from '../assets/figma/card-sunburst-risograph.png'
import imgCardTerrierInClouds from '../assets/figma/card-terrier-in-clouds.png'
import dotSync6 from '../assets/figma/dot-sync-6.svg'
import iconBackArrow from '../assets/figma/icon-back-arrow.svg'
import toggleSwitchOn from '../assets/figma/toggle-switch-on.svg'
import { PillarChip } from '../components/WorkspaceNav'
import type { FolioUser } from '../lib/authApi'
import {
  extractItemsPreview,
  fetchLogByDate,
  fetchLogDetail,
  fetchLogsArchive,
  fetchPillars,
  polishManualArticle,
  saveManualLog,
  updateDailyLog,
  syncLogToCalendar,
  type ArticleBlock,
  type Pillar,
  type PillarTheme,
} from '../lib/folioApi'

interface ManualEditorPageProps {
  user: FolioUser
  logId?: number
  targetDate?: string
  onUserUpdated: (user: FolioUser) => void
  onNavigate: (path: string) => void
}

interface EditableChecklistItem {
  key: string
  pillar_id: number | null
  pillar_name: string
  pillar_theme: PillarTheme
  pillar_weight: number
  title: string
  effort: number
  duration_mins: number | null
  is_completed: boolean
}

const PHOTO_GALLERY = [
  {
    key: 'tulips',
    src: imgCardMoodyTulips,
    defaultCaption:
      'Late-afternoon light on the desk right after the Django test suite turned green · 17:42',
  },
  {
    key: 'sunburst',
    src: imgCardSunburstRisograph,
    defaultCaption: 'Focused evening study sprint & visual notes · 20:10',
  },
  {
    key: 'terrier',
    src: imgCardTerrierInClouds,
    defaultCaption: 'Fresh air walk before closing the notebook · 21:00',
  },
]

function localTodayIso(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function formatEditorEyebrow(isoDate: string, entryNumber: number): string {
  const d = new Date(`${isoDate}T12:00:00`)
  const full = d
    .toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    })
    .toUpperCase()
  return `${full} · ENTRY #${String(entryNumber).padStart(3, '0')} · MANUAL MODE`
}

function formatShortMonDay(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00`)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export default function ManualEditorPage({
  user,
  logId,
  targetDate,
  onUserUpdated,
  onNavigate,
}: ManualEditorPageProps) {
  const [resolvedLogId, setResolvedLogId] = useState<number | null>(logId ?? null)
  const [entryDate, setEntryDate] = useState<string>(targetDate || localTodayIso())
  const [entryNumber, setEntryNumber] = useState<number>(1)
  const [baselineScore, setBaselineScore] = useState<number>(0)
  const [pillars, setPillars] = useState<Pillar[]>([])

  const [dayTitle, setDayTitle] = useState('')
  const [leadSubtitle, setLeadSubtitle] = useState('')
  const [blocks, setBlocks] = useState<ArticleBlock[]>([
    { id: 'b-init-1', type: 'h2', text: '' },
    { id: 'b-init-2', type: 'paragraph', text: '' },
  ])
  const [focusedBlockId, setFocusedBlockId] = useState<string>('b-init-2')
  const [items, setItems] = useState<EditableChecklistItem[]>([])
  const [syncToCalendar, setSyncToCalendar] = useState<boolean>(user.auto_sync_calendar ?? true)
  const [showSlashMenu, setShowSlashMenu] = useState(false)

  const [loading, setLoading] = useState(true)
  const [savingStatus, setSavingStatus] = useState('Draft · Ready')
  const [publishing, setPublishing] = useState(false)
  const [polishing, setPolishing] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const addItemDialogRef = useRef<HTMLDialogElement | null>(null)
  const addDialogTitleId = useId()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const replacePhotoBlockIdRef = useRef<string | null>(null)

  const [newItemTitle, setNewItemTitle] = useState('')
  const [newItemPillarId, setNewItemPillarId] = useState<number | ''>('')
  const [newItemEffort, setNewItemEffort] = useState(3)
  const [newItemDuration, setNewItemDuration] = useState('45')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)

    const loadData = async () => {
      const [loadedPillars, archiveMeta] = await Promise.all([
        fetchPillars(controller.signal),
        fetchLogsArchive({ range: '30d' }, controller.signal),
      ])
      setPillars(loadedPillars)
      if (loadedPillars[0]) {
        setNewItemPillarId(loadedPillars[0].id)
      }
      setBaselineScore(archiveMeta.summary.baseline_28d)
      setEntryNumber(archiveMeta.summary.total_dumps + 1)

      if (logId) {
        const detail = await fetchLogDetail(logId, controller.signal)
        hydrateFromLog(detail)
      } else {
        const byDate = await fetchLogByDate(targetDate || localTodayIso(), controller.signal)
        if (byDate.exists && byDate.log) {
          hydrateFromLog(byDate.log)
        }
      }
    }

    const hydrateFromLog = (detail: Awaited<ReturnType<typeof fetchLogDetail>>) => {
      setResolvedLogId(detail.id)
      setEntryDate(detail.date)
      setEntryNumber(detail.entry_number)
      if (detail.baseline_score > 0) {
        setBaselineScore(detail.baseline_score)
      }
      setDayTitle(detail.day_title)
      setLeadSubtitle(detail.lead_subtitle)
      if (detail.blocks.length > 0) {
        setBlocks(detail.blocks)
        setFocusedBlockId(detail.blocks[0].id)
      }
      setItems(
        detail.items.map((it, idx) => ({
          key: `item-${it.id ?? idx}`,
          pillar_id: it.pillar_id,
          pillar_name: it.pillar_name,
          pillar_theme: it.pillar_theme,
          pillar_weight: it.pillar_weight,
          title: it.title,
          effort: it.effort,
          duration_mins: it.duration_mins,
          is_completed: it.is_completed,
        })),
      )
      setSavingStatus('Draft · Saved just now')
    }

    loadData()
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })

    return () => controller.abort()
  }, [logId, targetDate])

  const liveTotalPts =
    Math.round(
      items.reduce(
        (sum, it) => (it.is_completed ? sum + it.effort * it.pillar_weight : sum),
        0,
      ) * 10,
    ) / 10

  const liveDeltaPercent =
    baselineScore > 0
      ? Math.round(((liveTotalPts - baselineScore) / baselineScore) * 1000) / 10
      : 0

  const insertBlock = (type: ArticleBlock['type'], imageKey = 'tulips') => {
    const newId = `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    let newBlock: ArticleBlock
    if (type === 'photo') {
      const preset = PHOTO_GALLERY.find((g) => g.key === imageKey) ?? PHOTO_GALLERY[0]
      newBlock = {
        id: newId,
        type: 'photo',
        image_url: preset.key,
        layout: 'full',
        caption: preset.defaultCaption,
      }
    } else if (type === 'list' || type === 'tasks') {
      newBlock = {
        id: newId,
        type,
        text: '',
        items: [],
      }
    } else {
      newBlock = {
        id: newId,
        type,
        text: '',
      }
    }

    setBlocks((prev) => {
      const idx = prev.findIndex((b) => b.id === focusedBlockId)
      if (idx === -1) return [...prev, newBlock]
      const copy = [...prev]
      copy.splice(idx + 1, 0, newBlock)
      return copy
    })
    setFocusedBlockId(newId)
    setShowSlashMenu(false)
    setSavingStatus('Draft · Unsaved edits')
  }

  const applyInlineFormat = (wrapper: '**' | '*' | '`') => {
    setBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== focusedBlockId || b.type === 'photo') return b
        const current = b.text ?? ''
        return {
          ...b,
          text: current ? `${current} ${wrapper}text${wrapper}` : `${wrapper}text${wrapper}`,
        }
      }),
    )
    setSavingStatus('Draft · Unsaved edits')
  }

  const updateBlock = (id: string, patch: Partial<ArticleBlock>) => {
    setBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== id) return b
        const updated = { ...b, ...patch }
        if ((updated.type === 'list' || updated.type === 'tasks') && typeof patch.text === 'string') {
          updated.items = patch.text
            .split('\n')
            .map((line) => line.replace(/^[-*•]\s*/, '').trim())
            .filter(Boolean)
        }
        return updated
      }),
    )
    setSavingStatus('Draft · Unsaved edits')
  }

  const removeBlock = (id: string) => {
    setBlocks((prev) => (prev.length <= 1 ? prev : prev.filter((b) => b.id !== id)))
    setSavingStatus('Draft · Unsaved edits')
  }

  const cyclePhotoPreset = (blockId: string, currentUrl?: string) => {
    const idx = PHOTO_GALLERY.findIndex((p) => p.key === currentUrl)
    const next = PHOTO_GALLERY[(idx + 1) % PHOTO_GALLERY.length]
    updateBlock(blockId, { image_url: next.key })
  }

  const handleUploadCustomPhoto = (file: File) => {
    const targetId = replacePhotoBlockIdRef.current
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : ''
      if (!dataUrl) return
      if (targetId) {
        updateBlock(targetId, { image_url: dataUrl })
        replacePhotoBlockIdRef.current = null
      } else {
        insertBlock('photo', dataUrl)
      }
    }
    reader.readAsDataURL(file)
  }

  const collectPlainText = (): string => {
    const lines = [
      dayTitle,
      leadSubtitle,
      ...blocks.map((b) => (b.type === 'photo' ? b.caption || '' : b.text || '')),
    ]
    return lines.map((s) => s.trim()).filter(Boolean).join('. ')
  }

  const handlePolishWithAi = async () => {
    const prose = collectPlainText()
    if (!prose) {
      setError('Write a few notes in the sheet before polishing with AI.')
      return
    }
    setPolishing(true)
    setError(null)
    try {
      const polished = await polishManualArticle(prose)
      if (!dayTitle.trim()) setDayTitle(polished.day_title)
      if (!leadSubtitle.trim()) setLeadSubtitle(polished.lead_subtitle)
      const photoBlocks = blocks.filter((b) => b.type === 'photo')
      setBlocks([...polished.article_blocks, ...photoBlocks])
      setSavingStatus('Draft · Polished with AI')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to polish article.')
    } finally {
      setPolishing(false)
    }
  }

  const handleAutoExtractItems = async () => {
    const prose = collectPlainText()
    if (!prose) {
      setError('Write some notes in your article first so Folio can extract accomplished items.')
      return
    }
    setExtracting(true)
    setError(null)
    try {
      const extracted = await extractItemsPreview(prose)
      if (!dayTitle.trim() && extracted.suggested_title) {
        setDayTitle(extracted.suggested_title)
      }
      setItems(
        extracted.items.map((it, idx) => ({
          key: `ext-${Date.now()}-${idx}`,
          pillar_id: it.pillar_id,
          pillar_name: it.pillar_name,
          pillar_theme: it.pillar_theme,
          pillar_weight: it.pillar_weight,
          title: it.title,
          effort: it.effort,
          duration_mins: it.duration_mins,
          is_completed: true,
        })),
      )
      setSavingStatus('Draft · Items extracted')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to extract items.')
    } finally {
      setExtracting(false)
    }
  }

  const handleAddManualItem = (e: FormEvent) => {
    e.preventDefault()
    if (!newItemTitle.trim()) return
    const p =
      pillars.find((pl) => pl.id === newItemPillarId) ??
      pillars[0] ?? {
        id: null,
        name: 'General',
        theme: 'eng' as PillarTheme,
        weight: 1.0,
      }
    const durNum = Number(newItemDuration)
    setItems((prev) => [
      ...prev,
      {
        key: `manual-${Date.now()}`,
        pillar_id: p.id,
        pillar_name: p.name,
        pillar_theme: p.theme,
        pillar_weight: p.weight,
        title: newItemTitle.trim(),
        effort: newItemEffort,
        duration_mins: durNum > 0 ? durNum : null,
        is_completed: true,
      },
    ])
    setNewItemTitle('')
    setSavingStatus('Draft · Unsaved edits')
    addItemDialogRef.current?.close()
  }

  const persistEntry = async (openPreviewAfter: boolean) => {
    setPublishing(true)
    setError(null)
    try {
      const cleanBlocks = blocks.filter(
        (b) => b.type === 'photo' || Boolean((b.text ?? '').trim()),
      )
      const itemsPayload = items.map((it) => ({
        pillar_id: it.pillar_id,
        title: it.title,
        effort: it.effort,
        duration_mins: it.duration_mins,
        is_completed: it.is_completed,
      }))

      let savedLogId = resolvedLogId
      if (resolvedLogId) {
        const updated = await updateDailyLog(resolvedLogId, {
          day_title: dayTitle.trim() || 'Evening Entry',
          lead_subtitle: leadSubtitle.trim(),
          authoring_mode: 'manual',
          article_blocks: cleanBlocks,
          items: itemsPayload,
          is_published: true,
        })
        savedLogId = updated.id
        if (syncToCalendar) {
          const synced = await syncLogToCalendar(updated.id)
          onUserUpdated(synced.user)
        }
      } else {
        const created = await saveManualLog({
          date: entryDate,
          authoring_mode: 'manual',
          day_title: dayTitle.trim() || 'Evening Entry',
          lead_subtitle: leadSubtitle.trim(),
          article_blocks: cleanBlocks,
          items: itemsPayload,
          is_published: true,
          sync_to_calendar: syncToCalendar,
        })
        savedLogId = created.id
        setResolvedLogId(created.id)
      }

      setSavingStatus('Draft · Saved just now')
      if (openPreviewAfter && savedLogId) {
        onNavigate(`/app/articles/${savedLogId}`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save manual article.')
    } finally {
      setPublishing(false)
    }
  }

  const resolveEditorPhoto = (url?: string): string => {
    if (!url || url === 'tulips') return imgCardMoodyTulips
    if (url === 'sunburst') return imgCardSunburstRisograph
    if (url === 'terrier') return imgCardTerrierInClouds
    return url
  }

  return (
    <div className="manual-editor-page" data-node-id="57:97">
      {/* Editor Top Bar (Figma node 57:98) */}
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

          <span className="editor-save-indicator" role="status" data-node-id="57:104">
            <span className="asset-box asset-box--6" aria-hidden="true">
              <img src={dotSync6} alt="" />
            </span>
            <span>{savingStatus}</span>
          </span>
        </div>

        <div className="editor-mode-switch" data-node-id="57:107">
          <button
            type="button"
            className="editor-mode-switch__tab"
            onClick={() => onNavigate(`/app?date=${entryDate}`)}
            data-node-id="57:108"
          >
            ✦ AI Brain-Dump
          </button>
          <button
            type="button"
            className="editor-mode-switch__tab is-active"
            aria-current="page"
            data-node-id="57:110"
          >
            ¶ Write manually
          </button>
        </div>

        <div className="editor-topbar__actions" data-node-id="57:112">
          <button
            type="button"
            className="editor-preview-btn"
            disabled={publishing}
            onClick={() => void persistEntry(true)}
            data-node-id="57:113"
          >
            Preview
          </button>
          <button
            type="button"
            className="editor-publish-btn"
            disabled={publishing}
            onClick={() => void persistEntry(true)}
            data-node-id="57:115"
          >
            {publishing ? 'Publishing…' : syncToCalendar ? 'Publish & Sync' : 'Publish Entry'}
          </button>
        </div>
      </header>

      {/* Rich Formatting Toolbar (Figma node 57:117) */}
      <div
        className="rich-toolbar"
        role="toolbar"
        aria-label="Article formatting controls"
        data-node-id="57:117"
      >
        <button
          type="button"
          className="rich-toolbar__btn rich-toolbar__btn--mono"
          onClick={() => insertBlock('h2')}
        >
          H2
        </button>
        <button
          type="button"
          className="rich-toolbar__btn rich-toolbar__btn--mono"
          onClick={() => insertBlock('h3')}
        >
          H3
        </button>
        <span className="rich-toolbar__sep" aria-hidden="true" />
        <button
          type="button"
          className="rich-toolbar__btn rich-toolbar__btn--bold"
          onClick={() => applyInlineFormat('**')}
        >
          B
        </button>
        <button
          type="button"
          className="rich-toolbar__btn rich-toolbar__btn--italic"
          onClick={() => applyInlineFormat('*')}
        >
          I
        </button>
        <button
          type="button"
          className="rich-toolbar__btn rich-toolbar__btn--mono"
          onClick={() => insertBlock('code')}
        >
          Code
        </button>
        <span className="rich-toolbar__sep" aria-hidden="true" />
        <button
          type="button"
          className="rich-toolbar__btn"
          onClick={() => insertBlock('list')}
        >
          • List
        </button>
        <button
          type="button"
          className="rich-toolbar__btn"
          onClick={() => insertBlock('tasks')}
        >
          ☑ Tasks
        </button>
        <button
          type="button"
          className="rich-toolbar__btn"
          onClick={() => insertBlock('quote')}
        >
          “ Quote
        </button>
        <span className="rich-toolbar__sep" aria-hidden="true" />
        <button
          type="button"
          className="rich-toolbar__btn rich-toolbar__btn--photo"
          onClick={() => insertBlock('photo', 'tulips')}
        >
          + Photo
        </button>
        <button
          type="button"
          className="rich-toolbar__btn rich-toolbar__btn--ai"
          disabled={polishing}
          onClick={() => void handlePolishWithAi()}
        >
          {polishing ? '✦ Polishing…' : '✦ Polish with AI'}
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="visually-hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) handleUploadCustomPhoto(f)
          e.target.value = ''
        }}
      />

      {loading ? (
        <main className="studio-loading">
          <p className="eyebrow-mono">PREPARING MANUAL EDITOR…</p>
        </main>
      ) : (
        <main className="manual-workspace" data-node-id="57:141">
          {error && (
            <p className="studio-alert studio-alert--full" role="alert">
              {error}
            </p>
          )}

          {/* 820px Manual Article Editor Sheet (Figma node 57:142) */}
          <section className="manual-sheet" data-node-id="57:142">
            <p className="manual-sheet__eyebrow" data-node-id="57:143">
              {formatEditorEyebrow(entryDate, entryNumber)}
            </p>

            <label className="visually-hidden" htmlFor="manual-day-title">
              Day title
            </label>
            <input
              id="manual-day-title"
              type="text"
              className="manual-sheet__title-input"
              placeholder="Tests Before Rain"
              value={dayTitle}
              onChange={(e) => {
                setDayTitle(e.target.value)
                setSavingStatus('Draft · Unsaved edits')
              }}
              data-node-id="57:144"
            />

            <label className="visually-hidden" htmlFor="manual-lead-subtitle">
              Lead summary
            </label>
            <textarea
              id="manual-lead-subtitle"
              className="manual-sheet__lead-input"
              rows={2}
              placeholder="Locking down the Django baseline serializer, pushing through 35 NMT math problems, and beating the storm on a 5km run."
              value={leadSubtitle}
              onChange={(e) => {
                setLeadSubtitle(e.target.value)
                setSavingStatus('Draft · Unsaved edits')
              }}
              data-node-id="57:146"
            />

            <div className="parsed-divider" data-node-id="57:147" />

            <div className="manual-blocks-list">
              {blocks.map((block, index) => {
                if (block.type === 'photo') {
                  const figNumber = String(
                    blocks.slice(0, index + 1).filter((b) => b.type === 'photo').length,
                  ).padStart(2, '0')
                  return (
                    <div
                      key={block.id}
                      className="manual-photo-block"
                      onClick={() => setFocusedBlockId(block.id)}
                      data-node-id="57:152"
                    >
                      <div className="manual-photo-block__controls" data-node-id="57:153">
                        <span className="manual-photo-block__label">
                          IMAGE BLOCK · FIG. {figNumber}
                        </span>
                        <div className="manual-photo-block__btns">
                          <button
                            type="button"
                            className={`manual-photo-pill ${
                              (block.layout ?? 'full') === 'full' ? 'is-active' : ''
                            }`}
                            onClick={() => updateBlock(block.id, { layout: 'full' })}
                          >
                            Full width
                          </button>
                          <button
                            type="button"
                            className={`manual-photo-pill ${
                              block.layout === 'split' ? 'is-active' : ''
                            }`}
                            onClick={() => updateBlock(block.id, { layout: 'split' })}
                          >
                            Split
                          </button>
                          <button
                            type="button"
                            className="manual-photo-pill"
                            onClick={() => cyclePhotoPreset(block.id, block.image_url)}
                            onDoubleClick={() => {
                              replacePhotoBlockIdRef.current = block.id
                              fileInputRef.current?.click()
                            }}
                            title="Click to cycle gallery photo, double-click to upload file"
                          >
                            Replace
                          </button>
                          <button
                            type="button"
                            className="manual-photo-pill manual-photo-pill--danger"
                            onClick={() => removeBlock(block.id)}
                          >
                            Remove
                          </button>
                        </div>
                      </div>

                      <div
                        className={`manual-photo-block__preview ${
                          block.layout === 'split' ? 'is-split' : ''
                        }`}
                      >
                        <img src={resolveEditorPhoto(block.image_url)} alt={block.caption || ''} />
                        {block.layout === 'split' && (
                          <textarea
                            className="manual-photo-block__split-notes"
                            rows={5}
                            placeholder="Side notes alongside split figure (one bullet per line)…"
                            value={(block.notes ?? []).join('\n')}
                            onChange={(e) =>
                              updateBlock(block.id, {
                                notes: e.target.value.split('\n').filter(Boolean),
                              })
                            }
                          />
                        )}
                      </div>

                      <input
                        type="text"
                        className="manual-photo-block__caption"
                        aria-label={`Figure ${figNumber} caption`}
                        placeholder="Caption: Late-afternoon light on the desk…"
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
                      <input
                        type="text"
                        className={`manual-heading-input manual-heading-input--${block.type}`}
                        aria-label={`${block.type.toUpperCase()} subtopic heading`}
                        placeholder="Subtopic heading…"
                        value={block.text ?? ''}
                        onFocus={() => setFocusedBlockId(block.id)}
                        onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                      />
                      {blocks.length > 1 && (
                        <button
                          type="button"
                          className="manual-block-del"
                          aria-label="Delete heading block"
                          onClick={() => removeBlock(block.id)}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  )
                }

                if (block.type === 'quote') {
                  return (
                    <div key={block.id} className="manual-quote-row">
                      <span className="reader-callout__bar" aria-hidden="true" />
                      <textarea
                        className="manual-quote-input"
                        rows={2}
                        aria-label="Pull quote"
                        placeholder="Pull-quote or key takeaway…"
                        value={block.text ?? ''}
                        onFocus={() => setFocusedBlockId(block.id)}
                        onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                      />
                      <button
                        type="button"
                        className="manual-block-del"
                        aria-label="Delete quote block"
                        onClick={() => removeBlock(block.id)}
                      >
                        ×
                      </button>
                    </div>
                  )
                }

                return (
                  <div key={block.id} className="manual-para-row">
                    {block.type !== 'paragraph' && (
                      <span className="manual-heading-tag">{block.type.toUpperCase()}</span>
                    )}
                    <textarea
                      className={`manual-para-input ${
                        block.type === 'code' ? 'manual-para-input--code' : ''
                      }`}
                      rows={block.type === 'paragraph' ? 3 : 4}
                      aria-label={`${block.type} block`}
                      placeholder={
                        block.type === 'list' || block.type === 'tasks'
                          ? 'One item per line…'
                          : 'Write your evening narrative… (type / at the end to insert a block)'
                      }
                      value={block.text ?? ((block.items ?? []).join('\n'))}
                      onFocus={() => setFocusedBlockId(block.id)}
                      onChange={(e) => {
                        const val = e.target.value
                        if (val.endsWith('/')) {
                          setShowSlashMenu(true)
                        }
                        updateBlock(block.id, { text: val })
                      }}
                    />
                    {blocks.length > 1 && (
                      <button
                        type="button"
                        className="manual-block-del"
                        aria-label="Delete block"
                        onClick={() => removeBlock(block.id)}
                      >
                        ×
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Slash Command Block Inserter (Figma node 57:173) */}
            <div className="slash-prompt-wrap">
              <button
                type="button"
                className="slash-prompt-bar"
                aria-expanded={showSlashMenu}
                onClick={() => setShowSlashMenu((prev) => !prev)}
                data-node-id="57:173"
              >
                <span className="slash-keycap">/</span>
                <span>
                  Type / or click to insert a subtopic heading, photo, quote, or checklist block…
                </span>
              </button>

              {showSlashMenu && (
                <div className="slash-menu-grid" role="group" aria-label="Insert block">
                  <button type="button" onClick={() => insertBlock('h2')}>
                    <strong>H2</strong> Subtopic heading
                  </button>
                  <button type="button" onClick={() => insertBlock('paragraph')}>
                    <strong>¶</strong> Paragraph
                  </button>
                  <button type="button" onClick={() => insertBlock('quote')}>
                    <strong>“</strong> Editorial quote
                  </button>
                  <button type="button" onClick={() => insertBlock('photo', 'tulips')}>
                    <strong>▣</strong> Inline photo figure
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      replacePhotoBlockIdRef.current = null
                      fileInputRef.current?.click()
                      setShowSlashMenu(false)
                    }}
                  >
                    <strong>↑</strong> Upload custom photo
                  </button>
                  <button type="button" onClick={() => insertBlock('list')}>
                    <strong>•</strong> Bullet list
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* 376px Manual Editor Sidebar (Figma node 57:177) */}
          <aside className="manual-sidebar" data-node-id="57:177">
            <section className="live-score-card" data-node-id="57:178">
              <p className="live-score-card__eyebrow">LIVE DAY SCORE · FROM ITEMS BELOW</p>
              <div className="live-score-card__values">
                <span className="live-score-card__delta">
                  {baselineScore > 0
                    ? `${liveDeltaPercent >= 0 ? '+' : ''}${liveDeltaPercent.toFixed(1)}%`
                    : `${liveTotalPts.toFixed(1)} pts`}
                </span>
                <span className="live-score-card__pts">
                  {liveTotalPts.toFixed(1)} / {(baselineScore || liveTotalPts || 0).toFixed(1)} pts
                </span>
              </div>
            </section>

            <section className="manual-checklist-card" data-node-id="57:183">
              <div className="manual-checklist-card__head">
                <h2 className="manual-checklist-card__title">Accomplished items</h2>
                <button
                  type="button"
                  className="checklist-add-btn"
                  onClick={() => addItemDialogRef.current?.showModal()}
                >
                  + Add
                </button>
              </div>

              <div className="manual-checklist-card__list">
                {items.length === 0 ? (
                  <p className="manual-checklist-empty">
                    No items yet — add manually or auto-extract from your article text below.
                  </p>
                ) : (
                  items.map((item) => {
                    const pts = Math.round(item.effort * item.pillar_weight * 10) / 10
                    return (
                      <div key={item.key} className="manual-item-tile">
                        <div className="manual-item-tile__top">
                          <span className="manual-item-tile__title">{item.title}</span>
                          <button
                            type="button"
                            className="checklist-remove-btn"
                            aria-label={`Remove ${item.title}`}
                            onClick={() =>
                              setItems((prev) => prev.filter((x) => x.key !== item.key))
                            }
                          >
                            ×
                          </button>
                        </div>
                        <div className="manual-item-tile__meta">
                          <PillarChip
                            name={item.pillar_name}
                            weight={item.pillar_weight}
                            theme={item.pillar_theme}
                            size="xs"
                            shortName
                          />
                          <span className="manual-item-tile__pts">{pts.toFixed(1)} pts</span>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>

              <button
                type="button"
                className="manual-extract-ai-btn"
                disabled={extracting}
                onClick={() => void handleAutoExtractItems()}
                data-node-id="57:212"
              >
                {extracting ? '✦ Extracting items…' : '✦ Auto-extract items from my text'}
              </button>
            </section>

            <section className="publish-options-card" data-node-id="57:214">
              <div className="publish-options-card__row">
                <span className="publish-options-card__label">Sync to Google Calendar</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={syncToCalendar}
                  aria-label="Sync to Google Calendar"
                  className={`folio-switch-btn ${syncToCalendar ? 'is-on' : 'is-off'}`}
                  onClick={() => setSyncToCalendar((prev) => !prev)}
                >
                  {syncToCalendar ? (
                    <span className="asset-box asset-box--switch" aria-hidden="true">
                      <img src={toggleSwitchOn} alt="" />
                    </span>
                  ) : (
                    <span className="folio-switch-off-track" aria-hidden="true">
                      <span className="folio-switch-off-thumb" />
                    </span>
                  )}
                </button>
              </div>
              <p className="publish-options-card__hint">
                Saves to Folio — Daily Log on {formatShortMonDay(entryDate)}
              </p>
            </section>
          </aside>
        </main>
      )}

      {/* Add Item Dialog */}
      <dialog
        ref={addItemDialogRef}
        className="folio-dialog"
        aria-labelledby={addDialogTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <form className="folio-dialog__body" onSubmit={handleAddManualItem}>
          <h1 id={addDialogTitleId} className="folio-dialog__title">
            Add accomplished item
          </h1>
          <div className="auth-field">
            <label className="auth-label" htmlFor="med-item-title">
              Item title
            </label>
            <input
              id="med-item-title"
              type="text"
              className="auth-input"
              placeholder="e.g. DRF serializer tests for DailyLog"
              required
              autoFocus
              value={newItemTitle}
              onChange={(e) => setNewItemTitle(e.target.value)}
            />
          </div>
          <div className="folio-dialog__row">
            <div className="auth-field">
              <label className="auth-label" htmlFor="med-item-pillar">
                Focus Pillar
              </label>
              <select
                id="med-item-pillar"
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
              <label className="auth-label" htmlFor="med-item-effort">
                Effort
              </label>
              <select
                id="med-item-effort"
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
              <label className="auth-label" htmlFor="med-item-dur">
                Minutes
              </label>
              <input
                id="med-item-dur"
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
              onClick={() => addItemDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="onb-continue-btn">
              Add item
            </button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
