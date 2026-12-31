/**
 * Spoken words come out of the paper softly instead of jumping in. A textarea cannot fade a single word,
 * so while words arrive its own text is transparent, and this layer shows the same text at the same
 * place. The field always holds the whole text; the layer is only its picture.
 */

import { bare } from './spokenText'

/** Words that came together follow one another, but never far behind the voice. */
const STEP_MS = 55
const MOST_BEHIND_MS = 280
const RISE: KeyframeAnimationOptions = { duration: 320, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'backwards' }

export class SpokenLayer {
  #field: HTMLTextAreaElement
  #layer: HTMLElement
  #text = document.createElement('div')
  #spans: HTMLSpanElement[] = []
  #before: string | null = null
  #shown = ''
  #closing: number | undefined
  /** When the last word on its way begins to appear. */
  #lastStart = 0

  constructor(field: HTMLTextAreaElement, layer: HTMLElement) {
    this.#field = field
    this.#layer = layer
    layer.replaceChildren(this.#text)
  }

  /** The first `settled` words will not change any more; the others are a shade lighter. */
  show(before: string, words: string[], settled: number, after: string) {
    window.clearTimeout(this.#closing)
    if (before !== this.#before) this.#spans = []
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const now = performance.now()
    const fresh = Math.max(1, words.length - this.#spans.length)
    const step = Math.min(STEP_MS, MOST_BEHIND_MS / fresh)
    let start = Math.min(Math.max(now, this.#lastStart + step), now + MOST_BEHIND_MS)

    const spans = words.map((word, i) => {
      const known = this.#spans[i]
      const span = known ?? document.createElement('span')
      span.classList.toggle('is-open', i >= settled)
      if (known?.textContent === word) return span
      if (known && bare(known.textContent) === bare(word)) {
        // Only a comma or a capital letter: the word itself stands still.
        known.textContent = word
        return known
      }
      span.textContent = word
      if (calm) return span
      if (known) {
        // Heard better now: the word changes where it stands, without a new entrance.
        span.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' })
        return span
      }
      span.animate(
        [
          { opacity: 0, filter: 'blur(3px)' },
          { opacity: 1, filter: 'blur(0)' },
        ],
        { ...RISE, delay: start - now },
      )
      this.#lastStart = start
      start += step
      return span
    })
    this.#spans = spans
    this.#before = before
    this.#text.replaceChildren(before, ...spans.flatMap((span, i) => (i ? [' ', span] : [span])), `${after}\u200b`)
    this.#shown = before + words.join(' ') + after
    this.#field.classList.add('is-spoken')
    this.#layer.hidden = false
    this.place()
  }

  /** Call it when the field scrolls or changes its width. */
  place() {
    if (this.#layer.hidden) return
    // Something was typed: the field shows it itself.
    if (this.#field.value !== this.#shown) return this.close()
    this.#text.style.width = `${this.#field.clientWidth}px`
    this.#text.style.transform = `translateY(${-this.#field.scrollTop}px)`
  }

  /** All words stay as they are, and the field takes over once they have appeared. */
  settle() {
    for (const span of this.#spans) span.classList.remove('is-open')
    window.clearTimeout(this.#closing)
    this.#closing = window.setTimeout(() => this.close(), Math.max(0, this.#lastStart - performance.now()) + 500)
  }

  close() {
    window.clearTimeout(this.#closing)
    this.#layer.hidden = true
    this.#field.classList.remove('is-spoken')
    this.#text.replaceChildren()
    this.#spans = []
    this.#before = null
  }
}
