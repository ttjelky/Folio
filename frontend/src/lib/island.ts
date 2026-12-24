/**
 * The dialog that grows out of the button that opened it, like the iPhone's Dynamic Island:
 * one corner of the card stays exactly on the same corner of the button, only the two opposite
 * edges spring away, and the card folds back into the button. The page behind stays clear.
 *
 * It is one shape all the time: it can be caught at any moment and keeps its speed, it springs to
 * the size of new content, and after saving it shrinks to a pill that says so.
 */

const MARGIN = 16
const MIN_WIDTH = 280
const MIN_RADIUS = 12
/** A dialog that opens later than this after a click was not opened by that click. */
const CLICK_LIFETIME_MS = 1500

/** What a moving card looks like at one moment, so that the next movement starts from there. */
interface Motion {
  shape: Shape
  rect: DOMRect
  /** Pixels per millisecond. */
  speed: { width: number; height: number }
  /** How visible the content is. */
  content: number
  shadow: string
}

let lastClick: { element: HTMLElement; at: number; motion: Motion | null } | null = null

/** Cards on their way back, by the button they return to. */
const folding = new WeakMap<HTMLElement, Island>()
/** Which card hides the button. */
const hiddenBy = new WeakMap<HTMLElement, Island>()

document.addEventListener(
  'click',
  (e) => {
    const pressed = e.target instanceof Element ? e.target.closest<HTMLElement>('button, a') : null
    // The list of a menu is gone by then; the button that opened it stays.
    const menuButton = pressed
      ?.closest('.action-menu, .slash-prompt-wrap')
      ?.querySelector<HTMLElement>('.action-menu__trigger, .slash-prompt-bar')
    const element = menuButton ?? pressed
    // Taken now: a page may replace the whole dialog before the new one opens.
    const motion = (element && folding.get(element)?.capture()) ?? null
    lastClick = element ? { element, at: performance.now(), motion } : null
  },
  true,
)

/**
 * A spring with a small overshoot, written out as a CSS easing. `speed` is what it starts with, in
 * whole distances per duration.
 */
function springEasing(damping: number, speed = 0): string {
  const decay = 7
  const frequency = (decay / damping) * Math.sqrt(1 - damping ** 2)
  const points = Array.from({ length: 41 }, (_, i) => {
    const t = i / 40
    const wave =
      Math.cos(frequency * t) + ((decay - speed) / frequency) * Math.sin(frequency * t)
    return (1 - Math.exp(-decay * t) * wave).toFixed(4)
  })
  points[40] = '1'
  return `linear(${points.join(', ')})`
}

/**
 * Short on purpose: these dialogs are opened many times a day. The width arrives first and the
 * height swings a little more, so the shape feels liquid.
 */
const OPEN = { width: { ms: 270, damping: 0.78 }, height: { ms: 310, damping: 0.72 } }
const CLOSE = { width: { ms: 190, damping: 0.88 }, height: { ms: 190, damping: 0.88 } }
const RESIZE = { width: { ms: 260, damping: 0.85 }, height: { ms: 260, damping: 0.8 } }
const SHRINK = { width: { ms: 260, damping: 0.76 }, height: { ms: 230, damping: 0.82 } }

const GLIDE = 'cubic-bezier(0.22, 1, 0.36, 1)'
/** A faster answer goes straight to the check mark, without a spinner that only blinks. */
const PATIENCE_MS = 140
const DONE_MS = 650
/** A content change smaller than this just happens. */
const SMALL_CHANGE = 12
/** How far, or how fast (px/ms), a finger has to push the card to fold it. */
const SWIPE_DISTANCE = 90
const SWIPE_SPEED = 0.6

const SPINNER = '<circle cx="8" cy="8" r="6" pathLength="100" />'
const CHECK = '<path d="M3 8.6 6.5 12 13 4.8" pathLength="100" />'

/** The card's own shadow is in the stylesheet only; animations leave that end out. */
const NO_SHADOW = '0 0 0 rgba(28, 25, 23, 0), 0 0 0 rgba(28, 25, 23, 0)'

interface Shape {
  width: number
  height: number
  radius: number
  background: string
  border: string
  /** `corner-shape`; empty where the browser has round corners only. */
  corners: string
}

/** The shared corner: which edges stay, and how far they are from the edges of the screen. */
interface Corner {
  x: 'left' | 'right'
  y: 'top' | 'bottom'
}

interface Insets {
  x: number
  y: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max))
}

function isVisible(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect()
  return (
    element.isConnected &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < window.innerHeight &&
    rect.left < window.innerWidth
  )
}

type Rgb = [number, number, number]

