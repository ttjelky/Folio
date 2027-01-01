import { sendCrash } from './folioApi'

const told = new Set<string>()

/** Only the kind of the error and its place in the code: a message may hold somebody's words. */
export function reportCrash(error: unknown) {
  if (!import.meta.env.PROD || !(error instanceof Error)) return
  const place = error.stack?.match(/[\w-]+\.js:\d+:\d+/)?.[0] ?? ''
  if (told.has(place) || told.size >= 5) return
  told.add(place)
  // Numbers and the address of a shared project stay here.
  const page = window.location.pathname.startsWith('/p/') ? '/p' : window.location.pathname.replace(/\d+/g, '')
  void sendCrash({ kind: error.name, place, page }).catch(() => undefined)
}

/** Errors outside of drawing, such as in a click. Nothing is shown: the page still works. */
export function watchCrashes() {
  window.addEventListener('error', (e) => reportCrash(e.error))
  window.addEventListener('unhandledrejection', (e) => reportCrash(e.reason))
}
