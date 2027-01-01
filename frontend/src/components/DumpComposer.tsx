import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'

import iconAdd from '../assets/figma/icon-add.svg'
import iconParseSubmit from '../assets/figma/icon-parse-submit.svg'
import iconVoice from '../assets/figma/icon-voice.svg'
import type { ChecklistItem, DayFile, DayNote, Pillar } from '../lib/folioApi'
import { many, t } from '../lib/i18n'
import { useKeyboardDock } from '../lib/keyboardDock'
import { takeOff, type Takeoff } from '../lib/noteSheet'
import { SpokenLayer } from '../lib/spokenLayer'
import { useDictation } from '../lib/useDictation'
import { useFileDrop } from '../lib/useFileDrop'
import { pastedImages } from '../lib/photos'
import { FilePrints } from './DayFiles'
import { DayNotes } from './DayNotes'
import { PillarMenu } from './PillarMenu'

interface DumpComposerProps {
  id: string
  label: string
  placeholder: string
  rows: number
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  submitLabel: string
  busy: boolean
  /** Stops the AI; the text comes back into the field. */
  onStop: () => void
  /** Photos and files that wait to be sent, and how many are still on their way to the server. */
  files: DayFile[]
  sendingFiles: number
  /** The day has room for more of them. */
  hasRoomForFiles: boolean
  onAddFiles: (files: File[]) => void
  onRemoveFile: (file: DayFile) => Promise<void>
  /** Adds them to an entry that is there already, without words and the AI. */
  onSendFiles?: () => void
  pillars: Pillar[]
  /** What is done on this day already. */
  items: ChecklistItem[]
  onNavigate: (path: string) => void
  /** Long notes turn the bar into a big sheet, and the page makes room for it. */
  onBigChange: (big: boolean) => void
  /** The bar is small again as soon as the notes are sent. */
  shrinksWhenSent?: boolean
  /** Lines kept earlier today. They lie on a sheet behind the bar and are sent together with it. */
  notes: DayNote[]
  /** Keeps the text as such a line, without the AI. */
  onKeep: () => void
  keeping: boolean
  /** By day the main button keeps the text too: an entry is written in the evening. */
  onlyKeeps: boolean
  onRemoveNote: (note: DayNote) => void
  onEditNote: (note: DayNote, text: string) => void
  /** Extra actions on the left side of the toolbar. */
  children?: ReactNode
}

