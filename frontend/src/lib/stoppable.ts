/** AI requests that the user may stop. Stopping never leaves half of an answer behind. */
import { useEffect } from 'react'

import { ApiError, stopRequest } from './folioApi'

/** Thrown when the user has stopped the request: nothing was changed, and there is nothing to report. */
export class Stopped extends Error {}

export interface Stoppable<T> {
  answer: Promise<T>
  stop: () => void
}

/** What a request needs to be stopped: a name for the server and a signal for the browser. */
export interface Stop {
  id: string
  signal: AbortSignal
}

/** `crypto.randomUUID` is missing without HTTPS, for example on a phone that opens the dev server. */
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => n.toString(16).padStart(2, '0')).join('')

/**
 * Starts a request. With `saves` the server writes the answer down itself, so it decides whether Stop
 * came in time; when it did not, the answer arrives as usual.
 */
export function stoppable<T>(ask: (stop: Stop) => Promise<T>, { saves = true } = {}): Stoppable<T> {
  const controller = new AbortController()
  const id = newId()
  let asked = false
  const answer = ask({ id, signal: controller.signal }).catch((err: unknown) => {
    if (controller.signal.aborted || (err instanceof ApiError && err.code === 'stopped')) throw new Stopped()
    throw err
  })
  return {
    answer,
    stop: () => {
      if (asked) return
      asked = true
      if (!saves) return controller.abort()
      stopRequest(id).then(
        (stopped) => stopped && controller.abort(),
        // No connection: the request itself will tell. Stop may be pressed again.
        () => (asked = false),
      )
    },
  }
}

/** Escape stops too, unless it closes something first. */
export function useStopKey(active: boolean, onStop: () => void) {
  useEffect(() => {
    if (!active) return
    const listen = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open], [role="menu"]')) return
      onStop()
    }
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [active, onStop])
}
