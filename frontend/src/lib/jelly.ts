/**
 * The skin of a dialog while it moves (lib/island.ts): one soft outline instead of a box.
 *
 * The outline is a ring of points, and every point has its own spring. Those close to the button
 * answer first and the far ones trail behind, so the card leaves the button like a drop and is
 * sucked back with a tail. Neighbours pull on each other, so an edge that stops keeps trembling a
 * little. At rest the points lie exactly on the box the browser draws, and the box takes over.
 */
import { clamp, Clock, ease, lerp, Spring, type Box } from './inkMotion'

export type Rgba = [red: number, green: number, blue: number, alpha: number]

/** A box the outline can come to rest in, in window coordinates. */
export interface Shape {
  box: Box
  radius: number
  /** Exponent of the corner curve: 2 is a circle, 4 is a squircle. */
  curve: number
  fill: Rgba
  border: Rgba
  /** Width of the border. */
  line: number
}

export interface Corner {
  x: 'left' | 'right'
  y: 'top' | 'bottom'
}

/** Swing time of the points next to the button and of the farthest ones, in ms. */
export interface JellyPace {
  near: number
  far: number
  damping: number
  /** How much of a round drop it is on the way. */
  drop: number
}

/** What a moving skin looks like at one moment, so that the next movement starts from there. */
export interface JellyState {
  points: Float64Array
  speeds: Float64Array
  /** Where it was going. */
  shape: Shape
  fill: Rgba
  border: Rgba
  shade: number
}

/** Points on one corner and on one side; the ring starts at the top left and goes clockwise. */
const ON_CORNER = 13
const ON_SIDE = 12
const PART = ON_CORNER + ON_SIDE
const COUNT = PART * 4
/** How strongly neighbours hold each other, 1/s². */
const TENSION = 2600
/** The middle of a side is softer than the corners: it bulges on the way out and caves in on the way back. */
const SIDE = { push: 310, longest: 340, spring: { ms: 300, damping: 0.38 } }
/** Which way is out for the top, right, bottom and left side. */
const OUT = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
]

const at = (i: number) => (i + COUNT) % COUNT

/** The outline can be a round drop with its tip at the button, so that corner stays as it is. */
function dropRadii(box: Box, radius: number, corner: Corner): number[] {
  const most = Math.min(box.w, box.h) / 2
  const tip = (corner.y === 'top' ? 0 : 2) + ((corner.x === 'left') === (corner.y === 'top') ? 0 : 1)
  return [0, 1, 2, 3].map((i) => (i === tip ? Math.min(radius, most) : most))
}

function outline(box: Box, radii: number[], curve: number): Float64Array {
  const ring = new Float64Array(COUNT * 2)
  const right = box.x + box.w
  const bottom = box.y + box.h
  // For each corner: its place, and the directions in which its curve begins and ends.
  const corners = [
    { x: box.x, y: box.y, from: [0, 1], to: [1, 0] },
    { x: right, y: box.y, from: [-1, 0], to: [0, 1] },
    { x: right, y: bottom, from: [0, -1], to: [-1, 0] },
    { x: box.x, y: bottom, from: [1, 0], to: [0, -1] },
  ]
  corners.forEach(({ x, y, from, to }, c) => {
    const r = radii[c]
    for (let i = 0; i < ON_CORNER; i++) {
      const angle = ((i / (ON_CORNER - 1)) * Math.PI) / 2
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const reach = (Math.abs(cos) ** curve + Math.abs(sin) ** curve) ** (-1 / curve)
      // Distance from the two edges that meet here.
      const a = r * (1 - reach * sin)
      const b = r * (1 - reach * cos)
      const n = (c * PART + i) * 2
      ring[n] = x + from[0] * a + to[0] * b
      ring[n + 1] = y + from[1] * a + to[1] * b
    }
  })
  for (let c = 0; c < 4; c++) {
    const start = (c * PART + ON_CORNER - 1) * 2
    const end = (((c + 1) % 4) * PART) * 2
    for (let i = 1; i <= ON_SIDE; i++) {
      const p = i / (ON_SIDE + 1)
      ring[start + i * 2] = lerp(ring[start], ring[end], p)
      ring[start + i * 2 + 1] = lerp(ring[start + 1], ring[end + 1], p)
    }
  }
  return ring
}

