/**
 * What happens on the Dump page between sending notes and seeing the result:
 *
 *   fold     ink spreads from the submit button and the prompt bar shrinks into a pill
 *   read     the pill reads the user's own words until the AI answers
 *   tell     a check mark and a short summary
 *   drip     a drop swells under the pill, stretches and tears off
 *   reveal   the pill is the prompt bar again; the drop splits into the two cards, or lands in the
 *            checklist as the new row
 *
 * The scene is a layer over the page. React keeps owning the page: the scene only sets inline styles
 * and `data-island` on its elements and takes all of them back at the end, so it can be stopped at
 * any moment and leaves the finished page behind.
 */
import { t } from './i18n'
import {
  Aborted,
  attach,
  black,
  clamp,
  Clock,
  ease,
  gapBetween,
  ignore,
  lerp,
  liquidPath,
  Shell,
  smooth,
  type Box,
  type Ink,
  type Pace,
  type RoundBox,
} from './inkMotion'
import { isDark } from './theme'

/** What the answer put on the page. */
export interface DumpResult {
  /** The score before; 0 for a new entry. */
  from: number
  /** Points of the new checklist rows, in order. */
  points: number[]
}

export interface DumpStory<T> {
  /** The words the pill reads. */
  words: string
  answer: Promise<T>
  summary: (answer: T) => string
  /** Each of these must update the page before it returns (`flushSync`). */
  onWait: () => void
  onAnswer: (answer: T) => DumpResult
  onFail: () => void
  /** The score to show for now; null is the real one. */
  onScore: (score: number | null) => void
  onEnd: () => void
  /** Errors that are really a question for the user: the prompt bar just opens again. */
  isQuestion?: (error: unknown) => boolean
}

export interface DumpShow<T> {
  /** Settles when the page is ready: after the scene, or when it fails, as soon as that was shown. */
  result: Promise<T>
  /** Whether the user has read the summary in the pill. */
  told: () => boolean
  /** Ends the scene now; the answer still lands on the page. */
  skip: () => void
  /** The page is going away. */
  close: () => void
}

/** Large surfaces barely overshoot and small ones clearly do: that is what gives them weight. */
const PACE = {
  foldX: { ms: 440, damping: 0.87 },
  foldY: { ms: 390, damping: 0.86 },
  pill: { ms: 390, damping: 0.76 },
  thin: { ms: 420, damping: 0.86 },
  swell: { ms: 520, damping: 1 },
  fall: { ms: 700, damping: 1 },
  land: { ms: 520, damping: 1 },
  openX: { ms: 500, damping: 0.9 },
  openY: { ms: 540, damping: 0.86 },
  row: { ms: 430, damping: 0.88 },
  grow: { ms: 460, damping: 0.96 },
} satisfies Record<string, Pace>

const PILL = 52
const DROP = 42
/** How far the liquid reaches between the pill and the drop. */
const VISCOUS = 46
const FOLD_MS = 460
const TELL_MS = 580
/** Waiting longer than this gets a word of comfort. */
const PATIENCE_MS = 8000

const ICONS = {
  wait: '<circle cx="8" cy="8" r="6"/><path d="M8 2a6 6 0 0 1 6 6"/>',
  done: '<path d="M3 8.6 6.5 12 13 4.8" pathLength="100"/>',
  fail: '<path d="M8 3.2v5.6M8 12.4v.1"/>',
}

const FIND = {
  headline: '.hero-studio-headline',
  subtitle: '.hero-studio-subtitle',
  bar: '.dump-composer-card',
  field: '.dump-composer-input-row',
  text: '.dump-composer-textarea',
  tools: '.dump-composer-toolbar',
  submit: '.dump-parse-submit-btn',
  cards: '.today-cards',
  article: '.today-card--article',
  done: '.today-card:not(.today-card--article)',
}

const STYLES = [
  'opacity', 'filter', 'translate', 'transform', 'clip-path', 'visibility', 'background', 'animation',
  'overflow',
]

const isShown = (node: Element | null): node is HTMLElement => Boolean(node?.getClientRects().length)

/** Where an element is, in window coordinates. */
function at(node: Element): Box {
  const { left, top, width, height } = node.getBoundingClientRect()
  return { x: left, y: top, w: width, h: height }
}

/** The same, on whole screen pixels: that is how the browser paints borders and backgrounds. */
function snug(node: Element): RoundBox {
  const rect = node.getBoundingClientRect()
  const density = window.devicePixelRatio || 1
  const px = (v: number) => Math.round(v * density) / density
  const x = px(rect.left)
  const y = px(rect.top)
  const w = px(rect.right) - x
  const h = px(rect.bottom) - y
  const r = parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0
  return { x, y, w, h, r: Math.min(r, w / 2, h / 2) }
}

function readInk(node: Element): Ink {
  const parts = getComputedStyle(node).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? []
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0]
}

