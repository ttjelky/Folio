/**
 * A small card that is not a dialog (a menu, the pillars of the prompt bar) and grows out of its
 * button like lib/island.ts: one corner stays on the corner of the button, lib/jelly.ts draws the
 * soft skin. The page stays alive all the time. A dialog opened from it grows on from its shape.
 */
import { clamp } from './inkMotion'
import { menus, shapeOf, type Motion } from './island'
import { Jelly, stateOf, type Corner, type JellyPace, type Shape } from './jelly'

const EDGE = 8
const LOWEST = 160
const OPEN: JellyPace = { near: 200, far: 310, damping: 0.72, drop: 0.7 }
const CLOSE: JellyPace = { near: 160, far: 250, damping: 0.88, drop: 0.7 }
const REST_LIMIT_MS = 800
/** The button has to be back soon; the last tremble under it cannot be seen. */
const FOLD_LIMIT_MS = 340
const GLIDE = 'cubic-bezier(0.22, 1, 0.36, 1)'

const isCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export class MenuIsland {
  private readonly card: HTMLElement
  private readonly body: HTMLElement
  private readonly button: HTMLElement
  private readonly side: Corner['x']
  private readonly onGone: () => void
  private corner: Corner = { x: 'left', y: 'top' }
  private jelly: Jelly | null = null
  private label: HTMLElement | null = null
  private animations: Animation[] = []
  private state: 'gone' | 'open' | 'folding' = 'gone'
  /** Where the button was when the card began to fold. */
  private from = { x: 0, y: 0 }

  /** `side` is the corner it prefers. */
  constructor(card: HTMLElement, body: HTMLElement, button: HTMLElement, side: Corner['x'], onGone: () => void) {
    this.card = card
    this.body = body
    this.button = button
    this.side = side
    this.onGone = onGone
  }

  open() {
    const { card, button } = this
    const caught = this.state === 'folding' ? this.capture() : null
    this.clear()
    const from = shapeOf(button)
    this.state = 'open'
    menus.set(button, this)
    if (!card.matches(':popover-open')) card.showPopover()
    this.place()
    if (isCalm()) return
    const to = this.fullShape()
    if (!caught) this.attachLabel()
    this.hideButton()
    this.morph(caught ?? stateOf(from, 0), to, OPEN, 1)
    this.showContent(caught?.content ?? 0)
    this.whenFinished(() => this.settle())
  }

  /** What still folds is only a picture: the page takes clicks and keys at once. */
  close() {
    if (this.state !== 'open') {
      if (this.state === 'gone') this.onGone()
      return
    }
    const { button } = this
    const box = button.getBoundingClientRect()
    if (isCalm() || box.width === 0) {
      this.dispose()
      this.onGone()
      return
    }
    const motion = this.capture()
    this.settle()
    this.state = 'folding'
    this.card.inert = true
    this.attachLabel()
    this.morph(motion, shapeOf(button), CLOSE, 0)
    this.hideContent(motion.content)
    this.from = { x: box.left, y: box.top }
    window.addEventListener('scroll', this.follow, true)
    this.whenFinished(() => {
      this.dispose()
      this.onGone()
    }, FOLD_LIMIT_MS)
  }

  /** A dialog grows on from what the card looks like now, and the card is gone. */
  handOver(): Motion {
    const motion = { ...this.capture(), content: 0 }
    this.dispose()
    this.onGone()
    return motion
  }

  private capture(): Motion {
    const first = this.body.firstElementChild
    const content = first ? Number(getComputedStyle(first).opacity) : 1
    return { ...(this.jelly?.state ?? stateOf(this.fullShape(), 1)), content }
  }

  /** Gone at once, and the button is back. */
  dispose() {
    this.clear()
    if (menus.get(this.button) === this) menus.delete(this.button)
    this.state = 'gone'
    if (this.card.matches(':popover-open')) this.card.hidePopover()
  }

  private clear() {
    this.settle()
    window.removeEventListener('scroll', this.follow, true)
    this.card.inert = false
    this.card.style.translate = ''
    this.setOpacity('')
  }

  /** An ordinary box again. */
  private settle() {
    for (const animation of this.animations) animation.cancel()
    this.animations = []
    this.jelly?.remove()
    this.jelly = null
    this.label?.remove()
    this.label = null
    this.card.classList.remove('is-morphing')
  }

  private fullShape(): Shape {
    return { ...shapeOf(this.card), radius: parseFloat(getComputedStyle(this.card).borderTopLeftRadius) }
  }

  /** The corner of the card lies on the corner of the button, as long as the screen has room for it. */
  private place() {
    const { card, body, button, side } = this
    const at = button.getBoundingClientRect()
    const width = document.documentElement.clientWidth
    const height = window.innerHeight
    body.style.maxHeight = ''
    const w = card.offsetWidth
    const toRight = width - EDGE - at.left
    const toLeft = at.right - EDGE
    const other = side === 'left' ? 'right' : 'left'
    const x = (side === 'left' ? toRight : toLeft) >= w || (side === 'left' ? toRight >= toLeft : toLeft >= toRight) ? side : other
    const below = height - EDGE - at.top
    const above = at.bottom - EDGE
    const y = below >= card.offsetHeight || below >= above ? 'top' : 'bottom'
    this.corner = { x, y }
    card.dataset.side = y === 'top' ? 'below' : 'above'
    body.style.maxHeight = `${Math.max(y === 'top' ? below : above, LOWEST) - 2}px`
    const h = card.offsetHeight
    const left = clamp(x === 'left' ? at.left : at.right - w, EDGE, Math.max(EDGE, width - EDGE - w))
    const top = clamp(y === 'top' ? at.top : at.bottom - h, EDGE, Math.max(EDGE, height - EDGE - h))
    card.style.left = `${left}px`
    card.style.top = `${top}px`
  }

  private morph(from: ReturnType<typeof stateOf>, to: Shape, pace: JellyPace, shade: number) {
    const { card, body } = this
    card.classList.add('is-morphing')
    this.jelly = new Jelly(card, body, from, this.corner).aim(to, pace, shade)
  }

  private get parts() {
    return [...this.body.children].filter((part) => part instanceof HTMLElement)
  }

  private showContent(from: number) {
    const way = this.corner.y === 'top' ? -6 : 6
    const { parts } = this
    parts.forEach((part, i) => {
      const order = this.corner.y === 'top' ? i : parts.length - 1 - i
      this.play(
        part,
        [
          { opacity: from, filter: `blur(${(1 - from) * 6}px)`, translate: `0 ${way * (1 - from)}px` },
          { opacity: 1, filter: 'blur(0)', translate: '0 0' },
        ],
        { duration: 170, delay: from > 0 ? 0 : 20 + Math.min(order, 8) * 14, easing: GLIDE },
      )
    })
    if (this.label) {
      this.play(this.label, [{ opacity: 1, filter: 'blur(0)' }, { opacity: 0, filter: 'blur(5px)' }], { duration: 90 })
    }
  }

  private hideContent(from: number) {
    for (const part of this.parts) {
      this.play(part, [{ opacity: from, filter: 'blur(0)' }, { opacity: 0, filter: 'blur(6px)' }], { duration: 80 })
    }
    if (this.label) {
      this.play(this.label, [{ opacity: 0, filter: 'blur(5px)' }, { opacity: 1, filter: 'blur(0)' }], {
        duration: 110,
        delay: 60,
      })
    }
  }

  private play(element: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) {
    this.animations.push(element.animate(frames, { easing: 'ease-out', ...timing, fill: 'both' }))
  }

  private whenFinished(done: () => void, limit = REST_LIMIT_MS) {
    const moves: Array<Promise<unknown>> = this.animations.map((animation) => animation.finished)
    if (this.jelly) moves.push(this.jelly.rest(limit))
    Promise.all(moves).then(done, () => {})
  }

  /** The button goes with the page while the card folds into it. */
  private readonly follow = () => {
    const at = this.button.getBoundingClientRect()
    this.card.style.translate = `${at.left - this.from.x}px ${at.top - this.from.y}px`
  }

  private hideButton() {
    this.setOpacity('0')
  }

  /** At once, without the button's own fade. */
  private setOpacity(value: string) {
    const { button } = this
    if (button.style.opacity === value) return
    button.style.transition = 'none'
    button.style.opacity = value
    void button.offsetWidth
    button.style.transition = ''
  }

  /** A picture of the button: it melts into the card and comes back out of it. */
  private attachLabel() {
    const { button, card } = this
    const at = button.getBoundingClientRect()
    const own = card.getBoundingClientRect()
    const label = button.cloneNode(true) as HTMLElement
    label.removeAttribute('id')
    label.removeAttribute('aria-haspopup')
    label.inert = true
    label.setAttribute('aria-hidden', 'true')
    label.classList.add('folio-dialog__label')
    label.style.cssText =
      `left: ${at.left - own.left - card.clientLeft}px; top: ${at.top - own.top - card.clientTop}px;` +
      `width: ${at.width}px; height: ${at.height}px; color: ${getComputedStyle(button).color}`
    card.append(label)
    this.label = label
  }
}
