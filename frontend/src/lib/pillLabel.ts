/** The line inside the ink pill of an island scene: an icon and words, which may run like a reel. */
import { Clock, ease, ignore, type Pace, type Shell } from './inkMotion'

export const PILL = 52

const FOLD_X: Pace = { ms: 440, damping: 0.87 }
const FOLD_Y: Pace = { ms: 390, damping: 0.86 }
const NEXT: Pace = { ms: 390, damping: 0.76 }

const ICONS = {
  wait: '<circle cx="8" cy="8" r="6"/><path d="M8 2a6 6 0 0 1 6 6"/>',
  done: '<path d="M3 8.6 6.5 12 13 4.8" pathLength="100"/>',
  fail: '<path d="M8 3.2v5.6M8 12.4v.1"/>',
}

export class PillLabel {
  #clock: Clock
  #layer: HTMLElement
  #pill: Shell
  #now: { node: HTMLElement; width: number; stop: () => void } | null = null

  constructor(clock: Clock, layer: HTMLElement, pill: Shell) {
    this.#clock = clock
    this.#layer = layer
    this.#pill = pill
  }

  get shown() {
    return this.#now !== null
  }

  /** Changes the words, and the pill takes the width they need. */
  show(icon: keyof typeof ICONS, words: string, reading = false) {
    const pill = this.#pill
    const old = this.#now
    if (old) {
      old.stop()
      const { style } = old.node
      const from = Number(style.opacity || 1)
      this.#now = null
      this.#clock
        .tween(130, (p) => {
          style.opacity = `${from * (1 - p)}`
          style.marginTop = `${-10 * p}px`
          style.filter = `blur(${p * 5}px)`
        })
        .then(() => old.node.remove(), ignore)
    }

    const node = document.createElement('div')
    node.className = 'dump-island__label'
    node.innerHTML = `<svg class="is-${icon}" viewBox="0 0 16 16">${ICONS[icon]}</svg><span><b></b></span>`
    const line = node.querySelector('span')!
    const run = node.querySelector('b')!
    run.textContent = words
    line.classList.toggle('dump-island__reel', reading)
    this.#layer.append(node)

    let stop: () => void = ignore
    const loop = run.offsetWidth + 36
    if (reading && run.offsetWidth > line.offsetWidth) {
      run.after(run.cloneNode(true))
      let way = 0
      stop = this.#clock.each((ms) => {
        way = (way + ms * 0.075) % loop
        line.style.setProperty('--way', `${-way}px`)
      })
    }
    if (icon === 'done') {
      const tick = node.querySelector('path')!
      void this.#clock.tween(260, (p) => (tick.style.strokeDashoffset = `${100 * (1 - p)}`), {
        delay: 130,
      })
    }

    void this.#clock.tween(
      240,
      (p) => {
        node.style.opacity = `${p}`
        node.style.marginTop = `${10 * (1 - p)}px`
        node.style.filter = p < 0.99 ? `blur(${(1 - p) * 5}px)` : ''
      },
      { delay: old ? 60 : 150 },
    )
    const width = node.offsetWidth
    this.#now = { node, width, stop }
    const w = Math.min(width + 44, window.innerWidth - 32)
    pill.to(
      { x: pill.cx.goal - w / 2, y: pill.cy.goal - PILL / 2, w, h: PILL, r: PILL / 2 },
      old ? NEXT : FOLD_X,
      old ? NEXT : FOLD_Y,
    )
  }

  drop(ms: number) {
    const label = this.#now
    if (!label) return
    this.#now = null
    label.stop()
    const { style } = label.node
    this.#clock
      .tween(
        ms,
        (p) => {
          style.opacity = `${1 - p}`
          style.filter = `blur(${p * 4}px)`
        },
        { easing: ease.sine },
      )
      .then(() => label.node.remove(), ignore)
  }

  /** Keeps the words in the middle of the pill; called for every frame. */
  place() {
    if (!this.#now) return
    const { node, width } = this.#now
    const b = this.#pill.box
    node.style.transform = `translate(${b.x + b.w / 2}px, ${b.y + b.h / 2}px) translate(-50%, -50%)`
    node.style.clipPath = `inset(-20px ${Math.max(0, (width - b.w) / 2 + 14)}px)`
  }
}