/** The middle of the first corner; from there to the middle of the next one is a side. */
const MIDDLE = (ON_CORNER - 1) / 2

/** For every point, how far along its side it lies: 0 to 1 between the middles of two corners. */
function placesOf(ring: Float64Array): Float64Array {
  const places = new Float64Array(COUNT)
  for (let side = 0; side < 4; side++) {
    const first = MIDDLE + side * PART
    let length = 0
    for (let k = 1; k <= PART; k++) {
      const a = at(first + k - 1) * 2
      const b = at(first + k) * 2
      length += Math.hypot(ring[b] - ring[a], ring[b + 1] - ring[a + 1])
      if (k < PART) places[at(first + k)] = length
    }
    for (let k = 1; k < PART; k++) places[at(first + k)] /= length || 1
  }
  return places
}

/** The same outline with the middles of its sides bent out or in. */
function bent(ring: Float64Array, bends: Spring[]): Float64Array {
  const places = placesOf(ring)
  const { w, h } = boundsOf(ring)
  const next = ring.slice()
  bends.forEach(({ x }, side) => {
    const reach = (x / 100) * Math.min(side % 2 === 0 ? w : h, SIDE.longest)
    for (let k = 1; k < PART; k++) {
      const i = at(MIDDLE + side * PART + k)
      const by = reach * Math.sin(Math.PI * places[i]) ** 2
      next[i * 2] += OUT[side][0] * by
      next[i * 2 + 1] += OUT[side][1] * by
    }
  })
  return next
}