const mix = (a: Ink, b: Ink, p: number): Ink => [
  lerp(a[0], b[0], p),
  lerp(a[1], b[1], p),
  lerp(a[2], b[2], p),
]

interface Bead {
  x: number
  y: number
  r: number
  lag: number
}

interface Clip {
  node: HTMLElement
  own: Box
  shell: Shell
  pull: number
  /** Growing to its full size: once there, the scale does not come back. */
  opens: boolean
  settled: boolean
}

/** Positions before the answer, for what must slide to a new place. */
interface Before {
  article: RoundBox
  done: RoundBox
  rows: Map<Element, Box>
  feet: Box[]
  ghosts: HTMLElement[]
  texts: string[]
}

class Scene {
  readonly clock = new Clock()
  #stage: HTMLElement
  #under = document.createElement('div')
  #over = document.createElement('div')
  #shades: HTMLElement
  #skins: SVGElement
  #inks: SVGElement
  #liquid: SVGPathElement
  #touched = new Set<HTMLElement>()
  #shells: Shell[] = []
  #clips: Clip[] = []
  #pill: Shell | null = null
  #drop: Shell | null = null
  #tail: Bead[] = []
  /** Viscosity now; 0 draws every shell on its own. */
  #thick = 0
  #label: { node: HTMLElement; width: number; stop: () => void } | null = null
  /** Old headings that stay until the prompt bar opens, with the new ones waiting under them. */
  #headings: Array<{ ghost: HTMLElement; node: HTMLElement | null }> = []

  constructor(stage: HTMLElement) {
    this.#stage = stage
    this.#under.className = 'dump-island dump-island--under'
    this.#over.className = 'dump-island dump-island--over'
    for (const layer of [this.#under, this.#over]) layer.setAttribute('aria-hidden', 'true')
    this.#under.innerHTML = '<div></div><svg><g></g><path class="dump-island__liquid"/><g></g></svg>'
    this.#shades = this.#under.querySelector('div')!
    const [skins, inks] = this.#under.querySelectorAll('g')
    this.#skins = skins
    this.#inks = inks
    this.#liquid = this.#under.querySelector('path')!
    stage.append(this.#under, this.#over)
    this.clock.draw = () => this.#draw()
    this.clock.start()
  }

  /** Takes back everything, whatever part of the scene is running. */
  stop() {
    if (this.clock.stopped) return
    this.clock.stop()
    this.#under.remove()
    this.#over.remove()
    for (const node of this.#touched) {
      for (const name of STYLES) node.style.removeProperty(name)
      node.removeAttribute('data-island')
      node.inert = false
    }
    // Apply that first: with transitions back on, borders and buttons would fade in once more.
    void this.#stage.offsetHeight
    for (const node of this.#touched) {
      void getComputedStyle(node).opacity
      node.style.removeProperty('transition')
    }
  }

  /* ---------- Drawing ---------- */

  #draw() {
    for (const s of this.#shells) s.render()
    for (const clip of this.#clips) {
      const calm = attach(clip.node, clip.own, clip.shell, clip.pull, clip.settled)
      if (calm && clip.opens) clip.settled = true
    }
    this.#pour()
    if (this.#label && this.#pill) this.#placeLabel(this.#label.node, this.#label.width)
  }

  #placeLabel(node: HTMLElement, width: number) {
    const b = this.#pill!.box
    node.style.transform = `translate(${b.x + b.w / 2}px, ${b.y + b.h / 2}px) translate(-50%, -50%)`
    node.style.clipPath = `inset(-20px ${Math.max(0, (width - b.w) / 2 + 14)}px)`
  }

  /** Ink that lies close together is one surface; the rest is drawn shell by shell. */
  #pour() {
    const bodies: Array<{ box: RoundBox; shell?: Shell }> = this.#shells
      .filter((shell) => shell.inked && shell.wet)
      .map((shell) => ({ box: shell.inkBox, shell }))
    const beads = this.#tail.map(({ x, y, r }) => ({
      box: { x: x - r, y: y - r, w: r * 2, h: r * 2, r },
    }))
    bodies.push(...beads)
    const near =
      this.#thick > 0.5
        ? bodies.filter((a) => bodies.some((b) => a !== b && gapBetween(a.box, b.box) < this.#thick))
        : []
    for (const shell of this.#shells) shell.renderInk(!near.some((body) => body.shell === shell))
    let path = liquidPath(near.map((body) => body.box), this.#thick)
    for (const bead of beads) if (!near.includes(bead)) path += liquidPath([bead.box], 1)
    this.#liquid.setAttribute('d', path)
  }

  #shell(box: RoundBox, look: 'card' | 'ink', border = ''): Shell {
    const layers = { shades: this.#shades, skins: this.#skins, inks: this.#inks }
    const shell = new Shell(this.clock, layers, box, look, border)
    this.#shells.push(shell)
    return shell
  }

  /* ---------- Elements of the page ---------- */

  #peek(name: keyof typeof FIND): HTMLElement | null {
    return this.#stage.querySelector<HTMLElement>(FIND[name])
  }

  #find(name: keyof typeof FIND): HTMLElement {
    const node = this.#peek(name)
    // The page has changed under the scene, for example the entry was deleted.
    if (!node) throw new Aborted()
    return node
  }

  /** Every element the scene changes goes through here, so that all of them are given back. */
  #take<E extends HTMLElement>(node: E): E {
    if (!this.#touched.has(node)) {
      this.#touched.add(node)
      node.style.transition = 'none'
    }
    return node
  }

