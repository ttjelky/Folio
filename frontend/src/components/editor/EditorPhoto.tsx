import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

import type { PhotoAttrs } from '../../lib/articleDoc'
import { toastError } from '../../lib/feedback'
import { t } from '../../lib/i18n'
import { readPhoto, resolvePhotoSrc } from '../../lib/photos'
import { writeAt } from './commands'
import { AutoTextarea } from '../AutoTextarea'
import { Segmented } from '../Segmented'

/** A field with a text of the photo. The letters stand in the field itself, so the cursor never jumps. */
function useWords(saved: string, save: (text: string) => void) {
  const [text, setText] = useState(saved)
  const sent = useRef(saved)
  // Undo changes the photo from outside.
  useEffect(() => {
    if (saved === sent.current) return
    sent.current = saved
    setText(saved)
  }, [saved])
  return {
    value: text,
    onValue: (next: string) => {
      sent.current = next
      setText(next)
      save(next)
    },
  }
}

/** A photo in the editor: it looks as it will be read, and is changed where it stands. */
export function EditorPhoto({ node, selected, editor, updateAttributes, getPos, deleteNode }: NodeViewProps) {
  const photo = node.attrs as PhotoAttrs
  const isSplit = photo.layout === 'split'
  const inputRef = useRef<HTMLInputElement | null>(null)
  const notesRef = useRef<HTMLUListElement | null>(null)
  /** The note that takes the cursor next, and where. */
  const wanted = useRef<{ note: number; at: number } | null>(null)
  const caption = useWords(photo.caption, (text) => updateAttributes({ caption: text }))
  const intro = useWords(photo.note_intro, (text) => updateAttributes({ note_intro: text }))
  const notes = photo.notes.length ? photo.notes : ['']

  const replace = async (file: File) => {
    try {
      updateAttributes({ image_url: await readPhoto(file) })
    } catch (err) {
      toastError(err, t('Unable to add this photo.'))
    }
  }

  const goOn = () => {
    const pos = getPos()
    if (pos === undefined) return
    const after = pos + node.nodeSize
    const next = editor.state.doc.nodeAt(after)
    if (next?.type.name !== 'paragraph' || next.content.size > 0) {
      editor.commands.insertContentAt(after, { type: 'paragraph' })
    }
    writeAt(editor, after + 1)
  }

  // As soon as the note is there: the next letter already belongs to it.
  useLayoutEffect(() => {
    const field = wanted.current && notesRef.current?.querySelectorAll('textarea')[wanted.current.note]
    if (!field) return
    const { at } = wanted.current!
    wanted.current = null
    field.focus()
    field.setSelectionRange(at, at)
  }, [photo.notes])

  const setNotes = (next: string[], focus: number, at: number) => {
    wanted.current = { note: focus, at }
    updateAttributes({ notes: next })
  }

  const handleNoteKey = (e: KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    if (e.nativeEvent.isComposing) return
    const { selectionStart: at, selectionEnd: end, value } = e.currentTarget
    if (e.key === 'Enter') {
      e.preventDefault()
      if (!value && i === notes.length - 1) return goOn()
      setNotes([...notes.slice(0, i), value.slice(0, at), value.slice(end), ...notes.slice(i + 1)], i + 1, 0)
    } else if (e.key === 'Backspace' && at === 0 && end === 0 && i > 0) {
      e.preventDefault()
      setNotes(
        [...notes.slice(0, i - 1), notes[i - 1] + value, ...notes.slice(i + 1)],
        i - 1,
        notes[i - 1].length,
      )
    }
  }

  const figure = (
    <>
      <div
        className={isSplit ? 'reader-photo-split__img-wrap' : 'reader-photo-full__img-wrap'}
        onClick={() => {
          const pos = getPos()
          if (pos !== undefined) editor.commands.setNodeSelection(pos)
        }}
      >
        <img src={resolvePhotoSrc(photo.image_url)} alt={photo.caption} draggable data-drags-block />
      </div>
      <AutoTextarea
        {...caption}
        oneLine
        className="ed-plain reader-figcaption"
        aria-label={t('Photo caption')}
        placeholder={t('Add a caption…')}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          goOn()
        }}
      />
    </>
  )

  return (
    <NodeViewWrapper className={`ed-photo ${selected ? 'is-selected' : ''}`}>
      <div className="ed-photo__tools" contentEditable={false}>
        <Segmented
          label={t('Photo layout')}
          value={photo.layout}
          options={[
            { value: 'full', label: t('Full width') },
            { value: 'split', label: t('With notes') },
          ]}
          onChange={(layout) => updateAttributes({ layout })}
        />
        <button type="button" className="ed-photo__btn" onClick={() => inputRef.current?.click()}>
          {t('Replace')}
        </button>
        <button type="button" className="ed-photo__btn" onClick={deleteNode}>
          {t('Remove')}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void replace(file)
            e.target.value = ''
          }}
        />
      </div>
      {isSplit ? (
        <div className="reader-photo-split">
          <div className="reader-photo-split__fig">{figure}</div>
          <div className="reader-photo-split__notes">
            <AutoTextarea
              {...intro}
              className="ed-plain reader-photo-split__intro"
              aria-label={t('Text beside the photo')}
              placeholder={t('Text beside the photo…')}
            />
            <ul ref={notesRef} className="reader-bullet-list">
              {notes.map((note, i) => (
                // The fields have no other name than their place.
                <li key={i}>
                  <span className="reader-bullet-dot" aria-hidden="true">
                    •
                  </span>
                  <Note
                    note={note}
                    onNote={(text) => updateAttributes({ notes: notes.map((old, at) => (at === i ? text : old)) })}
                    onKeyDown={(e) => handleNoteKey(e, i)}
                  />
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div className="reader-photo-full">{figure}</div>
      )}
    </NodeViewWrapper>
  )
}

function Note({
  note,
  onNote,
  onKeyDown,
}: {
  note: string
  onNote: (text: string) => void
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
}) {
  const field = useWords(note, onNote)
  return (
    <AutoTextarea
      {...field}
      oneLine
      className="ed-plain"
      aria-label={t('Note')}
      placeholder={t('A note…')}
      onKeyDown={onKeyDown}
    />
  )
}
