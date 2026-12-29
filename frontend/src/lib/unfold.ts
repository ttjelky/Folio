/**
 * A long text opens and folds like a curtain on a spring: the edge melts, the lines under it rise
 * into place, and a click halfway turns it around without a jump.
 */
import { clamp, Clock, lerp, smooth, Spring } from './inkMotion'
import { scrollerOf, sightOf } from './scroller'

const PACE = { ms: 560, damping: 1 }
/** Where the spring stands when the text is open. It counts in pixels, so 1 would be far too coarse. */
const OPEN = 1000
const FADE = 72
const RISE = 18

export class Unfold {
  #box: HTMLElement
  #limit: number
  #clock: Clock | null = null
  #open: Spring | null = null

  constructor(box: HTMLElement, limit: number) {
    this.#box = box
    this.#limit = limit
  }

  /** `card` is what must stay in sight when a text that was read to its end folds. */
  to(open: boolean, card: HTMLElement) {
    const scroller = scrollerOf(card)
    const cardTop = card.getBoundingClientRect().top - sightOf(scroller).top
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (!open && cardTop < 0) card.scrollIntoView({ block: 'start' })
      return
    }
    const from = this.#open?.x ?? (open ? 0 : OPEN)
    const speed = this.#open?.v ?? 0
    this.stop()

    const box = this.#box
    const text = box.firstElementChild as HTMLElement
    const top = text.getBoundingClientRect().top
    const lines = ([...text.children] as HTMLElement[]).map((node) => ({
      node,
      y: node.getBoundingClientRect().top - top,
    }))
    const clock = new Clock()
    const spring = new Spring(clock, from)
    spring.v = speed
    spring.to(open ? OPEN : 0, PACE)
    this.#clock = clock
    this.#open = spring

    const scroll = scroller.scrollTop
    const back = !open && cardTop < 0 ? scroll + cardTop - 16 : null

    clock.draw = () => {
      const p = clamp(spring.x / OPEN, 0, 1)
      const full = text.offsetHeight
      const h = lerp(this.#limit, full, p)
      box.style.maxHeight = 'none'
      box.style.overflow = 'hidden'
      box.style.height = `${h}px`
      const hidden = Math.min(FADE, full - this.#limit)
      const fade = FADE * clamp((full - h) / Math.max(1, hidden), 0, 1)
      box.style.maskImage = `linear-gradient(#000 calc(100% - ${fade}px), transparent)`
      for (const { node, y } of lines) {
        // Lines that are seen while it is folded never move.
        const low = y >= this.#limit
        node.style.translate = low && p < 1 ? `0 ${RISE * (1 - smooth(h - y, 0, 110))}px` : ''
      }
      if (back !== null && from > 0) {
        scroller.scrollTo({ top: lerp(scroll, back, clamp(1 - spring.x / from, 0, 1)), behavior: 'instant' })
      }
      if (spring.resting) this.stop()
    }
    clock.step(0)
    clock.start()
  }

  /** Gives the text back to the page as the classes describe it. */
  stop() {
    this.#clock?.stop()
    this.#clock = null
    this.#open = null
    const { style } = this.#box
    for (const name of ['max-height', 'overflow', 'height', 'mask-image']) style.removeProperty(name)
    for (const line of this.#box.firstElementChild?.children ?? []) {
      ;(line as HTMLElement).style.removeProperty('translate')
    }
  }
}
