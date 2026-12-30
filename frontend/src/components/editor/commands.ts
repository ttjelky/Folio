/** What the menus, the bar and the keys of the article editor do. */
import type { Editor } from '@tiptap/core'
import { AllSelection, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state'

import { newPhoto } from '../../lib/articleDoc'
import type { Text } from '../../lib/i18n'

export type Kind = 'paragraph' | 'h2' | 'h3' | 'list' | 'quote' | 'code'

export const KINDS: Array<{ kind: Kind; mark: string; label: Text; keys?: string }> = [
  { kind: 'paragraph', mark: '¶', label: 'Paragraph' },
  { kind: 'h2', mark: 'H', label: 'Heading', keys: '##' },
  { kind: 'h3', mark: 'h', label: 'Small heading', keys: '###' },
  { kind: 'list', mark: '•', label: 'List', keys: '-' },
  { kind: 'quote', mark: '”', label: 'Quote', keys: '>' },
  { kind: 'code', mark: '{}', label: 'Code', keys: '```' },
]

export interface Place {
  index: number
  pos: number
  node: Editor['state']['doc']
}

/** The blocks of the document: only those it holds itself, not the items of a list. */
export function placeAt(editor: Editor, index: number): Place | null {
  const { doc } = editor.state
  if (index < 0 || index >= doc.childCount) return null
  let pos = 0
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize
  return { index, pos, node: doc.child(index) }
}

export function currentPlace(editor: Editor): Place | null {
  return placeAt(editor, editor.state.selection.$from.index(0))
}

export function kindOf(node: Place['node']): Kind | 'photo' {
  switch (node.type.name) {
    case 'heading':
      return node.attrs.level === 3 ? 'h3' : 'h2'
    case 'bulletList':
      return 'list'
    case 'codeBlock':
      return 'code'
    case 'quote':
    case 'photo':
      return node.type.name
    default:
      return 'paragraph'
  }
}

/** The cursor goes there at once: Tiptap's own `focus` waits a frame, and quick letters would be lost. */
export function writeAt(editor: Editor, pos: number) {
  editor.commands.setTextSelection(pos)
  editor.view.focus()
}

/** Every chosen paragraph becomes an item of one list. */
function listParagraphs(tr: Transaction): boolean {
  const { $from, $to, from, to } = tr.selection
  const [first, last] = [$from.index(0), $to.index(0)]
  const lines = Array.from({ length: last - first + 1 }, (_, i) => tr.doc.child(first + i))
  if (lines.some((line) => line.type.name !== 'paragraph')) return false
  const { bulletList, listItem } = tr.doc.type.schema.nodes
  const list = bulletList.create(null, lines.map((line) => listItem.create(null, line)))
  tr.replaceWith($from.before(1), $to.after(1), list)
  // The list and every item before add their own edges.
  tr.setSelection(TextSelection.create(tr.doc, from + 2, to + 2 + (last - first) * 2))
  return true
}

/** Makes the chosen blocks another kind; the same kind again makes them plain text. */
export function turnInto(editor: Editor, kind: Kind) {
  const place = currentPlace(editor)
  const wanted = place && kindOf(place.node) === kind ? 'paragraph' : kind
  // Lists cannot be made of the whole document, only of the text in it.
  const { doc, selection } = editor.state
  const text = TextSelection.between(doc.resolve(selection.from), doc.resolve(selection.to))
  const chain = editor.chain().focus()
  if (selection instanceof AllSelection) chain.setTextSelection({ from: text.from, to: text.to })
  chain.clearNodes()
  if (wanted === 'h2' || wanted === 'h3') chain.setNode('heading', { level: wanted === 'h2' ? 2 : 3 })
  else if (wanted === 'list') chain.command(({ tr }) => listParagraphs(tr))
  else if (wanted === 'quote') chain.setNode('quote')
  else if (wanted === 'code') chain.setNode('codeBlock')
  chain.run()
}

/** The same for one block, wherever the cursor is. */
export function turnBlockInto(editor: Editor, index: number, kind: Kind) {
  const place = placeAt(editor, index)
  if (!place || kindOf(place.node) === kind) return
  const { doc, tr } = editor.state
  const end = place.pos + place.node.nodeSize - 1
  editor.view.dispatch(tr.setSelection(TextSelection.between(doc.resolve(place.pos + 1), doc.resolve(end))))
  turnInto(editor, kind)
  editor.commands.setTextSelection(editor.state.selection.to)
}

/** Puts a block before the one that is now at `to`; `to` may be one past the last. */
export function moveBlock(editor: Editor, from: number, to: number) {
  const place = placeAt(editor, from)
  const { doc, selection } = editor.state
  if (!place || to < 0 || to > doc.childCount || to === from || to === from + 1) return false
  const inside = selection.from - place.pos
  let target = placeAt(editor, to)?.pos ?? doc.content.size
  if (target > place.pos) target -= place.node.nodeSize
  const tr = editor.state.tr.delete(place.pos, place.pos + place.node.nodeSize).insert(target, place.node)
  // The cursor goes along with its block.
  const isInside = inside >= 0 && inside < place.node.nodeSize
  if (place.node.type.name === 'photo') tr.setSelection(NodeSelection.create(tr.doc, target))
  else tr.setSelection(TextSelection.near(tr.doc.resolve(target + (isInside ? Math.max(1, inside) : 1))))
  editor.view.dispatch(tr.scrollIntoView())
  return true
}

/** One step up or down for the block with the cursor. */
export function stepBlock(editor: Editor, step: -1 | 1) {
  const place = currentPlace(editor)
  return Boolean(place) && moveBlock(editor, place!.index, step < 0 ? place!.index - 1 : place!.index + 2)
}

export function duplicateBlock(editor: Editor, index: number) {
  const place = placeAt(editor, index)
  if (place) editor.view.dispatch(editor.state.tr.insert(place.pos + place.node.nodeSize, place.node))
}

export function removeBlock(editor: Editor, index: number) {
  const place = placeAt(editor, index)
  if (!place) return
  editor.chain().deleteRange({ from: place.pos, to: place.pos + place.node.nodeSize }).focus().run()
}

/** Photos before the block that is now at `index`; an empty line there gives them its place. */
export function insertPhotos(editor: Editor, sources: string[], index: number) {
  const photos = sources.map((source) => ({ type: 'photo', attrs: newPhoto(source) }))
  const isEmpty = (place: Place | null) => place?.node.type.name === 'paragraph' && place.node.content.size === 0
  const line = [placeAt(editor, index - 1), placeAt(editor, index)].find(isEmpty)
  if (line) editor.chain().insertContentAt({ from: line.pos, to: line.pos + line.node.nodeSize }, photos).run()
  else editor.chain().insertContentAt(placeAt(editor, index)?.pos ?? editor.state.doc.content.size, photos).run()
}

/** An empty line under the block, or the block itself when it is one, with the menu of blocks open. */
export function askForBlock(editor: Editor, index: number) {
  const place = placeAt(editor, index)
  if (!place) return
  const isEmpty = place.node.type.name === 'paragraph' && place.node.content.size === 0
  const at = isEmpty ? place.pos : place.pos + place.node.nodeSize
  const chain = editor.chain()
  if (!isEmpty) chain.insertContentAt(at, { type: 'paragraph' })
  chain.setTextSelection(at + 1).insertContent('/').run()
  editor.view.focus()
}

/** The "/" command before the cursor: where it starts and what was typed after it. */
export function slashCommand(text: string): { length: number; query: string } | null {
  // Only a "/" that starts a word: dates and links must not open the menu.
  const found = /(?:^|\s)\/([\p{L}\d]*)$/u.exec(text)
  return found && { length: found[1].length + 1, query: found[1].toLowerCase() }
}

/** An address as it was typed, or null when it cannot be one. */
export function readAddress(typed: string): string | null {
  const text = typed.trim()
  const address = /^https?:\/\//i.test(text) ? text : `https://${text}`
  return /^https?:\/\/[^\s/.]+\.[^\s]+$/i.test(address) || /^https?:\/\/localhost/i.test(address) ? address : null
}