function boundsOf(ring: Float64Array): Box {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (let n = 0; n < ring.length; n += 2) {
    left = Math.min(left, ring[n])
    right = Math.max(right, ring[n])
    top = Math.min(top, ring[n + 1])
    bottom = Math.max(bottom, ring[n + 1])
  }
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** A smooth closed curve through all points, moved by `dx`, `dy` and drawn `inset` px inside. */
function pathThrough(ring: Float64Array, dx: number, dy: number, inset = 0): string {
  const x = new Float64Array(COUNT)
  const y = new Float64Array(COUNT)
  const tx = new Float64Array(COUNT)
  const ty = new Float64Array(COUNT)
  for (let i = 0; i < COUNT; i++) {
    const before = at(i - 1) * 2
    const after = at(i + 1) * 2
    const gx = ring[after] - ring[before]
    const gy = ring[after + 1] - ring[before + 1]
    const length = Math.hypot(gx, gy) || 1
    tx[i] = gx / length
    ty[i] = gy / length
    x[i] = ring[i * 2] + dx - ty[i] * inset
    y[i] = ring[i * 2 + 1] + dy + tx[i] * inset
  }
  let path = `M${x[0].toFixed(2)} ${y[0].toFixed(2)}`
  for (let i = 0; i < COUNT; i++) {
    const j = at(i + 1)
    const reach = Math.hypot(x[j] - x[i], y[j] - y[i]) / 3
    if (reach < 0.002) continue
    path +=
      `C${(x[i] + tx[i] * reach).toFixed(2)} ${(y[i] + ty[i] * reach).toFixed(2)} ` +
      `${(x[j] - tx[j] * reach).toFixed(2)} ${(y[j] - ty[j] * reach).toFixed(2)} ` +
      `${x[j].toFixed(2)} ${y[j].toFixed(2)}`
  }
  return `${path}Z`
}

const mix = (a: Rgba, b: Rgba, p: number): Rgba => [
  lerp(a[0], b[0], p),
  lerp(a[1], b[1], p),
  lerp(a[2], b[2], p),
  lerp(a[3], b[3], p),
]

const toCss = ([red, green, blue, alpha]: Rgba) =>
  `rgb(${red.toFixed(1)} ${green.toFixed(1)} ${blue.toFixed(1)} / ${alpha.toFixed(3)})`

/** A skin that lies still. */
export function stateOf(shape: Shape, shade: number): JellyState {
  const { box, curve } = shape
  const radius = Math.min(shape.radius, box.w / 2, box.h / 2)
  return {
    points: outline(box, [radius, radius, radius, radius], curve),
    speeds: new Float64Array(COUNT * 2),
    shape,
    fill: shape.fill,
    border: shape.border,
    shade,
  }
}

export class Jelly {
  /** Goes behind the content of the dialog. */
  readonly node = document.createElement('div')
  private readonly clock = new Clock()
  private readonly shadePath: SVGPathElement
  private readonly fillPath: SVGPathElement
  private readonly linePath: SVGPathElement
  private readonly points: Float64Array
  private readonly speeds: Float64Array
  private readonly corner: Corner
  /** Top left of the dialog, which stands still, in the window. */
  private readonly origin: { x: number; y: number }
  private readonly content: HTMLElement
  /** Where the content starts, from the same place. */
  private readonly contentAt: { x: number; y: number }
  /** How much of a drop it is, in %: a spring treats its numbers as pixels and stops at hundredths. */
  private readonly drop: Spring
  /** How far the middle of every side is bent, in % of its length. */
  private readonly bends: Spring[]
  private shape: Shape
  private target: Float64Array
  /** Stiffness and friction of every point. */
  private readonly pull = new Float64Array(COUNT)
  private readonly drag = new Float64Array(COUNT)
  private fill: Rgba
  private border: Rgba
  private shade: number
  private drawn: Float64Array
  private still = false

  constructor(dialog: HTMLElement, content: HTMLElement, from: JellyState, corner: Corner) {
    this.points = from.points.slice()
    this.speeds = from.speeds.slice()
    this.drawn = this.points
    this.shape = from.shape
    this.target = this.points
    this.fill = from.fill
    this.border = from.border
    this.shade = from.shade
    this.corner = corner
    this.content = content
    this.drop = new Spring(this.clock, 0)
    this.bends = OUT.map(() => new Spring(this.clock, 0))
    this.node.className = 'folio-dialog__skin'
    this.node.setAttribute('aria-hidden', 'true')
    this.node.innerHTML = '<svg><path/></svg><svg><path/><path/></svg>'
    const [shadePath, fillPath, linePath] = this.node.querySelectorAll('path')
    this.shadePath = shadePath
    this.fillPath = fillPath
    this.linePath = linePath
    dialog.append(this.node)
    // Browsers draw an SVG from a whole screen pixel.
    const density = window.devicePixelRatio || 1
    const own = this.node.getBoundingClientRect()
    const inner = content.getBoundingClientRect()
    this.origin = {
      x: Math.round(own.left * density) / density,
      y: Math.round(own.top * density) / density,
    }
    this.contentAt = { x: inner.left - this.origin.x, y: inner.top - this.origin.y }
    this.clock.each((ms) => this.step(ms))
    this.clock.draw = () => this.draw()
  }

  /** Lets the skin spring to another shape from whatever it is now. */
  aim(shape: Shape, pace: JellyPace, shade = this.shade): this {
    this.shape = shape
    this.target = stateOf(shape, 0).points
    const tip = {
      x: this.corner.x === 'left' ? shape.box.x : shape.box.x + shape.box.w,
      y: this.corner.y === 'top' ? shape.box.y : shape.box.y + shape.box.h,
    }
    const away = Array.from({ length: COUNT }, (_, i) => {
      const n = i * 2
      return Math.max(
        Math.hypot(this.points[n] - tip.x, this.points[n + 1] - tip.y),
        Math.hypot(this.target[n] - tip.x, this.target[n + 1] - tip.y),
      )
    })
    const farthest = Math.max(1, ...away)
    for (let i = 0; i < COUNT; i++) {
      const w = (2 * Math.PI * 1000) / lerp(pace.near, pace.far, away[i] / farthest)
      this.pull[i] = w * w
      this.drag[i] = 2 * pace.damping * w
    }
    // The sides that move get a push in the direction they go.
    const now = boundsOf(this.points)
    const across = (shape.box.w - now.w) / Math.max(shape.box.w, now.w)
    const down = (shape.box.h - now.h) / Math.max(shape.box.h, now.h)
    this.bends.forEach((bend, side) => {
      const held = side === (this.corner.y === 'top' ? 0 : 2) || side === (this.corner.x === 'left' ? 3 : 1)
      bend.to(0, SIDE.spring)
      if (!held) bend.v += SIDE.push * (side % 2 === 0 ? down : across)
    })
    // A push: it swells into a drop and by itself becomes a card again.
    this.drop.to(0, { ms: 440, damping: 1 })
    this.drop.v += pace.drop * 3800

    const { fill, border, shade: before } = this
    void this.clock.tween(
      150,
      (p) => {
        this.fill = p < 1 ? mix(fill, shape.fill, p) : shape.fill
        this.border = mix(border, shape.border, p)
        this.shade = lerp(before, shade, p)
      },
      { easing: ease.sine },
    )
    this.still = false
    this.draw()
    this.clock.start()
    return this
  }

  /** Until it lies still, or nearly so after `limit`. */
  rest(limit: number): Promise<void> {
    return this.clock.until(() => this.isResting(), limit)
  }

  get state(): JellyState {
    const { drawn, speeds, shape, fill, border, shade } = this
    return { points: drawn.slice(), speeds: speeds.slice(), shape, fill, border, shade }
  }

  remove() {
    this.clock.stop()
    this.node.remove()
    this.content.style.clipPath = ''
  }

  private isResting() {
    if (Math.abs(this.drop.x) > 0.2) return false
    if (this.bends.some(({ x, v }) => Math.abs(x) > 0.04 || Math.abs(v) > 2)) return false
    for (let n = 0; n < COUNT * 2; n++) {
      if (Math.abs(this.points[n] - this.target[n]) > 0.12 || Math.abs(this.speeds[n]) > 6) return false
    }
    return true
  }

  private step(ms: number) {
    if (this.still) return
    const parts = Math.max(1, Math.ceil(ms / 4))
    const dt = ms / parts / 1000
    const { points, speeds, target, pull, drag } = this
    const off = new Float64Array(COUNT * 2)
    for (let part = 0; part < parts; part++) {
      for (let n = 0; n < COUNT * 2; n++) off[n] = points[n] - target[n]
      for (let i = 0; i < COUNT; i++) {
        for (let n = i * 2; n < i * 2 + 2; n++) {
          const axis = n - i * 2
          const around = (off[at(i - 1) * 2 + axis] + off[at(i + 1) * 2 + axis]) / 2
          const force = -pull[i] * off[n] - drag[i] * speeds[n] + TENSION * (around - off[n])
          speeds[n] += force * dt
          points[n] += speeds[n] * dt
        }
      }
    }
  }

  private draw() {
    if (this.still) return
    this.still = this.fill === this.shape.fill && this.isResting()
    const { shape, corner, origin, contentAt } = this
    const round = clamp(this.drop.x / 100, 0, 1)
    let ring = this.points
    if (round > 0.001) {
      const box = boundsOf(this.points)
      const drop = outline(box, dropRadii(box, shape.radius, corner), 2)
      ring = this.points.map((v, n) => lerp(v, drop[n], round))
    }
    if (this.bends.some(({ x }) => x !== 0)) ring = bent(ring, this.bends)
    this.drawn = ring

    const edge = pathThrough(ring, -origin.x, -origin.y)
    this.shadePath.setAttribute('d', edge)
    this.fillPath.setAttribute('d', edge)
    this.fillPath.style.fill = toCss(this.fill)
    this.linePath.setAttribute('d', pathThrough(ring, -origin.x, -origin.y, shape.line / 2))
    this.linePath.style.stroke = toCss(this.border)
    this.linePath.style.strokeWidth = `${shape.line}px`
    const clip = pathThrough(ring, -origin.x - contentAt.x, -origin.y - contentAt.y)
    this.content.style.clipPath = `path("${clip}")`

    this.shadePath.style.opacity = `${this.shade}`
    this.shadePath.style.fill = toCss(this.fill)
  }
}