/** Prompt bar shared by the empty (01) and the filled (02) Dump screens. */
export function DumpComposer({
  id,
  label,
  placeholder,
  rows,
  value,
  onChange,
  onSubmit,
  submitLabel,
  busy,
  onStop,
  files,
  sendingFiles,
  hasRoomForFiles,
  onAddFiles,
  onRemoveFile,
  onSendFiles,
  pillars,
  items,
  onNavigate,
  onBigChange,
  shrinksWhenSent = false,
  notes,
  onKeep,
  keeping,
  onlyKeeps,
  onRemoveNote,
  onEditNote,
  children,
}: DumpComposerProps) {
  const cardRef = useRef<HTMLFormElement | null>(null)
  const fieldRef = useRef<HTMLTextAreaElement | null>(null)
  const spokenRef = useRef<SpokenLayer | null>(null)
  const dictation = useDictation(fieldRef, spokenRef, onChange)
  useTypingAnywhere(fieldRef, !busy)
  const takeoffRef = useRef<Takeoff | null>(null)
  const [long, setLong] = useState(false)
  const { docked, release } = useKeyboardDock(cardRef, !busy)
  const big = long && !docked && !(busy && shrinksWhenSent)

  const handleLines = useCallback((lines: number) => {
    const most = window.innerHeight < 740 ? 4 : 7
    // A line of slack, so that editing at the border does not make it jump back and forth.
    setLong((now) => lines > (now ? most - 1 : most))
  }, [])

  useSmoothHeight(cardRef, `${notes.length} ${files.length + sendingFiles} ${value}`, big, docked)

  useLayoutEffect(() => {
    onBigChange(big)
  }, [big, onBigChange])
  useEffect(() => () => onBigChange(false), [onBigChange])

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const canAddFiles = hasRoomForFiles && !busy
  const { over, dropProps } = useFileDrop(canAddFiles, (data) => [...data.files], onAddFiles)
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0
  /** Nothing has to be written about files, so by day they join the entry too. */
  const onlyFiles = Boolean(onSendFiles) && files.length > 0 && wordCount === 0 && (onlyKeeps || notes.length === 0)
  const mainLabel = onlyKeeps && !onlyFiles ? t('Keep it as a note for the evening') : submitLabel
  const cannotSend =
    keeping || sendingFiles > 0 || (wordCount === 0 && !onlyFiles && (onlyKeeps || notes.length === 0))

  const send = () => {
    if (sendingFiles > 0) return
    if (onlyFiles) return onSendFiles?.()
    if (onlyKeeps) return keep()
    dictation.finish()
    if (docked) {
      // The island (lib/dumpIsland.ts) starts from where the bar stands on the page.
      flushSync(release)
      fieldRef.current?.blur()
    }
    onSubmit()
  }

  const keep = () => {
    dictation.finish()
    if (!keeping) takeoffRef.current = takeOff(fieldRef.current)
    onKeep()
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    send()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      send()
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      // Always: nobody means to save the page as a file here.
      e.preventDefault()
      keep()
    }
  }

  return (
    <>
      <DayNotes notes={notes} busy={busy} brief={big} onRemove={onRemoveNote} onEdit={onEditNote} takeoffRef={takeoffRef} />
      <form
        ref={cardRef}
        className={`dump-composer-card ${busy ? 'is-busy' : ''} ${big ? 'is-big' : ''} ${docked ? 'is-docked' : ''} ${over ? 'is-over' : ''}`}
        aria-busy={busy}
        data-node-id="4:28"
        onSubmit={handleSubmit}
        {...dropProps}
        onPaste={(e) => {
          const pictures = pastedImages(e.clipboardData)
          if (pictures.length === 0 || !canAddFiles) return
          e.preventDefault()
          onAddFiles(pictures)
        }}
        onMouseDown={(e) => {
          // A press on a button must not close the keyboard: the button would move away from under it.
          if (docked && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault()
        }}
      >
        <PromptField
          id={id}
          label={label}
          placeholder={
            dictation.listening
              ? t('I’m listening. Say what you did…')
              : notes.length > 0
                ? t('Anything else?')
                : placeholder
          }
          fieldRef={fieldRef}
          spokenRef={spokenRef}
          speaking={dictation.listening}
          rows={rows}
          value={value}
          readOnly={busy}
          onChange={onChange}
          onKeyDown={handleKeyDown}
          big={big}
          onLines={handleLines}
        >
          <FilePrints files={files} sending={sendingFiles} disabled={busy} onRemove={onRemoveFile} />
        </PromptField>

        <div className="dump-composer-toolbar" data-node-id="4:32">
          <div className="dump-composer-left" data-node-id="4:33">
            <button
              type="button"
              className="dump-icon-btn"
              title={t('Add photos or files, or drop them here')}
              aria-label={t('Add photos or files')}
              disabled={!canAddFiles}
              onClick={() => fileInputRef.current?.click()}
              data-node-id="4:34"
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img className="icon" src={iconAdd} alt="" />
              </span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                const picked = [...(e.target.files ?? [])]
                e.target.value = ''
                if (picked.length) onAddFiles(picked)
              }}
            />

            <PillarMenu pillars={pillars} items={items} onNavigate={onNavigate} />

            {children && (
              <span className="dump-toolbar-divider" aria-hidden="true" data-node-id="57:92" />
            )}
            {children}
          </div>

          <div className="dump-composer-right" data-node-id="4:41">
            <span className="dump-word-count" data-node-id="4:42">
              {many(wordCount, '{n} word', '{n} words')}
            </span>

            {wordCount > 0 && !onlyKeeps && (
              <button
                type="button"
                className="dump-keep-btn"
                title={t('Keep it as a note for the evening (Ctrl/Cmd + S)')}
                disabled={busy || keeping}
                onClick={keep}
              >
                {t('Keep')}
              </button>
            )}

            <button
              type="button"
              className={`dump-icon-btn dump-voice-btn ${dictation.listening ? 'is-listening' : ''} ${
                dictation.hearing ? 'is-hearing' : ''
              }`}
              aria-label={dictation.listening ? t('Stop dictation') : t('Dictate')}
              aria-pressed={dictation.listening}
              title={dictation.listening ? t('Stop dictation') : t('Dictate')}
              disabled={busy}
              onClick={dictation.toggle}
              data-node-id="4:43"
            >
              {dictation.listening ? (
                <span className="voice-bars" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              ) : (
                <span className="asset-box asset-box--18" aria-hidden="true">
                  <img className="icon" src={iconVoice} alt="" />
                </span>
              )}
            </button>

            {busy ? (
              <button
                type="button"
                className="dump-parse-submit-btn"
                aria-label={t('Stop')}
                title={t('Stop (Esc)')}
                onClick={onStop}
              >
                <svg className="stop-sign" viewBox="0 0 10 10" aria-hidden="true">
                  <rect width="10" height="10" rx="2.4" />
                </svg>
              </button>
            ) : (
            <button
              type="submit"
              className="dump-parse-submit-btn"
              disabled={cannotSend}
              aria-label={mainLabel}
              title={`${mainLabel} (Ctrl/Cmd + Enter)`}
              data-node-id="4:46"
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img className="icon" src={iconParseSubmit} alt="" />
              </span>
            </button>
            )}
          </div>
        </div>
      </form>
    </>
  )
}

