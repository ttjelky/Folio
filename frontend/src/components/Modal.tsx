import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react'

interface ModalProps {
  open: boolean
  title: string
  onClose: () => void
  onSubmit?: () => void
  children: ReactNode
  /** Buttons of the bottom row. */
  actions: ReactNode
  role?: 'dialog' | 'alertdialog'
  wide?: boolean
}

/** Folio's one dialog: native focus trap, Escape and a click on the backdrop close it. */
export function Modal({
  open,
  title,
  onClose,
  onSubmit,
  children,
  actions,
  role = 'dialog',
  wide = false,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement | null>(null)
  const pressedBackdrop = useRef(false)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      const field = dialog.querySelector<HTMLElement>('[data-autofocus]')
      field?.focus()
      if (field instanceof HTMLInputElement) field.select()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit?.()
  }

  return (
    <dialog
      ref={ref}
      role={role}
      className={`folio-dialog ${wide ? 'folio-dialog--wide' : ''}`}
      aria-labelledby={titleId}
      onClose={onClose}
      onMouseDown={(e) => {
        pressedBackdrop.current = e.target === ref.current
      }}
      onClick={(e) => {
        // Only when the press began outside too: selecting text must not close the dialog.
        if (pressedBackdrop.current && e.target === ref.current) ref.current?.close()
      }}
    >
      <form className="folio-dialog__body" onSubmit={handleSubmit}>
        <h2 id={titleId} className="folio-dialog__title">
          {title}
        </h2>
        {children}
        <div className="folio-dialog__actions">{actions}</div>
      </form>
    </dialog>
  )
}
