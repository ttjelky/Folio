import { useCallback, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from 'react'

import { MenuIsland } from '../lib/menuIsland'

/** `folding`: closed already, but the card is still on its way back into the button. */
type Phase = 'closed' | 'open' | 'folding'

interface MenuCardState {
  open: boolean
  shown: boolean
  setOpen: (open: boolean) => void
  onGone: () => void
}

export function useMenuCard(onOpenChange?: (open: boolean) => void): MenuCardState {
  const [phase, setPhase] = useState<Phase>('closed')
  const setOpen = useCallback(
    (open: boolean) => {
      setPhase((now) => (open ? 'open' : now === 'closed' ? now : 'folding'))
      onOpenChange?.(open)
    },
    [onOpenChange],
  )
  const onGone = useCallback(() => setPhase((now) => (now === 'folding' ? 'closed' : now)), [])
  return { open: phase === 'open', shown: phase !== 'closed', setOpen, onGone }
}

interface MenuCardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  state: MenuCardState
  buttonRef: RefObject<HTMLButtonElement | null>
  /** Which corner of the button it prefers to grow from. */
  side?: 'left' | 'right'
  children: ReactNode
}

/**
 * A card that grows out of its button and folds back into it: lib/menuIsland.ts moves it. It lies in
 * the top layer, so nothing cuts it off. A press outside, a scroll that moves the button or a new size of the
 * window closes it; `Escape` is up to its owner.
 */
export function MenuCard({ state, buttonRef, side = 'right', className = '', children, ...rest }: MenuCardProps) {
  const { open, setOpen, onGone } = state
  const cardRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const island = useRef<MenuIsland | null>(null)
  /** The card lies over its button, so a double click would press what is under the pointer. */
  const openedAt = useRef(0)

  useLayoutEffect(() => {
    if (!cardRef.current || !bodyRef.current || !buttonRef.current) return
    if (!open) {
      island.current?.close()
      return
    }
    island.current ??= new MenuIsland(cardRef.current, bodyRef.current, buttonRef.current, side, onGone)
    island.current.open()
    openedAt.current = performance.now()
    bodyRef.current.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
  }, [open, side, buttonRef, onGone])

  useLayoutEffect(() => () => island.current?.dispose(), [])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const closeOutside = (e: PointerEvent) => {
      if (!cardRef.current?.contains(e.target as Node) && !buttonRef.current?.contains(e.target as Node)) close()
    }
    const from = buttonRef.current?.getBoundingClientRect()
    // Something else may scroll, or the event may be late: only a button that has moved counts.
    const closeOnScroll = () => {
      const at = buttonRef.current?.getBoundingClientRect()
      if (!at || !from || Math.abs(at.top - from.top) > 2 || Math.abs(at.left - from.left) > 2) close()
    }
    document.addEventListener('pointerdown', closeOutside)
    window.addEventListener('scroll', closeOnScroll, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      window.removeEventListener('scroll', closeOnScroll, true)
      window.removeEventListener('resize', close)
    }
  }, [open, setOpen, buttonRef])

  return (
    <div
      {...rest}
      ref={cardRef}
      popover="manual"
      className={`menu-card ${className}`}
      onClickCapture={(e) => {
        const button = buttonRef.current?.getBoundingClientRect()
        const isOverButton =
          button && e.clientX >= button.left && e.clientX <= button.right && e.clientY >= button.top && e.clientY <= button.bottom
        if (e.detail > 0 && isOverButton && performance.now() - openedAt.current < 300) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    >
      <div ref={bodyRef} className="menu-card__body">
        {children}
      </div>
    </div>
  )
}
