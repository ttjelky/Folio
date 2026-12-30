/** The marks inside a line: **bold**, *italic*, `code` and links. Shared by the page and the copy. */
export type Inline =
  | string
  | { type: 'code'; text: string }
  | { type: 'strong' | 'em'; inside: Inline[] }
  | { type: 'link'; href: string; inside: Inline[] }

// Only web addresses become links, so nothing in a text can run a script.
const LETTER = String.raw`\\.|[^*\n\\]`
const MARK = new RegExp(
  [
    // A mark with a backslash before it is only a character.
    String.raw`\\([\\\`*[\]])`,
    String.raw`\`([^\`\n]+)\``,
    String.raw`\[((?:\\.|[^\]\n\\])+)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)`,
    String.raw`(https?:\/\/[^\s<>"«»“”*\`]+)`,
    String.raw`\*\*((?:${LETTER}|\*(?:${LETTER})+\*)+)\*\*`,
    String.raw`\*((?![*\s])(?:${LETTER}|\*\*(?:${LETTER})+\*\*)+)\*`,
  ].join('|'),
  'g',
)
const unescaped = (text: string) => text.replace(/\\([\\`*[\]])/g, '$1')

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
    const [all, sign, code, label, href, bare, strong, em] = match
    if (match.index > from) parts.push(text.slice(from, match.index))
    from = match.index + all.length
    if (sign) parts.push(sign)
    else if (code) parts.push({ type: 'code', text: code })
    else if (href) parts.push({ type: 'link', href, inside: [unescaped(label)] })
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

/** A piece of a line with all its marks, as the article editor holds it. */
export interface Run {
  text: string
  strong?: boolean
  em?: boolean
  code?: boolean
  href?: string
}

export function readRuns(text: string): Run[] {
  const flatten = (parts: Inline[], marks: Omit<Run, 'text'>): Run[] =>
    parts.flatMap((part) => {
      if (typeof part === 'string') return part ? [{ ...marks, text: part }] : []
      if (part.type === 'code') return [{ ...marks, code: true, text: part.text }]
      return flatten(part.inside, part.type === 'link' ? { ...marks, href: part.href } : { ...marks, [part.type]: true })
    })
  return flatten(readInline(text), {})
}

/** Runs of neighbours that agree on a mark, each with what they say. */
function grouped(runs: Run[], mark: 'strong' | 'em' | 'href'): Array<{ value: string | boolean | undefined; runs: Run[] }> {
  const groups: Array<{ value: string | boolean | undefined; runs: Run[] }> = []
  for (const run of runs) {
    const value = run[mark] || undefined
    const last = groups.at(-1)
    if (last && last.value === value) last.runs.push(run)
    else groups.push({ value, runs: [run] })
  }
  return groups
}

/** Spaces at the edge of a mark would stop it from being one, so they go outside. */
function wrapped(text: string, sign: string): string {
  const inside = text.trim()
  if (!inside) return text
  const start = text.indexOf(inside)
  return text.slice(0, start) + sign + inside + sign + text.slice(start + inside.length)
}

function writeLine(runs: Run[], careful: boolean): string {
  const plain = (run: Run) => {
    if (run.code && !run.text.includes('`')) return `\`${run.text}\``
    return careful ? run.text.replace(/[\\`*[\]]/g, '\\$&') : run.text
  }
  const links = (part: Run[]) =>
    grouped(part, 'href')
      .map(({ value, runs: linked }) => {
        const text = linked.map(plain).join('')
        if (!value) return text
        const href = String(value)
        if (!careful && href === text) return text
        const isSafe = /^https?:\/\/(?:[^()\s]|\([^()\s]*\))+$/.test(href)
        return `[${text}](${isSafe ? href : href.replace(/[()\s]/g, encodeURIComponent).replace(/\(/g, '%28').replace(/\)/g, '%29')})`
      })
      .join('')
  return grouped(runs, 'strong')
    .map(({ value, runs: bold }) => {
      const text = grouped(bold, 'em')
        .map((part) => (part.value ? wrapped(links(part.runs), '*') : links(part.runs)))
        .join('')
      return value ? wrapped(text, '**') : text
    })
    .join('')
}

/** Every letter with its marks; a space looks the same with and without them. */
const shape = (runs: Run[]) =>
  runs
    .flatMap(({ text, strong, em, code, href }) =>
      [...text].map((letter) => (letter.trim() ? `${letter}${strong ? 'b' : ''}${em ? 'i' : ''}${code ? 'c' : ''}${href ?? ''}` : ' ')),
    )
    .join('|')

/** The opposite of `readRuns`, for one line. Signs that would be read as marks get a backslash. */
export function writeRuns(runs: Run[]): string {
  const simple = writeLine(runs, false)
  return shape(readRuns(simple)) === shape(runs) ? simple : writeLine(runs, true)
}
