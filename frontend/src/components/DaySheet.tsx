import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type ReactNode,
} from 'react'

import { t } from '../lib/i18n'

/** Closed leaves the whole screen to the calendar, full gives it to the article. */
export type SheetSnap = 'closed' | 'half' | 'full'

interface DaySheetProps {
  snap: SheetSnap
  onSnap: (snap: SheetSnap) => void
  /** How much of the sheet shows when it is half open, in px. */
  peek: number
  onPeek: (px: number) => void
  label: string
  /** Changes with the day, so the next one starts from its top. */
  contentKey: string
  head: ReactNode
  children: ReactNode
}

const HALF_SCREEN = 0.54
/** A finger that moves less than this is a tap. */
const TAP_PX = 6
/** px per ms: faster than this is a flick, and its direction decides. */
const FLICK = 0.45

interface Drag {
  pointerId: number
  startY: number
  startOffset: number
  lastY: number
  lastTime: number
  speed: number
  moving: boolean
}

/**
 * The day on a phone: a sheet over the calendar that is dragged by its top strip
 * (and, half open, by any part of it). CSS places the three stops; a drag only
 * overrides the position while the finger is down.
 */
export function DaySheet({
  snap,
  onSnap,
  peek,
  onPeek,
  label,
  contentKey,
  head,
  children,
}: DaySheetProps) {
  const sheetRef = useRef<HTMLElement | null>(null)
  const headRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const draggedRef = useRef(false)

  const measure = useCallback(() => {
    const sheet = sheetRef.current
    if (!sheet || !headRef.current || !contentRef.current || !bodyRef.current) return
    if (sheet.offsetHeight === 0) return
    const bodyStyle = getComputedStyle(bodyRef.current)
    const needed =
      headRef.current.offsetHeight +
      contentRef.current.offsetHeight +
      parseFloat(bodyStyle.paddingTop) +
      parseFloat(bodyStyle.paddingBottom)
    onPeek(Math.round(Math.min(needed, sheet.offsetHeight * HALF_SCREEN)))
  }, [onPeek])

  useLayoutEffect(() => {
    measure()
    const observer = new ResizeObserver(measure)
    if (sheetRef.current) observer.observe(sheetRef.current)
    if (contentRef.current) observer.observe(contentRef.current)
    return () => observer.disconnect()
  }, [measure, contentKey])

  // Only the full sheet scrolls, so a smaller one always shows its beginning.
  useEffect(() => {
    if (snap !== 'full') bodyRef.current?.scrollTo({ top: 0 })
  }, [snap, contentKey])

  useEffect(() => {
    if (snap === 'closed') return
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onSnap('closed')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [snap, onSnap])

  const handlePointerDown = (e: PointerEvent<HTMLElement>) => {
    draggedRef.current = false
    if (dragRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    // An open article scrolls under the finger; there only the strip moves the sheet.
    if (snap === 'full' && !headRef.current?.contains(e.target as Node)) return
    const height = sheetRef.current?.offsetHeight ?? 0
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startOffset: snap === 'full' ? 0 : height - peek,
      lastY: e.clientY,
      lastTime: e.timeStamp,
      speed: 0,
      moving: false,
    }
  }

  const handlePointerMove = (e: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    const sheet = sheetRef.current
    if (!drag || !sheet || e.pointerId !== drag.pointerId) return
    if (!drag.moving) {
      if (Math.abs(e.clientY - drag.startY) < TAP_PX) return
      drag.moving = true
      draggedRef.current = true
      sheet.setPointerCapture(e.pointerId)
      sheet.classList.add('is-dragging')
    }
    const elapsed = e.timeStamp - drag.lastTime
    if (elapsed > 0) drag.speed = (e.clientY - drag.lastY) / elapsed
    drag.lastY = e.clientY
    drag.lastTime = e.timeStamp
    const offset = Math.max(0, drag.startOffset + e.clientY - drag.startY)
    sheet.style.transform = `translateY(${offset}px)`
  }

  const endDrag = (e: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    const sheet = sheetRef.current
    if (!drag || !sheet || e.pointerId !== drag.pointerId) return
    dragRef.current = null
    if (!drag.moving) return
    sheet.classList.remove('is-dragging')
    sheet.style.transform = ''
    if (e.type === 'pointercancel') return

    const height = sheet.offsetHeight
    const offset = Math.max(0, drag.startOffset + drag.lastY - drag.startY)
    const stops: [SheetSnap, number][] = [
      ['full', 0],
      ['half', height - peek],
      ['closed', height],
    ]
    // A finger that rested before letting go did not flick.
    const speed = e.timeStamp - drag.lastTime > 80 ? 0 : drag.speed
    if (speed < -FLICK) onSnap(offset > height - peek ? 'half' : 'full')
    else if (speed > FLICK) onSnap(offset < height - peek ? 'half' : 'closed')
    else {
      stops.sort((a, b) => Math.abs(a[1] - offset) - Math.abs(b[1] - offset))
      onSnap(stops[0][0])
    }
  }

  return (
    <section
      ref={sheetRef}
      className={`cal-bottom-sheet is-${snap}`}
      aria-label={label}
      inert={snap === 'closed'}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClickCapture={(e) => {
        // The click that ends a drag is not a press on whatever is under the finger.
        if (!draggedRef.current) return
        draggedRef.current = false
        e.preventDefault()
        e.stopPropagation()
      }}
      data-node-id="23:186"
    >
      <div ref={headRef} className="cal-bottom-sheet__head">
        <button
          type="button"
          className="cal-bottom-sheet__handle"
          aria-expanded={snap === 'full'}
          aria-label={snap === 'full' ? t('Shrink the day') : t('Show the day on the full screen')}
          onClick={() => onSnap(snap === 'full' ? 'half' : 'full')}
        />
        <div className="cal-bottom-sheet__bar">
          {head}
          <button
            type="button"
            className="cal-bottom-sheet__close"
            aria-label={t('Close the day')}
            onClick={() => onSnap('closed')}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path
                d="M2.5 2.5l9 9m0-9l-9 9"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </div>
      <div ref={bodyRef} className="cal-bottom-sheet__body">
        <div ref={contentRef} key={contentKey} className="cal-bottom-sheet__content">
          {children}
        </div>
      </div>
    </section>
  )
}
