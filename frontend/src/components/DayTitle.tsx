import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'

import { t } from '../lib/i18n'
import { AutoTextarea } from './AutoTextarea'

interface DayTitleProps {
  title: string
  className: string
  /** Shows the new title at once and saves it. */
  onRename: (title: string) => void
}

/** Where in the text the pointer is, to put the cursor there. */
function clickedAt(e: MouseEvent): number | null {
  const at = document.caretPositionFromPoint?.(e.clientX, e.clientY)
  if (at) return at.offset
  return document.caretRangeFromPoint?.(e.clientX, e.clientY)?.startOffset ?? null
}

/** The title of a day. A click on it lets it be written anew right there. */
export function DayTitle({ title, className, onRename }: DayTitleProps) {
  const [text, setText] = useState<string | null>(null)
  const cursor = useRef<number | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)

  const finish = (save: boolean, byKey: boolean) => {
    const next = text?.trim()
    setText(null)
    if (save && next && next !== title) onRename(next)
    if (byKey) requestAnimationFrame(() => buttonRef.current?.focus())
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if ((e.key !== 'Enter' && e.key !== 'Escape') || e.nativeEvent.isComposing) return
    e.preventDefault()
    e.stopPropagation()
    finish(e.key === 'Enter', true)
  }

  return (
    <h1 className={className}>
      {text === null ? (
        <button
          ref={buttonRef}
          type="button"
          className="day-title"
          title={t('Change the title')}
          onClick={(e) => {
            // The keyboard clicks without a place: then the whole title is chosen.
            cursor.current = e.detail ? clickedAt(e) : null
            setText(title)
          }}
        >
          {title}
        </button>
      ) : (
        <AutoTextarea
          autoFocus
          oneLine
          className="day-title-field"
          aria-label={t('Title of the day')}
          maxLength={160}
          value={text}
          onValue={setText}
          onFocus={(e) => {
            const at = cursor.current
            if (at === null) e.target.select()
            else e.target.setSelectionRange(at, at)
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => finish(true, false)}
        />
      )}
    </h1>
  )
}
