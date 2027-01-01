import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react'

import { Clock, clamp, ease, ignore } from './inkMotion'

type Step = 1 | -1
type Point = [x: number, y: number]

const TURN_MS = 760
/** Lifted with care, let go, and landing softly. */
const byHand = (p: number) => (p < 0.4 ? 0.4 * (p / 0.4) ** 2.2 : 1 - 0.6 * ((1 - p) / 0.6) ** 2.6)
/** A finger has to go this far, or this fast, to turn the month. */
const FAR = 64
const FAST = 0.45

const SVG = 'http://www.w3.org/2000/svg'
const isCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The part of a shape where x·nx + y·ny is more than `c`. */
function cut(shape: Point[], nx: number, ny: number, c: number): Point[] {
  const over = ([x, y]: Point) => x * nx + y * ny - c
  return shape.flatMap((a, i) => {
    const b = shape[(i + 1) % shape.length]
    const da = over(a)
    const db = over(b)
    const points: Point[] = da >= 0 ? [a] : []
    if (da >= 0 !== db >= 0) {
      const p = da / (da - db)
      points.push([a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p])
    }
    return points
  })
}

const listOf = (shape: Point[], unit = '') => shape.map(([x, y]) => `${x.toFixed(1)}${unit} ${y.toFixed(1)}${unit}`)

/** The back of the lifted leaf and the shadows it throws. */
class Fold {
  readonly node = document.createElement('div')
  /** What is printed on the leaf shines through its back. */
  private imprint: HTMLElement | null = null
  private readonly under: SVGPolygonElement
  private readonly over: SVGPolygonElement
  private readonly back: SVGPolygonElement
  private readonly shades: SVGLinearGradientElement[]

  constructor() {
    const id = `leaf-${Math.random().toString(36).slice(2)}`
    this.node.className = 'month-leaf'
    this.node.setAttribute('data-leaf', '')
    this.node.setAttribute('aria-hidden', 'true')
    const svg = document.createElementNS(SVG, 'svg')
    this.node.append(svg)
    svg.innerHTML =
      `<defs>${['shade', 'shade', 'back']
        .map(
          (kind, i) =>
            `<linearGradient id="${id}-${i}" class="month-leaf__${kind}" gradientUnits="userSpaceOnUse">` +
            `${(kind === 'back' ? [0, 0.12, 0.38, 1] : [0, 1]).map((at) => `<stop offset="${at}"/>`).join('')}</linearGradient>`,
        )
        .join('')}</defs>` + [0, 1, 2].map((i) => `<polygon fill="url(#${id}-${i})"/>`).join('')
    this.shades = [...this.node.querySelectorAll('linearGradient')]
    ;[this.under, this.over, this.back] = this.node.querySelectorAll('polygon')
  }

  print(leaf: HTMLElement) {
    this.imprint?.remove()
    const imprint = leaf.cloneNode(true) as HTMLElement
    for (const day of imprint.querySelectorAll('[data-date]')) day.removeAttribute('data-date')
    imprint.style.cssText = ''
    imprint.inert = true
    imprint.classList.add('month-leaf__imprint')
    imprint.style.setProperty('--weeks', `${leaf.children.length}`)
    this.imprint = imprint
    this.node.append(imprint)
  }

  private static along(shade: SVGLinearGradientElement, from: Point, to: Point) {
    shade.setAttribute('x1', `${from[0]}`)
    shade.setAttribute('y1', `${from[1]}`)
    shade.setAttribute('x2', `${to[0]}`)
    shade.setAttribute('y2', `${to[1]}`)
  }

