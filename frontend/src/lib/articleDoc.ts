/** The article as Folio saves it (blocks) and as the editor holds it (a ProseMirror document). */
import type { JSONContent } from '@tiptap/core'

import type { ArticleBlock } from './folioApi'
import { readRuns, writeRuns, type Run } from './inline'

/** What the editor keeps about a photo. */
export interface PhotoAttrs {
  image_url: string
  caption: string
  layout: 'full' | 'split'
  note_intro: string
  notes: string[]
}

export const newPhoto = (image_url: string): PhotoAttrs => ({
  image_url,
  caption: '',
  layout: 'full',
  note_intro: '',
  notes: [],
})

function toText({ text, strong, em, code, href }: Run): JSONContent {
  const marks = [
    ...(href ? [{ type: 'link', attrs: { href } }] : []),
    ...(strong ? [{ type: 'bold' }] : []),
    ...(em ? [{ type: 'italic' }] : []),
    ...(code ? [{ type: 'code' }] : []),
  ]
  return { type: 'text', text, ...(marks.length ? { marks } : {}) }
}

/** The lines of a text with breaks between them. */
function toInline(text = ''): JSONContent[] {
  return text
    .split('\n')
    .flatMap((line, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...readRuns(line).map(toText)])
}

const plainText = (text = ''): JSONContent[] => (text ? [{ type: 'text', text }] : [])

function toNode(block: ArticleBlock): JSONContent {
  switch (block.type) {
    case 'h2':
    case 'h3':
      return {
        type: 'heading',
        attrs: { level: block.type === 'h2' ? 2 : 3 },
        content: plainText((block.text ?? '').replace(/\s*\n\s*/g, ' ')),
      }
    case 'quote':
      return { type: 'quote', content: toInline(block.text) }
    case 'code':
      return { type: 'codeBlock', content: plainText(block.text) }
    case 'list':
    case 'tasks': {
      const items = block.items ?? (block.text ?? '').split('\n')
      return {
        type: 'bulletList',
        attrs: { isTasks: block.type === 'tasks' },
        content: (items.length ? items : ['']).map((item) => ({
          type: 'listItem',
          content: [{ type: 'paragraph', content: toInline(item) }],
        })),
      }
    }
    case 'photo':
      return {
        type: 'photo',
        attrs: {
          image_url: block.image_url ?? '',
          caption: block.caption ?? '',
          layout: block.layout ?? 'full',
          note_intro: block.note_intro ?? '',
          notes: block.notes ?? [],
        },
      }
    default:
      return { type: 'paragraph', content: toInline(block.text) }
  }
}

export function blocksToDoc(blocks: ArticleBlock[]): JSONContent {
  return { type: 'doc', content: blocks.length ? blocks.map(toNode) : [{ type: 'paragraph' }] }
}

function fromInline(content: JSONContent[] = []): string {
  const lines: Run[][] = [[]]
  for (const node of content) {
    if (node.type === 'hardBreak') lines.push([])
    else if (node.text) {
      const marks = new Map((node.marks ?? []).map((mark) => [mark.type, mark.attrs]))
      lines.at(-1)!.push({
        text: node.text,
        strong: marks.has('bold'),
        em: marks.has('italic'),
        code: marks.has('code'),
        href: marks.get('link')?.href,
      })
    }
  }
  return lines.map(writeRuns).join('\n').trim()
}

const wordsOf = (node: JSONContent): string =>
  (node.content ?? []).map((part) => part.text ?? (part.type === 'hardBreak' ? ' ' : wordsOf(part))).join('')

function toBlock(node: JSONContent): Omit<ArticleBlock, 'id'> | null {
  const written = (type: ArticleBlock['type'], text: string) => (text.trim() ? { type, text } : null)
  switch (node.type) {
    case 'heading':
      return written(node.attrs?.level === 3 ? 'h3' : 'h2', wordsOf(node).trim())
    case 'quote':
      return written('quote', fromInline(node.content))
    case 'codeBlock':
      return written('code', wordsOf(node))
    case 'bulletList': {
      // An item is one line in Folio.
      const items = (node.content ?? [])
        .map((item) => (item.content ?? []).map((part) => fromInline(part.content)).join(' ').replace(/\n/g, ' '))
        .filter((item) => item.trim())
      return items.length ? { type: node.attrs?.isTasks ? 'tasks' : 'list', text: items.join('\n'), items } : null
    }
    case 'photo': {
      const photo = node.attrs as PhotoAttrs
      return {
        type: 'photo',
        ...photo,
        caption: photo.caption.trim(),
        note_intro: photo.note_intro.trim(),
        notes: photo.notes.map((note) => note.trim()).filter(Boolean),
      }
    }
    default:
      return written('paragraph', fromInline(node.content))
  }
}

/** Without the empty lines. */
export function docToBlocks(doc: JSONContent): ArticleBlock[] {
  return (doc.content ?? [])
    .map(toBlock)
    .filter((block) => block !== null)
    .map((block, i) => ({ id: `b-${i + 1}`, ...block }))
}

const LINE_MARKS = /^(?:#{1,6} |[-*•] |> |```)/

/** Plain text with Markdown in it, as other apps and assistants give it away. Null when it is only text. */
export function markdownToBlocks(markdown: string): ArticleBlock[] | null {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  if (!lines.some((line) => LINE_MARKS.test(line.trimStart())) && !/\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:/.test(markdown)) {
    return null
  }
  const blocks: Array<Omit<ArticleBlock, 'id'>> = []
  let isOpen = false
  const add = (type: ArticleBlock['type'], text: string) => {
    const last = blocks.at(-1)
    if (isOpen && last?.type === type) {
      last.text = `${last.text}\n${text}`
      if (type === 'list') last.items!.push(text)
    } else blocks.push({ type, text, ...(type === 'list' ? { items: [text] } : {}) })
    isOpen = true
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    const heading = /^(#{1,6}) +(.+?)#*$/.exec(line)
    if (line.startsWith('```')) {
      const end = lines.findIndex((other, at) => at > i && other.trim().startsWith('```'))
      const last = end < 0 ? lines.length : end
      blocks.push({ type: 'code', text: lines.slice(i + 1, last).join('\n') })
      i = last
      isOpen = false
    } else if (!line || /^([-*_])\1{2,}$/.test(line)) isOpen = false
    else if (heading) {
      blocks.push({ type: heading[1].length < 3 ? 'h2' : 'h3', text: heading[2].trim().replace(/\*\*/g, '') })
      isOpen = false
    } else if (/^[-*•] /.test(line)) add('list', line.slice(2).replace(/^\[[ x]\] /i, '').trim())
    else if (line.startsWith('>')) add('quote', line.replace(/^>\s?/, ''))
    else add('paragraph', line)
  }
  return blocks.map((block, i) => ({ id: `p-${i}`, ...block }))
}
