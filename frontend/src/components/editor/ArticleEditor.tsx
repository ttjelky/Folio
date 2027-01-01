import { Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { Slice } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from 'react'

import { blocksToDoc, docToBlocks, markdownToBlocks } from '../../lib/articleDoc'
import { toastError } from '../../lib/feedback'
import type { ArticleBlock } from '../../lib/folioApi'
import { many, t } from '../../lib/i18n'
import { imagesOf, pastedImages, readPhoto } from '../../lib/photos'
import { isMod, MOD } from '../../lib/shortcuts'
import { ActionMenu, type MenuAction } from '../ActionMenu'
import {
  askForBlock,
  currentPlace,
  duplicateBlock,
  insertPhotos,
  kindOf,
  KINDS,
  moveBlock,
  placeAt,
  readAddress,
  removeBlock,
  slashCommand,
  stepBlock,
  turnBlockInto,
  turnInto,
  writeAt,
  type Kind,
} from './commands'
import { Icon, type IconName } from './icons'
import { extensions } from './schema'

export interface ArticleEditorHandle {
  blocks: () => ArticleBlock[]
  /** Takes the place of the whole text; the editor's Undo brings the old one back. */
  replace: (blocks: ArticleBlock[]) => void
  /** Puts the cursor at the start of the text. */
  focus: () => void
}

interface ArticleEditorProps {
  ref: Ref<ArticleEditorHandle>
  /** Read once: a new text needs a new `key`. */
  initial: ArticleBlock[]
  busy: boolean
  onChange: () => void
  /** The cursor wants to go above the first line. */
  onLeaveUp: () => void
  /** At the end of the bar. */
  children: ReactNode
}

type Choice = Kind | 'photo'
const CHOICES: Array<{ kind: Choice; mark: string; label: (typeof KINDS)[number]['label'] | 'Photo'; keys?: string }> = [
  ...KINDS,
  { kind: 'photo', mark: '▣', label: 'Photo' },
]

interface Slash {
  from: number
  to: number
  query: string
  line: number
  /** Where the menu stands inside the sheet. */
  left: number
  top: number
  isAbove: boolean
}

const MENU_HEIGHT = 300

/** The text of an article, written where and how it will be read. */
export function ArticleEditor({ ref, initial, busy, onChange, onLeaveUp, children }: ArticleEditorProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [slash, setSlash] = useState<Slash | null>(null)
  const [writing, setWriting] = useState(false)
  const [askLink, setAskLink] = useState(false)
  /** The line between two blocks where what is dragged will lie. */
  const [dropAt, setDropAt] = useState<{ index: number; top: number } | null>(null)
  const dragged = useRef<number | null>(null)

  const slashChoices = slash
    ? CHOICES.filter(({ kind, label }) =>
        [t(label), label, kind].some((name) =>
          name.toLowerCase().split(' ').some((word) => word.startsWith(slash.query)),
        ),
      )
    : []

  const addPhotos = async (files: File[], index?: number) => {
    if (files.length === 0) return
    try {
      const sources = await Promise.all(files.map(readPhoto))
      insertPhotos(editor, sources, index ?? (currentPlace(editor)?.index ?? editor.state.doc.childCount) + 1)
    } catch (err) {
      toastError(err, t('Unable to add this photo.'))
    }
  }

  const choose = (kind: Choice) => {
    if (!slash) return
    // "/head" was a command, not text.
    editor.chain().focus().deleteRange({ from: slash.from, to: slash.to }).run()
    setSlash(null)
    if (kind === 'photo') return fileRef.current?.click()
    const place = currentPlace(editor)
    if (place && place.node.content.size > 0) {
      const after = place.pos + place.node.nodeSize
      editor.commands.insertContentAt(after, { type: 'paragraph' })
      writeAt(editor, after + 1)
    }
    if (kind !== 'paragraph') turnInto(editor, kind)
  }

  /** Opens with the "/" itself and stays while its name is typed; closed with Escape it stays closed. */
  const followSlash = (now: Editor, isTyping: boolean) => {
    const { $from, empty } = now.state.selection
    const text = $from.parent.textBetween(0, $from.parentOffset, '\n', ' ')
    const command = empty && $from.depth === 1 && $from.parent.type.name === 'paragraph' ? slashCommand(text) : null
    const from = $from.pos - (command?.length ?? 0)
    const goesOn = command && (slash?.from === from || (isTyping && command.query === ''))
    if (!goesOn) return setSlash(null)
    const box = rootRef.current!.getBoundingClientRect()
    const at = now.view.coordsAtPos(from)
    const isAbove = at.bottom + MENU_HEIGHT > window.innerHeight - 70 && at.top > MENU_HEIGHT + 80
    setSlash({
      from,
      to: $from.pos,
      query: command.query,
      line: 0,
      left: Math.min(at.left - box.left, box.width - 250),
      top: (isAbove ? at.top - 8 : at.bottom + 8) - box.top,
      isAbove,
    })
  }

  const handleKey = (event: globalThis.KeyboardEvent): boolean => {
    if (event.isComposing) return false
    if (slash && slashChoices.length > 0) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
      if (step) {
        setSlash({ ...slash, line: (slash.line + step + slashChoices.length) % slashChoices.length })
        return true
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        choose(slashChoices[slash.line].kind)
        return true
      }
    }
    if (event.key === 'Escape' && (slash || askLink)) {
      setSlash(null)
      setAskLink(false)
      return true
    }
    if (isMod(event, 'KeyK') && (!editor.state.selection.empty || editor.isActive('link'))) {
      setAskLink(true)
      return true
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      stepBlock(editor, event.key === 'ArrowUp' ? -1 : 1)
      return true
    }
    const { selection } = editor.state
    const isUp = event.key === 'ArrowUp' && !event.shiftKey && currentPlace(editor)?.index === 0
    if (isUp && editor.view.endOfTextblock('up') && selection.$from.index(selection.$from.depth - 1 || 0) === 0) {
      onLeaveUp()
      return true
    }
    if (event.key === 'Backspace' && selection.empty && selection.from === 1 && kindOf(editor.state.doc.child(0)) === 'paragraph') {
      onLeaveUp()
      return true
    }
    return false
  }

  // The editor is made once and always calls what this page would do now.
  const now = useRef({ handleKey, followSlash, addPhotos, onChange })
  useLayoutEffect(() => {
    now.current = { handleKey, followSlash, addPhotos, onChange }
  })

  const editor = useEditor({
    extensions: extensions(),
    content: blocksToDoc(initial),
    shouldRerenderOnTransaction: false,
    // Signs in pasted text are read by markdownToBlocks.
    enablePasteRules: ['link'],
    editorProps: {
      attributes: { class: 'ed-text reader-blocks-flow', 'aria-label': t('Text of the article') },
      // The bars above and below the text cover it.
      scrollThreshold: { top: 110, bottom: 90, left: 0, right: 0 },
      scrollMargin: { top: 130, bottom: 120, left: 0, right: 0 },
      handleKeyDown: (_view, event) => now.current.handleKey(event),
      handlePaste: (view, event, slice) => {
        const data = event.clipboardData
        if (!data) return false
        const files = pastedImages(data)
        if (files.length > 0) {
          void now.current.addPhotos(files)
          return true
        }
        // Text with Markdown, as notes and assistants give it away, becomes what it means.
        const isCode = view.state.selection.$from.parent.type.name === 'codeBlock'
        const blocks = !data.types.includes('text/html') && !isCode ? markdownToBlocks(data.getData('text/plain')) : null
        if (!blocks || slice.size === 0) return false
        const doc = view.state.schema.nodeFromJSON(blocksToDoc(blocks))
        const isLine = doc.childCount === 1 && doc.child(0).type.name === 'paragraph'
        view.dispatch(view.state.tr.replaceSelection(new Slice(doc.content, isLine ? 1 : 0, isLine ? 1 : 0)).scrollIntoView())
        return true
      },
      handleClick: (_view, _pos, event) => {
        const link = (event.target as Element).closest?.('a[href]')
        if (!link || !(event.ctrlKey || event.metaKey)) return false
        window.open(link.getAttribute('href')!, '_blank', 'noopener')
        return true
      },
    },
    onUpdate: ({ editor: changed, transaction }) => {
      now.current.onChange()
      now.current.followSlash(changed, transaction.getMeta('uiEvent') !== 'paste')
    },
    onSelectionUpdate: ({ editor: changed }) => {
      setAskLink(false)
      now.current.followSlash(changed, false)
    },
  })

  useImperativeHandle(
    ref,
    () => ({
      blocks: () => docToBlocks(editor.getJSON()),
      replace: (blocks) => {
        const doc = editor.schema.nodeFromJSON(blocksToDoc(blocks))
        editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, doc.content))
      },
      focus: () => writeAt(editor, 1),
    }),
    [editor],
  )

  useEffect(() => {
    editor.setEditable(!busy, false)
  }, [editor, busy])

  useKeyboardRoom(rootRef)

  // ---------- Dragging: a photo from the computer, or a block by its handle ----------

  /** The gap between two blocks that is nearest to the pointer. */
  const gapAt = (y: number) => {
    const rows = rowsOf(editor)
    const index = rows.findIndex(({ top, bottom }) => y < (top + bottom) / 2)
    const at = index < 0 ? rows.length : index
    const above = rows[at - 1]?.bottom
    const below = rows[at]?.top
    const line = above === undefined ? below - 8 : below === undefined ? above + 8 : (above + below) / 2
    return { index: at, top: line - rootRef.current!.getBoundingClientRect().top }
  }

  const startDrag = (e: DragEvent, index: number) => {
    const row = rowsOf(editor)[index]
    if (!row) return
    dragged.current = index
    e.dataTransfer.effectAllowed = 'move'
    // Firefox drags nothing without data.
    e.dataTransfer.setData('application/x-folio-block', String(index))
    const box = row.element.getBoundingClientRect()
    e.dataTransfer.setDragImage(row.element, e.clientX - box.left, e.clientY - box.top)
    requestAnimationFrame(() => row.element.classList.add('is-dragged'))
  }

  const endDrag = useCallback(() => {
    dragged.current = null
    setDropAt(null)
    document.querySelectorAll('.ed-text > .is-dragged').forEach((node) => node.classList.remove('is-dragged'))
  }, [])

  const onPageDragOver = useEffectEvent((e: globalThis.DragEvent) => {
    const isPhoto = e.dataTransfer?.types.includes('Files')
    if (!isPhoto && dragged.current === null) return
    // Otherwise the browser leaves the page to show the file.
    e.preventDefault()
    e.stopPropagation()
    if (busy) return
    const gap = gapAt(e.clientY)
    if (gap.index !== dropAt?.index) setDropAt(gap)
  })
  const onPageDrop = useEffectEvent((e: globalThis.DragEvent) => {
    const from = dragged.current
    const isPhoto = e.dataTransfer?.types.includes('Files')
    if (!isPhoto && from === null) return
    e.preventDefault()
    e.stopPropagation()
    const { index } = gapAt(e.clientY)
    endDrag()
    if (busy) return
    if (from !== null) {
      moveBlock(editor, from, index)
      // At once: the next key may already move the block further.
      editor.view.focus()
    } else void addPhotos(imagesOf(e.dataTransfer), index)
  })
  useEffect(() => {
    // Before ProseMirror, which would put a dragged picture into the text its own way.
    const over = (e: globalThis.DragEvent) => onPageDragOver(e)
    const drop = (e: globalThis.DragEvent) => onPageDrop(e)
    const leave = (e: globalThis.DragEvent) => !e.relatedTarget && setDropAt(null)
    window.addEventListener('dragover', over, true)
    window.addEventListener('drop', drop, true)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragend', endDrag)
    return () => {
      window.removeEventListener('dragover', over, true)
      window.removeEventListener('drop', drop, true)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragend', endDrag)
    }
  }, [endDrag])

  return (
    <div
      ref={rootRef}
      className={`ed ${writing ? 'is-writing' : ''} ${busy ? 'is-busy' : ''}`}
      onFocus={(e) => setWriting(editor.view.dom === e.target)}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return
        setWriting(false)
        setSlash(null)
      }}
      onDragStart={(e) => {
        const picture = (e.target as Element).closest?.('[data-drags-block]')
        if (!picture) return
        const index = rowsOf(editor).findIndex(({ element }) => element.contains(picture))
        if (index >= 0) startDrag(e, index)
      }}
    >
      <div className="ed-body">
        <EditorContent editor={editor} />
        {/* A click under the text goes on writing at its end. */}
        <div
          className="ed-rest"
          onPointerDown={(e) => {
            e.preventDefault()
            const last = editor.state.doc.lastChild
            if (last && kindOf(last) !== 'paragraph') {
              editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'paragraph' })
            }
            writeAt(editor, editor.state.doc.content.size - 1)
          }}
        />
      </div>

      <Gutter editor={editor} rootRef={rootRef} hidden={busy || dropAt !== null} onDragStart={startDrag} />
      {!slash && !busy && (
        <Bubble editor={editor} rootRef={rootRef} askLink={askLink} onAskLink={setAskLink} />
      )}

      {slash && slashChoices.length > 0 && (
        <div
          className={`ed-slash ${slash.isAbove ? 'is-above' : ''}`}
          role="listbox"
          aria-label={t('Insert block')}
          style={{ left: slash.left, top: slash.top }}
          onPointerDown={(e) => e.preventDefault()}
        >
          {slashChoices.map((choice, line) => (
            <div
              key={choice.kind}
              role="option"
              aria-selected={line === slash.line}
              className="ed-slash__row"
              onPointerMove={() => line !== slash.line && setSlash({ ...slash, line })}
              onClick={() => choose(choice.kind)}
            >
              <span className="ed-slash__mark" aria-hidden="true">
                {choice.mark}
              </span>
              {t(choice.label)}
              {choice.keys && <kbd aria-hidden="true">{choice.keys}</kbd>}
            </div>
          ))}
        </div>
      )}

      {dropAt && <span className="ed-drop" style={{ top: dropAt.top }} aria-hidden="true" />}

      <Bar editor={editor} onPhoto={() => fileRef.current?.click()} onLink={() => setAskLink(true)}>
        {children}
      </Bar>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={t('Photo')}
        onChange={(e) => {
          void addPhotos([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
    </div>
  )
}

/** Every block with its place in the window. */
function rowsOf(editor: Editor) {
  const rows: Array<{ element: HTMLElement; top: number; bottom: number }> = []
  editor.state.doc.forEach((_node, pos) => {
    const element = editor.view.nodeDOM(pos)
    if (!(element instanceof HTMLElement)) return
    const { top, bottom } = element.getBoundingClientRect()
    rows.push({ element, top, bottom })
  })
  return rows
}

/** On a phone the tools stand right above the keyboard, whose edge only the visual viewport knows. */
function useKeyboardRoom(rootRef: { current: HTMLElement | null }) {
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const follow = () => {
      const room = Math.max(0, window.innerHeight - view.offsetTop - view.height)
      rootRef.current?.style.setProperty('--keyboard', `${view.scale < 1.1 ? room : 0}px`)
    }
    follow()
    view.addEventListener('resize', follow)
    view.addEventListener('scroll', follow)
    return () => {
      view.removeEventListener('resize', follow)
      view.removeEventListener('scroll', follow)
    }
  }, [rootRef])
}

