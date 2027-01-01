import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react'

import { clamp } from './inkMotion'

type Step = 1 | -1

/** A finger has to go this far, or this fast, to turn the month. */
const FAR = 64
const FAST = 0.45

/** Short: months are often turned several at a time. */
const OUT_MS = 140
const IN_MS = 250
/** The days come one after another, as a wave from the side the month comes from. */
const WAVE = { column: 7, row: 4 }
const GLIDE = 'cubic-bezier(0.22, 1, 0.36, 1)'
/** Goes a little too far and comes back. */
const SPRING = 'linear(0, 0.13 8%, 0.43 18%, 0.74 28%, 0.94 38%, 1.03 48%, 1.045 56%, 1.03 66%, 1.008 80%, 1)'

const isCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Every week and what stands in it, from the first day to the average. */
const rowsOf = (weeks: HTMLElement) =>
  [...weeks.children].map((week) => [...(week.querySelector('.cal-mobile-days-row') ?? week).children])

/**
 * Months out of focus: the open one drifts away and melts into a blur, and the next one gathers out
 * of it, day by day. `area` holds the weeks as its only child; the month that leaves is put back in
 * it for a moment, marked `data-leaving`. Only the two months are blurred, never single days.
 */
class MonthGlide {
  private readonly area: HTMLElement
  private weeks: HTMLElement | null
  private leaving: HTMLElement | null = null
  private animations: Animation[] = []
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
    return this.area.querySelector<HTMLElement>(':scope > :not([data-leaving])')
  }

  /** React has put another month in the place of the last one. */
  arrive(step: Step) {
    const next = this.current
    const last = this.weeks
    if (next === last) {
      // It could not be loaded: the month comes back.
      if (this.waits) this.release(false)
      return
    }
    this.weeks = next
    this.waits = false
    this.leaving?.remove()
    if (!next || !last || isCalm() || this.area.offsetWidth === 0) return this.clear()
    this.leave(last, step)
    this.gather(next, step)
  }

  /** The month follows the finger and goes out of focus with it. */
  hold(dx: number) {
    const weeks = this.current
    if (!weeks || isCalm()) return
    const far = clamp(Math.abs(dx) / this.area.offsetWidth, 0, 1)
    weeks.style.translate = `${dx * 0.55}px 0`
    weeks.style.filter = `blur(${far * 14}px)`
    weeks.style.opacity = `${1 - far * 0.7}`
  }

  release(turns: boolean) {
    const weeks = this.current
    this.waits = turns
    // A month that is turned waits as it is until the other one is here.
    if (!weeks || turns) return
    const { translate, filter, opacity } = getComputedStyle(weeks)
    weeks.style.cssText = ''
    this.play(weeks, [{ translate, filter, opacity }, { translate: '0 0', filter: 'blur(0)', opacity: 1 }], {
      duration: 260,
      easing: GLIDE,
    })
  }

  clear() {
    for (const animation of this.animations) animation.cancel()
    this.animations = []
    this.leaving?.remove()
    this.leaving = null
    this.waits = false
    const { current } = this
    if (current) current.style.cssText = ''
  }

  private leave(weeks: HTMLElement, step: Step) {
    weeks.setAttribute('data-leaving', '')
    weeks.setAttribute('aria-hidden', 'true')
    weeks.inert = true
    weeks.style.setProperty('--weeks', `${weeks.children.length}`)
    this.area.append(weeks)
    this.leaving = weeks
    // From where the finger, or the month before it, has left it.
    const { translate, filter, opacity } = getComputedStyle(weeks)
    for (const animation of this.animations) animation.cancel()
    this.animations = []
    const at = translate === 'none' ? 0 : parseFloat(translate)
    this.play(
      weeks,
      [
        { translate, filter: filter === 'none' ? 'blur(0)' : filter, opacity, scale: 1 },
        { translate: `${at - step * 44}px 0`, filter: 'blur(18px)', opacity: 0, scale: 0.97 },
      ],
      { duration: OUT_MS, easing: 'ease-out' },
    ).finished.then(
      () => {
        weeks.remove()
        if (this.leaving === weeks) this.leaving = null
      },
      () => {},
    )
  }

  private gather(weeks: HTMLElement, step: Step) {
    this.play(weeks, [{ filter: 'blur(16px)', opacity: 0 }, { filter: 'blur(0)', opacity: 1 }], {
      duration: IN_MS * 0.8,
      easing: GLIDE,
    })
    rowsOf(weeks).forEach((days, row) =>
      days.forEach((day, i) => {
        const column = step > 0 ? i : days.length - 1 - i
        this.play(day, [{ translate: `${step * (26 + column * 5)}px 0`, scale: 0.9 }, { translate: '0 0', scale: 1 }], {
          duration: IN_MS,
          delay: column * WAVE.column + row * WAVE.row,
          easing: SPRING,
        })
      }),
    )
  }

  private play(element: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) {
    const animation = element.animate(frames, { ...timing, fill: 'backwards' })
    this.animations.push(animation)
    return animation
  }
}

/**
 * Changes the months of one calendar. `shown` changes when another month is there, `ready` says that
 * the calendar is on the page. With `onTurn` a finger turns the months too; up and down it scrolls.
 */
export function useMonthGlide(
  areaRef: RefObject<HTMLElement | null>,
  { shown, ready, step, onTurn }: { shown: unknown; ready: boolean; step: Step; onTurn?: (step: Step) => void },
) {
  const glide = useRef<MonthGlide | null>(null)
  const turn = useEffectEvent((to: Step) => onTurn?.(to))
  const hasFinger = Boolean(onTurn)

  useLayoutEffect(() => {
    const area = areaRef.current
    if (!area) {
      glide.current = null
      return
    }
    if (!glide.current) glide.current = new MonthGlide(area)
    else glide.current.arrive(step)
  }, [areaRef, shown, ready, step])

  useEffect(() => {
    const area = areaRef.current
    if (!area || !hasFinger) return
    let held: { id: number; x: number; y: number; at: number; dx: number; caught: boolean } | null = null

    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !e.isPrimary || glide.current?.isWaiting) return void (held = null)
      held = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, dx: 0, caught: false }
    }
    const move = (e: PointerEvent) => {
      if (held?.id !== e.pointerId) return
      held.dx = e.clientX - held.x
      if (!held.caught) {
        if (Math.abs(held.dx) < 10 || Math.abs(held.dx) < Math.abs(e.clientY - held.y) * 1.3) return
        held.caught = true
        glide.current?.clear()
        // The day under the finger is not pressed then.
        area.setPointerCapture(e.pointerId)
      }
      glide.current?.hold(held.dx)
    }
    const end = (e: PointerEvent) => {
      const { dx, caught, at } = held?.id === e.pointerId ? held : { dx: 0, caught: false, at: 0 }
      held = null
      if (!caught) return
      const speed = Math.abs(dx) / Math.max(1, e.timeStamp - at)
      const turns = e.type === 'pointerup' && (Math.abs(dx) > FAR || (speed > FAST && Math.abs(dx) > 24))
      glide.current?.release(turns)
      if (turns) turn(dx < 0 ? 1 : -1)
    }

    const events = { pointerdown: down, pointermove: move, pointerup: end, pointercancel: end }
    for (const [name, listen] of Object.entries(events)) area.addEventListener(name, listen as EventListener)
    return () => {
      for (const [name, listen] of Object.entries(events)) area.removeEventListener(name, listen as EventListener)
    }
  }, [areaRef, ready, hasFinger])
}
