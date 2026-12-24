import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import iconAdd from '../assets/figma/icon-add.svg'
import iconParseSubmit from '../assets/figma/icon-parse-submit.svg'
import iconPillars from '../assets/figma/icon-pillars.svg'
import iconVoice from '../assets/figma/icon-voice.svg'
import type { Pillar } from '../lib/folioApi'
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
  children,
}: DumpComposerProps) {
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
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      onSubmit()
    }
  }

  return (
    <form
      className={`dump-composer-card ${busy ? 'is-busy' : ''}`}
      aria-busy={busy}
      data-node-id="4:28"
      onSubmit={handleSubmit}
    >
      <PromptField
        id={id}
        label={label}
        placeholder={placeholder}
        rows={rows}
        value={value}
        readOnly={busy}
        onChange={onChange}
        onKeyDown={handleKeyDown}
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
              <img src={iconAdd} alt="" />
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
                <img src={iconPillars} alt="" />
              </span>
              <span>
                {pillars.length} {pillars.length === 1 ? 'Pillar' : 'Pillars'} active
              </span>
            </button>

            {showPillars && (
              <div className="dump-pillars-dropdown" role="region" aria-label="Active Focus Pillars">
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
                  Edit weights in Settings →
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
            {wordCount} {wordCount === 1 ? 'word' : 'words'}
          </span>

          <button
            type="button"
            className={`dump-icon-btn ${listening ? 'is-listening' : ''}`}
            aria-label={listening ? 'Stop dictation' : 'Dictate'}
            aria-pressed={listening}
            title={listening ? 'Stop dictation' : 'Dictate'}
            onClick={onVoice}
            data-node-id="4:43"
          >
            <span className="asset-box asset-box--18" aria-hidden="true">
              <img src={iconVoice} alt="" />
            </span>
          </button>

          <button
            type="submit"
            className="dump-parse-submit-btn"
            disabled={busy || wordCount === 0}
            aria-label={submitLabel}
            title={`${submitLabel} (Ctrl/Cmd + Enter)`}
            data-node-id="4:46"
          >
            <span className="asset-box asset-box--18" aria-hidden="true">
              <img src={iconParseSubmit} alt="" />
            </span>
          </button>
        </div>
      </div>
    </form>
  )
}

interface PromptFieldProps {
  id: string
  label: string
  placeholder: string
  rows: number
  value: string
  readOnly: boolean
  onChange: (value: string) => void
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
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
      field.value.slice(field.selectionEnd),
    )

    const x = Math.min(mark.offsetLeft, field.clientWidth - 2)
    const y = mark.offsetTop - field.scrollTop
    const collapsed = field.selectionStart === field.selectionEnd
    const active = document.activeElement === field || !field.value
    const inView = y > -12 && y < field.clientHeight - 8
    caret.style.transform = `translate(${x}px, ${y + 1}px)`
    caret.classList.toggle('is-on', collapsed && active && inView)
    // Restart the blink so the cursor stays solid while it is moving.
    for (const animation of caret.getAnimations()) animation.currentTime = 0
  }, [])

  useLayoutEffect(placeCaret, [placeCaret, value])

  useEffect(() => {
    const field = fieldRef.current
    if (!field) return
    const events = ['focus', 'blur', 'scroll', 'select'] as const
    for (const type of events) field.addEventListener(type, placeCaret)
    document.addEventListener('selectionchange', placeCaret)
    const observer = new ResizeObserver(placeCaret)
    observer.observe(field)
    void document.fonts.ready.then(placeCaret)
    return () => {
      for (const type of events) field.removeEventListener(type, placeCaret)
      document.removeEventListener('selectionchange', placeCaret)
      observer.disconnect()
    }
  }, [placeCaret])

  return (
    <div className="dump-composer-input-row" data-node-id="4:29">
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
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
  )
}
