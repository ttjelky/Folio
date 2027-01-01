import { useLayoutEffect, useRef, type ReactNode } from 'react'

import { NavIsland } from '../lib/navIsland'

interface NavSearchProps {
  open: boolean
  label: string
  onClose: () => void
  children: ReactNode
}

/** The navigation bar opened into the quick search: lib/navIsland.ts moves it. */
export function NavSearch({ open, label, onClose, children }: NavSearchProps) {
  const ref = useRef<HTMLDialogElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const island = useRef<NavIsland | null>(null)
  const wasOpen = useRef(false)
  const pressedOutside = useRef(false)

  useLayoutEffect(() => {
    if (!ref.current || !bodyRef.current || open === wasOpen.current) return
    wasOpen.current = open
    island.current ??= new NavIsland(ref.current, bodyRef.current)
    if (open) island.current.open()
    else island.current.close()
  }, [open])

  useLayoutEffect(() => {
    const dialog = ref.current
    // Checked a moment later: in development React also runs this for a dialog that stays.
    return () =>
      queueMicrotask(() => {
        if (!dialog?.isConnected) island.current?.dispose()
      })
  }, [])

  return (
    <dialog
      ref={ref}
      className="nav-island"
      data-tone="dark"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        pressedOutside.current = e.target === ref.current
      }}
      onClick={(e) => {
        if (pressedOutside.current && e.target === ref.current) onClose()
      }}
    >
      <div ref={bodyRef} className="nav-island__body">
        {children}
      </div>
    </dialog>
  )
}