/** "+" and the handle beside the block under the pointer. */
function Gutter({
  editor,
  rootRef,
  hidden,
  onDragStart,
}: {
  editor: Editor
  rootRef: { current: HTMLElement | null }
  hidden: boolean
  onDragStart: (e: DragEvent, index: number) => void
}) {
  const [at, setAt] = useState<{ index: number; top: number } | null>(null)
  const isOpen = useRef(false)

  const follow = useEffectEvent((e: PointerEvent) => {
    const root = rootRef.current
    if (!root || isOpen.current || e.pointerType === 'touch' || e.buttons) return
    if (!root.closest('.ed-sheet')?.contains(e.target as Node)) return setAt(null)
    const rows = rowsOf(editor)
    const index = rows.findIndex(({ top, bottom }) => e.clientY >= top - 10 && e.clientY <= bottom + 10)
    if (index < 0) return setAt(null)
    const { element, top } = rows[index]
    const first = element.querySelector('p, h2, h3, code') ?? element
    const style = getComputedStyle(first)
    const isPhoto = element.querySelector('.ed-photo') !== null
    const line = isPhoto ? 44 : parseFloat(style.lineHeight) || 26
    const start = isPhoto ? top : first.getBoundingClientRect().top + (first === element ? parseFloat(style.paddingTop) : 0)
    const next = { index, top: Math.round(start - root.getBoundingClientRect().top + line / 2) }
    if (next.index !== at?.index || next.top !== at.top) setAt(next)
  })
  useEffect(() => {
    const move = (e: PointerEvent) => follow(e)
    // Writing goes on without anything beside it.
    const hide = () => !isOpen.current && setAt(null)
    window.addEventListener('pointermove', move)
    editor.on('update', hide)
    return () => {
      window.removeEventListener('pointermove', move)
      editor.off('update', hide)
    }
  }, [editor])

  const place = at && placeAt(editor, at.index)
  if (!at || !place || hidden) return null
  const kind = kindOf(place.node)
  const last = editor.state.doc.childCount - 1
  const actions: MenuAction[] = [
    ...(kind === 'photo'
      ? []
      : KINDS.map(({ kind: other, mark, label }) => ({
          label: t(label),
          mark,
          isCurrent: other === kind,
          onSelect: () => turnBlockInto(editor, at.index, other),
        }))),
    ...(at.index > 0
      ? [{ label: t('Move up'), icon: 'up' as const, keys: 'Alt ↑', isApart: kind !== 'photo', onSelect: () => void moveBlock(editor, at.index, at.index - 1) }]
      : []),
    ...(at.index < last
      ? [{ label: t('Move down'), icon: 'down' as const, keys: 'Alt ↓', isApart: kind !== 'photo' && at.index === 0, onSelect: () => void moveBlock(editor, at.index, at.index + 2) }]
      : []),
    { label: t('Duplicate'), icon: 'copy', onSelect: () => duplicateBlock(editor, at.index) },
    { label: t('Remove'), icon: 'bin', danger: true, onSelect: () => removeBlock(editor, at.index) },
  ]
  return (
    <div className="ed-gutter" style={{ top: at.top }}>
      <button
        type="button"
        className="ed-gutter__btn"
        tabIndex={-1}
        aria-label={t('Add a block below')}
        title={t('Add a block below')}
        onClick={() => askForBlock(editor, at.index)}
      >
        <Icon name="plus" />
      </button>
      <ActionMenu
        label={t('This block')}
        actions={actions}
        trigger={<Icon name="grip" />}
        triggerProps={{
          className: 'ed-gutter__btn ed-gutter__grip',
          tabIndex: -1,
          title: t('Drag to move, click for more'),
          draggable: true,
          onDragStart: (e) => onDragStart(e, at.index),
        }}
        onOpenChange={(open) => {
          isOpen.current = open
        }}
      />
    </div>
  )
}

