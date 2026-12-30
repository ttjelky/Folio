import { useEffect, useState, useSyncExternalStore } from 'react'

import { dismissToast, feedbackStore, type PendingConfirm, type ToastMessage } from '../lib/feedback'
import { t } from '../lib/i18n'
import { Modal } from './Modal'

/** Toasts and the confirmation dialog. Mounted once, next to the page. */
export function FeedbackHost() {
  const { toasts, confirm } = useSyncExternalStore(feedbackStore.subscribe, feedbackStore.get)
  // Keeps the text on screen while the dialog fades out.
  const [shown, setShown] = useState<PendingConfirm | null>(null)
  if (confirm && confirm !== shown) setShown(confirm)

  return (
    <>
      <Modal
        open={confirm !== null}
        role="alertdialog"
        title={shown?.title ?? ''}
        onClose={() => confirm?.resolve(false)}
        onSubmit={() => confirm?.resolve(true)}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              data-autofocus
              onClick={() => confirm?.resolve(false)}
            >
              {shown?.cancelLabel ?? t('Cancel')}
            </button>
            <button
              type="submit"
              className={`onb-continue-btn ${shown?.danger ? 'is-danger' : ''}`}
            >
              {shown?.confirmLabel}
            </button>
          </>
        }
      >
        <div className="folio-dialog__copy">{shown?.body}</div>
      </Modal>

      <div className="toast-stack" aria-live="polite">
        {toasts.map((item) => (
          <Toast key={item.id} item={item} />
        ))}
      </div>
    </>
  )
}

function Toast({ item }: { item: ToastMessage }) {
  const [paused, setPaused] = useState(false)
  const [leaving, setLeaving] = useState(false)

  // On a phone the buttons then get a line of their own.
  const isWide = item.actions.length > 1 || (item.actions.length === 1 && item.text.length > 26)

  useEffect(() => {
    if (paused || leaving) return
    // A button needs time to be noticed.
    const isLong = item.tone === 'error' || item.actions.length > 0
    const timer = window.setTimeout(() => setLeaving(true), isLong ? 9000 : 5000)
    return () => window.clearTimeout(timer)
  }, [paused, leaving, item])

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => dismissToast(item.id), 180)
    return () => window.clearTimeout(timer)
  }, [leaving, item.id])

  return (
    <div
      className={`toast toast--${item.tone} ${isWide ? 'is-wide' : ''} ${leaving ? 'is-leaving' : ''}`}
      role={item.tone === 'error' ? 'alert' : undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="toast__dot" aria-hidden="true" />
      <p className="toast__text">{item.text}</p>
      {item.actions.map((action) => (
        <button
          key={action.label}
          type="button"
          className="toast__action"
          onClick={() => {
            action.onClick()
            setLeaving(true)
          }}
        >
          {action.label}
        </button>
      ))}
      <button
        type="button"
        className="toast__close"
        aria-label={t('Dismiss')}
        onClick={() => setLeaving(true)}
      >
        ×
      </button>
    </div>
  )
}
