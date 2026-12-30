/** How spoken words become written ones: joining what the browser heard, and fitting it into the text. */

export interface Heard {
  text: string
  /** The browser will not change this part any more. */
  final: boolean
}

export const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean)

/**
 * One line of words from all results of a recognition. Chrome on Android sends every result with the
 * words of the one before it ("ran", "ran five", "ran five km"), so there the longer one replaces it.
 */
export function joinHeard(results: Heard[], repeats: boolean): { words: string[]; settled: number } {
  const parts: Heard[] = []
  for (const { text, final } of results) {
    const said = text.trim()
    if (!said) continue
    const last = parts.at(-1)
    if (repeats && last && `${said} `.toLowerCase().startsWith(`${last.text} `.toLowerCase())) parts.pop()
    parts.push({ text: said, final })
  }
  const firstOpen = parts.findIndex((part) => !part.final)
  const closed = firstOpen < 0 ? parts : parts.slice(0, firstOpen)
  return {
    words: parts.flatMap((part) => wordsOf(part.text)),
    settled: closed.reduce((n, part) => n + wordsOf(part.text).length, 0),
  }
}

const startsSentence = (before: string) => /(^|[.!?…]["”»)]*\s+|\n\s*)$/.test(before) || !before.trim()

/** The words with the spaces and the capital letter that their place in the text asks for. */
export function fitWords(before: string, words: string[], after: string) {
  if (words.length === 0) return { lead: '', words, tail: '' }
  const glued = /^[,.!?;:…)»”]/.test(words[0])
  const lead = before === '' || /[\s([{«“]$/.test(before) || glued ? '' : ' '
  const first = startsSentence(before + lead) ? words[0].charAt(0).toUpperCase() + words[0].slice(1) : words[0]
  const tail = after === '' || /^[\s,.!?;:…)\]}»”]/.test(after) ? '' : ' '
  return { lead, words: [first, ...words.slice(1)], tail }
}
