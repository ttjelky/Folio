import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'

export interface MenuAction {
  label: string
  danger?: boolean
  /** What is before the words, for example the sign of a block. */
  mark?: string
  /** The keys that do the same. */
  keys?: string
  /** The one of a choice that is in force. */
  isCurrent?: boolean
  /** Parted from what is above it. */
  isApart?: boolean
  onSelect: () => void
}

interface ActionMenuProps {
  /** Read by screen readers, for example "Actions for Folio". */
  label: string
  actions: MenuAction[]
  onDark?: boolean
  /** What the button shows instead of the three dots, and what else it needs. */
  trigger?: ReactNode
  triggerProps?: ButtonHTMLAttributes<HTMLButtonElement>
  onOpenChange?: (open: boolean) => void
}

/** The "⋯" button for secondary actions of a card or a row. */
export function ActionMenu({ label, actions, onDark = false, trigger, triggerProps, onOpenChange }: ActionMenuProps) {
  const [open, setOpenState] = useState(false)
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next)
      onOpenChange?.(next)
    },
    [onOpenChange],
  )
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
  }, [open, setOpen])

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
        {...triggerProps}
        ref={triggerRef}
        type="button"
        className={triggerProps?.className ?? `action-menu__trigger ${onDark ? 'is-on-dark' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen(!open)}
      >
        {trigger ?? (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <circle cx="3" cy="8" r="1.4" />
            <circle cx="8" cy="8" r="1.4" />
            <circle cx="13" cy="8" r="1.4" />
          </svg>
        )}
      </button>
      {open && (
        <div ref={listRef} popover="manual" className="action-menu__list" role="menu" aria-label={label}>
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={`action-menu__item ${action.danger ? 'is-danger' : ''} ${action.isApart ? 'is-apart' : ''}`}
              aria-current={action.isCurrent || undefined}
              onClick={() => {
                setOpen(false)
                action.onSelect()
              }}
            >
              {action.mark !== undefined && (
                <span className="action-menu__mark" aria-hidden="true">
                  {action.mark}
                </span>
              )}
              {action.label}
              {action.keys && (
                <kbd className="action-menu__keys" aria-hidden="true">
                  {action.keys}
                </kbd>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