  #hide(node: HTMLElement) {
    this.#take(node).style.opacity = '0'
  }

  /** Content comes and goes like in lib/island.ts: opacity, a little blur and a few pixels. */
  #fade(
    node: HTMLElement,
    from: number,
    to: number,
    ms: number,
    { delay = 0, y = 0 }: { delay?: number; y?: number } = {},
  ): Promise<void> {
    const { style } = this.#take(node)
    return this.clock.tween(
      ms,
      (p) => {
        const o = lerp(from, to, p)
        style.opacity = `${o}`
        style.filter = o > 0.99 ? '' : `blur(${(1 - o) * 4}px)`
        // Even a zero shift changes how Windows smooths letters, so none may be left.
        if (y) style.translate = o === 1 ? '' : `0 ${(1 - o) * y}px`
      },
      { delay, easing: to > from ? ease.glide : ease.sine },
    )
  }

  #after(ms: number, fn: () => void) {
    this.clock.wait(ms).then(fn, ignore)
  }

  /** A copy that stays where the element is now, while the page puts something else there. */
  #ghost(node: HTMLElement): HTMLElement {
    const box = at(node)
    const look = getComputedStyle(node)
    const copy = node.cloneNode(true) as HTMLElement
    copy.removeAttribute('id')
    copy.removeAttribute('style')
    Object.assign(copy.style, {
      position: 'absolute',
      left: `${box.x}px`,
      top: `${box.y}px`,
      width: `${box.w}px`,
      height: `${box.h}px`,
      margin: '0',
      font: look.font,
      letterSpacing: look.letterSpacing,
      color: look.color,
      textAlign: look.textAlign,
      // The width of a single line, rounded, may be a hair too small for its last word.
      whiteSpace: box.h < parseFloat(look.lineHeight) * 1.5 ? 'nowrap' : look.whiteSpace,
    })
    this.#over.append(copy)
    return copy
  }

  #dismiss(ghost: HTMLElement, ms = 190) {
    void this.#fade(ghost, 1, 0, ms).then(() => ghost.remove(), ignore)
  }

  /** The old line melts while the new one already shows: the place is never empty. */
  #replaceText(node: HTMLElement, change: () => void) {
    const ghost = this.#ghost(node)
    change()
    if (ghost.textContent === node.textContent) {
      ghost.remove()
      return
    }
    this.#dismiss(ghost)
    void this.#fade(node, 0, 1, 460, { delay: 70 })
  }

  /* ---------- The pill ---------- */

  #changeLabel(icon: keyof typeof ICONS, words: string, reading = false) {
    const pill = this.#pill!
    const old = this.#label
    if (old) {
      old.stop()
      const { style } = old.node
      const from = Number(style.opacity || 1)
      this.#label = null
      this.clock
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
    this.#over.append(node)

    let stop: () => void = ignore
    const loop = run.offsetWidth + 36
    if (reading && run.offsetWidth > line.offsetWidth) {
      run.after(run.cloneNode(true))
      let way = 0
      stop = this.clock.each((ms) => {
        way = (way + ms * 0.075) % loop
        line.style.setProperty('--way', `${-way}px`)
      })
    }
    if (icon === 'done') {
      const tick = node.querySelector('path')!
      void this.clock.tween(260, (p) => (tick.style.strokeDashoffset = `${100 * (1 - p)}`), {
        delay: 130,
      })
    }

    void this.clock.tween(
      240,
      (p) => {
        node.style.opacity = `${p}`
        node.style.marginTop = `${10 * (1 - p)}px`
        node.style.filter = p < 0.99 ? `blur(${(1 - p) * 5}px)` : ''
      },
      { delay: old ? 60 : 150 },
    )
    const width = node.offsetWidth
    this.#label = { node, width, stop }
    const w = Math.min(width + 44, window.innerWidth - 32)
    pill.to(
      { x: pill.cx.goal - w / 2, y: pill.cy.goal - PILL / 2, w, h: PILL, r: PILL / 2 },
      old ? PACE.pill : PACE.foldX,
      old ? PACE.pill : PACE.foldY,
    )
  }

  #dropLabel(ms: number) {
    const label = this.#label
    if (!label) return
    this.#label = null
    label.stop()
    void this.#fade(label.node, 1, 0, ms).then(() => label.node.remove(), ignore)
  }

  /* ---------- 1. The prompt bar becomes a pill ---------- */

  async fold(words: string, onWait: () => void) {
    const bar = this.#find('bar')
    const field = this.#find('field')
    const tools = this.#find('tools')
    const submit = this.#find('submit')
    const text = this.#find('text') as HTMLTextAreaElement
    const box = snug(bar)
    const pill = this.#shell(box, 'card', getComputedStyle(bar).borderTopColor)
    this.#pill = pill
    pill.drain = snug(submit)
    pill.ink = 1
    // A pointer over the button has turned it light.
    const was = readInk(submit)
    void this.clock.tween(140, (p) => (pill.inkColor = mix(was, black(), p)))
    void this.clock.tween(300, (p) => (pill.ink = 1 - p), { easing: ease.sine })

    this.#clips = [{ node: bar, own: box, shell: pill, pull: 0.3, opens: false, settled: false }]
    this.#shrinkText(text, box)
    const icon = submit.querySelector('img')
    if (icon) {
      const { filter } = getComputedStyle(icon)
      const arrow = this.#ghost(icon)
      arrow.style.filter = filter
      this.clock
        .tween(200, (p) => {
          arrow.style.translate = `0 ${-16 * p}px`
          arrow.style.opacity = `${1 - p}`
        })
        .then(() => arrow.remove(), ignore)
    }
    this.#shut(bar, field, submit)
    tools.inert = true
    void this.#fade(tools, 1, 0, 100)
    this.#replaceText(this.#find('subtitle'), onWait)
    // The big sheet of an existing entry is a small bar again by now, with the cards back under it.
    const place = snug(bar)
    if (Math.abs(place.h - box.h) > 1) {
      this.#clips[0].own = place
      pill.to(place, PACE.foldX, PACE.foldY)
    }
    this.#changeLabel('wait', words, true)
    this.#draw()
    await this.clock.wait(FOLD_MS)
  }

  /** The shells play the box of the prompt bar, and its content is not there. */
  #shut(bar: HTMLElement, field: HTMLElement, submit: HTMLElement) {
    this.#take(bar).dataset.island = 'shut'
    this.#hide(field)
    this.#hide(submit)
  }

  /** The text shrinks with the shape as one picture. */
  #shrinkText(text: HTMLTextAreaElement, box: Box) {
    const pill = this.#pill!
    const own = at(text)
    const look = getComputedStyle(text)
    const layer = document.createElement('div')
    const copy = document.createElement('div')
    layer.className = 'dump-island__words'
    copy.textContent = text.value
    Object.assign(copy.style, {
      width: `${own.w}px`,
      height: `${own.h}px`,
      font: look.font,
      letterSpacing: look.letterSpacing,
      color: look.color,
    })
    layer.append(copy)
    this.#over.prepend(layer)
    copy.scrollTop = text.scrollTop
    const all = { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight }
    this.#clips.push({ node: layer, own: all, shell: pill, pull: 0, opens: false, settled: true })
    const follow = () => {
      const b = pill.box
      const open = clamp((b.w - 300) / Math.max(1, box.w - 300), 0, 1)
      const x = b.x + b.w / 2 + (own.x + own.w / 2 - box.x - box.w / 2) * open - own.w / 2
      const y = b.y + b.h / 2 + (own.y + own.h / 2 - box.y - box.h / 2) * open - own.h / 2
      copy.style.transform = `translate(${x}px, ${y}px) scale(${clamp(b.w / box.w, 0.5, 1)})`
    }
    follow()
    const stop = this.clock.each(follow)
    this.clock
      .tween(
        190,
        (p) => {
          copy.style.opacity = `${1 - p}`
          copy.style.filter = p > 0.02 ? `blur(${p * 5}px)` : ''
        },
        { easing: ease.sine },
      )
      .then(() => {
        stop()
        layer.remove()
        this.#clips = this.#clips.filter((clip) => clip.node !== layer)
      }, ignore)
  }

  /* ---------- 2. Waiting and telling ---------- */

  comfort() {
    if (this.#label) this.#changeLabel('wait', t('Still writing, almost there'))
  }

  async tell(summary: string) {
    this.#changeLabel('done', summary)
    await this.clock.wait(TELL_MS)
  }

  async tellFailure() {
    const pill = this.#pill!
    this.#changeLabel('fail', t('That didn’t work'))
    void this.clock.tween(
      420,
      (p) => (pill.shift = Math.sin(p * Math.PI * 5) * 9 * (1 - p)),
      { easing: ease.linear },
    )
    await this.clock.wait(620)
  }

  /** The prompt bar opens again with the text still in it. */
  async reopen(change: () => void) {
    this.#dropLabel(90)
    this.#replaceText(this.#find('subtitle'), change)
    this.#unfold()
    await this.clock.wait(740)
    await this.#rest()
  }

  /* ---------- 3. The answer ---------- */

  async reveal(place: () => DumpResult, onScore: (score: number | null) => void) {
    const before = this.#remember()
    const { from, points } = place()
    const bar = this.#find('bar')
    this.#clips = []
    bar.style.transform = bar.style.clipPath = ''
    this.#find('tools').inert = true
    this.#shut(bar, this.#find('field'), this.#find('submit'))
    this.#hide(this.#find('tools'))
    this.#keepHeadings()

    if (!before) {
      const cards = this.#take(this.#find('cards'))
      cards.style.visibility = 'hidden'
      const middle = at(cards)
      await this.#drip(middle.y + middle.h / 2)
      this.#unfold()
      this.#showHeadings()
      await this.clock.wait(110)
      cards.style.visibility = ''
      await this.#bloom(points, onScore)
    } else {
      const rows = this.#growCards(before)
      if (!rows.length) {
        this.#dropLabel(110)
        this.#unfold()
        this.#showHeadings()
        onScore(null)
        await this.clock.wait(740)
      } else {
        // The card shows only the end of a long list: an older row may have come back into it, and
        // the last one may be the "Show all" button. The drop is for the first row that is new.
        const items = rows.filter((row) => row.querySelector('.folio-check'))
        const target = items[Math.max(0, items.length - points.length)] ?? rows[0]
        const { y, h } = at(target)
        await this.#drip(y + h / 2)
        this.#unfold()
        this.#showHeadings()
        // It may only spread out once it is level with its row.
        const { cy } = this.#drop!
        await this.clock.until(() => Math.abs(cy.goal - cy.x) < 14, 400)
        const total = from + points.reduce((sum, value) => sum + value, 0)
        this.#after(460, () => onScore(total))
        await this.#joinList(target, rows.filter((row) => row !== target))
      }
    }
    await this.#rest()
  }

  #remember(): Before | null {
    this.#headings = [this.#find('headline'), this.#find('subtitle')].map((node) => ({
      ghost: this.#ghost(node),
      node: null,
    }))
    const article = this.#peek('article')
    const done = this.#peek('done')
    if (!article || !done) return null
    const texts = this.#articleTexts()
    return {
      article: snug(article),
      done: snug(done),
      rows: new Map([...done.querySelectorAll('li')].map((row) => [row, at(row)])),
      feet: [...this.#stage.querySelectorAll('.today-card__foot')].map(at),
      ghosts: texts.map((node) => this.#ghost(node)),
      texts: texts.map((node) => node.textContent),
    }
  }

  #articleTexts(): HTMLElement[] {
    const texts = this.#stage.querySelectorAll<HTMLElement>(
      '.today-article__title, .today-article__excerpt',
    )
    return [...texts].filter(isShown)
  }

  #keepHeadings() {
    this.#headings = this.#headings.flatMap(({ ghost }, i) => {
      const node = this.#find(i ? 'subtitle' : 'headline')
      if (ghost.textContent === node.textContent && Math.abs(at(ghost).y - at(node).y) < 0.5) {
        ghost.remove()
        return []
      }
      this.#hide(node)
      return [{ ghost, node }]
    })
  }

  #showHeadings() {
    for (const { ghost, node } of this.#headings) {
      this.#dismiss(ghost)
      // The new line may be a little higher or lower, so it waits until the old one is nearly gone.
      if (node) void this.#fade(node, 0, 1, 460, { delay: 130 })
    }
    this.#headings = []
  }

  /** The drop swells under the pill and pulls a tail after it, which gets thin and tears. */
  async #drip(y: number) {
    const pill = this.#pill!
    const from = pill.box
    const x = from.x + from.w / 2
    const middle = from.y + from.h / 2
    const bar = at(this.#find('bar'))
    this.#dropLabel(110)
    // Its mass goes into the drop, so the pill gets thinner, already on its way to the prompt bar.
    pill.to(
      { x: bar.x + bar.w / 2 - 50, y: bar.y + bar.h / 2 - 22, w: 100, h: 44, r: 22 },
      PACE.thin,
    )
    const drop = this.#shell({ x: x - DROP / 2, y: middle - DROP / 2 + 2, w: DROP, h: DROP, r: 28 }, 'ink')
    this.#drop = drop
    const { cx, cy, w, h } = drop
    cx.to(pill.cx.goal, PACE.fall)
    cy.to(middle + 22 + DROP * 0.42, PACE.swell)
    // The second goal takes over the speed of the first: swelling turns into falling.
    this.#after(170, () => cy.to(y, PACE.fall))

    // Smaller and smaller beads that lag behind; the surface stretches over them by itself.
    this.#tail = [[14, 30], [8.5, 34], [5, 38], [3, 46]].map(([r, lag]) => ({ x, y: middle, r, lag }))
    let torn = false
    let grown = false
    const stop = this.clock.each((ms) => {
      if (this.#drop !== drop || !this.#tail.length) return stop()
      let lead = { x: cx.x, y: cy.x }
      for (const bead of this.#tail) {
        // A torn tail is quickly pulled into the drop.
        if (torn) bead.lag = Math.max(9, bead.lag * Math.exp(-ms / 55))
        const k = 1 - Math.exp(-ms / bead.lag)
        bead.x += (lead.x - bead.x) * k
        bead.y += (lead.y - bead.y) * k
        lead = bead
      }
      const stretch = clamp(Math.abs(cy.v) / 7000, 0, 0.14)
      w.x = w.goal = DROP * (1 - stretch * 0.7)
      h.x = h.goal = DROP * (1 + stretch)
      w.v = h.v = 0
      const above = pill.box
      const under = cy.x + h.x / 2 - above.y - above.h
      if (under > 26) grown = true
      this.#thick = torn
        ? this.#thick + (20 - this.#thick) * (1 - Math.exp(-ms / 60))
        : // It thickens as the drop looks out, and the further that falls the thinner the thread.
          VISCOUS * smooth(under, -4, 26) * (1 - 0.45 * smooth(under, 40, 130))
    })
    await this.clock.until(() => {
      const end = this.#tail[this.#tail.length - 1]
      const above = pill.box
      return grown && end.y - end.r - above.y - above.h > this.#thick * 0.3
    }, 900)
    torn = true
    cy.to(cy.goal, PACE.land)
    // The pill hops a little when the tail lets go of it.
    pill.cy.v -= 170
    pill.h.v -= 120
  }

  /* ---------- 4. The pill becomes the prompt bar ---------- */

  #unfold() {
    const pill = this.#pill!
    const bar = this.#take(this.#find('bar'))
    const field = this.#find('field')
    const tools = this.#find('tools')
    const submit = this.#take(this.#find('submit'))
    // Its real place and look, not those it has while squeezed into the pill.
    this.#clips = this.#clips.filter((clip) => clip.node !== bar)
    bar.style.transform = bar.style.clipPath = ''
    tools.inert = false
    this.#find('text').focus({ preventScroll: true })
    bar.removeAttribute('data-island')
    pill.border = getComputedStyle(bar).borderTopColor
    bar.dataset.island = 'open'
    submit.style.opacity = ''
    const alpha = Number(getComputedStyle(submit).opacity)
    const color = readInk(submit)
    const icon = submit.querySelector('img')
    const arrow = icon && this.#ghost(icon)
    if (arrow) {
      arrow.style.filter = getComputedStyle(icon).filter
      arrow.style.opacity = '0'
    }
    submit.style.opacity = '0'

    const own = snug(bar)
    pill.drain = snug(submit)
    pill.to(own, PACE.openX, PACE.openY)
    this.#clips.push({ node: bar, own, shell: pill, pull: 0.4, opens: true, settled: false })
    void this.clock.tween(420, (p) => (pill.ink = p), { delay: 20 })
    void this.#fade(field, 0, 1, 420, { delay: 130 })
    void this.#fade(tools, 0, 1, 420, { delay: 190 })
    // An empty prompt bar has a pale button, so the ink in it gets paler.
    void this.clock.tween(
      200,
      (p) => {
        pill.inkAlpha = lerp(1, alpha, p)
        pill.inkColor = mix(black(), color, p)
      },
      { delay: 420, easing: ease.sine },
    )
    if (arrow) {
      const own = pill.drain
      const stop = this.clock.each(() => {
        const ink = pill.inkBox
        const x = ink.x + ink.w / 2 - own.x - own.w / 2
        const y = ink.y + ink.h / 2 - own.y - own.h / 2
        arrow.style.transform = `translate(${x}px, ${y}px)`
      })
      this.clock
        .tween(220, (p) => (arrow.style.opacity = `${p * alpha}`), { delay: 480 })
        .then(() => {
          stop()
          arrow.remove()
        }, ignore)
    }
    this.#after(700, () => {
      // The real button takes the place of the ink; both at once would be darker.
      submit.style.opacity = ''
      pill.inked = false
    })
  }

  /* ---------- 5a. The drop becomes the cards ---------- */

  async #bloom(points: number[], onScore: (score: number | null) => void) {
    const drop = this.#drop!
    const start = drop.box
    const speed = drop.cy.v
    drop.remove()
    this.#shells = this.#shells.filter((shell) => shell !== drop)
    this.#drop = null
    this.#tail = []
    // Two halves are one body at first, then the film between them stretches and tears.
    this.#thick = 0
    this.clock
      .tween(110, (p) => (this.#thick = 44 * p), { easing: ease.sine })
      .then(
        () =>
          this.clock.tween(200, (p) => (this.#thick = 44 * (1 - p)), {
            delay: 90,
            easing: ease.sine,
          }),
      )
      .catch(ignore)

    const jobs = (['article', 'done'] as const).flatMap((name) => {
      const card = this.#take(this.#find(name))
      const own = snug(card)
      const shell = this.#shell(start, 'card', getComputedStyle(card).borderTopColor)
      const main = card.querySelector('.today-card__foot button')
      this.#clips.push({ node: card, own, shell, pull: 0.4, opens: true, settled: false })
      card.dataset.island = 'open'
      shell.cy.v = speed
      shell.to(own, PACE.openX, PACE.openY)
      if (isShown(main)) {
        const color = readInk(main)
        const alpha = Number(getComputedStyle(main).opacity)
        shell.drain = snug(main)
        void this.clock.tween(
          440,
          (p) => {
            shell.ink = p
            shell.inkAlpha = lerp(1, alpha, smooth(p, 0.72, 1))
            shell.inkColor = mix(black(), color, smooth(p, 0.72, 1))
          },
          { delay: 45 },
        )
        this.clock
          .tween(140, (p) => (this.#take(main).style.opacity = `${p * alpha}`), { delay: 400 })
          .then(() => {
            main.style.opacity = ''
            shell.inked = false
          }, ignore)
      } else {
        // A short phone has no room for the buttons: the ink dries up in the middle.
        shell.drain = { x: own.x + own.w / 2 - 12, y: own.y + own.h / 2 - 12, w: 24, h: 24, r: 12 }
        this.clock
          .tween(
            440,
            (p) => {
              shell.ink = p
              shell.inkAlpha = 1 - smooth(p, 0.45, 0.95)
            },
            { delay: 45 },
          )
          .then(() => (shell.inked = false), ignore)
      }
      const lines = card.querySelectorAll<HTMLElement>(
        '.today-card__head, .today-article__title, .today-article__excerpt, .today-article__thumb,' +
          ' .today-list__empty, .today-card__foot .text-btn',
      )
      return [...lines]
        .filter(isShown)
        .map((line, i) => this.#fade(line, 0, 1, 460, { delay: 170 + i * 50, y: 10 }))
    })

    const list = this.#find('done').querySelector<HTMLElement>('.today-list')
    if (list) {
      const rows = [...list.children] as HTMLElement[]
      const gap = Math.min(95, 480 / rows.length)
      let sum = 0
      rows.forEach((row, i) => {
        const delay = 250 + i * gap
        jobs.push(this.#revealRow(row, delay))
        this.#after(delay + 200, () => {
          // The last row may stand for all the items that are not shown.
          const counted = points.slice(i, i === rows.length - 1 ? undefined : i + 1)
          onScore((sum += counted.reduce((all, value) => all + value, 0)))
        })
      })
    }
    await Promise.all(jobs)
  }

  /** A row comes in and only then gets its tick. */
  #revealRow(row: HTMLElement, delay: number): Promise<void> {
    const check = row.querySelector<HTMLElement>('.folio-check')
    if (check) {
      this.#take(check).style.animation = 'none'
      this.#after(delay + 130, () => (check.style.animation = ''))
    }
    return this.#fade(row, 0, 1, 440, { delay, y: 10 })
  }

  /* ---------- 5b. The drop becomes a new row ---------- */

  /** The cards make room before the drop arrives. Returns the rows that are new. */
  #growCards(before: Before): HTMLElement[] {
    const article = this.#find('article')
    const done = this.#find('done')
    for (const [card, was] of [[article, before.article], [done, before.done]] as const) {
      const own = snug(card)
      const shell = this.#shell(was, 'card', getComputedStyle(card).borderTopColor)
      shell.inked = false
      this.#take(card).dataset.island = 'open'
      shell.to(own, PACE.grow)
      this.#clips.push({ node: card, own, shell, pull: 0, opens: false, settled: true })
    }

    const texts = this.#articleTexts()
    before.ghosts.forEach((ghost, i) => {
      if (texts[i]?.textContent === before.texts[i]) return ghost.remove()
      this.#dismiss(ghost)
    })
    texts.forEach((node, i) => {
      if (node.textContent !== before.texts[i]) void this.#fade(node, 0, 1, 460, { delay: 70 })
    })

    const rows = [...done.querySelectorAll<HTMLElement>('.today-list > li')]
    const slides: Array<[HTMLElement, number]> = rows.flatMap((row) => {
      const was = before.rows.get(row)
      return was ? [[row, was.y - at(row).y] as [HTMLElement, number]] : []
    })
    this.#stage.querySelectorAll<HTMLElement>('.today-card__foot').forEach((foot, i) => {
      if (isShown(foot) && before.feet[i]?.h) slides.push([foot, before.feet[i].y - at(foot).y])
    })
    const moving = slides.filter(([, dy]) => Math.abs(dy) > 0.1)
    for (const [node] of moving) this.#take(node)
    void this.clock.tween(
      420,
      (p) => {
        for (const [node, dy] of moving) node.style.translate = `0 ${dy * (1 - p)}px`
      },
      { easing: ease.glide },
    )
    const fresh = rows.filter((row) => !before.rows.has(row))
    for (const row of fresh) this.#hide(row)
    return fresh
  }

  async #joinList(row: HTMLElement, others: HTMLElement[]) {
    const drop = this.#drop!
    const label = this.#take(row.querySelector('label') ?? row)
    const check = row.querySelector<HTMLElement>('.folio-check')
    this.#tail = []
    drop.wet = false
    drop.look = 'row'
    drop.to(snug(label), PACE.row)
    this.#take(row).style.opacity = ''
    label.style.background = 'transparent'
    if (check) {
      // The circle inside the icon.
      const { x, y, w } = snug(check)
      drop.drain = { x: x + 1.5, y: y + 1.5, w: w - 3, h: w - 3, r: w / 2 - 1.5 }
      this.#take(check).style.animation = 'none'
      const color: Ink = isDark() ? [232, 229, 226] : [28, 25, 23]
      void this.clock.tween(
        440,
        (p) => {
          drop.ink = p
          drop.inkColor = mix(black(), color, p)
        },
        { delay: 110 },
      )
      this.clock
        .tween(120, (p) => (check.style.opacity = `${p}`), { delay: 480 })
        .then(() => {
          drop.inked = false
          // Now, not at the end: on a solid background Windows smooths letters in another way.
          label.style.background = ''
        }, ignore)
    }
    const parts = [...label.children, ...row.querySelectorAll('.action-menu')] as HTMLElement[]
    const jobs = parts
      .filter((part) => part !== check)
      .map((part, i) => this.#fade(part, 0, 1, 420, { delay: 210 + i * 45, y: 6 }))
    others.forEach((other, i) => {
      jobs.push(this.#revealRow(other, 340 + i * Math.min(110, 440 / others.length)))
    })
    await Promise.all([...jobs, this.clock.wait(620)])
  }

  #rest(): Promise<void> {
    return this.clock.until(() => this.#shells.every((shell) => shell.resting), 1400)
  }
}

