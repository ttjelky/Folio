import { useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react'

import type { DayNote } from '../lib/folioApi'
import { many, t } from '../lib/i18n'
import { AutoTextarea } from './AutoTextarea'
import { moveSheet, TUCK, type SheetState, type Takeoff } from '../lib/noteSheet'

interface DayNotesProps {
  notes: DayNote[]
  busy: boolean
  /** The bar has become the big sheet and needs the room: only the number of notes is left. */
  brief: boolean
  onRemove: (note: DayNote) => void
  onEdit: (note: DayNote, text: string) => void
  /** The text that is being kept: it flies from the field to its row. */
  takeoffRef: RefObject<Takeoff | null>
}

/** How many of the last notes are shown before the older ones are folded. */
const shownAtOnce = () => (window.innerWidth <= 860 || window.innerHeight < 740 ? 2 : 3)

/** Lines kept during the day, on a yellow sheet that looks out from behind the prompt bar. */
export function DayNotes({ notes, busy, brief, onRemove, onEdit, takeoffRef }: DayNotesProps) {
  const ref = useRef<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const most = shownAtOnce()
  // One hidden note would save no room: the button takes a line too.
  const older = notes.length > most + 1 ? notes.length - most : 0
  const shown = open ? notes : notes.slice(older)

  const [editing, setEditing] = useState<{ id: number; text: string; caret: number } | null>(null)
  const finishEditing = (note: DayNote, keep: boolean) => {
    const text = editing?.text.trim()
    setEditing(null)
    if (keep && text && text !== note.text) onEdit(note, text)
  }

  const ids = notes.map((note) => note.id).join()
  const arrived = useRef(false)
  const last = useRef<SheetState | null>(null)
  useLayoutEffect(() => {
    const changed = last.current?.ids !== ids
    last.current = moveSheet(ref.current, last.current, { ids, brief, busy }, takeoffRef.current)
    // A long text leaves a big bar, which gets small only in the next step; the row is there then.
    if (changed) arrived.current = true
    if (arrived.current && !brief) {
      takeoffRef.current = null
      arrived.current = false
    }
  }, [ids, open, brief, busy, takeoffRef])
  // A changed line may be longer now. It has grown while it was typed, so nothing moves.
  const texts = notes.map((note) => note.text).join('\n')
  const measured = useRef({ ids, texts, editing })
  useLayoutEffect(() => {
    const was = measured.current
    measured.current = { ids, texts, editing }
    if (was.ids === ids && last.current && (was.texts !== texts || was.editing !== editing)) {
      last.current = moveSheet(ref.current, null, { ids, brief, busy }, null)
    }
  }, [ids, texts, editing, brief, busy])
  useNotesRoom(ref, notes.length > 0)

  if (notes.length === 0) return null
  return (
    <section ref={ref} className={`day-notes ${busy ? 'is-busy' : ''}`} aria-label={t('Kept notes')}>
      {brief ? (
        <p className="day-notes__count">{many(notes.length, '{n} kept note', '{n} kept notes')}</p>
      ) : (
        <>
          {older > 0 && (
            <button
              type="button"
              className="day-notes__more"
              aria-expanded={open}
              disabled={busy}
              onClick={() => setOpen(!open)}
            >
              {open ? t('Show less') : many(older, '{n} earlier note', '{n} earlier notes')}
            </button>
          )}
          <ul>
            {shown.map((note) => (
              <li key={note.id} data-note={note.id}>
                <time>{note.created_at}</time>
                {editing?.id === note.id ? (
                  <AutoTextarea
                    className="day-notes__edit"
                    aria-label={t('Change the note from {time}', { time: note.created_at })}
                    enterKeyHint="done"
                    autoFocus
                    value={editing.text}
                    onFocus={(e) => e.currentTarget.setSelectionRange(editing.caret, editing.caret)}
                    onValue={(text) => setEditing({ ...editing, text })}
                    onBlur={() => finishEditing(note, true)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return
                      const isDone = e.key === 'Enter' && !e.shiftKey
                      if (!isDone && e.key !== 'Escape') return
                      e.preventDefault()
                      finishEditing(note, isDone)
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="day-notes__text"
                    title={t('Change this note')}
                    disabled={busy}
                    onClick={(e) => setEditing({ id: note.id, text: note.text, caret: caretUnder(e, note.text) })}
                  >
                    <span>{note.text}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="day-notes__remove"
                  aria-label={t('Remove the note from {time}', { time: note.created_at })}
                  disabled={busy}
                  onClick={() => onRemove(note)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** The letter that was clicked, or the end of the text for the keyboard. */
function caretUnder(e: MouseEvent, text: string): number {
  if (e.detail === 0) return text.length
  const at = document.caretPositionFromPoint?.(e.clientX, e.clientY)
  if (at) return at.offsetNode instanceof Text ? at.offset : text.length
  const range = document.caretRangeFromPoint?.(e.clientX, e.clientY)
  return range?.startContainer instanceof Text ? range.startOffset : text.length
}

/** The column learns how much room the sheet takes, so that the cards of a filled day keep theirs. */
function useNotesRoom(ref: RefObject<HTMLElement | null>, has: boolean) {
  useLayoutEffect(() => {
    const sheet = ref.current
    if (!sheet || !has) return
    const column = sheet.parentElement
    const tell = () => column?.style.setProperty('--notes-room', `${sheet.offsetHeight - TUCK}px`)
    tell()
    const observer = new ResizeObserver(tell)
    observer.observe(sheet)
    return () => {
      observer.disconnect()
      column?.style.removeProperty('--notes-room')
    }
  }, [ref, has])
}