const useMarks = (editor: Editor) =>
  useEditorState({
    editor,
    selector: ({ editor: now }) => {
      const place = currentPlace(now)
      return {
        bold: now.isActive('bold'),
        italic: now.isActive('italic'),
        code: now.isActive('code'),
        link: now.isActive('link'),
        href: String(now.getAttributes('link').href ?? ''),
        // Without the cursor in the text no kind is the current one.
        kind: place && now.isFocused ? kindOf(place.node) : '',
        hasMarks: now.can().toggleBold(),
        isFirst: place?.index === 0,
        isLast: place?.index === now.state.doc.childCount - 1,
        canUndo: now.can().undo(),
        canRedo: now.can().redo(),
      }
    },
  })

interface ToolProps {
  label: string
  keys?: string
  on?: boolean
  disabled?: boolean
  icon?: IconName
  className?: string
  children?: ReactNode
  onPress: () => void
}

function Tool({ label, keys, on, disabled, icon, className = '', children, onPress }: ToolProps) {
  return (
    <button
      type="button"
      className={`ed-tool ${className}`}
      aria-label={label}
      aria-pressed={on}
      title={keys ? `${label} (${keys})` : label}
      disabled={disabled}
      onClick={onPress}
    >
      {icon ? <Icon name={icon} /> : children}
    </button>
  )
}

