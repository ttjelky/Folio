/**
 * Motion for the Dump island, with nothing about the page in it: a clock, springs, a "shell" that
 * can be a card, a pill or a drop, and the liquid surface between shells that are close together.
 *
 * Springs are integrated frame by frame, so a goal can change halfway and the speed is kept.
 */
import { isDark } from './theme'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface RoundBox extends Box {
  r: number
}

export interface Pace {
  ms: number
  damping: number
}

export type Ink = [red: number, green: number, blue: number]

export const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))
export const lerp = (a: number, b: number, p: number) => a + (b - a) * p

/** A soft 0–1 step between two limits. */
export function smooth(v: number, from: number, to: number): number {
  const p = clamp((v - from) / (to - from), 0, 1)
  return p * p * (3 - 2 * p)
}

type Easing = (p: number) => number

export const ease = {
  linear: (p: number) => p,
  out: (p: number) => 1 - (1 - p) ** 3,
  glide: (p: number) => 1 - (1 - p) ** 4,
  sine: (p: number) => (1 - Math.cos(Math.PI * p)) / 2,
} satisfies Record<string, Easing>

/** The scene was stopped; whoever waited for a part of it must give up. */
export class Aborted extends Error {}

export const ignore = () => {}

interface Tween {
  ms: number
  age: number
  easing: Easing
  fn: (p: number) => void
  done: () => void
  fail: (reason: Aborted) => void
}

interface Watch {
  test: () => boolean
  left: number
  done: () => void
  fail: (reason: Aborted) => void
}

/** One clock for a whole scene. Once stopped it stays stopped. */
export class Clock {
  springs = new Set<Spring>()
  draw: () => void = ignore
  #tweens = new Set<Tween>()
  #watches = new Set<Watch>()
  #each = new Set<(ms: number) => void>()
  #running = false
  #stopped = false
  #last = 0
  #frame = 0
  #watchdog = 0

  get stopped() {
    return this.#stopped
  }

