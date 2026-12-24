import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

export interface MenuAction {
  label: string
  danger?: boolean
  onSelect: () => void
}

interface ActionMenuProps {
  /** Read by screen readers, for example "Actions for Folio". */
  label: string
  actions: MenuAction[]
  onDark?: boolean
}

/** The "⋯" button for secondary actions of a card or a row. */
export function ActionMenu({ label, actions, onDark = false }: ActionMenuProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  // The list sits in the top layer, so a card that scrolls or clips cannot cut it off.
  useLayoutEffect(() => {
    const list = listRef.current
    const trigger = triggerRef.current
    if (!open || !list || !trigger) return
    list.showPopover()
    const at = trigger.getBoundingClientRect()
    const fitsBelow = at.bottom + 6 + list.offsetHeight < window.innerHeight - 8
    list.style.top = `${fitsBelow ? at.bottom + 6 : at.top - 6 - list.offsetHeight}px`
    list.style.left = `${Math.max(8, at.right - list.offsetWidth)}px`
    list.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
  }, [open])

  useEffect(() => {
    if (!open) return
    const closeOnScroll = () => setOpen(false)
    const closeOutside = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    window.addEventListener('scroll', closeOnScroll, true)
    window.addEventListener('resize', closeOnScroll)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      window.removeEventListener('scroll', closeOnScroll, true)
      window.removeEventListener('resize', closeOnScroll)
    }
  }, [open])

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false)
      if (e.key === 'Escape') {
        // Also keeps a dialog around the menu open.
        e.preventDefault()
        e.stopPropagation()
        triggerRef.current?.focus()
      }
      return
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const items = [...(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const index = items.indexOf(document.activeElement as HTMLElement)
    items[(index + step + items.length) % items.length]?.focus()
  }

  return (
    <div
      ref={rootRef}
      className={`action-menu ${open ? 'is-open' : ''}`}
      onKeyDown={handleKeyDown}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`action-menu__trigger ${onDark ? 'is-on-dark' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="3" cy="8" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="13" cy="8" r="1.4" />
        </svg>
      </button>
      {open && (
        <div ref={listRef} popover="manual" className="action-menu__list" role="menu" aria-label={label}>
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={`action-menu__item ${action.danger ? 'is-danger' : ''}`}
              onClick={() => {
                setOpen(false)
                action.onSelect()
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
