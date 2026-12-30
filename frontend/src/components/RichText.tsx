import type { ReactNode } from 'react'

import { readInline, type Inline } from '../lib/inline'

function draw(parts: Inline[]): ReactNode[] {
  return parts.map((part, index) => {
    if (typeof part === 'string') return part
    if (part.type === 'code') return <code key={index}>{part.text}</code>
    if (part.type !== 'link') {
      const Mark = part.type
      return <Mark key={index}>{draw(part.inside)}</Mark>
    }
    return (
      <a key={index} className="text-link" href={part.href} target="_blank" rel="noopener noreferrer nofollow">
        {draw(part.inside)}
      </a>
    )
  })
}

/** Renders the inline marks the editor writes: **bold**, *italic*, `code` and links. */
export function RichText({ text }: { text?: string }) {
  return text ? <>{draw(readInline(text))}</> : null
}