const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })

/** Everything the element lies on, the nearest first. It may lie over a card without being in it. */
function whatIsUnder(element: HTMLElement): Element[] {
  const rect = element.getBoundingClientRect()
  const stack = document.elementsFromPoint(
    rect.left + rect.width / 2,
    rect.top + rect.height / 2,
  )
  const index = stack.indexOf(element)
  if (index >= 0) return stack.slice(index + 1)
  const parents: Element[] = []
  for (let node = element.parentElement; node; node = node.parentElement) parents.push(node)
  return parents
}

/** What the eye sees: a see-through button shows whatever is under it. */
function seenFill(element: HTMLElement, own = getComputedStyle(element).backgroundColor): Rgb {
  const under = whatIsUnder(element).map((node) => getComputedStyle(node).backgroundColor)
  const layers = [...under.reverse(), own]
  if (!pixel) return [255, 255, 255]
  for (const color of ['#ffffff', ...layers]) {
    pixel.fillStyle = color
    pixel.fillRect(0, 0, 1, 1)
  }
  const [red, green, blue] = pixel.getImageData(0, 0, 1, 1).data
  return [red, green, blue]
}

function toCss(color: Rgb): string {
  return `rgb(${color.join(', ')})`
}

/** Decides the colours of the text and fields on the card; see `data-tone` in the stylesheet. */
function toneOf(color: Rgb): 'light' | 'tinted' | 'dark' {
  const [red, green, blue] = color.map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue
  if (luminance < 0.25) return 'dark'
  return Math.min(...color) >= 253 ? 'light' : 'tinted'
}

/** A line on one side only is a divider of a list, not a border. */
function hasBorder(style: CSSStyleDeclaration): boolean {
  if (/, 0\)$/.test(style.borderTopColor)) return false
  return [
    style.borderTopWidth,
    style.borderRightWidth,
    style.borderBottomWidth,
    style.borderLeftWidth,
  ].every((width) => parseFloat(width) > 0)
}

/** For all four sides; a side without a line takes the fill, so a divider of a list stays visible. */
function borderColors(style: CSSStyleDeclaration, fill: string): string {
  return (['Top', 'Right', 'Bottom', 'Left'] as const)
    .map((side) => {
      const color = style[`border${side}Color`]
      const seen = parseFloat(style[`border${side}Width`]) > 0 && !/, 0\)$/.test(color)
      return seen ? color : fill
    })
    .join(' ')
}

function shapeOf(element: HTMLElement): Shape {
  const rect = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  const background = toCss(seenFill(element))
  return {
    width: rect.width,
    height: rect.height,
    // "999px" would keep the card a pill for most of the way.
    radius: clamp(parseFloat(style.borderTopLeftRadius) || 0, MIN_RADIUS, rect.height / 2),
    background,
    border: borderColors(style, background),
    corners: style.getPropertyValue('corner-top-left-shape'),
  }
}

function viewport() {
  const { clientWidth, clientHeight } = document.documentElement
  return { width: clientWidth, height: clientHeight }
}

function insetsOf(rect: DOMRect, corner: Corner): Insets {
  const screen = viewport()
  return {
    x: corner.x === 'left' ? rect.left : screen.width - rect.right,
    y: corner.y === 'top' ? rect.top : screen.height - rect.bottom,
  }
}

/** Where the first line of text starts, measured from the shared corner. */
interface Word {
  x: number
  y: number
  size: number
  element: HTMLElement
  /** The same point inside the element: it scales around it. */
  origin: string
}

function wordOf(element: HTMLElement, corner: Corner): Word | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let text = walker.nextNode()
  while (text && !text.textContent?.trim()) text = walker.nextNode()
  const parent = text?.parentElement
  if (!text || !parent) return null
  const range = document.createRange()
  range.selectNodeContents(text)
  const line = range.getClientRects()[0]
  if (!line) return null
  const box = element.getBoundingClientRect()
  const own = parent.getBoundingClientRect()
  const middle = line.top + line.height / 2
  return {
    x: line.left - box[corner.x],
    y: middle - box[corner.y],
    size: parseFloat(getComputedStyle(parent).fontSize),
    element: parent,
    origin: `${line.left - own.left}px ${middle - own.top}px`,
  }
}

/** Read out by screen readers: the card itself is out of their reach while it folds. */
function announce(text: string) {
  let region = document.getElementById('island-status')
  if (!region) {
    region = document.createElement('div')
    region.id = 'island-status'
    region.className = 'visually-hidden'
    region.setAttribute('role', 'status')
    document.body.append(region)
  }
  region.textContent = ''
  const target = region
  window.setTimeout(() => (target.textContent = text), 50)
}

