import { Clock, ease, ignore, lerp, smooth, Spring, type Pace } from './inkMotion'

/** Quick, as people come here to find something. The bar swells a little past its size and settles; it folds back without a bounce. */
const SWELL = { across: { ms: 210, damping: 0.78 }, down: { ms: 250, damping: 0.82 } }
const FOLD: Pace = { ms: 220, damping: 0.95 }
const FIELD_WIDTH = 640
const EDGE = 16

/** The navigation of the open page; there is none on a phone. */
export function findNav(): HTMLElement | null {
  const navs = document.querySelectorAll<HTMLElement>('.ws-top-nav-wrap > .ws-top-nav')
  return [...navs].find((nav) => nav.offsetWidth > 0) ?? null
}

/**
 * The navigation bar that itself becomes the quick search. The dialog stands exactly where the bar is
 * and shows a picture of it, so on the way there is only one shape: it grows, the links give way to
 * the field, and the magnifier goes from its button to the beginning of the field.
 */
export class NavIsland {
  private readonly dialog: HTMLDialogElement
  private readonly body: HTMLElement
  private clock: Clock | null = null
  private width!: Spring
  private height!: Spring
  /** 0 is the navigation, 100 the search. */
  private open_!: Spring
  private nav: HTMLElement | null = null
  private picture: HTMLElement | null = null
  private folding = false
  /** From the magnifier of the field to that of the navigation. */
  private iconWay = { x: 0, y: 0 }

  constructor(dialog: HTMLDialogElement, body: HTMLElement) {
    this.dialog = dialog
    this.body = body
  }

  open() {
    const nav = findNav()
    const { dialog, body } = this
    const wasFolding = this.folding
    this.folding = false
    dialog.popover = null
    dialog.inert = false
    dialog.showModal()
    if (nav) this.takePlaceOf(nav)
    const bar = this.nav!
    const width = Math.min(Math.max(FIELD_WIDTH, bar.offsetWidth + 48), window.innerWidth - EDGE * 2)
    body.style.width = `${width - 2}px`
    const height = body.offsetHeight + 2
    if (!wasFolding || !this.clock) this.start(bar.offsetWidth, bar.offsetHeight, 0)
    this.measureIcon()
    dialog.classList.add('is-open', 'is-opening')
    this.width.to(width, SWELL.across)
    this.height.to(height, SWELL.down)
    this.open_.to(100, { ms: 200, damping: 1 })
    this.play()
    body.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
  }

  /** The page takes clicks and keys at once; what still folds is only a picture above it. */
  close() {
    const { dialog } = this
    if (!dialog.open || this.folding) return
    this.folding = true
    if (!this.clock) this.start(dialog.offsetWidth, dialog.offsetHeight, 100)
    dialog.close()
    const focused = document.activeElement
    dialog.inert = true
    dialog.popover = 'manual'
    dialog.showPopover()
    if (focused instanceof HTMLElement && focused !== document.activeElement) focused.focus({ preventScroll: true })
    dialog.classList.remove('is-open', 'is-opening')
    this.open_.to(0, { ms: 180, damping: 1 })
    this.foldInto()
    this.play()
  }

  dispose() {
    this.clock?.stop()
    this.clock = null
    this.letGo()
  }

  private start(width: number, height: number, open: number) {
    this.clock?.stop()
    const clock = new Clock()
    this.clock = clock
    this.width = new Spring(clock, width)
    this.height = new Spring(clock, height)
    this.open_ = new Spring(clock, open)
    clock.draw = () => this.draw()
  }

  private play() {
    const clock = this.clock!
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const spring of clock.springs) {
        spring.x = spring.goal
        spring.v = 0
      }
    }
    this.draw()
    clock.start()
    const { folding } = this
    clock
      .until(() => [this.width, this.height, this.open_].every((spring) => spring.resting), 1500)
      .then(() => {
        // It may have been turned around on the way.
        if (folding !== this.folding || clock !== this.clock) return
        if (folding) return this.finish()
        clock.stop()
        this.clock = null
        this.dialog.classList.remove('is-opening')
      }, ignore)
  }

  private finish() {
    this.dispose()
    this.folding = false
    this.dialog.popover = null
    this.dialog.inert = false
  }

  /** The bar of the page is hidden, but it keeps its place and the focus can come back to it. */
  private takePlaceOf(nav: HTMLElement) {
    if (nav === this.nav) return
    this.letGo()
    this.nav = nav
    const picture = nav.cloneNode(true) as HTMLElement
    picture.classList.add('nav-island__picture')
    picture.inert = true
    picture.setAttribute('aria-hidden', 'true')
    this.picture = picture
    this.dialog.append(picture)
    this.dialog.style.top = `${nav.getBoundingClientRect().top}px`
    nav.style.opacity = '0'
  }

  private letGo() {
    this.picture?.remove()
    if (this.nav) this.nav.style.opacity = ''
    this.picture = this.nav = null
  }

  private foldInto() {
    this.width.to(this.nav!.offsetWidth || this.width.goal, FOLD)
    this.height.to(this.nav!.offsetHeight || this.height.goal, FOLD)
  }

  /** Both places as they are at the end of the way, whatever the shape is now. */
  private measureIcon() {
    const from = this.nav?.querySelector('.ws-top-nav__jump svg')?.getBoundingClientRect()
    const icon = this.body.querySelector<HTMLElement>('.jump-field img')
    if (!from || !icon) return
    icon.style.translate = ''
    const to = icon.getBoundingClientRect()
    this.iconWay = {
      x: from.left + from.width / 2 - to.left - to.width / 2,
      y: from.top + from.height / 2 - to.top - to.height / 2,
    }
  }

  private draw() {
    if (this.folding) {
      // A row was chosen: the next page has brought a navigation of its own.
      const nav = findNav()
      if (nav && nav !== this.nav) {
        this.takePlaceOf(nav)
        this.foldInto()
      }
    }
    const { dialog, body } = this
    const p = Math.min(1, Math.max(0, this.open_.x / 100))
    dialog.style.width = `${this.width.x}px`
    dialog.style.height = `${this.height.x}px`
    // Without a navigation to go back to, it fades away.
    dialog.style.opacity = this.folding && !this.nav?.isConnected ? `${p}` : ''
    if (this.picture) {
      const gone = Math.min(1, p / 0.28)
      this.picture.style.opacity = `${1 - ease.sine(gone)}`
      this.picture.style.scale = `${lerp(1, 0.96, gone)}`
    }
    const shown = ease.sine(Math.max(0, (p - 0.3) / 0.7))
    body.style.setProperty('--shown', `${shown}`)
    const icon = body.querySelector<HTMLElement>('.jump-field img')
    if (!icon) return
    // It waits until the links are gone, so that it does not run over them, and takes the text along.
    const left = 1 - smooth(p, 0.16, 1)
    icon.style.translate = `${this.iconWay.x * left}px ${this.iconWay.y * left}px`
    body.style.setProperty('--field-shift', `${this.iconWay.x * left}px`)
  }
}
