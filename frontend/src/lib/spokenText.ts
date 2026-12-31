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

/** A word without its punctuation and capitals: what has to stay the same when marks are added. */
export const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

const ENDS_SENTENCE = /[.!?…]["”»)]*$/
export const endsSentence = (word: string) => ENDS_SENTENCE.test(word)
const upper = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/**
 * What the AI wrote, laid on the words that were said: one marked word for each of them.
 * Null when it changed, dropped or added a word, because the words belong to the speaker.
 */
export function layMarks(words: string[], written: string): string[] | null {
  const marked: string[] = []
  const queue = wordsOf(written)
  while (queue.length) {
    const token = queue.shift()!
    while (marked.length < words.length && !bare(words[marked.length]) && token !== words[marked.length]) {
      marked.push(words[marked.length])
    }
    const word = words[marked.length]
    if (word !== undefined && (token === word || (bare(token) && bare(token) === bare(word)))) {
      marked.push(token)
    } else if (!bare(token)) {
      // A dash between words belongs to the one before it.
      if (marked.length) marked[marked.length - 1] += ` ${token}`
    } else if (/[\p{L}\p{N}][-–—]+[\p{L}\p{N}]/u.test(token)) {
      queue.unshift(...token.split(/[-–—]+/).filter(Boolean))
    } else {
      return null
    }
  }
  while (marked.length < words.length && !bare(words[marked.length])) marked.push(words[marked.length])
  return marked.length === words.length ? marked : null
}

/** The words as they are heard now with the marks found for them earlier, where they are still the same. */
export function withMarks(words: string[], marks: (string | undefined)[]): string[] {
  const out: string[] = []
  words.forEach((word, i) => {
    const mark = marks[i]
    if (mark !== undefined && (mark === word || bare(mark) === bare(word))) out.push(mark)
    else out.push(i > 0 && endsSentence(out[i - 1]) ? upper(word) : word)
  })
  return out
}

const set = (words: string) => new Set(words.split(' '))
/** Almost always after a comma, unless a word of `NO_COMMA_AFTER` stands before them. */
const COMMA_BEFORE = set(
  'що щоб щоби якщо якби але проте однак зате бо хоча оскільки доки поки а коли де куди звідки ' +
    'який яка яке які якого якої яких якому якій яким якою якими but although whereas',
)
const NO_COMMA_AFTER = set(
  'і й та а але чи або бо не ні навіть тільки лише саме так тому потому хіба мов ніби немов ' +
    'в у на з із зі до від для про за по при через під над між без біля після перед о об and or not',
)
/** Nobody ends a sentence with these, so a pause after them is only a thought. */
const GOES_ON = set(
  'і й та а але чи або бо не що щоб якщо коли де як який яка яке які потім тому також ще дуже мій моя моє мої ' +
    'в у на з із зі до від для про за по при через під над між без біля після перед ' +
    'and or but so then because if when that which the a an my to of in on at for with from by about is was i',
)
const JOINS = set('і й та або чи and or')

/**
 * Without the AI: commas before the words that ask for one, and a full stop where the speaker paused.
 * `pauses` holds the number of words that had been said at each pause.
 */
export function markByRules(words: string[], pauses: Set<number>, afterSentence: boolean): string[] {
  const out: string[] = []
  words.forEach((word, i) => {
    const own = bare(word)
    const next = words[i + 1] === undefined ? '' : bare(words[i + 1])
    let mark = ''
    if (/[\p{L}\p{N}%]$/u.test(word)) {
      if (COMMA_BEFORE.has(next) && !NO_COMMA_AFTER.has(own)) mark = ','
      else if (pauses.has(i + 1) && !GOES_ON.has(own) && !JOINS.has(next) && !COMMA_BEFORE.has(next)) mark = '.'
    }
    const isFirst = i === 0 ? afterSentence : endsSentence(out[i - 1])
    out.push((isFirst ? upper(word) : word) + mark)
  })
  return out
}

/** Words put into the middle of a sentence do not end it. */
export function openEnd(words: string[], after: string): string[] {
  if (!words.length || !after.trim() || /^\s*(\n|[\p{Lu}])/u.test(after)) return words
  return [...words.slice(0, -1), words.at(-1)!.replace(/[.,;:!?…]+$/, '')]
}
