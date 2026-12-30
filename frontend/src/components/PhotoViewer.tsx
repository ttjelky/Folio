import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'

import { t } from '../lib/i18n'

/** The paper around the photo, in pixels. */
const PAPER = 8
/** A finger has to go this far to turn to another photo or to put it back. */
const SWIPE = 70
const GROW: KeyframeAnimationOptions = { duration: 480, easing: 'cubic-bezier(0.22, 1.12, 0.36, 1)' }
const FOLD: KeyframeAnimationOptions = { duration: 340, easing: 'cubic-bezier(0.4, 0, 0.15, 1)' }
const TURN_MS = 150

export interface ViewedPhoto {
  src: string
  /** Its print on the page, which the photo grows out of and goes back into. */
  print: HTMLElement
}

interface PhotoViewerProps {
  photos: ViewedPhoto[]
  title: string
  start: number
  onClosed: () => void
}

const isCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The sheet of paper as large as the window lets it be; a photo is never blown up much. */
function wholeBox({ print }: ViewedPhoto): Keyframe {
  const { naturalWidth: w, naturalHeight: h } = print.querySelector('img')!
  const { clientWidth, clientHeight } = document.documentElement
  const aside = clientWidth > 860 ? 88 : 12
  const room = { w: clientWidth - 2 * (aside + PAPER), h: clientHeight - 2 * (clientWidth > 860 ? 36 : 76) - 2 * PAPER }
  const wanted = Math.max(1, (print.offsetHeight * 1.6) / h)
  const scale = Math.min(wanted, room.w / w, room.h / h)
  const width = w * scale + 2 * PAPER
  const height = h * scale + 2 * PAPER
  return {
    left: `${(clientWidth - width) / 2}px`,
    top: `${(clientHeight - height) / 2}px`,
    width: `${width}px`,
    height: `${height}px`,
    padding: `${PAPER}px`,
    borderRadius: '20px',
    rotate: '0deg',
    translate: '0px 0px',
  }
}

/** The print where it lies now, tilt included: only its middle can be read from its rectangle. */
function printBox({ print }: ViewedPhoto): Keyframe {
  const rect = print.getBoundingClientRect()
  const style = getComputedStyle(print)
  const { offsetWidth: width, offsetHeight: height } = print
  return {
    left: `${rect.left + (rect.width - width) / 2}px`,
    top: `${rect.top + (rect.height - height) / 2}px`,
    width: `${width}px`,
    height: `${height}px`,
    padding: style.padding,
    borderRadius: style.borderRadius,
    rotate: style.rotate === 'none' ? '0deg' : style.rotate,
    translate: '0px 0px',
  }
}

/**
 * A photo opened on the page itself. Its print rises, straightens and grows into the whole photo,
 * uncovering what the print cut off; closing lays it back. It is not a card with controls, so it does
 * not use Modal: the print is both the button and the picture.
 */