/** Keeps the selection, and on a phone the keyboard, while a tool is pressed. */
const keepSelection = (e: ReactPointerEvent | React.MouseEvent) => {
  if (!(e.target as Element).closest('input')) e.preventDefault()
}

/** Bold, italic, code and a link. */
function MarkTools({ editor, onLink }: { editor: Editor; onLink: () => void }) {
  const is = useMarks(editor)
  const isOff = !is.hasMarks
  return (
    <>
      <Tool label={t('Bold')} keys={`${MOD} B`} on={is.bold} disabled={isOff} className="ed-tool--bold" onPress={() => editor.chain().focus().toggleBold().run()}>
        {t('B')}
      </Tool>
      <Tool label={t('Italic')} keys={`${MOD} I`} on={is.italic} disabled={isOff} className="ed-tool--italic" onPress={() => editor.chain().focus().toggleItalic().run()}>
        {t('I')}
      </Tool>
      <Tool label={t('Link')} keys={`${MOD} K`} icon="link" on={is.link} disabled={isOff} onPress={onLink} />
    </>
  )
}

function KindTools({ editor, kinds }: { editor: Editor; kinds: Kind[] }) {
  const is = useMarks(editor)
  return KINDS.filter(({ kind }) => kinds.includes(kind)).map(({ kind, label }) => (
    <Tool
      key={kind}
      label={t(label)}
      on={is.kind === kind}
      disabled={is.kind === 'photo'}
      icon={kind === 'list' ? 'list' : kind === 'quote' ? 'quote' : undefined}
      className={kind === 'h2' ? 'ed-tool--h2' : kind === 'h3' ? 'ed-tool--h3' : ''}
      onPress={() => turnInto(editor, kind)}
    >
      H
    </Tool>
  ))
}