  start() {
    if (this.#running || this.#stopped) return
    this.#running = true
    this.#last = performance.now()
    this.#schedule()
  }

  stop() {
    if (this.#stopped) return
    this.#stopped = true
    this.#running = false
    cancelAnimationFrame(this.#frame)
    window.clearTimeout(this.#watchdog)
    const waiting = [...this.#tweens, ...this.#watches]
    this.#tweens.clear()
    this.#watches.clear()
    this.#each.clear()
    this.springs.clear()
    for (const one of waiting) one.fail(new Aborted())
  }

  #schedule() {
    const go = (now: number, longest: number) => {
      cancelAnimationFrame(this.#frame)
      window.clearTimeout(this.#watchdog)
      if (!this.#running) return
      const ms = clamp(now - this.#last, 0, longest)
      this.#last = Math.max(now, this.#last)
      this.step(ms)
      if (this.#running) this.#schedule()
    }
    // The time of the frame itself: a time measured inside it trembles and so does the motion.
    this.#frame = requestAnimationFrame((now) => go(now, 50))
    // No frames come while the window is covered, but the result must still appear.
    this.#watchdog = window.setTimeout(() => go(performance.now(), 400), 150)
  }

  step(ms: number) {
    const parts = Math.max(1, Math.ceil(ms / 4))
    for (let i = 0; i < parts; i++) for (const s of this.springs) s.step(ms / parts / 1000)
    for (const t of [...this.#tweens]) {
      t.age += ms
      if (t.age < 0) continue
      const p = t.ms > 0 ? clamp(t.age / t.ms, 0, 1) : 1
      t.fn(t.easing(p))
      if (p === 1) {
        this.#tweens.delete(t)
        t.done()
      }
    }
    for (const fn of [...this.#each]) fn(ms)
    for (const w of [...this.#watches]) {
      w.left -= ms
      if (w.left > 0 && !w.test()) continue
      this.#watches.delete(w)
      w.done()
    }
    if (!this.#stopped) this.draw()
  }

  /** The first value is applied right away, also when there is a delay. */
  tween(
    ms: number,
    fn: (p: number) => void,
    { delay = 0, easing = ease.out }: { delay?: number; easing?: Easing } = {},
  ): Promise<void> {
    if (this.#stopped) return this.#refuse()
    fn(easing(0))
    return this.#promise((done, fail) =>
      this.#tweens.add({ ms, fn, easing, age: -delay, done, fail }),
    )
  }

  wait(ms: number): Promise<void> {
    return this.tween(ms, ignore)
  }

  /** Until the test passes, but no longer than `limit`. */
  until(test: () => boolean, limit: number): Promise<void> {
    if (this.#stopped) return this.#refuse()
    return this.#promise((done, fail) => this.#watches.add({ test, left: limit, done, fail }))
  }

  /** Runs before every drawn frame; returns how to end it. */
  each(fn: (ms: number) => void): () => void {
    this.#each.add(fn)
    return () => this.#each.delete(fn)
  }

  #promise(add: (done: () => void, fail: (reason: Aborted) => void) => void): Promise<void> {
    const promise = new Promise<void>(add)
    // Most parts of a scene are not awaited; stopping them is not an error.
    promise.catch(ignore)
    return promise
  }

  #refuse(): Promise<void> {
    return this.#promise((_, fail) => fail(new Aborted()))
  }
}

export class Spring {
  x: number
  goal: number
  v = 0
  pace: Pace = { ms: 300, damping: 0.8 }

  constructor(clock: Clock, x: number) {
    this.x = x
    this.goal = x
    clock.springs.add(this)
  }

  to(goal: number, pace: Pace) {
    this.goal = goal
    this.pace = pace
  }

  step(dt: number) {
    const w = (2 * Math.PI * 1000) / this.pace.ms
    this.v += (w * w * (this.goal - this.x) - 2 * this.pace.damping * w * this.v) * dt
    this.x += this.v * dt
    // The last hundredths of a pixel cannot be seen, but they change how letters are smoothed.
    if (Math.abs(this.goal - this.x) < 0.03 && Math.abs(this.v) < 1.5) {
      this.x = this.goal
      this.v = 0
    }
  }

  get resting() {
    return Math.abs(this.goal - this.x) < 0.05 && Math.abs(this.v) < 2
  }
}

const n2 = (n: number) => n.toFixed(2)

/** SVG keeps fractions of a pixel, while the width of an HTML box is rounded and jerks. */
function boxPath({ x, y, w, h, r }: RoundBox, inset = 0): string {
  const left = x + inset
  const top = y + inset
  const right = left + Math.max(0.1, w - inset * 2)
  const bottom = top + Math.max(0.1, h - inset * 2)
  const R = clamp(r - inset, 0, Math.min(right - left, bottom - top) / 2)
  const arc = `A${n2(R)} ${n2(R)} 0 0 1 `
  return (
    `M${n2(left + R)} ${n2(top)}H${n2(right - R)}${arc}${n2(right)} ${n2(top + R)}` +
    `V${n2(bottom - R)}${arc}${n2(right - R)} ${n2(bottom)}` +
    `H${n2(left + R)}${arc}${n2(left)} ${n2(bottom - R)}` +
    `V${n2(top + R)}${arc}${n2(left + R)} ${n2(top)}Z`
  )
}

const SVG = 'http://www.w3.org/2000/svg'

function addPath(parent: SVGElement, className: string): SVGPathElement {
  const node = document.createElementNS(SVG, 'path')
  node.setAttribute('class', className)
  parent.append(node)
  return node
}

export interface ShellLayers {
  shades: HTMLElement
  skins: SVGElement
  inks: SVGElement
}

export type ShellLook = 'card' | 'row' | 'ink'

/** The colour of the pill, `--island` in index.css. */
export const black = (): Ink => (isDark() ? [56, 50, 45] : [0, 0, 0])

/**
 * A box that can be a card, a pill or a drop. Ink fills all of it (`ink` 0) or has run into the
 * rectangle `drain`, which is a button (`ink` 1); on the way it is round like a drop.
 */
export class Shell {
  ink = 0
  inkAlpha = 1
  inkColor: Ink = black()
  inked = true
  /** Whether it melts together with other ink nearby. */
  wet = true
  shift = 0
  drain: RoundBox | null = null
  readonly cx: Spring
  readonly cy: Spring
  readonly w: Spring
  readonly h: Spring
  readonly r: Spring
  #clock: Clock
  #look: ShellLook
  #shade: HTMLElement
  #skin: SVGPathElement
  #ink: SVGPathElement

  constructor(clock: Clock, layers: ShellLayers, box: RoundBox, look: ShellLook, border = '') {
    this.#clock = clock
    this.#look = look
    this.#shade = document.createElement('div')
    this.#shade.className = 'dump-island__shade'
    if (look === 'card') layers.shades.append(this.#shade)
    this.#skin = addPath(layers.skins, '')
    this.#ink = addPath(layers.inks, '')
    this.look = look
    this.border = border
    this.cx = new Spring(clock, box.x + box.w / 2)
    this.cy = new Spring(clock, box.y + box.h / 2)
    this.w = new Spring(clock, box.w)
    this.h = new Spring(clock, box.h)
    this.r = new Spring(clock, box.r)
  }

  set look(look: ShellLook) {
    this.#look = look
    this.#skin.setAttribute('class', `dump-island__skin dump-island__skin--${look}`)
  }

  set border(color: string) {
    this.#skin.style.stroke = color
  }

  /** `x` moves the centre and the width together, so the edges stay in step; so does `y`. */
  to(box: RoundBox, x: Pace, y: Pace = x) {
    this.cx.to(box.x + box.w / 2, x)
    this.w.to(box.w, x)
    this.r.to(box.r, x)
    this.cy.to(box.y + box.h / 2, y)
    this.h.to(box.h, y)
  }

  get box(): RoundBox {
    const w = Math.max(2, this.w.x)
    const h = Math.max(2, this.h.x)
    return {
      x: this.cx.x - w / 2 + this.shift,
      y: this.cy.x - h / 2,
      w,
      h,
      r: Math.min(this.r.x, w / 2, h / 2),
    }
  }

  get resting() {
    return [this.cx, this.cy, this.w, this.h, this.r].every((s) => s.resting)
  }

  /** Where the ink is now. */
  get inkBox(): RoundBox {
    const b = this.box
    const p = this.ink
    const d = this.drain
    if (!d || p <= 0) return b
    // While the shell is small the button keeps to its edge instead of staying outside.
    const x = clamp(d.x, b.x, Math.max(b.x, b.x + b.w - d.w))
    const y = clamp(d.y, b.y, Math.max(b.y, b.y + b.h - d.h))
    const w = lerp(b.w, d.w, p)
    const h = lerp(b.h, d.h, p)
    const round = lerp(b.r, Math.min(w, h) / 2, smooth(p, 0, 0.3))
    return {
      x: lerp(b.x, x, p),
      y: lerp(b.y, y, p),
      w,
      h,
      r: Math.min(lerp(round, d.r, smooth(p, 0.65, 1)), w / 2, h / 2),
    }
  }

  render() {
    const b = this.box
    if (this.#look === 'card') {
      const { style } = this.#shade
      style.transform = `translate(${b.x}px, ${b.y}px)`
      style.width = `${b.w}px`
      style.height = `${b.h}px`
      style.borderRadius = `${b.r}px`
    }
    if (this.#look === 'ink') return
    // Under solid ink the skin is black too, or its light edge would shine through.
    const covered = this.inked && this.ink < 0.004
    this.#skin.classList.toggle('is-covered', covered)
    // At 125% a 1px border is thinner than 1px: the browser takes a whole number of screen pixels.
    const density = window.devicePixelRatio || 1
    const line = Math.max(1, Math.floor(density)) / density
    if (this.#look === 'card') this.#skin.style.strokeWidth = `${line}px`
    this.#skin.setAttribute('d', boxPath(b, this.#look === 'card' && !covered ? line / 2 : 0))
  }

  /** `alone` is false when the ink is part of a shared surface drawn elsewhere. */
  renderInk(alone: boolean) {
    this.#ink.setAttribute('d', alone && this.inked ? boxPath(this.inkBox) : '')
    this.#ink.style.fill = `rgb(${this.inkColor.map(Math.round).join(' ')})`
    this.#ink.style.opacity = `${this.inkAlpha}`
  }

  remove() {
    for (const s of [this.cx, this.cy, this.w, this.h, this.r]) this.#clock.springs.delete(s)
    this.#shade.remove()
    this.#skin.remove()
    this.#ink.remove()
  }
}

/**
 * Keeps content with its shell: moved with the centre, scaled a little, clipped to the shape.
 * `pull` says how much the size of the shell scales the content; 0 only clips. Returns true once
 * the scale can no longer be seen.
 *
 * While an element has a scale, the browser drops the fraction of a pixel in its position, and all
 * of its text jumps when the scale is removed. So the scale ends while things still move, and only
 * a plain translation lives on to the end.
 */
export function attach(
  el: HTMLElement,
  own: Box,
  shell: Shell,
  pull: number,
  settled: boolean,
): boolean {
  const b = shell.box
  const dx = b.x + b.w / 2 - own.x - own.w / 2
  const dy = b.y + b.h / 2 - own.y - own.h / 2
  const s = pull && !settled ? 1 + clamp(b.w / own.w - 1, -1, 0.1) * pull : 1
  if (pull) el.style.transform = `translate(${dx}px, ${dy}px)${s === 1 ? '' : ` scale(${s})`}`
  const ox = pull ? 0 : dx
  const oy = pull ? 0 : dy
  const w = b.w / s / 2
  const h = b.h / s / 2
  const top = own.h / 2 + oy - h
  const right = own.w / 2 - ox - w
  const bottom = own.h / 2 - oy - h
  const left = own.w / 2 + ox - w
  el.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px round ${b.r / s}px)`
  return Math.abs(s - 1) < 0.004
}

/* ---------- Liquid ---------- */

/** Distance to the edge of a rounded box, negative inside. */
function distance(b: RoundBox, x: number, y: number): number {
  const qx = Math.abs(x - b.x - b.w / 2) - b.w / 2 + b.r
  const qy = Math.abs(y - b.y - b.h / 2) - b.h / 2 + b.r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - b.r
}

/**
 * Marching squares: which sides of a cell the outline joins, by which of its corners are inside.
 * Sides are 0 top, 1 right, 2 bottom, 3 left; the ink is always on the same hand.
 */
const TURN = [
  [], [3, 0], [0, 1], [3, 1], [1, 2], [3, 0, 1, 2], [0, 2], [3, 2],
  [2, 3], [2, 0], [0, 1, 2, 3], [2, 1], [1, 3], [1, 0], [0, 3], [],
]
const CELL = 5

/**
 * One outline around several bodies. Where they are close the surface stretches between them, gets
 * thin and tears, like a real liquid; `k` is how viscous it is, in pixels.
 */
export function liquidPath(bodies: RoundBox[], k: number): string {
  if (!bodies.length) return ''
  const pad = k / 2 + CELL
  const x0 = Math.min(...bodies.map((b) => b.x)) - pad
  const y0 = Math.min(...bodies.map((b) => b.y)) - pad
  const cols = Math.ceil((Math.max(...bodies.map((b) => b.x + b.w)) + pad - x0) / CELL) + 1
  const rows = Math.ceil((Math.max(...bodies.map((b) => b.y + b.h)) + pad - y0) / CELL) + 1
  const field = new Float32Array(cols * rows)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = x0 + i * CELL
      const y = y0 + j * CELL
      let d = distance(bodies[0], x, y)
      for (let n = 1; n < bodies.length; n++) {
        const e = distance(bodies[n], x, y)
        const near = Math.max(k - Math.abs(d - e), 0) / k
        d = Math.min(d, e) - (near ** 3 * k) / 6
      }
      field[j * cols + i] = d
    }
  }

  const next = new Map<number, number>()
  const spots = new Map<number, [number, number]>()
  const cross = (i: number, j: number, side: number): number => {
    // The top and left sides belong to the cell, the other two to its neighbours.
    const flat = side === 0 || side === 2
    const ci = i + (side === 1 ? 1 : 0)
    const cj = j + (side === 2 ? 1 : 0)
    const at = cj * cols + ci
    const id = at * 2 + (flat ? 0 : 1)
    if (!spots.has(id)) {
      const t = field[at] / (field[at] - field[flat ? at + 1 : at + cols])
      spots.set(
        id,
        flat ? [x0 + (ci + t) * CELL, y0 + cj * CELL] : [x0 + ci * CELL, y0 + (cj + t) * CELL],
      )
    }
    return id
  }
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const at = j * cols + i
      const turn =
        TURN[
          (field[at] < 0 ? 1 : 0) |
            (field[at + 1] < 0 ? 2 : 0) |
            (field[at + cols + 1] < 0 ? 4 : 0) |
            (field[at + cols] < 0 ? 8 : 0)
        ]
      for (let n = 0; n < turn.length; n += 2) {
        next.set(cross(i, j, turn[n]), cross(i, j, turn[n + 1]))
      }
    }
  }

  let out = ''
  for (const start of [...next.keys()]) {
    const loop: Array<[number, number]> = []
    let id = start
    for (let to = next.get(id); to !== undefined; to = next.get(id)) {
      loop.push(spots.get(id)!)
      next.delete(id)
      id = to
    }
    if (loop.length < 3) continue
    // Through the middles of the segments, so the grid cannot be seen.
    const mid = (p: [number, number], q: [number, number]) =>
      `${n2((p[0] + q[0]) / 2)} ${n2((p[1] + q[1]) / 2)}`
    out += `M${mid(loop[loop.length - 1], loop[0])}`
    loop.forEach((p, i) => {
      out += `Q${n2(p[0])} ${n2(p[1])} ${mid(p, loop[(i + 1) % loop.length])}`
    })
    out += 'Z'
  }
  return out
}

/** Free space between two boxes; 0 when they touch. */
export function gapBetween(a: Box, b: Box): number {
  return Math.hypot(
    Math.max(a.x - b.x - b.w, b.x - a.x - a.w, 0),
    Math.max(a.y - b.y - b.h, b.y - a.y - a.h, 0),
  )
}