  /** `turned` 0 lies flat, 1 is turned over the left edge. Gives the part of the leaf still seen. */
  draw(w: number, h: number, turned: number): Point[] {
    const lift = Math.sin(Math.PI * turned)
    // The lower corner goes first, as when a hand turns the page.
    const lean = Math.sin(Math.PI * turned ** 0.85) * Math.min(h * 0.1, w * 0.12)
    const fold = w * (1 - turned)
    const length = Math.hypot(h, 2 * lean)
    const nx = h / length
    const ny = (2 * lean) / length
    const middle: Point = [fold, h / 2]
    const c = middle[0] * nx + middle[1] * ny
    const page: Point[] = [[0, 0], [w, 0], [w, h], [0, h]]
    const mirror = ([x, y]: Point): Point => {
      const d = 2 * (x * nx + y * ny - c)
      return [x - d * nx, y - d * ny]
    }
    const lifted = cut(page, nx, ny, c)
    const back = lifted.map(mirror)
    if (this.imprint) {
      this.imprint.style.clipPath = lifted.length > 2 ? `polygon(${listOf(lifted, 'px').join(',')})` : 'inset(100%)'
      const matrix = [1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny, 2 * c * nx, 2 * c * ny]
      this.imprint.style.transform = `matrix(${matrix.map((n) => n.toFixed(4)).join(',')})`
    }
    const reach = 26 + 60 * lift
    const strip = cut(lifted, -nx, -ny, -c - reach)
    this.under.setAttribute('points', listOf(strip).join(' '))
    Fold.along(this.shades[0], middle, [middle[0] + nx * reach, middle[1] + ny * reach])

    // The free edge is the right side of the page, now on the left.
    const top = mirror([w, 0])
    const bottom = mirror([w, h])
    const ex = (bottom[1] - top[1]) / h
    const ey = -(bottom[0] - top[0]) / h
    const far = 10 + 26 * lift
    this.over.setAttribute(
      'points',
      listOf([top, bottom, [bottom[0] - ex * far, bottom[1] - ey * far], [top[0] - ex * far, top[1] - ey * far]]).join(' '),
    )
    const edge: Point = [(top[0] + bottom[0]) / 2, (top[1] + bottom[1]) / 2]
    Fold.along(this.shades[1], edge, [edge[0] - ex * far, edge[1] - ey * far])

    this.back.setAttribute('points', listOf(back).join(' '))
    const bend = clamp(w - fold, 40, 260)
    Fold.along(this.shades[2], middle, [middle[0] - nx * bend, middle[1] - ny * bend])
    this.node.style.setProperty('--lift', `${Math.min(1, lift * 3)}`)
    return cut(page, -nx, -ny, -c)
  }
}

/**
 * The months of the calendar are leaves of a notebook. The next one lies under the open leaf, which is
 * turned over the left edge; an earlier one comes back from there. `area` holds the weeks as its only
 * child, everything else in it is added here and marked `data-leaf`.
 */
class MonthLeaves {
  private readonly area: HTMLElement
  private weeks: HTMLElement | null = null
  private fold: Fold | null = null
  /** The leaf that turns, and what lies under it. */
  private leaf: HTMLElement | null = null
  private below: HTMLElement | null = null
  private turned = 0
  private step: Step = 1
  private clock: Clock | null = null
  /** Let go by a finger: the other month is on its way. */
  private waits = false

  constructor(area: HTMLElement) {
    this.area = area
    this.weeks = this.current
  }

  get isWaiting() {
    return this.waits
  }

  private get current() {
    return this.area.querySelector<HTMLElement>(':scope > :not([data-leaf])')
  }

  /** React has put another month in the place of the last one. */
  arrive(step: Step) {
    const next = this.current
    const last = this.weeks
    if (next === last) {
      // It could not be loaded: the leaf is back in its place.
      if (this.waits) this.clear()
      return
    }
    this.weeks = next
    if (!next || !last || isCalm() || this.area.offsetWidth === 0) return this.clear()
    if (this.waits && this.fold) {
      this.waits = false
      if (this.step > 0) {
        this.below?.remove()
        this.setBelow(next)
        // The finger has let go of the last month itself.
        if (this.turned < 1) this.setLeaf(this.kept(last))
        next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 })
      } else {
        this.leaf?.remove()
        this.setLeaf(next)
        this.setBelow(this.kept(last))
      }
      this.draw()
      if (!this.clock) this.clear()
      return
    }
    this.clear()
    this.begin(step)
    if (step > 0) {
      this.setBelow(next)
      this.setLeaf(this.kept(last))
    } else {
      this.setLeaf(next)
      this.setBelow(this.kept(last))
    }
    this.run(step > 0 ? 1 : 0, TURN_MS)
  }

  /** The leaf follows the finger. */
  hold(dx: number) {
    const step: Step = dx < 0 ? 1 : -1
    const weeks = this.current
    if (!weeks || isCalm()) return
    if (!this.fold || this.step !== step) {
      this.clear()
      this.begin(step)
      const blank = this.blankOf(weeks)
      this.setLeaf(step > 0 ? weeks : blank)
      this.setBelow(step > 0 ? blank : weeks)
    }
    const way = clamp(Math.abs(dx) / this.area.offsetWidth, 0, 0.9)
    this.turned = step > 0 ? way : 1 - way
    this.draw()
  }

  release(turns: boolean) {
    if (!this.fold) return
    this.waits = turns
    const goes = turns === this.step > 0 ? 1 : 0
    this.run(goes, turns ? TURN_MS * 0.7 : 280)
  }

  clear() {
    this.clock?.stop()
    this.clock = null
    this.waits = false
    this.fold?.node.remove()
    this.fold = null
    for (const node of [this.leaf, this.below]) {
      if (node?.hasAttribute('data-leaf')) node.remove()
      else if (node) node.style.cssText = ''
    }
    this.leaf = this.below = null
  }

  private begin(step: Step) {
    this.step = step
    this.turned = step > 0 ? 0 : 1
    this.fold = new Fold()
    this.area.append(this.fold.node)
  }

  private run(to: 0 | 1, ms: number) {
    this.clock?.stop()
    const clock = new Clock()
    this.clock = clock
    const from = this.turned
    clock
      .tween(ms * Math.max(0.4, Math.abs(to - from)), (p) => {
        this.turned = from + (to - from) * p
        this.draw()
      }, { easing: from === 0 || from === 1 ? byHand : ease.out })
      .then(() => {
        clock.stop()
        this.clock = null
        // Without the other month yet, an empty leaf stays open.
        if (!this.waits) this.clear()
      }, ignore)
    clock.start()
  }

  /** The month React has taken away, put back for the time of the turn. */
  private kept(weeks: HTMLElement) {
    weeks.style.cssText = ''
    weeks.classList.remove('is-refreshing')
    weeks.setAttribute('data-leaf', '')
    weeks.setAttribute('aria-hidden', 'true')
    weeks.inert = true
    weeks.style.setProperty('--weeks', `${weeks.children.length}`)
    this.area.append(weeks)
    return weeks
  }

  /** A month nobody has seen yet. */
  private blankOf(weeks: HTMLElement) {
    const blank = weeks.cloneNode(true) as HTMLElement
    for (const day of blank.querySelectorAll('[data-date]')) day.removeAttribute('data-date')
    blank.classList.add('is-blank')
    return this.kept(blank)
  }

  private setLeaf(node: HTMLElement) {
    this.leaf = node
    node.style.zIndex = '2'
    node.style.background = 'var(--leaf-paper)'
    node.style.minHeight = '100%'
    this.fold?.print(node)
  }

  private setBelow(node: HTMLElement) {
    this.below = node
    node.style.zIndex = '1'
    node.style.background = ''
    node.style.clipPath = ''
  }

  private draw() {
    if (!this.fold || !this.leaf) return
    const w = this.area.offsetWidth
    const h = this.leaf.offsetHeight
    const seen = this.fold.draw(w, h, this.turned)
    // A leaf that lies flat is whole, with the rings around its days.
    this.leaf.style.clipPath =
      this.turned <= 0.001 ? '' : seen.length > 2 ? `polygon(${listOf(seen, 'px').join(',')})` : 'inset(100%)'
  }
}