/** The card glides to its new height when the text gets longer or the bar becomes the big sheet. */
function useSmoothHeight(
  ref: RefObject<HTMLElement | null>,
  value: string,
  big: boolean,
  docked: boolean,
) {
  const last = useRef({ height: 0, top: 0, big, docked })
  const running = useRef<Animation[]>([])

  useLayoutEffect(() => {
    const card = ref.current
    const column = card?.parentElement
    if (!card || !column) return
    const moving = running.current.some((animation) => animation.playState === 'running')
    const from = moving
      ? { height: card.getBoundingClientRect().height, top: column.getBoundingClientRect().top }
      : last.current
    for (const animation of running.current) animation.cancel()
    running.current = []

    const height = card.getBoundingClientRect().height
    const { top } = column.getBoundingClientRect()
    const turned = big !== last.current.big
    const first = last.current.height === 0
    // lib/keyboardDock.ts moves the bar to the keyboard and back.
    const moved = docked !== last.current.docked
    last.current = { height, top, big, docked }

    // While notes are being sent, lib/dumpIsland.ts moves the card.
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (first || moved || calm || card.dataset.island) return
    const timing = {
      duration: turned ? 460 : 180,
      easing: turned ? 'cubic-bezier(0.3, 0.9, 0.3, 1)' : 'ease-out',
    }
    if (Math.abs(from.height - height) > 1) {
      const size = (px: number) => ({ minHeight: `${px}px`, maxHeight: `${px}px` })
      running.current.push(card.animate([size(from.height), size(height)], timing))
    }
    if (turned && Math.abs(from.top - top) > 1) {
      running.current.push(
        column.animate([{ translate: `0 ${from.top - top}px` }, { translate: '0 0' }], timing),
      )
    }
    if (turned && !big) card.nextElementSibling?.animate([{ opacity: 0 }, { opacity: 1 }], timing)
  }, [ref, value, big, docked])
}

/** Keys pressed while nothing is chosen are the beginning of a note, so they go to the field. */
function useTypingAnywhere(ref: RefObject<HTMLTextAreaElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) return
    const listen = (e: globalThis.KeyboardEvent) => {
      const field = ref.current
      if (!field || e.defaultPrevented || document.querySelector('dialog[open], [role="menu"]')) return
      const target = e.target as HTMLElement
      if (target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable]')) return
      const isPaste = (e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyV'
      const isLetter =
        ((e.key.length === 1 && e.key !== ' ') || e.key === 'Dead') &&
        ((!e.ctrlKey && !e.metaKey && !e.altKey) || e.getModifierState('AltGraph'))
      if (!isPaste && !isLetter) return
      // The key itself is still on its way and lands in the field.
      field.focus()
      field.setSelectionRange(field.value.length, field.value.length)
    }
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [ref, active])
}

/** How deep the text melts at an edge it is scrolled under. */
const FADE = 44

interface PromptFieldProps {
  id: string
  label: string
  placeholder: string
  rows: number
  value: string
  readOnly: boolean
  onChange: (value: string) => void
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  big: boolean
  /** How many lines the text takes now. */
  onLines: (lines: number) => void
  fieldRef: RefObject<HTMLTextAreaElement | null>
  spokenRef: RefObject<SpokenLayer | null>
  /** Words are being dictated: the cursor glides after them, and the field scrolls along. */
  speaking: boolean
  /** What is attached to the notes, under them. */
  children?: ReactNode
}

/**
 * Textarea with Folio's yellow text cursor. Browsers can only colour the native caret, not make it
 * 2px wide, so it is hidden and a bar follows the insertion point measured in a mirror element.
 */