/** The tools under the text; on a phone they stand above the keyboard while it is open. */
function Bar({
  editor,
  onPhoto,
  onLink,
  children,
}: {
  editor: Editor
  onPhoto: () => void
  onLink: () => void
  children: ReactNode
}) {
  const is = useMarks(editor)
  const words = useEditorState({
    editor,
    selector: ({ editor: now }) => now.getText({ blockSeparator: '\n' }).split(/\s+/).filter((word) => /[\p{L}\d]/u.test(word)).length,
  })
  return (
    <div className="ed-bar">
      <div className="ed-tools" role="toolbar" aria-label={t('Formatting')} onMouseDown={keepSelection}>
        <Tool
          label={t('Add a block')}
          keys="/"
          icon="plus"
          onPress={() => askForBlock(editor, currentPlace(editor)?.index ?? 0)}
        />
        <span className="ed-tools__sep" aria-hidden="true" />
        <MarkTools
          editor={editor}
          onLink={() => {
            const { empty, $from } = editor.state.selection
            // Without a selection the word under the cursor is meant.
            if (empty && !editor.isActive('link')) {
              const { parent, parentOffset } = $from
              const text = parent.textBetween(0, parent.content.size, ' ', ' ')
              const start = text.slice(0, parentOffset).search(/\S+$/)
              const from = start < 0 ? parentOffset : start
              const to = parentOffset + (/^\S*/.exec(text.slice(parentOffset))?.[0].length ?? 0)
              if (to === from) return editor.commands.focus()
              editor.chain().focus().setTextSelection({ from: $from.start() + from, to: $from.start() + to }).run()
            } else editor.commands.focus()
            onLink()
          }}
        />
        <span className="ed-tools__sep" aria-hidden="true" />
        <KindTools editor={editor} kinds={['h2', 'h3', 'list', 'quote']} />
        <Tool label={t('Photo')} icon="photo" onPress={onPhoto} />
        <span className="ed-tools__sep" aria-hidden="true" />
        <Tool label={t('Undo|in the editor')} keys={`${MOD} Z`} icon="undo" disabled={!is.canUndo} onPress={() => editor.chain().focus().undo().run()} />
        <Tool label={t('Redo')} keys={`${MOD} Shift Z`} icon="redo" disabled={!is.canRedo} onPress={() => editor.chain().focus().redo().run()} />
        <span className="ed-tools__sep ed-tools__touch" aria-hidden="true" />
        <Tool label={t('Move up')} icon="up" className="ed-tools__touch" disabled={is.isFirst} onPress={() => void stepBlock(editor, -1)} />
        <Tool label={t('Move down')} icon="down" className="ed-tools__touch" disabled={is.isLast} onPress={() => void stepBlock(editor, 1)} />
        <Tool label={t('Remove')} icon="bin" className="ed-tools__touch" onPress={() => removeBlock(editor, currentPlace(editor)?.index ?? -1)} />
      </div>
      <div className="ed-bar__end">
        <span className="ed-words">{many(words, '{n} word', '{n} words')}</span>
        {children}
      </div>
    </div>
  )
}