interface Drag {
  id: number
  x: number
  y: number
  width: number
  height: number
  lastY: number
  lastAt: number
  speed: number
  active: boolean
}

/** The corner stays where it is; it moves just when the screen has no room for the card. */
export class Island {
  private readonly dialog: HTMLDialogElement
  private readonly body: HTMLElement
  private button: HTMLElement | null = null
  private label: HTMLElement | null = null
  private status: HTMLElement | null = null
  private corner: Corner = { x: 'left', y: 'top' }
  /** Where the full card stands, and its width when the screen made it narrower. */
  private home: Insets = { x: 0, y: 0 }
  private cardWidth = ''
  private animations: Animation[] = []
  /** The two of them that change the size. */
  private sizing: Animation[] = []
  private timer = 0
  private closing = false
  /** Open, at rest or changing its size to fit the content. */
  private settled = false
  private bodyHeight = 0
  private cardHeight = 0
  private drag: Drag | null = null
  private readonly resizeObserver: ResizeObserver

  constructor(dialog: HTMLDialogElement, body: HTMLElement) {
    this.dialog = dialog
    this.body = body
    this.resizeObserver = new ResizeObserver(this.followContent)
    dialog.addEventListener('pointerdown', this.startDrag)
    dialog.addEventListener('pointermove', this.moveDrag)
    dialog.addEventListener('pointerup', this.endDrag)
    dialog.addEventListener('pointercancel', this.endDrag)
  }

  open() {
    const { dialog } = this
    this.stop()
    this.showButton()

    const click = lastClick
    const age = click ? performance.now() - click.at : Infinity
    this.button =
      click && age < CLICK_LIFETIME_MS && isVisible(click.element) ? click.element : null
    // Read before the page becomes inert and the button loses its hover colours.
    const from = this.button && shapeOf(this.button)
    // Clicked again while folding back: the card grows on from where it is.
    const caught = age < 200 ? click?.motion : null

    this.cardWidth = ''
    dialog.style.width = ''
    this.dress()
    if (!dialog.open) dialog.showModal()
    this.focusField()

    if (!from || !this.button) {
      const screen = viewport()
      this.corner = { x: 'left', y: 'top' }
      this.place({
        x: (screen.width - dialog.offsetWidth) / 2,
        y: (screen.height - dialog.offsetHeight) / 2,
      })
      this.fadeIn()
      return
    }

    this.chooseCorner(this.button)
    const rect = this.button.getBoundingClientRect()
    const start = insetsOf(rect, this.corner)
    const shift = this.makeRoom(this.button)
    this.place(this.fit({ x: start.x, y: start.y + (this.corner.y === 'top' ? -shift : shift) }))
    if (this.prefersLessMotion()) {
      this.fadeIn()
      return
    }

    const to = this.fullShape()
    const title = this.title && wordOf(this.title, this.corner)
    const titleAt = title && this.fromCorner(title)
    this.freezeBody()
    this.hideButton()
    if (caught) {
      this.morph(caught, to, this.home, OPEN)
      this.showContent(caught.content)
    } else {
      this.attachLabel(this.button, from)
      const word = this.label && wordOf(this.label, this.corner)
      const still = { width: 0, height: 0 }
      this.morph(
        { shape: from, rect, speed: still, content: 0, shadow: NO_SHADOW },
        to,
        this.home,
        OPEN,
      )
      this.showContent(0, titleAt, word)
      this.fadeLabel([1, 0], { duration: 110, easing: 'ease-out' })
      if (titleAt && word) this.fly(word, null, titleAt, 230)
    }
    this.whenFinished(() => this.settle())
  }

  /** Folds back into the button. */
  close() {
    if (this.closing) return
    if (!this.dialog.open) {
      // The browser closed it by itself.
      this.dispose()
      return
    }
    const motion = this.capture()
    this.stop()
    this.release()
    this.fold(motion, null)
  }

