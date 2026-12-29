import { useEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'

import { scrollerOf, sightOf } from './scroller'

/** A press becomes a drag after this many pixels of the mouse. */
const START = 6
/** A finger that moves scrolls the page, so it has to rest on the item first. */
const HOLD_MS = 320
/** Near the edge of the window (or of a list in a row) the content scrolls along. */
const EDGE = 70
const SCROLL_SPEED = 14
const SETTLE = '220ms cubic-bezier(0.2, 0.8, 0.2, 1)'

interface Slot {
  element: HTMLElement
  id: number
  start: number
  size: number
}

/**
 * The place among `slots` that the item from place `from` takes when it is moved by `by`. It passes
 * another one when its front edge is past the middle of that one, so a wide item need not go far.
 */
function placeAt(slots: Slot[], from: number, by: number): number {
  const own = slots[from]
  return slots.filter((slot, index) => {
    const front = index > from ? own.start + own.size : own.start
    return index !== from && front + by > slot.start + slot.size / 2
  }).length
}

/**
 * Items of a list are dragged into another order. An item is an element with `data-sort-id` inside
 * the list; what has `data-no-drag` stays a button of its own. The list may stand in a column or in a row.
 * Only inline styles are set while it moves, and all are given back before `onSort` renders the new order.
 */
export function useDragSort(listRef: RefObject<HTMLElement | null>, ready: boolean, onSort: (ids: number[]) => void) {
  const report = useRef(onSort)
  useEffect(() => {
    report.current = onSort
  })

  useEffect(() => {
    const list = listRef.current
    if (!list || !ready) return

    /** Ends whatever is going on at once, without a new order. */
    let stop = () => {}
    let dragging = false

    const press = (down: PointerEvent) => {
      const item = (down.target as Element).closest<HTMLElement>('[data-sort-id]')
      if (down.button !== 0 || !down.isPrimary || !item || (down.target as Element).closest('[data-no-drag]')) return
      stop()

      const inRow = getComputedStyle(list).flexDirection === 'row'
      const scroller = list.scrollHeight > list.clientHeight ? list : scrollerOf(list)
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const at = (e: PointerEvent) => (inRow ? e.clientX : e.clientY)
      const scrolled = () => (inRow ? list.scrollLeft : scroller.scrollTop)
      const shift = (element: HTMLElement, by: number) => {
        element.style.translate = by ? (inRow ? `${by}px 0` : `0 ${by}px`) : ''
      }

      const pressed = at(down)
      let pointer = pressed
      let slots: Slot[] = []
      let from = 0
      let to = 0
      let scrollAtStart = 0
      let frame = 0
      let settling = 0
      const isTouch = down.pointerType !== 'mouse'
      const hold = isTouch ? window.setTimeout(() => begin(), HOLD_MS) : 0

      const begin = () => {
        slots = [...list.querySelectorAll<HTMLElement>('[data-sort-id]')].map((element) => {
          const rect = element.getBoundingClientRect()
          return {
            element,
            id: Number(element.dataset.sortId),
            start: inRow ? rect.left : rect.top,
            size: inRow ? rect.width : rect.height,
          }
        })
        if (slots.length < 2) return stop()
        dragging = true
        from = to = slots.findIndex((slot) => slot.element === item)
        scrollAtStart = scrolled()
        list.dataset.sorting = ''
        item.dataset.dragged = ''
        for (const { element } of slots) {
          if (element !== item && !calm) element.style.transition = `translate ${SETTLE}`
        }
        frame = requestAnimationFrame(scrollAlong)
        move()
      }

      const move = () => {
        const by = pointer - pressed + scrolled() - scrollAtStart
        const own = slots[from]
        shift(item, by)
        to = placeAt(slots, from, by)
        const gap = Math.abs(slots[1].start - slots[0].start - slots[0].size)
        slots.forEach(({ element }, index) => {
          if (index === from) return
          const makesRoom = index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0
          shift(element, makesRoom * (own.size + gap))
        })
      }

      const scrollAlong = () => {
        const box = list.getBoundingClientRect()
        const sight = scroller === list ? box : sightOf(scroller)
        const [start, end] = inRow ? [box.left, box.right] : [sight.top, sight.bottom]
        const speed =
          pointer < start + EDGE ? (pointer - start - EDGE) / EDGE : pointer > end - EDGE ? (pointer - end + EDGE) / EDGE : 0
        if (speed) {
          const by = Math.max(-1, Math.min(1, speed)) * SCROLL_SPEED
          // Not past the list itself, or the page would run on under the item.
          if (inRow) list.scrollBy({ left: by, behavior: 'instant' })
          else if (scroller === list || (by < 0 ? box.top < EDGE : box.bottom > window.innerHeight - EDGE)) {
            scroller.scrollBy({ top: by, behavior: 'instant' })
          }
          move()
        }
        frame = requestAnimationFrame(scrollAlong)
      }

      const onMove = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return
        pointer = at(e)
        if (dragging) move()
        else if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > START) {
          if (isTouch) stop()
          else begin()
        }
      }

      const release = () => {
        window.clearTimeout(hold)
        cancelAnimationFrame(frame)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onCancel)
        window.removeEventListener('keydown', onKey, true)
        dragging = false
      }

      const clear = () => {
        window.clearTimeout(settling)
        for (const { element } of slots) {
          element.style.transition = ''
          element.style.translate = ''
        }
        delete list.dataset.sorting
        delete item.dataset.dragged
        stop = () => {}
      }

      /** The item glides into its place, and only then the list really changes. */
      const drop = () => {
        release()
        const own = slots[from]
        const target = slots[to]
        const by = to > from ? target.start + target.size - own.start - own.size : target.start - own.start
        if (!calm) item.style.transition = `translate ${SETTLE}`
        shift(item, by)
        const finish = () => {
          clear()
          if (to === from) return
          const ids = slots.map((slot) => slot.id)
          ids.splice(to, 0, ...ids.splice(from, 1))
          flushSync(() => report.current(ids))
        }
        // Pressing again before it has settled must not lose the new order.
        stop = finish
        settling = window.setTimeout(finish, calm ? 0 : 220)
      }

      const onUp = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return
        if (!dragging) return stop()
        // The browser still sends a click to what the pointer was pressed on.
        const swallow = (click: MouseEvent) => {
          click.preventDefault()
          click.stopPropagation()
        }
        window.addEventListener('click', swallow, { capture: true, once: true })
        window.setTimeout(() => window.removeEventListener('click', swallow, true))
        drop()
      }

      const goBack = () => {
        to = from
        for (const { element } of slots) if (element !== item) shift(element, 0)
        drop()
      }

      const onCancel = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return
        if (dragging) goBack()
        else stop()
      }

      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || !dragging) return
        e.preventDefault()
        e.stopPropagation()
        goBack()
      }

      stop = () => {
        release()
        clear()
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
      window.addEventListener('keydown', onKey, true)
    }

    // A finger that holds an item must neither scroll the page nor open the menu of the browser.
    const keepStill = (e: Event) => {
      if (dragging && e.cancelable) e.preventDefault()
    }

    list.addEventListener('pointerdown', press)
    list.addEventListener('touchmove', keepStill, { passive: false })
    list.addEventListener('contextmenu', keepStill)
    return () => {
      list.removeEventListener('pointerdown', press)
      list.removeEventListener('touchmove', keepStill)
      list.removeEventListener('contextmenu', keepStill)
      // Leaving the page: nothing is left to render the new order.
      report.current = () => {}
      stop()
    }
  }, [listRef, ready])
}
