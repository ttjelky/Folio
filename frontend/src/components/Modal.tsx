import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react'

import { t } from '../lib/i18n'
import { Island } from '../lib/island'

interface ModalProps {
  open: boolean
  title: string
  onClose: () => void
  onSubmit?: () => void
  children: ReactNode
  /** Buttons of the bottom row. */
  actions?: ReactNode
  role?: 'dialog' | 'alertdialog'
  wide?: boolean
  className?: string
  /** The content says it already; screen readers still get it. */
  titleHidden?: boolean
  /** While true the card waits as a pill. Closing right after it means it was saved. */
  saving?: boolean
  /** What the pill says then. */
  doneLabel?: string
  /** Changes when the same card starts to show something else, such as a question. */
  view?: string
}

/**
 * Folio's one dialog. It grows out of the button that opened it and folds back into it.
 * Native focus trap; Escape and a click on the backdrop close it.
 */
export function Modal({
  open,
  title,
  onClose,
  onSubmit,
  children,
  actions,
  role = 'dialog',
  wide = false,
  className = '',
  titleHidden = false,
  saving = false,
  doneLabel = t('Saved'),
  view = '',
}: ModalProps) {
  const ref = useRef<HTMLDialogElement | null>(null)
  const bodyRef = useRef<HTMLFormElement | null>(null)
  const island = useRef<Island | null>(null)
  const pressedBackdrop = useRef(false)
  const shown = useRef({ open: false, saving: false, view })
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    const body = bodyRef.current
    if (!dialog || !body) return
    island.current ??= new Island(dialog, body)
    const before = shown.current
    shown.current = { open, saving, view }
    if (open && !before.open) island.current.open()
    else if (!open && before.open) {
      if (before.saving && !saving) island.current.finish(doneLabel)
      else island.current.close()
    } else if (open) {
      if (saving && !before.saving) island.current.wait()
      if (!saving && before.saving) island.current.fail()
      if (view !== before.view) island.current.swapContent()
    }
  }, [open, saving, view, doneLabel])

  useEffect(() => {
    const dialog = ref.current
    // Checked a moment later: in development React also runs this for a dialog that stays.
    return () =>
      queueMicrotask(() => {
        if (!dialog?.isConnected) island.current?.dispose()
      })
  }, [])

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit?.()
  }

  return (
    <dialog
      ref={ref}
      role={role}
      className={`folio-dialog ${wide ? 'folio-dialog--wide' : ''} ${className}`}
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        // Browsers skip the cancel event for a quick second Escape and close without the animation.
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }}
      onCancel={(e) => {
        // A file field inside sends the same event when its picker is dismissed.
        if (e.target !== ref.current) return
        e.preventDefault()
        onClose()
      }}
      onClose={() => {
        // Only when the browser closed it by itself; it may be open again by now.
        if (open && !ref.current?.open) onClose()
      }}
      onMouseDown={(e) => {
        pressedBackdrop.current = e.target === ref.current
      }}
      onClick={(e) => {
        // Only when the press began outside too: selecting text must not close the dialog.
        if (pressedBackdrop.current && e.target === ref.current) onClose()
      }}
    >
      <form ref={bodyRef} className="folio-dialog__body" onSubmit={handleSubmit}>
        <h2 id={titleId} className={titleHidden ? 'visually-hidden' : 'folio-dialog__title'}>
          {title}
        </h2>
        {children}
        {actions && <div className="folio-dialog__actions">{actions}</div>}
      </form>
    </dialog>
  )
}