  /** Saving has begun. If it takes a while, the card shrinks to a pill with a spinner. */
  wait() {
    if (this.closing || this.prefersLessMotion()) return
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      const motion = this.capture()
      this.stop()
      this.shrink(motion, 'busy', 'Saving…')
    }, PATIENCE_MS)
  }

  /** Saved: a pill with a check mark, then the button. The page is free from the first moment. */
  finish(text: string) {
    announce(text)
    if (this.closing || !this.dialog.open || this.prefersLessMotion()) {
      this.close()
      return
    }
    const motion = this.capture()
    this.stop()
    this.release()
    this.shrink(motion, 'done', text)
    this.whenFinished(() => {
      this.timer = window.setTimeout(() => {
        const { status } = this
        const pill = this.capture()
        this.stop()
        this.release()
        this.fold(pill, status)
      }, DONE_MS)
    })
  }

  /** Not saved: a shake, and the card is back with everything that was typed. */
  fail() {
    if (this.closing || !this.dialog.open || this.prefersLessMotion()) return
    window.clearTimeout(this.timer)
    this.dialog.animate(
      { translate: ['0', '-7px', '6px', '-4px', '2px', '0'] },
      { duration: 300, easing: 'ease-out' },
    )
    if (this.status) this.grow(this.capture(), true)
  }

  /** The same card says something else now. */
  swapContent() {
    if (!this.dialog.open || this.closing) return
    this.focusField()
    if (this.prefersLessMotion()) return
    for (const part of this.parts) {
      part.animate(
        [
          { opacity: 0, filter: 'blur(6px)' },
          { opacity: 1, filter: 'blur(0)' },
        ],
        { duration: 200, easing: GLIDE },
      )
    }
  }

  /** For a dialog that is gone without folding back. */
  dispose() {
    this.stop()
    this.showButton()
  }

  capture(): Motion {
    const { dialog } = this
    const shape = shapeOf(dialog)
    const rect = dialog.getBoundingClientRect()
    const first = this.parts[0]
    const own = first ? Number(getComputedStyle(first).opacity) : 1
    // The finger fades the whole body.
    const content = this.status ? 0 : own * Number(getComputedStyle(this.body).opacity)
    const speed = { width: 0, height: 0 }
    if (this.drag?.active) {
      speed.height = -this.drag.speed
    } else if (this.sizing.some((animation) => animation.playState === 'running')) {
      // Looks a few milliseconds ahead and comes back.
      const times = this.sizing.map((animation) => Number(animation.currentTime ?? 0))
      this.sizing.forEach((animation, i) => (animation.currentTime = times[i] + 8))
      const next = dialog.getBoundingClientRect()
      this.sizing.forEach((animation, i) => (animation.currentTime = times[i]))
      speed.width = (next.width - rect.width) / 8
      speed.height = (next.height - rect.height) / 8
    }
    return { shape, rect, speed, content, shadow: getComputedStyle(dialog).boxShadow }
  }

  private get title(): HTMLElement | null {
    return this.body.querySelector<HTMLElement>('.folio-dialog__title')
  }

  private get parts(): HTMLElement[] {
    return Array.from(this.body.children).filter((part) => part instanceof HTMLElement)
  }

  private fold(motion: Motion, status: HTMLElement | null) {
    const { dialog } = this
    const button = this.button && isVisible(this.button) ? this.button : null
    if (status) {
      status.classList.add('is-still')
      this.status = status
      dialog.append(status)
      this.play(status, [{ opacity: 1 }, { opacity: 0 }], { duration: 90, easing: 'ease-out' })
    }
    if (!button || this.prefersLessMotion()) {
      if (status) this.morph(motion, motion.shape, insetsOf(motion.rect, this.corner), CLOSE)
      this.play(dialog, [{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: 'ease-out' })
    } else {
      const to = shapeOf(button)
      const title = this.title && wordOf(this.title, this.corner)
      const titleAt = title && motion.content > 0.5 ? this.fromCorner(title) : null
      this.freezeBody()
      // Copied again: the button may say something new after saving.
      this.attachLabel(button, to)
      const word = this.label && wordOf(this.label, this.corner)
      this.morph(motion, to, insetsOf(button.getBoundingClientRect(), this.corner), CLOSE, true)
      this.hideContent(motion.content, titleAt, word)
      this.fadeLabel([0, 1], { duration: 100, easing: 'ease-out', delay: 40 })
      if (titleAt && word) this.fly(word, titleAt, null, 170)
      folding.set(button, this)
    }
    this.whenFinished(() => {
      this.showButton()
      this.stop()
    })
  }

  /** From whatever it is now to the full card. */
  private grow(motion: Motion, withContent: boolean) {
    this.stop()
    this.place(this.fit(this.home))
    const to = this.fullShape()
    this.freezeBody()
    this.morph(motion, to, this.home, withContent ? OPEN : RESIZE)
    if (withContent) this.showContent(motion.content)
    this.whenFinished(() => this.settle())
    this.watchContent()
  }

  /** From whatever it is now to a pill on the button's corner. */
  private shrink(motion: Motion, state: 'busy' | 'done', text: string) {
    const { dialog } = this
    const button = this.button && isVisible(this.button) ? this.button : null
    const full = this.fullShape()
    this.freezeBody()

    const status = document.createElement('div')
    status.className = 'folio-dialog__status'
    status.dataset.state = state
    status.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${state === 'busy' ? SPINNER : CHECK}</svg><span></span>`
    status.lastElementChild!.textContent = text
    const height = clamp(button?.offsetHeight ?? 0, 44, 58)
    status.style.height = `${height - 2}px`
    this.pinToCorner(status)
    this.status = status
    dialog.append(status)

    const width = status.offsetWidth + 2
    const to = { ...full, width, height, radius: height / 2, corners: full.corners && 'round' }
    const at = button
      ? insetsOf(button.getBoundingClientRect(), this.corner)
      : this.button
        ? insetsOf(motion.rect, this.corner)
        : {
            x: this.home.x + (full.width - width) / 2,
            y: this.home.y + (full.height - height) / 2,
          }
    this.morph(motion, to, this.fit(at, width, height), SHRINK)
    this.hideContent(motion.content)
    this.play(status, [{ opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1 }], {
      duration: 160,
      delay: 50,
      easing: GLIDE,
    })
    if (this.closing && button) folding.set(button, this)
  }

  /**
   * The dialog closes for real at once, so the page takes clicks and keys while the card is still
   * folding back. Until then the card is only a picture above everything, shown as a popover.
   */
  private release() {
    const { dialog } = this
    this.closing = true
    dialog.close()
    const focused = document.activeElement
    dialog.inert = true
    dialog.popover = 'manual'
    dialog.showPopover()
    // Showing a dialog as a popover may move the focus.
    if (focused instanceof HTMLElement && focused !== document.activeElement) {
      focused.focus({ preventScroll: true })
    }
  }

  private focusField() {
    const field = this.dialog.querySelector<HTMLElement>('[data-autofocus]')
    field?.focus({ preventScroll: true })
    if (field instanceof HTMLInputElement) field.select()
  }

  /** The size and the colours of the open card. Only while nothing is animated. */
  private fullShape(): Shape {
    const { dialog } = this
    return {
      ...shapeOf(dialog),
      width: dialog.offsetWidth,
      height: dialog.offsetHeight,
      radius: parseFloat(getComputedStyle(dialog).borderTopLeftRadius),
    }
  }

  /** Gives the card the fill and the border its button has at rest, without the pointer on it. */
  private dress() {
    const { dialog, button } = this
    for (const name of ['--card-bg', '--card-border']) dialog.style.removeProperty(name)
    delete dialog.dataset.tone
    if (!button?.parentElement) return

    // The button itself is hovered right now, and its colours may be swapped.
    const resting = button.cloneNode(true) as HTMLElement
    resting.removeAttribute('id')
    resting.style.cssText += '; position: absolute; visibility: hidden; pointer-events: none'
    button.after(resting)
    const style = getComputedStyle(resting)
    const fill = seenFill(button, style.backgroundColor)
    dialog.style.setProperty('--card-bg', toCss(fill))
    if (hasBorder(style)) {
      dialog.style.setProperty(
        '--card-border',
        `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
      )
    }
    dialog.dataset.tone = toneOf(fill)
    resting.remove()
  }

  /** Picks the corner with room for the card. */
  private chooseCorner(button: HTMLElement) {
    const { dialog } = this
    const rect = button.getBoundingClientRect()
    const screen = viewport()

    const toRight = screen.width - MARGIN - rect.left
    const toLeft = rect.right - MARGIN
    const x = toRight >= dialog.offsetWidth || toRight >= toLeft ? 'left' : 'right'
    // A little narrower is better than leaving the corner.
    const room = Math.max(toRight, toLeft)
    if (room < dialog.offsetWidth) {
      this.cardWidth = `${Math.max(room, MIN_WIDTH)}px`
      dialog.style.width = this.cardWidth
    }

    const toBottom = screen.height - MARGIN - rect.top
    const toTop = rect.bottom - MARGIN
    const y = toBottom >= dialog.offsetHeight || toBottom >= toTop ? 'top' : 'bottom'

    this.corner = { x, y }
  }

  /**
   * With too little room above and below, the page slides under the growing card and takes the
   * button along, so the corners still meet. Returns how far it slides down the page.
   */
  private makeRoom(button: HTMLElement): number {
    // Buttons of another dialog or of the fixed navigation do not move with the page.
    if (button.closest('dialog, nav')) return 0
    const rect = button.getBoundingClientRect()
    const screen = viewport()
    const { offsetHeight } = this.dialog
    const page = document.documentElement
    const missing =
      this.corner.y === 'top'
        ? rect.top + offsetHeight - (screen.height - MARGIN)
        : rect.bottom - offsetHeight - MARGIN
    const wanted = this.corner.y === 'top' ? Math.max(missing, 0) : Math.min(missing, 0)
    const shift = clamp(
      wanted,
      -window.scrollY,
      Math.max(0, page.scrollHeight - screen.height - window.scrollY),
    )
    if (shift !== 0) {
      window.scrollBy({ top: shift, behavior: this.prefersLessMotion() ? 'instant' : 'smooth' })
    }
    return shift
  }

  /** The nearest place where the whole card is on the screen. */
  private fit(
    insets: Insets,
    width = this.dialog.offsetWidth,
    height = this.dialog.offsetHeight,
  ): Insets {
    const screen = viewport()
    return {
      x: clamp(insets.x, MARGIN, Math.max(MARGIN, screen.width - MARGIN - width)),
      y: clamp(insets.y, MARGIN, Math.max(MARGIN, screen.height - MARGIN - height)),
    }
  }

  private place(insets: Insets) {
    const { style } = this.dialog
    this.home = insets
    style.inset = 'auto'
    style[this.corner.x] = `${insets.x}px`
    style[this.corner.y] = `${insets.y}px`
  }

  private morph(from: Motion, to: Shape, end: Insets, pace: typeof OPEN, landing = false) {
    const { dialog, corner } = this
    const { shape, speed } = from
    const start = insetsOf(from.rect, corner)
    const spring = (side: 'width' | 'height'): KeyframeAnimationOptions => {
      const { ms, damping } = pace[side]
      const distance = to[side] - shape[side]
      const own = Math.abs(distance) < 2 ? 0 : (speed[side] * ms) / distance
      return { duration: ms, easing: springEasing(damping, clamp(own, -6, 6)) }
    }
    this.sizing = [
      this.play(
        dialog,
        [
          { width: `${shape.width}px`, [corner.x]: `${start.x}px` },
          { width: `${to.width}px`, [corner.x]: `${end.x}px` },
        ],
        spring('width'),
      ),
      this.play(
        dialog,
        [
          { height: `${shape.height}px`, [corner.y]: `${start.y}px` },
          { height: `${to.height}px`, [corner.y]: `${end.y}px` },
        ],
        spring('height'),
      ),
    ]
    // One shadow in every state: it only fades in on the way out and fades away on landing.
    this.play(
      dialog,
      landing
        ? [{ boxShadow: from.shadow }, { boxShadow: NO_SHADOW }]
        : [{ boxShadow: from.shadow, offset: 0 }],
      { duration: landing ? 130 : 170, easing: landing ? 'ease-in' : 'ease-out' },
    )
    const look = ({ radius, background, border, corners }: Shape): Keyframe => ({
      borderRadius: `${radius}px`,
      backgroundColor: background,
      borderColor: border,
      ...(corners && { cornerShape: corners }),
    })
    this.play(dialog, [look(shape), look(to)], {
      duration: 130,
      easing: 'cubic-bezier(0.3, 0, 0.2, 1)',
    })
  }

  /** The title grows out of the word on the button; the rest follows in a quick cascade. */
  private showContent(from: number, titleAt?: Word | null, word?: Word | null) {
    const { title } = this
    const away = this.corner.y === 'top' ? '-8px' : '8px'
    const hidden = { opacity: from, filter: `blur(${(1 - from) * 8}px)` }
    const shown = { opacity: 1, filter: 'blur(0)' }
    this.parts.forEach((part, i) => {
      if (part === title && titleAt) {
        this.play(part, [hidden, shown], { duration: 140, easing: 'ease-out' })
        this.fly(titleAt, word ?? null, null, 230)
        return
      }
      const start = from === 0 ? { ...hidden, translate: `0 ${away}` } : hidden
      this.play(part, [start, { ...shown, translate: '0' }], {
        duration: 180,
        delay: from === 0 ? i * 12 : 0,
        easing: GLIDE,
      })
    })
  }

  private hideContent(from: number, titleAt?: Word | null, word?: Word | null) {
    for (const part of this.parts) {
      this.play(
        part,
        [
          { opacity: from, filter: `blur(${(1 - from) * 8}px)` },
          { opacity: 0, filter: 'blur(8px)' },
        ],
        { duration: part === this.title ? 110 : 80, easing: 'ease-out' },
      )
    }
    if (titleAt && word) this.fly(titleAt, null, word, 170)
  }

  /** Moves a line of text to or from the place and the size of another one; null is its own. */
  private fly(own: Word, from: Word | null, to: Word | null, duration: number) {
    const { element } = own
    if (getComputedStyle(element).display === 'inline') element.style.display = 'inline-block'
    element.style.transformOrigin = own.origin
    const at = (other: Word | null): Keyframe =>
      other
        ? {
            translate: `${other.x - own.x}px ${other.y - own.y}px`,
            scale: other.size / own.size,
          }
        : { translate: '0 0', scale: 1 }
    this.play(element, [at(from), at(to)], { duration, easing: GLIDE })
  }

  /** `wordOf` measures from the box of the text; the title has to be measured from the card. */
  private fromCorner(word: Word): Word {
    const { corner } = this
    const card = this.dialog.getBoundingClientRect()
    const own = word.element.getBoundingClientRect()
    return {
      ...word,
      x: word.x + own[corner.x] - card[corner.x],
      y: word.y + own[corner.y] - card[corner.y],
    }
  }

  private prefersLessMotion(): boolean {
    return matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  private play(element: HTMLElement, keyframes: Keyframe[], timing: KeyframeAnimationOptions) {
    const animation = element.animate(keyframes, { ...timing, fill: 'both' })
    this.animations.push(animation)
    return animation
  }

  private fadeIn() {
    this.play(this.dialog, [{ opacity: 0 }, { opacity: 1 }], { duration: 130, easing: 'ease-out' })
    this.whenFinished(() => this.settle())
  }

  private fadeLabel([from, to]: [number, number], timing: KeyframeAnimationOptions) {
    if (!this.label) return
    const at = (opacity: number) => ({ opacity, filter: opacity ? 'blur(0)' : 'blur(6px)' })
    this.play(this.label, [at(from), at(to)], timing)
  }

  /** Not called when another opening or closing takes over. */
  private whenFinished(done: () => void) {
    Promise.all(this.animations.map((animation) => animation.finished)).then(done, () => {})
  }

  /** The open card is an ordinary box again, so it can grow with its content. */
  private settle() {
    this.stop()
    this.watchContent()
    window.addEventListener('resize', this.keepOnScreen)
    // A card that scrolls keeps the finger for scrolling.
    const { dialog } = this
    const scrolls = dialog.scrollHeight > dialog.clientHeight + 1
    dialog.style.touchAction = scrolls ? '' : 'pan-x pinch-zoom'
  }

  private watchContent() {
    this.settled = true
    this.bodyHeight = this.body.offsetHeight
    if (this.sizing.length === 0) this.cardHeight = this.dialog.offsetHeight
    this.resizeObserver.observe(this.body)
  }

  /** New content, for example another provider in the AI dialog: the card springs to its size. */
  private readonly followContent = () => {
    const height = this.body.offsetHeight
    if (!this.settled || this.drag?.active || height === this.bodyHeight) return
    const small = Math.abs(height - this.bodyHeight) < SMALL_CHANGE
    this.bodyHeight = height
    if (this.sizing.length === 0 && (small || this.prefersLessMotion())) {
      this.cardHeight = this.dialog.offsetHeight
      this.keepOnScreen()
      return
    }
    const motion = this.capture()
    if (this.sizing.length === 0) {
      // The box has jumped already, but nobody has seen it yet.
      const { rect } = motion
      const jump = rect.height - this.cardHeight
      const top = this.corner.y === 'top' ? rect.top : rect.top + jump
      motion.rect = new DOMRect(rect.left, top, rect.width, this.cardHeight)
      motion.shape.height = this.cardHeight
    }
    this.grow(motion, false)
  }

  private stop() {
    window.clearTimeout(this.timer)
    for (const animation of this.animations) animation.cancel()
    this.animations = []
    this.sizing = []
    this.closing = false
    this.settled = false
    const { dialog, body } = this
    // Without the attribute the popover is gone too.
    dialog.popover = null
    dialog.inert = false
    dialog.classList.remove('is-morphing')
    dialog.style.height = ''
    dialog.style.width = this.cardWidth
    body.style.width = ''
    body.style.inset = ''
    body.style.opacity = ''
    this.drag = null
    this.label?.remove()
    this.label = null
    this.status?.remove()
    this.status = null
    if (this.button && folding.get(this.button) === this) folding.delete(this.button)
    this.resizeObserver.disconnect()
    window.removeEventListener('resize', this.keepOnScreen)
  }

  /** On a touch screen the card can be pushed back into its button. */
  private readonly startDrag = (e: PointerEvent) => {
    const { dialog } = this
    if (e.pointerType !== 'touch' || !e.isPrimary || !this.settled || this.sizing.length) return
    if (!this.button || this.prefersLessMotion() || !dialog.style.touchAction) return
    if (e.target instanceof Element && e.target.closest('textarea, select')) return
    this.drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      width: dialog.offsetWidth,
      height: dialog.offsetHeight,
      lastY: e.clientY,
      lastAt: e.timeStamp,
      speed: 0,
      active: false,
    }
  }

  private readonly moveDrag = (e: PointerEvent) => {
    const { drag, dialog } = this
    if (!drag || drag.id !== e.pointerId) return
    const down = e.clientY - drag.y
    if (!drag.active) {
      if (Math.abs(down) < 8 || Math.abs(down) < Math.abs(e.clientX - drag.x)) return
      drag.active = true
      dialog.setPointerCapture(e.pointerId)
      this.freezeBody()
    }
    const direction = this.corner.y === 'top' ? -1 : 1
    const passed = e.timeStamp - drag.lastAt
    if (passed > 0) drag.speed = ((e.clientY - drag.lastY) * direction) / passed
    drag.lastY = e.clientY
    drag.lastAt = e.timeStamp
    const pushed = this.pushed(e)
    // Pulled the other way it gives a little, like rubber.
    const stretch = pushed < 0 ? 36 * (1 - Math.exp(pushed / 120)) : 0
    const squeeze = Math.max(pushed, 0)
    dialog.style.height = `${Math.max(drag.height - squeeze + stretch, 64)}px`
    dialog.style.width = `${Math.max(drag.width - squeeze * 0.3, 160)}px`
    this.body.style.opacity = String(clamp(1 - squeeze / (drag.height * 0.8), 0.15, 1))
  }

  private readonly endDrag = (e: PointerEvent) => {
    const { drag } = this
    if (!drag || drag.id !== e.pointerId) return
    if (!drag.active) {
      this.drag = null
      return
    }
    const pushed = this.pushed(e)
    const thrown = pushed > 20 && drag.speed > SWIPE_SPEED
    if (e.type === 'pointerup' && (pushed > SWIPE_DISTANCE || thrown)) {
      // The same event as Escape; the owner of the dialog decides.
      this.dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
      // Still open: it has said no, or it only went one step back.
      window.setTimeout(() => {
        if (this.drag === drag && this.dialog.open) this.grow(this.capture(), true)
      })
    } else {
      this.grow(this.capture(), true)
    }
  }

  /** How far the finger has pushed the card towards its button. */
  private pushed(e: PointerEvent): number {
    if (!this.drag) return 0
    return (e.clientY - this.drag.y) * (this.corner.y === 'top' ? -1 : 1)
  }

  private hideButton() {
    if (this.button) hiddenBy.set(this.button, this)
    this.setButtonOpacity('0')
  }

  private showButton() {
    if (this.button && hiddenBy.get(this.button) === this) this.setButtonOpacity('')
  }

  /** At once: buttons fade their own opacity, which would leave a gap when the card lands. */
  private setButtonOpacity(value: string) {
    const { button } = this
    if (!button || button.style.opacity === value) return
    button.style.transition = 'none'
    button.style.opacity = value
    void button.offsetWidth
    button.style.transition = ''
  }

  /** The text keeps its lines, and the shared corner, while the card changes size. */
  private freezeBody() {
    this.body.style.width = `${this.dialog.clientWidth}px`
    this.pinToCorner(this.body)
    this.dialog.classList.add('is-morphing')
    this.dialog.scrollTop = 0
  }

  private pinToCorner(element: HTMLElement, distance = '0') {
    element.style.inset = 'auto'
    element.style[this.corner.x] = distance
    element.style[this.corner.y] = distance
  }

  private attachLabel(button: HTMLElement, shape: Shape) {
    const label = button.cloneNode(true) as HTMLElement
    for (const element of [label, ...label.querySelectorAll('[id]')]) element.removeAttribute('id')
    label.inert = true
    label.setAttribute('aria-hidden', 'true')
    label.classList.add('folio-dialog__label')
    label.style.width = `${shape.width}px`
    label.style.height = `${shape.height}px`
    label.style.color = getComputedStyle(button).color
    label.style.opacity = ''
    // Over the border of the card, exactly where the button is.
    this.pinToCorner(label, `-${getComputedStyle(this.dialog).borderTopWidth}`)
    this.label = label
    this.dialog.append(label)
  }

  private readonly keepOnScreen = () => {
    const next = this.fit(this.home)
    if (next.x !== this.home.x || next.y !== this.home.y) this.place(next)
  }
}

// Dialogs on the page keep the old class after an edit, so development needs a full reload.
import.meta.hot?.accept(() => window.location.reload())
