import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

const PHONE = '(max-width: 860px)'
/** Less than this is the browser's own bar coming and going, not a keyboard. */
const KEYBOARD = 120
const GLIDE = { duration: 260, easing: 'cubic-bezier(0.3, 0.9, 0.3, 1)' }

/** The yellow sheet that looks out from behind the card. */
function sheetOf(card: HTMLElement): HTMLElement | null {
  const before = card.previousElementSibling
  return before instanceof HTMLElement && before.matches('.day-notes') ? before : null
}

/**
 * On a phone the card stands right above the keyboard while its field is being written in
 * (`.is-docked` in phone.css). Phones lay the keyboard over the page, so its edge is only known from
 * the visual viewport. The sheet of kept notes goes with the card. `release` puts the card back at
 * once, before something else moves it.
 */
export function useKeyboardDock(cardRef: RefObject<HTMLElement | null>, enabled: boolean) {
  const [docked, setDocked] = useState(false)
  const dockedNow = useRef(false)
  /** Where the card was on the screen before it moved, or null when it should not glide. */
  const from = useRef<number | null>(null)

  const move = useCallback(
    (next: boolean, glide = true) => {
      const card = cardRef.current
      if (!card || next === dockedNow.current) return
      const { top, bottom } = card.getBoundingClientRect()
      from.current = glide ? top : null
      // What is below the card must not jump up into its place.
      if (next) {
        const start = sheetOf(card)?.getBoundingClientRect().top ?? top
        card.parentElement?.style.setProperty('--dock-room', `${bottom - start}px`)
      }
      dockedNow.current = next
      setDocked(next)
    },
    [cardRef],
  )

  useEffect(() => {
    const view = window.visualViewport
    if (!view || !enabled) return
    let width = view.width
    let full = Math.max(view.height, window.innerHeight)

    const follow = () => {
      const card = cardRef.current
      if (!card) return
      const field = document.activeElement
      const writing = field instanceof HTMLTextAreaElement && card.contains(field)
      if (view.width !== width) {
        width = view.width
        full = Math.max(view.height, window.innerHeight)
      } else {
        full = Math.max(full, view.height)
      }
      // Pinched in, the page is being looked at, not written on.
      const open = writing && view.scale < 1.1 && full - view.height > KEYBOARD
      if (open) {
        card.parentElement?.style.setProperty('--visible-height', `${view.height}px`)
        card.parentElement?.style.setProperty('--visible-bottom', `${view.offsetTop + view.height}px`)
      }
      move(open && window.matchMedia(PHONE).matches)
    }

    view.addEventListener('resize', follow)
    view.addEventListener('scroll', follow)
    document.addEventListener('focusin', follow)
    document.addEventListener('focusout', follow)
    return () => {
      view.removeEventListener('resize', follow)
      view.removeEventListener('scroll', follow)
      document.removeEventListener('focusin', follow)
      document.removeEventListener('focusout', follow)
    }
  }, [cardRef, enabled, move])

  // Sent or taken away: the card goes back without a glide, because it is moved by others then.
  useLayoutEffect(() => {
    if (!enabled) move(false, false)
  }, [enabled, move])

  // The sheet stands on the card, which grows with its text.
  useLayoutEffect(() => {
    const card = cardRef.current
    const column = card?.parentElement
    if (!docked || !card || !column) return
    const tell = () => column.style.setProperty('--dock-height', `${card.offsetHeight}px`)
    tell()
    const observer = new ResizeObserver(tell)
    observer.observe(card)
    return () => observer.disconnect()
  }, [cardRef, docked])

  useLayoutEffect(() => {
    const card = cardRef.current
    const start = from.current
    from.current = null
    if (!card || start === null) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const way = start - card.getBoundingClientRect().top
    if (Math.abs(way) <= 1) return
    for (const node of [card, sheetOf(card)]) {
      node?.animate([{ transform: `translateY(${way}px)` }, { transform: 'none' }], GLIDE)
    }
  }, [cardRef, docked])

  const release = useCallback(() => move(false, false), [move])
  return { docked, release }
}