/**
 * Turns the leaves of one calendar. `shown` changes when another month is there, or could not be
 * loaded: then the leaf comes back. With `onTurn` a finger turns them too; up and down it scrolls.
 */
export function useMonthLeaf(
  areaRef: RefObject<HTMLElement | null>,
  { shown, step, onTurn }: { shown: unknown; step: Step; onTurn?: (step: Step) => void },
) {
  const leaves = useRef<MonthLeaves | null>(null)
  const turn = useEffectEvent((to: Step) => onTurn?.(to))
  const hasFinger = Boolean(onTurn)

  useLayoutEffect(() => {
    const area = areaRef.current
    if (!area) {
      leaves.current = null
      return
    }
    if (!leaves.current) leaves.current = new MonthLeaves(area)
    else leaves.current.arrive(step)
  }, [areaRef, shown, step])

  useEffect(() => {
    const area = areaRef.current
    if (!area || !hasFinger) return
    let held: { id: number; x: number; y: number; at: number; dx: number; caught: boolean } | null = null

    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !e.isPrimary || leaves.current?.isWaiting) return void (held = null)
      held = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, dx: 0, caught: false }
    }
    const move = (e: PointerEvent) => {
      if (held?.id !== e.pointerId) return
      held.dx = e.clientX - held.x
      if (!held.caught) {
        if (Math.abs(held.dx) < 10 || Math.abs(held.dx) < Math.abs(e.clientY - held.y) * 1.3) return
        held.caught = true
        leaves.current?.clear()
        // The day under the finger is not pressed then.
        area.setPointerCapture(e.pointerId)
      }
      leaves.current?.hold(held.dx)
    }
    const end = (e: PointerEvent) => {
      const { dx, caught, at } = held?.id === e.pointerId ? held : { dx: 0, caught: false, at: 0 }
      held = null
      if (!caught) return
      const speed = Math.abs(dx) / Math.max(1, e.timeStamp - at)
      const turns = e.type === 'pointerup' && (Math.abs(dx) > FAR || (speed > FAST && Math.abs(dx) > 24))
      leaves.current?.release(turns)
      if (turns) turn(dx < 0 ? 1 : -1)
    }

    const events = { pointerdown: down, pointermove: move, pointerup: end, pointercancel: end }
    for (const [name, listen] of Object.entries(events)) area.addEventListener(name, listen as EventListener)
    return () => {
      for (const [name, listen] of Object.entries(events)) area.removeEventListener(name, listen as EventListener)
    }
  }, [areaRef, shown, hasFinger])
}
