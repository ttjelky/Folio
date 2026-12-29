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
import iconPillars from '../assets/figma/icon-pillars.svg'
import iconVoice from '../assets/figma/icon-voice.svg'
import type { DayNote, Pillar } from '../lib/folioApi'
import { many, t } from '../lib/i18n'
import { useKeyboardDock } from '../lib/keyboardDock'
import { takeOff, type Takeoff } from '../lib/noteSheet'
import { DayNotes } from './DayNotes'
import { PillarChip } from './WorkspaceNav'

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
  addLabel: string
  addDisabled?: boolean
  onAdd: () => void
  listening: boolean
  onVoice: () => void
  pillars: Pillar[]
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
  addLabel,
  addDisabled = false,
  onAdd,
  listening,
  onVoice,
  pillars,
  onNavigate,
  onBigChange,
  shrinksWhenSent = false,
  notes,
  onKeep,
  keeping,
  onlyKeeps,
  onRemoveNote,
  children,
}: DumpComposerProps) {
  const cardRef = useRef<HTMLFormElement | null>(null)
  const takeoffRef = useRef<Takeoff | null>(null)
  const [long, setLong] = useState(false)
  const { docked, release } = useKeyboardDock(cardRef, !busy)
  const big = long && !docked && !(busy && shrinksWhenSent)

  const handleLines = useCallback((lines: number) => {
    const most = window.innerHeight < 740 ? 4 : 7
    // A line of slack, so that editing at the border does not make it jump back and forth.
    setLong((now) => lines > (now ? most - 1 : most))
  }, [])

  useSmoothHeight(cardRef, `${notes.length} ${value}`, big, docked)

  useLayoutEffect(() => {
    onBigChange(big)
  }, [big, onBigChange])
  useEffect(() => () => onBigChange(false), [onBigChange])

  const [showPillars, setShowPillars] = useState(false)
  const pillarsRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!showPillars) return
    const close = (e: Event) => {
      const outside = e instanceof MouseEvent && !pillarsRef.current?.contains(e.target as Node)
      if (outside || (e instanceof window.KeyboardEvent && e.key === 'Escape')) setShowPillars(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [showPillars])
  const mainLabel = onlyKeeps ? t('Keep it as a note for the evening') : submitLabel
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0

  const send = () => {
    if (onlyKeeps) return keep()
    if (docked) {
      // The island (lib/dumpIsland.ts) starts from where the bar stands on the page.
      flushSync(release)
      cardRef.current?.querySelector('textarea')?.blur()
    }
    onSubmit()
  }

  const keep = () => {
    if (!keeping) takeoffRef.current = takeOff(cardRef.current?.querySelector('textarea'))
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
      <DayNotes notes={notes} busy={busy} brief={big} onRemove={onRemoveNote} takeoffRef={takeoffRef} />
      <form
        ref={cardRef}
        className={`dump-composer-card ${busy ? 'is-busy' : ''} ${big ? 'is-big' : ''} ${docked ? 'is-docked' : ''}`}
        aria-busy={busy}
        data-node-id="4:28"
        onSubmit={handleSubmit}
        onMouseDown={(e) => {
          // A press on a button must not close the keyboard: the button would move away from under it.
          if (docked && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault()
        }}
      >
        <PromptField
          id={id}
          label={label}
          placeholder={notes.length > 0 ? t('Anything else?') : placeholder}
          rows={rows}
          value={value}
          readOnly={busy}
          onChange={onChange}
          onKeyDown={handleKeyDown}
          big={big}
          onLines={handleLines}
        />

        <div className="dump-composer-toolbar" data-node-id="4:32">
          <div className="dump-composer-left" data-node-id="4:33">
            <button
              type="button"
              className="dump-icon-btn"
              title={addLabel}
              aria-label={addLabel}
              disabled={addDisabled}
              onClick={onAdd}
              data-node-id="4:34"
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img className="icon" src={iconAdd} alt="" />
              </span>
            </button>

            <div className="dump-pillars-popover-wrap" ref={pillarsRef}>
              <button
                type="button"
                className="dump-pillars-selector"
                aria-expanded={showPillars}
                onClick={() => setShowPillars((prev) => !prev)}
                data-node-id="4:36"
              >
                <span className="asset-box asset-box--16" aria-hidden="true">
                  <img className="icon" src={iconPillars} alt="" />
                </span>
                <span>
                  {many(pillars.length, '{n} Pillar', '{n} Pillars')}
                  <span className="dump-pillars-selector__more">{t(' active')}</span>
                </span>
              </button>

              {showPillars && (
                <div className="dump-pillars-dropdown" role="region" aria-label={t('Active Focus Pillars')}>
                  <div className="dump-pillars-dropdown__list">
                    {pillars.map((p) => (
                      <PillarChip key={p.id} name={p.name} weight={p.weight} theme={p.theme} size="sm" />
                    ))}
                  </div>
                  <button
                    type="button"
                    className="dump-pillars-dropdown__edit"
                    onClick={() => onNavigate('/app/settings')}
                  >
                    {t('Edit weights in Settings →')}
                  </button>
                </div>
              )}
            </div>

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
              className={`dump-icon-btn ${listening ? 'is-listening' : ''}`}
              aria-label={listening ? t('Stop dictation') : t('Dictate')}
              aria-pressed={listening}
              title={listening ? t('Stop dictation') : t('Dictate')}
              onClick={onVoice}
              data-node-id="4:43"
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img className="icon" src={iconVoice} alt="" />
              </span>
            </button>

            <button
              type="submit"
              className="dump-parse-submit-btn"
              disabled={busy || keeping || (wordCount === 0 && (onlyKeeps || notes.length === 0))}
              aria-label={mainLabel}
              title={`${mainLabel} (Ctrl/Cmd + Enter)`}
              data-node-id="4:46"
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img className="icon" src={iconParseSubmit} alt="" />
              </span>
            </button>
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
}: PromptFieldProps) {
  const fieldRef = useRef<HTMLTextAreaElement | null>(null)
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
    const active = document.activeElement === field || !field.value
    const inView = y > -12 && y < field.clientHeight - 8
    caret.style.transform = `translate(${x}px, ${y + 1}px)`
    caret.classList.toggle('is-on', collapsed && active && inView)
    // Restart the blink so the cursor stays solid while it is moving.
    for (const animation of caret.getAnimations()) animation.currentTime = 0

    onLines(field.value ? Math.round(mirror.offsetHeight / line) : 0)
    if (!field.value) mirror.textContent = field.placeholder
    field.style.setProperty('--text-height', `${Math.ceil(mirror.getBoundingClientRect().height)}px`)

    const below = field.scrollHeight - field.clientHeight - field.scrollTop
    field.style.setProperty('--fade-top', `${Math.min(FADE, field.scrollTop)}px`)
    field.style.setProperty('--fade-bottom', `${below > 1 ? Math.min(FADE, below) : 0}px`)
  }, [onLines])

  // The big sheet may have a scrollbar, which changes how the text wraps. An empty field is as high
  // as its placeholder; measured late, the bar would move away from under a click on its buttons.
  useLayoutEffect(placeCaret, [placeCaret, value, placeholder, big])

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
  }, [placeCaret])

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
        <span ref={caretRef} className="dump-composer-caret" aria-hidden="true" data-node-id="4:30" />
        <div ref={mirrorRef} className="caret-mirror" aria-hidden="true" />
      </div>
    </div>
  )
}
