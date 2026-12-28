import { toast, toastError } from './feedback'
import { ApiError, appendToDailyLog, fetchLogByDate, parseBrainDump } from './folioApi'
import { t } from './i18n'

/**
 * Notes sent without a connection. They wait in this browser, one text per day, and leave when the
 * connection is back. Only then is it known whether the day already has an entry to add them to.
 */
const prefixFor = (userId: number) => `folio:outbox:${userId}:`

/** Tells the open Dump page that its day has changed. */
export const OUTBOX_SENT = 'folio:outbox-sent'

export function isOffline(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0
}

export function waitingText(userId: number, date: string): string {
  try {
    return localStorage.getItem(prefixFor(userId) + date) ?? ''
  } catch {
    return ''
  }
}

/** False when the browser refuses storage; then the text must stay in the field. */
export function keepForLater(userId: number, date: string, text: string): boolean {
  try {
    const before = waitingText(userId, date)
    localStorage.setItem(prefixFor(userId) + date, before ? `${before}\n${text}` : text)
    return true
  } catch {
    return false
  }
}

async function sendDay(userId: number, date: string) {
  const text = waitingText(userId, date)
  if (!text) return
  const { log } = await fetchLogByDate(date)
  // The connection may have broken after the server had already saved the notes.
  if (!log) await parseBrainDump({ raw_brain_dump: text, date })
  else if (!log.raw_brain_dump.trimEnd().endsWith(text)) await appendToDailyLog(log.id, text)
  // Something may have been added to it meanwhile.
  const rest = waitingText(userId, date).slice(text.length).trim()
  if (rest) localStorage.setItem(prefixFor(userId) + date, rest)
  else localStorage.removeItem(prefixFor(userId) + date)
}

async function sendAll(userId: number) {
  const prefix = prefixFor(userId)
  const dates = Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
  if (dates.length === 0) return
  try {
    for (const date of dates) await sendDay(userId, date)
    toast(t('The notes you wrote offline are saved.'))
  } catch (err) {
    if (!isOffline(err)) toastError(err, t('Your offline notes could not be sent yet.'))
  } finally {
    window.dispatchEvent(new Event(OUTBOX_SENT))
  }
}

/** Sends what waits; only one tab at a time, so nothing is saved twice. */
export async function sendWaiting(userId: number) {
  try {
    if (!navigator.locks) return await sendAll(userId)
    await navigator.locks.request('folio-outbox', { ifAvailable: true }, async (lock) => {
      if (lock) await sendAll(userId)
    })
  } catch {
    // Storage is not available, so nothing can be waiting.
  }
}
