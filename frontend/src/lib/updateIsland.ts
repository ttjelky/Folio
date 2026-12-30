/**
 * What happens on the Projects page while an update is being published, in the manner of the Dump
 * page (lib/dumpIsland.ts):
 *
 *   fold     ink spreads from the button, the sheet shrinks into a pill and the feed moves up
 *   read     the pill reads the user's notes until the answer comes
 *   tell     a check mark and the version
 *   drip     a drop falls out of the pill and becomes the version of the new update
 *   reveal   the pill is an empty sheet again; the lines of the update come in one after another
 *
 * The layers lie inside the stage, so the page can be scrolled meanwhile. The scene only sets inline
 * styles and `data-island`, and takes all of them back at the end.
 */
import { t } from './i18n'
import {
  Aborted,
  attach,
  black,
  clamp,
  Clock,
  ease,
  ignore,
  lerp,
  liquidPath,
  Shell,
  smooth,
  Spring,
  type Ink,
  type RoundBox,
} from './inkMotion'
import { PILL, PillLabel } from './pillLabel'
import { scrollerOf, sightOf } from './scroller'

export interface PublishStory<T> {
  /** The words the pill reads. */
  words: string
  answer: Promise<T>
  summary: (answer: T) => string
  /** Must update the page before it returns (`flushSync`). */
  onAnswer: (answer: T) => void
  /** The new update in the feed, once it is there. */
  find: (answer: T) => HTMLElement | null
  /** Must bring the form back before it returns. */
  onFail: () => void
  /** The user has stopped it: the sheet just opens again. */
  isStopped: (error: unknown) => boolean
  /** The pill gets a Stop button for as long as it waits. */
  onStop?: () => void
}

export interface PublishShow<T> {
  /** Settles after the scene; `told` is whether the pill has said the result. */
  result: Promise<{ answer: T; told: boolean }>
  /** Ends the scene now; the answer still lands on the page. */
  skip: () => void
}

const PACE = {
  slot: { ms: 480, damping: 1 },
  openX: { ms: 500, damping: 0.9 },
  openY: { ms: 540, damping: 0.88 },
  open: { ms: 540, damping: 1 },
  thin: { ms: 420, damping: 0.86 },
  swell: { ms: 520, damping: 1 },
  fall: { ms: 560, damping: 0.95 },
  land: { ms: 380, damping: 0.8 },
}

/** Free space over and under the pill while it stands in for the sheet. */
const AIR = 16
const SLOT = PILL + AIR * 2
const DROP = 38
const FOLD_MS = 480
const TELL_MS = 620
const PATIENCE_MS = 8000

const STYLES = [
  'opacity', 'filter', 'translate', 'scale', 'transform', 'clip-path', 'margin-bottom', 'transition',
]

const mix = (a: Ink, b: Ink, p: number): Ink => [
  lerp(a[0], b[0], p),
  lerp(a[1], b[1], p),
  lerp(a[2], b[2], p),
]

function readInk(node: Element): Ink {
  const parts = getComputedStyle(node).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? []
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0]
}

class PublishScene {
  readonly clock = new Clock()
  #stage: HTMLElement
  #sheet: HTMLElement
  #under = document.createElement('div')
  #over = document.createElement('div')
  #liquid: SVGPathElement
  #touched = new Set<HTMLElement>()
  #pill: Shell
  #own: RoundBox
  #opens = false
  #settled = false
  #label: PillLabel
  /** How much of the sheet's height the page keeps free for it. */
  #slot: Spring
  #drop: Shell | null = null
  #tail: { x: number; y: number; r: number; lag: number }[] = []
  #thick = 0
  #joined = false
  #listening = new AbortController()

