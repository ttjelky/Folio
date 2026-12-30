/** The marks inside a line: **bold**, *italic*, `code` and links. Shared by the page and the copy. */
export type Inline =
  | string
  | { type: 'code'; text: string }
  | { type: 'strong' | 'em'; inside: Inline[] }
  | { type: 'link'; href: string; inside: Inline[] }

// Only web addresses become links, so nothing in a text can run a script.
const MARK =
  /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)|(https?:\/\/[^\s<>"«»“”*`]+)|\*\*([^*\n]+)\*\*|\*([^*\s][^*\n]*)\*/g

/** The full stop after an address belongs to the sentence, and so does a bracket that was opened before it. */
function trimAddress(address: string): string {
  for (;;) {
    const last = address.at(-1)!
    const opened = address.split('(').length
    const closed = address.split(')').length
    if (/[.,;:!?'’\]}]/.test(last) || (last === ')' && closed > opened)) address = address.slice(0, -1)
    else return address
  }
}

export function readInline(text: string): Inline[] {
  const parts: Inline[] = []
  let from = 0
  for (const match of text.matchAll(MARK)) {
    const [all, code, label, href, bare, strong, em] = match
    if (match.index > from) parts.push(text.slice(from, match.index))
    from = match.index + all.length
    if (code) parts.push({ type: 'code', text: code })
    else if (href) parts.push({ type: 'link', href, inside: [label] })
    else if (strong) parts.push({ type: 'strong', inside: readInline(strong) })
    else if (em) parts.push({ type: 'em', inside: readInline(em) })
    else {
      const address = trimAddress(bare)
      from = match.index + address.length
      parts.push(address.length > 'https://'.length ? { type: 'link', href: address, inside: [address] } : address)
    }
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts
}

/** The words alone. */
export function plainInline(text: string): string {
  const join = (parts: Inline[]): string =>
    parts.map((part) => (typeof part === 'string' ? part : part.type === 'code' ? part.text : join(part.inside))).join('')
  return join(readInline(text))
}
