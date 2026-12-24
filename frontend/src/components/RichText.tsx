import type { ReactNode } from 'react'

const INLINE = /(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*|`[^`\n]+`)/

/** Renders the inline marks the editor writes: **bold**, *italic* and `code`. */
export function RichText({ text }: { text?: string }) {
  if (!text) return null
  const parts: ReactNode[] = text.split(INLINE).map((part, index) => {
    if (index % 2 === 0) return part
    if (part.startsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>
    return <em key={index}>{part.slice(1, -1)}</em>
  })
  return <>{parts}</>
}