/** What can be done with the chosen words, right above them; or where the link under the cursor goes. */
function Bubble({
  editor,
  rootRef,
  askLink,
  onAskLink,
}: {
  editor: Editor
  rootRef: { current: HTMLElement | null }
  askLink: boolean
  onAskLink: (ask: boolean) => void
}) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [pressed, setPressed] = useState(false)
  const is = useMarks(editor)
  const now = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const { from, to, empty } = e.state.selection
      const isText = !(e.state.selection instanceof NodeSelection)
      return { from, to, focused: e.isFocused, hasWords: isText && !empty && e.state.doc.textBetween(from, to, ' ').trim() !== '' }
    },
  })
  const isShown = askLink || (now.focused && !pressed && (now.hasWords || is.link))

  // The words are being chosen until the button is let go.
  useEffect(() => {
    const down = (e: PointerEvent) => editor.view.dom.contains(e.target as Node) && setPressed(true)
    const up = () => setPressed(false)
    window.addEventListener('pointerdown', down)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointerdown', down)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [editor])

  useLayoutEffect(() => {
    const box = boxRef.current
    const root = rootRef.current
    if (!isShown || !box || !root) return
    const place = () => {
      const start = editor.view.coordsAtPos(now.from)
      const end = editor.view.coordsAtPos(now.to, -1)
      const edge = root.getBoundingClientRect()
      const middle = Math.abs(start.top - end.top) < 4 ? (start.left + end.left) / 2 : start.left + 60
      // The handles beside the blocks stay free.
      const left = Math.max(edge.left, 8, Math.min(middle - box.offsetWidth / 2, document.documentElement.clientWidth - box.offsetWidth - 8))
      const isBelow = start.top - box.offsetHeight - 10 < 90
      box.style.left = `${left - edge.left}px`
      box.style.top = `${(isBelow ? end.bottom + 10 : start.top - box.offsetHeight - 10) - edge.top}px`
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [isShown, askLink, now.from, now.to, now.hasWords, editor, rootRef])

  if (!isShown) return null
  const isOnlyLink = !now.hasWords && is.link && !askLink
  return (
    <div
      ref={boxRef}
      className={`ed-bubble ${askLink || isOnlyLink ? 'is-link' : ''}`}
      role="toolbar"
      aria-label={t('Chosen words')}
      onMouseDown={keepSelection}
    >
      {askLink ? (
        <LinkField editor={editor} href={is.href} onDone={() => onAskLink(false)} />
      ) : isOnlyLink ? (
        <>
          <a className="ed-bubble__address" href={is.href} target="_blank" rel="noopener noreferrer">
            {is.href.replace(/^https?:\/\/(www\.)?/, '')}
          </a>
          <Tool label={t('Change the link')} icon="pen" onPress={() => onAskLink(true)} />
          <Tool label={t('Remove the link')} icon="bin" onPress={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()} />
        </>
      ) : (
        <>
          <MarkTools editor={editor} onLink={() => onAskLink(true)} />
          <Tool label={t('Inline code')} keys={`${MOD} E`} icon="code" on={is.code} disabled={!is.hasMarks} onPress={() => editor.chain().focus().toggleCode().run()} />
          <span className="ed-tools__sep" aria-hidden="true" />
          <KindTools editor={editor} kinds={['h2', 'h3', 'list', 'quote']} />
        </>
      )}
    </div>
  )
}

function LinkField({ editor, href, onDone }: { editor: Editor; href: string; onDone: () => void }) {
  const [text, setText] = useState(href)
  const [isWrong, setIsWrong] = useState(false)
  const back = () => {
    onDone()
    editor.commands.focus()
  }
  const save = () => {
    // Not before the address is right: `focus` would take the cursor out of the field.
    const chain = () => editor.chain().focus().extendMarkRange('link')
    if (!text.trim()) chain().unsetLink().run()
    else {
      const address = readAddress(text)
      if (!address) return setIsWrong(true)
      chain().setLink({ href: address }).run()
    }
    onDone()
    editor.commands.setTextSelection(editor.state.selection.to)
  }
  const handleKey = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      e.preventDefault()
      save()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      back()
    }
  }
  return (
    <>
      <input
        autoFocus
        type="text"
        inputMode="url"
        className={`ed-bubble__field ${isWrong ? 'is-wrong' : ''}`}
        aria-label={t('Address of the link')}
        aria-invalid={isWrong}
        placeholder={t('Paste an address…')}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setText(e.target.value)
          setIsWrong(false)
        }}
        onKeyDown={handleKey}
      />
      <button type="button" className="ed-bubble__save" onClick={save}>
        {t('Done')}
      </button>
    </>
  )
}