function PromptField({
  id,
  label,
  placeholder,
  rows,
  value,
  readOnly,
  onChange,
  onKeyDown,
  big,
  onLines,
  fieldRef,
  spokenRef,
  speaking,
  children,
}: PromptFieldProps) {
  const layerRef = useRef<HTMLDivElement | null>(null)
  const caretAt = useRef({ line: 0, height: 0 })
  const caretRef = useRef<HTMLSpanElement | null>(null)
  const mirrorRef = useRef<HTMLDivElement | null>(null)

  const placeCaret = useCallback(() => {
    const field = fieldRef.current
    const caret = caretRef.current
    const mirror = mirrorRef.current
    if (!field || !caret || !mirror) return

    const mark = document.createElement('span')
    mark.textContent = '\u200b'
    mirror.style.width = `${field.clientWidth}px`
    mirror.replaceChildren(
      field.value.slice(0, field.selectionEnd),
      mark,
      // The last character keeps an empty last line from being left out of the height.
      `${field.value.slice(field.selectionEnd)}\u200b`,
    )

    const line = parseFloat(getComputedStyle(field).lineHeight)
    const x = Math.min(mark.offsetLeft, field.clientWidth - 2)
    const y = mark.offsetTop - field.scrollTop
    const collapsed = field.selectionStart === field.selectionEnd
    const active = document.activeElement === field || !field.value || speaking
    const inView = y > -12 && y < field.clientHeight - 8
    // Only along a line: to the next one it goes at once, not across the text.
    caret.classList.toggle('is-gliding', speaking && caretAt.current.line === mark.offsetTop)
    caretAt.current = { line: mark.offsetTop, height: line }
    caret.style.transform = `translate(${x}px, ${y + 1}px)`
    caret.classList.toggle('is-on', collapsed && active && inView)
    // Restart the blink so the cursor stays solid while it is moving.
    for (const animation of caret.getAnimations()) animation.currentTime = 0

    onLines(field.value ? Math.round(mirror.offsetHeight / line) : 0)
    if (!field.value) mirror.textContent = field.placeholder
    field.style.setProperty('--text-height', `${Math.ceil(mirror.getBoundingClientRect().height)}px`)

    const below = field.scrollHeight - field.clientHeight - field.scrollTop
    // For the field and the spoken words over it.
    const box = field.parentElement!
    box.style.setProperty('--fade-top', `${Math.min(FADE, field.scrollTop)}px`)
    box.style.setProperty('--fade-bottom', `${below > 1 ? Math.min(FADE, below) : 0}px`)
    spokenRef.current?.place()
  }, [onLines, fieldRef, spokenRef, speaking])

  // The big sheet may have a scrollbar, which changes how the text wraps. An empty field is as high
  // as its placeholder; measured late, the bar would move away from under a click on its buttons.
  useLayoutEffect(placeCaret, [placeCaret, value, placeholder, big])

  useLayoutEffect(() => {
    const layer = new SpokenLayer(fieldRef.current!, layerRef.current!)
    spokenRef.current = layer
    return () => layer.close()
  }, [fieldRef, spokenRef])

  // Typing scrolls the field by itself, spoken words do not.
  useEffect(() => {
    const field = fieldRef.current
    if (!speaking || !field) return
    const { line, height } = caretAt.current
    const bottom = line + height * 2
    if (bottom > field.scrollTop + field.clientHeight) {
      field.scrollTo({ top: bottom - field.clientHeight, behavior: 'smooth' })
    }
  }, [speaking, value, fieldRef])

  useEffect(() => {
    const field = fieldRef.current
    if (!field) return
    const events = ['focus', 'blur', 'scroll', 'select'] as const
    for (const type of events) field.addEventListener(type, placeCaret)
    document.addEventListener('selectionchange', placeCaret)
    const observer = new ResizeObserver(placeCaret)
    observer.observe(field)
    void document.fonts.ready.then(placeCaret)
    // Cyrillic letters load only once they are typed, and are wider than those that stood in for them.
    document.fonts.addEventListener('loadingdone', placeCaret)
    return () => {
      for (const type of events) field.removeEventListener(type, placeCaret)
      document.removeEventListener('selectionchange', placeCaret)
      document.fonts.removeEventListener('loadingdone', placeCaret)
      observer.disconnect()
    }
  }, [placeCaret, fieldRef])

  return (
    <div className="dump-composer-input-row" data-node-id="4:29">
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <div className="dump-composer-field">
        <textarea
          ref={fieldRef}
          id={id}
          name="raw_brain_dump"
          className="dump-composer-textarea"
          rows={rows}
          placeholder={placeholder}
          value={value}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          autoFocus
          data-node-id="4:31"
        />
        <div ref={layerRef} className="spoken-layer" aria-hidden="true" hidden />
        <span ref={caretRef} className="dump-composer-caret" aria-hidden="true" data-node-id="4:30" />
        <div ref={mirrorRef} className="caret-mirror" aria-hidden="true" />
      </div>
      {children}
    </div>
  )
}