export function PhotoViewer({ photos, title, start, onClosed }: PhotoViewerProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const shadeRef = useRef<HTMLDivElement | null>(null)
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const closing = useRef(false)
  const turning = useRef(false)
  const drag = useRef<{ id: number; x: number; y: number; dx: number; dy: number } | null>(null)
  const [index, setIndex] = useState(start)
  const photo = photos[index]

  const place = useEffectEvent(() => {
    Object.assign(sheetRef.current!.style, wholeBox(photo))
  })

  const open = useEffectEvent(() => {
    const dialog = dialogRef.current!
    const sheet = sheetRef.current!
    closing.current = false
    dialog.showModal()
    place()
    const fade = [{ opacity: 0 }, { opacity: 1 }]
    shadeRef.current!.animate(fade, { duration: 280, easing: 'ease' })
    if (isCalm()) sheet.animate(fade, 160)
    else sheet.animate([printBox(photo), wholeBox(photo)], GROW)
  })

  useLayoutEffect(() => {
    const dialog = dialogRef.current!
    open()
    return () => dialog.close()
  }, [])

  // The print is in the hand, so its place on the page is empty.
  useLayoutEffect(() => {
    const { print } = photo
    print.style.visibility = 'hidden'
    return () => {
      print.style.visibility = ''
    }
  }, [photo])

  useEffect(() => {
    const onResize = () => place()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const close = async () => {
    if (closing.current) return
    closing.current = true
    const sheet = sheetRef.current!
    const shade = shadeRef.current!
    // From where it is right now, also halfway through opening or under a finger.
    const now = getComputedStyle(sheet)
    const from: Keyframe = {}
    for (const name of ['left', 'top', 'width', 'height', 'padding', 'borderRadius', 'rotate', 'translate'] as const) {
      from[name] = now[name] === 'none' ? (name === 'rotate' ? '0deg' : '0px 0px') : now[name]
    }
    const opacity = getComputedStyle(shade).opacity
    for (const animation of [...sheet.getAnimations(), ...shade.getAnimations()]) animation.cancel()
    dialogRef.current!.dataset.closing = ''
    shade.animate([{ opacity }, { opacity: 0 }], { ...FOLD, fill: 'forwards' })
    const back = isCalm()
      ? sheet.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' })
      : sheet.animate([from, printBox(photo)], { ...FOLD, fill: 'forwards' })
    // Leaving the page cancels it.
    await back.finished.catch(() => {})
    onClosed()
  }

  const turn = async (step: 1 | -1) => {
    const next = index + step
    if (!photos[next] || turning.current || closing.current) return
    turning.current = true
    const sheet = sheetRef.current!
    const calm = isCalm()
    const from = sheet.style.translate || '0px 0px'
    const leave = sheet.animate(
      [
        { translate: from, opacity: 1 },
        { translate: calm ? from : `${-step * 90 + parseFloat(from)}px 0px`, opacity: 0 },
      ],
      { duration: TURN_MS, easing: 'ease-in', fill: 'forwards' },
    )
    await Promise.all([leave.finished.catch(() => {}), photos[next].print.querySelector('img')!.decode().catch(() => {})])
    turning.current = false
    if (closing.current || !sheet.isConnected) return
    flushSync(() => setIndex(next))
    Object.assign(sheet.style, wholeBox(photos[next]))
    leave.cancel()
    sheet.animate(
      [
        { translate: calm ? '0px 0px' : `${step * 90}px 0px`, opacity: 0 },
        { translate: '0px 0px', opacity: 1 },
      ],
      { duration: TURN_MS * 2, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    )
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    const step = ({ ArrowRight: 1, ArrowLeft: -1 } as const)[e.key]
    if (step) void turn(step)
    // Browsers skip the cancel event for a quick second Escape and close without the animation.
    else if (e.key === 'Escape') void close()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  /* A finger takes the photo along: aside to another one, up or down to put it back. */

  const handlePointerDown = (e: PointerEvent) => {
    // An article may lie in a sheet that is dragged itself.
    e.stopPropagation()
    if (e.pointerType === 'mouse') return
    // A second finger zooms.
    drag.current = e.isPrimary ? { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 } : null
    if (!e.isPrimary) sheetRef.current!.style.translate = '0px 0px'
  }

  const handlePointerMove = (e: PointerEvent) => {
    const held = drag.current
    if (held?.id !== e.pointerId || closing.current || turning.current || (window.visualViewport?.scale ?? 1) > 1.01) return
    held.dx = e.clientX - held.x
    held.dy = e.clientY - held.y
    if (Math.abs(held.dx) > Math.abs(held.dy)) held.dy = 0
    else held.dx = 0
    // There is nothing behind the first and the last photo.
    const pull = photos[index - Math.sign(held.dx)] ? held.dx : held.dx / 4
    sheetRef.current!.style.translate = `${pull}px ${held.dy}px`
    shadeRef.current!.style.opacity = String(1 - Math.min(0.6, Math.abs(held.dy) / 400))
  }

  const handlePointerEnd = (e: PointerEvent) => {
    const held = drag.current
    if (held?.id !== e.pointerId) return
    drag.current = null
    if (closing.current || turning.current) return
    const sheet = sheetRef.current!
    const step = held.dx < 0 ? 1 : -1
    if (Math.abs(held.dy) > SWIPE) return void close()
    shadeRef.current!.style.opacity = ''
    if (Math.abs(held.dx) > SWIPE && photos[index + step]) return void turn(step)
    if (!held.dx && !held.dy) return
    const { translate } = sheet.style
    sheet.style.translate = '0px 0px'
    sheet.animate([{ translate }, { translate: '0px 0px' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }

  const arrow = (step: 1 | -1, label: string, path: string) =>
    photos[index + step] && (
      <button
        type="button"
        className={`photo-viewer__btn photo-viewer__btn--${step > 0 ? 'next' : 'previous'}`}
        aria-label={label}
        onClick={() => void turn(step)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={path} />
        </svg>
      </button>
    )

  return (
    <dialog
      ref={dialogRef}
      className="photo-viewer"
      aria-label={t('{title}, photo {n}', { title, n: index + 1 })}
      onKeyDown={handleKeyDown}
      onCancel={(e) => {
        e.preventDefault()
        void close()
      }}
      onClick={(e) => {
        // The update under it opens with a click too.
        e.stopPropagation()
        if (!(e.target as Element).closest('button')) void close()
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
    >
      <div ref={shadeRef} className="photo-viewer__shade" />
      <div ref={sheetRef} className="photo-viewer__sheet">
        <img src={photo.src} alt={t('{title}, photo {n}', { title, n: index + 1 })} draggable={false} />
      </div>
      <button
        type="button"
        className="photo-viewer__btn photo-viewer__btn--close"
        aria-label={t('Close')}
        onClick={() => void close()}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 7l10 10M17 7L7 17" />
        </svg>
      </button>
      {arrow(-1, t('Previous photo'), 'M14 6l-6 6 6 6')}
      {arrow(1, t('Next photo'), 'M10 6l6 6-6 6')}
    </dialog>
  )
}
