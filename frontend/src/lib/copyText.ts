/** Copying an article or an update: formatted for a letter or a document, or as Markdown. */
import { changelogLines } from './changelogTags'
import { toast } from './feedback'
import type { ArticleBlock, DailyLog, ProjectChangelog } from './folioApi'
import { t } from './i18n'
import { plainInline, readInline, type Inline } from './inline'

type Copied = Pick<ArticleBlock, 'type' | 'text' | 'items' | 'caption' | 'note_intro' | 'notes'>

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)

function inlineHtml(parts: Inline[]): string {
  return parts
    .map((part) => {
      if (typeof part === 'string') return escape(part)
      if (part.type === 'code') return `<code>${escape(part.text)}</code>`
      if (part.type === 'link') return `<a href="${escape(part.href)}">${inlineHtml(part.inside)}</a>`
      return `<${part.type}>${inlineHtml(part.inside)}</${part.type}>`
    })
    .join('')
}

const itemsOf = (block: Copied) => block.items ?? block.text?.split('\n') ?? []

/** Photos stay behind: their data is no text. The words next to them come along. */
function wordsBesidePhoto(block: Copied): Copied[] {
  const words: Copied[] = [block.caption, block.note_intro]
    .filter((text) => text?.trim())
    .map((text) => ({ type: 'paragraph', text }))
  return block.notes?.length ? [...words, { type: 'list', items: block.notes }] : words
}

function write(blocks: Copied[], how: 'html' | 'markdown' | 'plain'): string {
  const flat = blocks.flatMap((block) => (block.type === 'photo' ? wordsBesidePhoto(block) : block))
  if (how === 'html') {
    return flat
      .map((block) => {
        const text = inlineHtml(readInline(block.text ?? ''))
        if (block.type === 'code') return `<pre><code>${escape(block.text ?? '')}</code></pre>`
        if (block.type === 'quote') return `<blockquote>${text}</blockquote>`
        if (block.type === 'h2' || block.type === 'h3') return `<${block.type}>${text}</${block.type}>`
        if (block.type !== 'list' && block.type !== 'tasks') return `<p>${text}</p>`
        return `<ul>${itemsOf(block).map((item) => `<li>${inlineHtml(readInline(item))}</li>`).join('')}</ul>`
      })
      .join('')
  }
  const isPlain = how === 'plain'
  const line = (text: string) => (isPlain ? plainInline(text) : text)
  return flat
    .map((block) => {
      const text = line(block.text ?? '')
      if (block.type === 'code') return isPlain ? (block.text ?? '') : `\`\`\`\n${block.text ?? ''}\n\`\`\``
      if (block.type === 'quote') return isPlain ? `“${text}”` : `> ${text}`
      if (block.type === 'h2') return isPlain ? text : `## ${text}`
      if (block.type === 'h3') return isPlain ? text : `### ${text}`
      if (block.type !== 'list' && block.type !== 'tasks') return text
      return itemsOf(block).map((item) => `${isPlain ? '•' : '-'} ${line(item)}`).join('\n')
    })
    .filter(Boolean)
    .join('\n\n')
}

async function copy(title: string, blocks: Copied[], asMarkdown: boolean) {
  try {
    if (asMarkdown) await navigator.clipboard.writeText(`# ${title}\n\n${write(blocks, 'markdown')}\n`)
    else {
      const parts = {
        'text/html': `<h1>${escape(title)}</h1>${write(blocks, 'html')}`,
        'text/plain': `${title}\n\n${write(blocks, 'plain')}\n`,
      }
      const data = Object.entries(parts).map(([type, text]) => [type, new Blob([text], { type })])
      await navigator.clipboard.write([new ClipboardItem(Object.fromEntries(data))])
    }
    toast(t('Copied.'))
  } catch {
    toast(t('This browser does not let Folio copy. Select the text instead.'), 'error')
  }
}

export function copyArticle(log: DailyLog, asMarkdown = false) {
  const lead: Copied[] = log.lead_subtitle ? [{ type: 'paragraph', text: log.lead_subtitle }] : []
  return copy(log.day_title || t('Evening Entry'), [...lead, ...log.blocks], asMarkdown)
}

export function copyUpdate(update: ProjectChangelog, asMarkdown = false) {
  const blocks: Copied[] = update.summary ? [{ type: 'paragraph', text: update.summary }] : []
  for (const line of changelogLines(update)) {
    const text = line.tag ? `**${t(line.tag)}:** ${line.text}` : line.text
    const last = blocks.at(-1)
    if (line.kind === 'heading') blocks.push({ type: 'h2', text })
    else if (line.kind === 'text') blocks.push({ type: 'paragraph', text })
    else if (last?.type === 'list') last.items!.push(text)
    else blocks.push({ type: 'list', items: [text] })
  }
  return copy(`${update.version_or_tag} · ${update.title}`, blocks, asMarkdown)
}