/** Plays the scene around a request. Without motion the page just changes. */
export function showDump<T>(stage: HTMLElement, story: DumpStory<T>): DumpShow<T> {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let scene: Scene | null = calm || document.hidden ? null : new Scene(stage)
  let closed = false
  let told = false
  let placed = false
  const listening = new AbortController()

  const skip = () => {
    scene?.stop()
    scene = null
  }

  /** A scene that breaks must never take the user's text or the answer with it. */
  const play = async (part: (scene: Scene) => Promise<void>) => {
    if (!scene) return
    try {
      await part(scene)
    } catch (error) {
      if (!(error instanceof Aborted)) window.reportError(error)
      skip()
    }
  }

  const { signal } = listening
  window.addEventListener('resize', skip, { signal })
  document.addEventListener('visibilitychange', () => document.hidden && skip(), { signal })
  // Once the result is there, a click anywhere but in the text wants the page, not the show.
  stage.addEventListener(
    'pointerdown',
    (e) => {
      if (placed && !(e.target instanceof HTMLTextAreaElement)) skip()
    },
    { signal, capture: true },
  )

  const end = () => {
    listening.abort()
    skip()
    if (closed) return
    story.onScore(null)
    story.onEnd()
  }

  const place = (answer: T): DumpResult => {
    placed = true
    return story.onAnswer(answer)
  }

  const run = async (): Promise<T> => {
    let waiting = false
    const wait = () => {
      if (!waiting) story.onWait()
      waiting = true
    }
    let settled = false
    const outcome = story.answer
      .then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      )
      .finally(() => (settled = true))
    const folded = play((s) => s.fold(story.words, wait))
    wait()
    await folded
    const patience = window.setTimeout(() => {
      if (!settled) void play(async (s) => s.comfort())
    }, PATIENCE_MS)
    const result = await outcome
    window.clearTimeout(patience)

    if (!result.ok) {
      if (closed) throw result.error
      if (!story.isQuestion?.(result.error)) await play((s) => s.tellFailure())
      let reported = false
      const report = () => {
        if (!reported && !closed) story.onFail()
        reported = true
      }
      const opened = play((s) => s.reopen(report))
      report()
      void opened.then(end)
      throw result.error
    }

    await play(async (s) => {
      await s.tell(story.summary(result.value))
      told = true
    })
    if (closed) return result.value
    await play((s) => s.reveal(() => place(result.value), story.onScore))
    if (!placed && !closed) place(result.value)
    end()
    return result.value
  }

  return {
    result: run(),
    told: () => told,
    skip,
    close: () => {
      closed = true
      end()
    },
  }
}