  constructor(stage: HTMLElement, sheet: HTMLElement) {
    this.#stage = stage
    this.#sheet = sheet
    this.#under.className = 'update-island'
    this.#over.className = 'update-island update-island--over'
    for (const layer of [this.#under, this.#over]) layer.setAttribute('aria-hidden', 'true')
    this.#under.innerHTML = '<div></div><svg><g></g><path class="dump-island__liquid"/><g></g></svg>'
    this.#under.style.setProperty('--sheet', getComputedStyle(sheet).backgroundColor)
    stage.append(this.#under, this.#over)
    const [skins, inks] = this.#under.querySelectorAll('g')
    this.#liquid = this.#under.querySelector('path')!

    const box = this.#at(sheet)
    this.#own = box
    this.#pill = new Shell(
      this.clock,
      { shades: this.#under.querySelector('div')!, skins, inks },
      box,
      'card',
      'transparent',
    )
    this.#label = new PillLabel(this.clock, this.#over, this.#pill)
    this.#slot = new Spring(this.clock, box.h)
    // First of all in a frame, so that whoever measures the page finds it in its new place.
    this.clock.each(() => this.#holdPlace())
    this.clock.draw = () => this.#draw()
    this.clock.start()
  }

  stop() {
    if (this.clock.stopped) return
    this.clock.stop()
    this.#listening.abort()
    this.#label.close()
    this.#under.remove()
    this.#over.remove()
    for (const node of this.#touched) {
      node.style.transition = 'none'
      for (const name of STYLES) if (name !== 'transition') node.style.removeProperty(name)
      node.removeAttribute('data-island')
      node.inert = false
    }
    // Apply that before transitions are back, or buttons would fade in once more.
    void this.#stage.offsetHeight
    for (const node of this.#touched) node.style.removeProperty('transition')
  }

  /** Where an element is on the stage. */
  #at(node: Element): RoundBox {
    const zero = this.#under.getBoundingClientRect()
    const { left, top, width: w, height: h } = node.getBoundingClientRect()
    const r = parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0
    return { x: left - zero.left, y: top - zero.top, w, h, r: Math.min(r, w / 2, h / 2) }
  }

  #take<E extends HTMLElement>(node: E): E {
    if (!this.#touched.has(node)) {
      this.#touched.add(node)
      node.style.transition = 'none'
    }
    return node
  }

  #part(selector: string): HTMLElement {
    const node = this.#sheet.querySelector<HTMLElement>(selector)
    // The page has changed under the scene.
    if (!node) throw new Aborted()
    return node
  }

  #fade(node: HTMLElement, from: number, to: number, ms: number, { delay = 0, y = 0 } = {}) {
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

  #holdPlace() {
    this.#sheet.style.marginBottom = `${this.#slot.x - this.#own.h}px`
  }

  #draw() {
    const pill = this.#pill
    pill.render()
    const calm = attach(this.#sheet, this.#own, pill, 0.3, this.#settled)
    if (calm && this.#opens) this.#settled = true
    this.#label.place()

    const drop = this.#drop
    const bodies = this.#tail.map(({ x, y, r }) => ({ x: x - r, y: y - r, w: r * 2, h: r * 2, r }))
    if (drop && this.#tail.length) bodies.push(drop.box)
    if (this.#joined) bodies.push(pill.inkBox)
    this.#liquid.setAttribute('d', liquidPath(bodies, Math.max(1, this.#thick)))
    pill.renderInk(!this.#joined)
    drop?.renderInk(!this.#tail.length)
  }

  /* ---------- 1. The sheet becomes a pill ---------- */

  async fold(words: string, onStop?: () => void) {
    const pill = this.#pill
    if (onStop) this.#label.offerStop(onStop)
    const sheet = this.#take(this.#sheet)
    const submit = this.#part('.proj-structure-cta')
    pill.drain = this.#at(submit)
    pill.ink = 1
    const was = readInk(submit)
    void this.clock.tween(140, (p) => (pill.inkColor = mix(was, black(), p)))
    void this.clock.tween(320, (p) => (pill.ink = 1 - p), { easing: ease.sine })
    this.#take(submit).style.opacity = '0'
    sheet.dataset.island = ''
    sheet.inert = true
    void this.#fade(this.#part('.proj-composer'), 1, 0, 190)

    const { x, y, w } = this.#own
    pill.cx.goal = x + w / 2
    pill.cy.goal = y + SLOT / 2
    this.#slot.to(SLOT, PACE.slot)
    this.#label.show('wait', words, true)
    this.#bringIntoView(y + SLOT / 2)
    this.#draw()
    await this.clock.wait(FOLD_MS)
  }

  /** Long notes push the top of the sheet off the screen, and the pill waits there. */
  #bringIntoView(y: number) {
    const scroller = scrollerOf(this.#under)
    const from = scroller.scrollTop
    const top = Math.max(120, sightOf(scroller).top + 50)
    const middle = this.#under.getBoundingClientRect().top + y
    const goal = clamp(middle, top, Math.max(top, window.innerHeight * 0.55))
    const way = middle - goal
    if (Math.abs(way) < 1) return
    let free = false
    const { signal } = this.#listening
    for (const name of ['wheel', 'touchmove', 'keydown']) {
      window.addEventListener(name, () => (free = true), { signal, passive: true })
    }
    void this.clock.tween(
      560,
      (p) => {
        if (!free) scroller.scrollTo({ top: from + way * p, behavior: 'instant' })
      },
      { easing: ease.sine },
    )
  }

  /* ---------- 2. Waiting and telling ---------- */

  comfort() {
    if (this.#label.shown) this.#label.show('wait', t('Still writing, almost there'))
  }

  async tell(summary: string) {
    this.#label.show('done', summary)
    await this.clock.wait(TELL_MS)
  }

  async tellFailure() {
    this.#label.show('fail', t('That didn’t work'))
    void this.clock.tween(
      420,
      (p) => (this.#pill.shift = Math.sin(p * Math.PI * 5) * 9 * (1 - p)),
      { easing: ease.linear },
    )
    await this.clock.wait(620)
  }

  async reopen(change: () => void) {
    change()
    this.#label.drop(90)
    this.#unfold()
    await this.clock.wait(760)
  }

  /* ---------- 3. The answer ---------- */

  async reveal(place: () => HTMLElement | null) {
    const card = place()
    const chip = card?.querySelector<HTMLElement>('.proj-lavender-version')
    this.#measureSheet()
    this.#holdPlace()
    this.#draw()
    if (!card || !chip) {
      this.#label.drop(110)
      this.#unfold()
      await this.clock.wait(760)
      return
    }

    // The older updates make room for the new one, which is still empty.
    this.#take(card).dataset.island = ''
    const lines = [
      ...card.querySelectorAll<HTMLElement>(
        '.changelog-card__date, .sample-tag, .changelog-card__right, .changelog-card__title,' +
          ' .changelog-card__summary, .patch-notes-list > *, .changelog-card__more, .update-photos',
      ),
    ]
    for (const node of [chip, ...lines]) this.#take(node).style.opacity = '0'
    const list = getComputedStyle(card.parentElement!)
    const hidden = card.offsetHeight + (parseFloat(list.rowGap) || 0)
    const room = new Spring(this.clock, -hidden)
    room.to(0, PACE.open)
    const makeRoom = () => (card.style.marginBottom = `${room.x}px`)
    makeRoom()
    this.clock.each(makeRoom)

    await this.#drip(chip)
    this.#unfold()
    await this.#land(chip)

    const gap = Math.min(55, 520 / lines.length)
    await Promise.all([
      this.clock.wait(760),
      ...lines.map((node, i) => {
        const delay = i * gap
        const tag = node.querySelector<HTMLElement>('.patch-tag')
        if (tag) {
          const { style } = this.#take(tag)
          void this.clock.tween(
            420,
            (p) => (style.scale = p === 1 ? '' : `${lerp(0.7, 1, p)}`),
            { delay: delay + 40, easing: ease.glide },
          )
        }
        return this.#fade(node, 0, 1, 480, { delay, y: 12 })
      }),
    ])
    await this.clock.until(() => this.#pill.resting && this.#slot.resting && room.resting, 900)
  }

  /** Its natural place and size, not those it has while squeezed into the pill. */
  #measureSheet() {
    const { style } = this.#sheet
    style.transform = style.clipPath = ''
    this.#own = this.#at(this.#sheet)
  }

  /** The drop swells under the pill, pulls a tail after it and tears off towards the new update. */
  async #drip(chip: HTMLElement) {
    const pill = this.#pill
    const { cx: px, cy: py } = pill
    this.#label.drop(110)
    pill.to({ x: px.goal - 50, y: py.goal - 22, w: 100, h: 44, r: 22 }, PACE.thin)
    const x = px.x
    const y = py.x
    const [skins, inks] = this.#under.querySelectorAll('g')
    const drop = new Shell(
      this.clock,
      { shades: this.#under, skins, inks },
      { x: x - DROP / 2, y: y - DROP / 2, w: DROP, h: DROP, r: DROP / 2 },
      'ink',
    )
    this.#drop = drop
    this.#joined = true
    this.#thick = 0
    this.#tail = [[13, 30], [8, 34], [4.5, 38]].map(([r, lag]) => ({ x, y, r, lag }))
    drop.cy.to(y + 22 + DROP * 0.42, PACE.swell)

    // The feed may still move, and the drop moves along with its goal.
    let falling = false
    let last = this.#at(chip)
    this.clock.each(() => {
      if (this.#drop !== drop) return
      const now = this.#at(chip)
      if (falling) {
        const shift = now.y - last.y
        drop.cy.x += shift
        drop.cy.goal += shift
        for (const bead of this.#tail) bead.y += shift
      }
      last = now
    })
    const fall = (pace = PACE.fall) => {
      drop.cx.to(last.x + last.w / 2, pace)
      drop.cy.to(last.y + last.h / 2, pace)
    }
    this.clock.wait(170).then(() => {
      falling = true
      fall()
    }, ignore)

    this.clock.each((ms) => {
      if (this.#drop !== drop || !this.#tail.length) return
      let lead = { x: drop.cx.x, y: drop.cy.x }
      for (const bead of this.#tail) {
        // A torn tail is quickly pulled into the drop.
        if (!this.#joined) bead.lag = Math.max(8, bead.lag * Math.exp(-ms / 45))
        const k = 1 - Math.exp(-ms / bead.lag)
        bead.x += (lead.x - bead.x) * k
        bead.y += (lead.y - bead.y) * k
        lead = bead
      }
      const under = drop.cy.x + DROP / 2 - pill.box.y - pill.box.h
      if (this.#joined) this.#thick = 40 * smooth(under, -4, 26) * (1 - 0.55 * smooth(under, 36, 90))
      else this.#thick += (14 - this.#thick) * (1 - Math.exp(-ms / 60))
    })
    await this.clock.until(() => {
      const end = this.#tail[this.#tail.length - 1]
      return falling && end.y - end.r - pill.box.y - pill.box.h > this.#thick * 0.3
    }, 700)
    this.#joined = false
    // The pill hops a little when the tail lets go of it.
    py.v -= 150
  }

  /** The drop spreads into the version label and takes its colour. */
  async #land(chip: HTMLElement) {
    const drop = this.#drop!
    await this.clock.until(() => Math.hypot(drop.cx.goal - drop.cx.x, drop.cy.goal - drop.cy.x) < 16, 500)
    this.#tail = []
    const { w, h, r } = this.#at(chip)
    drop.w.to(w, PACE.land)
    drop.h.to(h, PACE.land)
    drop.r.to(r, PACE.land)
    const color = readInk(chip)
    void this.clock.tween(300, (p) => (drop.inkColor = mix(black(), color, p)), { delay: 60 })
    this.clock
      .tween(200, (p) => (chip.style.opacity = `${p}`), { delay: 260 })
      .then(() => {
        drop.remove()
        this.#drop = null
      }, ignore)
    await this.clock.wait(120)
  }

  /** The pill becomes the sheet, and its ink runs back into the button. */
  #unfold() {
    const pill = this.#pill
    const submit = this.#take(this.#part('.proj-structure-cta'))
    this.#measureSheet()
    this.#sheet.inert = false
    this.#opens = true
    submit.style.opacity = ''
    const alpha = Number(getComputedStyle(submit).opacity)
    const color = readInk(submit)
    submit.style.opacity = '0'
    pill.drain = this.#at(submit)
    pill.to(this.#own, PACE.openX, PACE.openY)
    this.#slot.to(this.#own.h, PACE.open)
    void this.clock.tween(440, (p) => (pill.ink = p), { delay: 20 })
    void this.clock.tween(
      200,
      (p) => {
        pill.inkAlpha = lerp(1, alpha, p)
        pill.inkColor = mix(black(), color, p)
      },
      { delay: 400, easing: ease.sine },
    )
    void this.#fade(this.#part('.proj-composer'), 0, 1, 440, { delay: 150 })
    this.clock
      .tween(180, (p) => (submit.style.opacity = `${p * alpha}`), { delay: 520 })
      .then(() => {
        submit.style.opacity = ''
        pill.inked = false
      }, ignore)
  }
}

/** Plays the scene around a request. Without motion the page just changes. */
export function showPublish<T>(stage: HTMLElement, story: PublishStory<T>): PublishShow<T> {
  const sheet = stage.querySelector<HTMLElement>('.proj-composer-card')
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let scene = calm || document.hidden || !sheet ? null : new PublishScene(stage, sheet)
  let placed = false
  const listening = new AbortController()

  const skip = () => {
    scene?.stop()
    scene = null
  }
  const end = () => {
    listening.abort()
    skip()
  }

  /** A scene that breaks must never take the user's text or the answer with it. */
  const play = async (part: (scene: PublishScene) => Promise<void>): Promise<boolean> => {
    if (!scene) return false
    try {
      await part(scene)
      return true
    } catch (error) {
      if (!(error instanceof Aborted)) window.reportError(error)
      skip()
      return false
    }
  }

  const { signal } = listening
  // Only the width: on a phone the height changes when the keyboard goes away.
  const width = window.innerWidth
  window.addEventListener('resize', () => window.innerWidth !== width && skip(), { signal })
  document.addEventListener('visibilitychange', () => document.hidden && skip(), { signal })
  // Once the result is there, a click wants the page, not the show.
  stage.addEventListener('pointerdown', () => placed && skip(), { signal, capture: true })

  const run = async () => {
    const folded = play((s) => s.fold(story.words, story.onStop))
    const patience = window.setTimeout(() => void play(async (s) => s.comfort()), PATIENCE_MS)
    let answer: T
    try {
      answer = await story.answer
    } catch (error) {
      window.clearTimeout(patience)
      await folded
      if (!story.isStopped(error)) await play((s) => s.tellFailure())
      let reported = false
      const report = () => {
        if (!reported) story.onFail()
        reported = true
      }
      const opened = play((s) => s.reopen(report))
      report()
      void opened.then(end)
      throw error
    }
    window.clearTimeout(patience)
    await folded
    const told = await play((s) => s.tell(story.summary(answer)))
    const place = () => {
      placed = true
      story.onAnswer(answer)
      return story.find(answer)
    }
    await play((s) => s.reveal(place))
    if (!placed) place()
    end()
    return { answer, told }
  }

  return { result: run(), skip }
}
