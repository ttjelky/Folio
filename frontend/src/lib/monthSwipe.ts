import { useEffect, useEffectEvent, type RefObject } from 'react'

/** A finger has to go this far, or this fast, to turn the month. */
const FAR = 64
const FAST = 0.45

/**
 * Turns the month with a finger: the weeks go along with it, and on release they give way to the next
 * month or come back. `box` holds the weeks as its only child; up and down it scrolls as before.
 * `shown` changes when the other month is loaded, or could not be: the weeks are back in their place then.
 */
export function useMonthSwipe(
  box: RefObject<HTMLElement | null>,
  { shown, onTurn }: { shown: unknown; onTurn: (step: 1 | -1) => void },
) {
  const turn = useEffectEvent(onTurn)

  useEffect(() => {
    const area = box.current
    const weeks = area?.firstElementChild as HTMLElement | null
    if (!area || !weeks) return
    let held: { id: number; x: number; y: number; at: number; dx: number; caught: boolean } | null = null
    let given: Animation | undefined
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !e.isPrimary || given) return void (held = null)
      held = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, dx: 0, caught: false }
    }
    const move = (e: PointerEvent) => {
      if (held?.id !== e.pointerId) return
      held.dx = e.clientX - held.x
      if (!held.caught) {
        if (Math.abs(held.dx) < 10 || Math.abs(held.dx) < Math.abs(e.clientY - held.y) * 1.3) return
        held.caught = true
        // The day under the finger is not pressed then.
        area.setPointerCapture(e.pointerId)
      }
      if (calm) return
      weeks.style.translate = `${held.dx * 0.8}px 0`
      weeks.style.opacity = `${1 - Math.min(0.5, Math.abs(held.dx) / 500)}`
    }
    const end = (e: PointerEvent) => {
      const { dx, caught, at } = held?.id === e.pointerId ? held : { dx: 0, caught: false, at: 0 }
      held = null
      if (!caught) return
      const from = { translate: weeks.style.translate || '0px 0', opacity: weeks.style.opacity || '1' }
      weeks.style.translate = weeks.style.opacity = ''
      const speed = Math.abs(dx) / Math.max(1, e.timeStamp - at)
      const turns = e.type === 'pointerup' && (Math.abs(dx) > FAR || (speed > FAST && Math.abs(dx) > 24))
      if (turns) {
        if (!calm) {
          // Stays there until the other month is loaded.
          given = weeks.animate([from, { translate: `${Math.sign(dx) * 140}px 0`, opacity: '0.12' }], {
            duration: 180,
            easing: 'ease-out',
            fill: 'forwards',
          })
        }
        turn(dx < 0 ? 1 : -1)
      } else if (!calm) weeks.animate([from, { translate: '0px 0', opacity: '1' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
    }

    const events = { pointerdown: down, pointermove: move, pointerup: end, pointercancel: end }
    for (const [name, listen] of Object.entries(events)) area.addEventListener(name, listen as EventListener)
    return () => {
      given?.cancel()
      weeks.style.translate = weeks.style.opacity = ''
      for (const [name, listen] of Object.entries(events)) area.removeEventListener(name, listen as EventListener)
    }
  }, [box, shown])
}
