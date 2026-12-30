/** What makes the blocks of the article editor behave like one document. Only the texts, no page. */
import type { ArticleBlock } from './folioApi'

export type BlockType = ArticleBlock['type']

export interface Edited {
  blocks: ArticleBlock[]
  /** Where the cursor goes. */
  focus: { id: string; at: number }
}

export function blockText(block: ArticleBlock): string {
  return block.text ?? (block.items ?? []).join('\n')
}

const isList = (type: BlockType) => type === 'list' || type === 'tasks'

/** Another kind of block with the same text. */
function turned(block: ArticleBlock, type: BlockType, text: string): ArticleBlock {
  const { items: _items, ...rest } = block
  return { ...rest, type, text: type === 'h2' || type === 'h3' ? text.replace(/\s*\n\s*/g, ' ') : text }
}

const MARKS: Array<[RegExp, BlockType]> = [
  [/^##? $/, 'h2'],
  [/^### $/, 'h3'],
  [/^[-*•] $/, 'list'],
  [/^> $/, 'quote'],
  [/^```$/, 'code'],
]

/**
 * "## ", "- ", "> " or "```" has just been typed at the beginning of a line of a paragraph: from there on
 * it is a heading, a list, a quote or code. The lines above stay a paragraph.
 */
export function applyMark(
  blocks: ArticleBlock[],
  id: string,
  value: string,
  caret: number,
  newId: () => string,
): Edited | null {
  const index = blocks.findIndex((block) => block.id === id)
  const lineStart = value.lastIndexOf('\n', caret - 1) + 1
  const type = MARKS.find(([mark]) => mark.test(value.slice(lineStart, caret)))?.[1]
  if (!type || index < 0) return null

  const above = value.slice(0, lineStart).replace(/\n+$/, '')
  let own = value.slice(caret)
  let below = ''
  if (type === 'h2' || type === 'h3') {
    // Only this line is the heading.
    const end = own.indexOf('\n')
    if (end >= 0) [own, below] = [own.slice(0, end), own.slice(end + 1)]
  }
  const block = turned({ ...blocks[index], id: above ? newId() : id }, type, own)
  const parts: ArticleBlock[] = [
    ...(above ? [{ ...blocks[index], text: above }] : []),
    block,
    ...(below.trim() ? [{ id: newId(), type: 'paragraph' as const, text: below }] : []),
  ]
  return { blocks: [...blocks.slice(0, index), ...parts, ...blocks.slice(index + 1)], focus: { id: block.id, at: 0 } }
}

/** Backspace at the very beginning of a block. Null when there is nothing to do. */
export function backspaceAtStart(blocks: ArticleBlock[], id: string): Edited | null {
  const index = blocks.findIndex((block) => block.id === id)
  const block = blocks[index]
  if (!block || block.type === 'photo') return null
  const text = blockText(block)
  // First it is plain text again, as in every editor.
  if (block.type !== 'paragraph') {
    return { blocks: blocks.map((b) => (b === block ? turned(b, 'paragraph', text) : b)), focus: { id, at: 0 } }
  }
  const before = blocks[index - 1]
  if (!before) return null
  if (before.type === 'photo') {
    if (text) return null
    return { blocks: blocks.filter((b) => b !== block), focus: { id: before.id, at: (before.caption ?? '').length } }
  }
  const start = blockText(before)
  const joined = turned(before, before.type, start + text)
  return {
    blocks: blocks.flatMap((b) => (b === before ? [joined] : b === block ? [] : [b])),
    focus: { id: before.id, at: start.length },
  }
}

/** Enter on an empty line ends the block, and the writing goes on in a new paragraph. */
export function enterOnEmptyLine(
  blocks: ArticleBlock[],
  id: string,
  caret: number,
  newId: () => string,
): Edited | null {
  const index = blocks.findIndex((block) => block.id === id)
  const block = blocks[index]
  if (!block || block.type === 'code' || block.type === 'photo') return null
  const text = blockText(block)
  const [above, below] = [text.slice(0, caret), text.slice(caret)]
  if (!above.endsWith('\n') || (below && !below.startsWith('\n') && isList(block.type))) return null
  const rest = below.replace(/^\n/, '')
  const next = newId()
  const parts: ArticleBlock[] = [turned(block, block.type, above.slice(0, -1))]
  if (block.type === 'paragraph') parts.push({ id: next, type: 'paragraph', text: rest })
  else {
    parts.push({ id: next, type: 'paragraph', text: '' })
    if (rest.trim()) parts.push(turned({ ...block, id: newId() }, block.type, rest))
  }
  return { blocks: [...blocks.slice(0, index), ...parts, ...blocks.slice(index + 1)], focus: { id: next, at: 0 } }
}

/** The "/" command before the cursor: where it starts and what was typed after it. */
export function slashCommand(value: string, caret: number): { start: number; query: string } | null {
  // Only a "/" that starts a word: dates and links must not open the menu.
  const found = /(?:^|\s)\/([\p{L}\d]*)$/u.exec(value.slice(0, caret))
  return found && { start: caret - found[1].length - 1, query: found[1].toLowerCase() }
}
