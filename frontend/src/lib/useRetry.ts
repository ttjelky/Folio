import { useCallback, useEffect, useRef } from 'react'

import { dismissToast, toast, toastError, type ToastAction } from './feedback'
import { t } from './i18n'

/**
 * "Try again" in the message about a failure. It does what the page would do now, with the text that is
 * in the field now, and goes away together with the page.
 */
export function useRetry(actions: Record<string, () => void>) {
  const latest = useRef(actions)
  useEffect(() => {
    latest.current = actions
  })

  const shown = useRef<number[]>([])
  useEffect(() => () => shown.current.forEach(dismissToast), [])

  const again = useCallback(
    (name: string): ToastAction => ({ label: t('Try again'), onClick: () => latest.current[name]() }),
    [],
  )
  /** Tells about the failure of the action with this name. */
  const failed = useCallback(
    (err: unknown, fallback: string, name: string) => {
      shown.current.push(toastError(err, fallback, again(name)))
    },
    [again],
  )
  /** The AI did not answer and Folio's own rules did the work: another try, or a look at the key. */
  const withoutAi = useCallback(
    (notice: string, name: string | null, openSettings: () => void) => {
      const settings = { label: t('AI settings'), onClick: openSettings }
      shown.current.push(toast(notice, 'info', name ? [again(name), settings] : [settings]))
    },
    [again],
  )
  return { failed, withoutAi }
}
