import { toast, toastError } from './feedback'
import { ApiError, appendToDailyLog, fetchDumpDay, fetchLogByDate, keepDayNote, parseBrainDump } from './folioApi'
import { t } from './i18n'

/**
 * Notes sent without a connection. They wait in this browser, one text per day, and leave when the
 * connection is back. Only then is it known whether the day already has an entry to add them to.
 */
type Kind = 'entry' | 'note'
const prefixFor = (userId: number, kind: Kind) => `folio:outbox${kind === 'note' ? '-notes' : ''}:${userId}:`

/** Tells the open Dump page that its day has changed. */
export const OUTBOX_SENT = 'folio:outbox-sent'

export function isOffline(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0
}

/** What was written for the entry of this day, or during the day as notes, and still waits. */
export function waitingText(userId: number, date: string): string {
  return stored(userId, date, 'entry') || stored(userId, date, 'note')
}

function stored(userId: number, date: string, kind: Kind): string {
  try {
    return localStorage.getItem(prefixFor(userId, kind) + date) ?? ''
  } catch {
    return ''
  }
}

/** False when the browser refuses storage; then the text must stay in the field. */
export function keepForLater(userId: number, date: string, text: string, kind: Kind = 'entry'): boolean {
  try {
    const before = stored(userId, date, kind)
    localStorage.setItem(prefixFor(userId, kind) + date, before ? `${before}\n${text}` : text)
    return true
  } catch {
    return false
  }
}

async function sendDay(userId: number, date: string, kind: Kind) {
  const text = stored(userId, date, kind)
  if (!text) return
  // The connection may have broken after the server had already saved the text.
  if (kind === 'note') {
    const { notes } = await fetchDumpDay(date)
    if (!notes.some((note) => note.text === text)) await keepDayNote(date, text)
  } else {
    const { log } = await fetchLogByDate(date)
    if (!log) await parseBrainDump({ raw_brain_dump: text, date })
    else if (!log.raw_brain_dump.trimEnd().endsWith(text)) await appendToDailyLog(log.id, text)
  }
  // Something may have been added to it meanwhile.
  const rest = stored(userId, date, kind).slice(text.length).trim()
  if (rest) localStorage.setItem(prefixFor(userId, kind) + date, rest)
  else localStorage.removeItem(prefixFor(userId, kind) + date)
}

async function sendAll(userId: number) {
  const waiting = (['entry', 'note'] as const).flatMap((kind) => {
    const prefix = prefixFor(userId, kind)
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(prefix))
      .map((key) => ({ kind, date: key.slice(prefix.length) }))
  })
  if (waiting.length === 0) return
  try {
    for (const { date, kind } of waiting) await sendDay(userId, date, kind)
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
