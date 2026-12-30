import { useEffect, useRef } from 'react'

import { askConfirm, toast, toastError, type ToastAction } from './feedback'
import { deleteDailyLog, undoDelete, type DailyLog } from './folioApi'
import { t, type Text } from './i18n'

const SOURCE_LABELS: Record<string, Text> = {
  builtin: 'Structured by Folio’s built-in rules',
  gemini: 'Written by Gemini',
  openai: 'Written by OpenAI',
  anthropic: 'Written by Claude',
}

export function describeSource(log: Pick<DailyLog, 'authoring_mode' | 'synthesis_source'>): string {
  if (log.authoring_mode === 'manual') return t('Written by you')
  return t(SOURCE_LABELS[log.synthesis_source] ?? 'Structured from your notes')
}

/** Something deleted is back. The page that is open then may be another one than where it was deleted. */
const RESTORED = 'folio:restored'

/** "Undo" in the message about something deleted. The server remembers it for some minutes. */
export function undoAction(token: string, before?: () => void): ToastAction {
  const bringBack = async () => {
    try {
      const restored = await undoDelete(token)
      before?.()
      window.dispatchEvent(new CustomEvent(RESTORED, { detail: restored.id }))
    } catch (err) {
      toastError(err, t('Unable to bring it back.'))
    }
  }
  return { label: t('Undo'), onClick: () => void bringBack() }
}

/** The page loads its data again when something deleted has come back. */
export function useRestored(reload: (id: number) => void) {
  const latest = useRef(reload)
  useEffect(() => {
    latest.current = reload
  })
  useEffect(() => {
    const listen = (e: Event) => latest.current((e as CustomEvent<number>).detail)
    window.addEventListener(RESTORED, listen)
    return () => window.removeEventListener(RESTORED, listen)
  }, [])
}

/**
 * Asks first, then deletes. Resolves to true when the entry is gone.
 * `startOver` is for the Dump page, where the day can be written again right away.
 */
export async function confirmDeleteEntry(
  entry: { id: number; day_title: string; google_event_id: string },
  startOver?: 'today' | 'another day',
): Promise<boolean> {
  const title = entry.day_title || t('Evening Entry')
  const what = entry.google_event_id
    ? t('“{title}”, its raw notes and checklist will be deleted, together with its event in Google Calendar.', { title })
    : t('“{title}”, its raw notes and checklist will be deleted.', { title })
  const confirmed = await askConfirm({
    title: startOver === 'today' ? t('Delete today’s entry?') : t('Delete this entry?'),
    body: startOver ? `${what} ${t('Then you can write it again from scratch.')}` : what,
    confirmLabel: t('Delete entry'),
    danger: true,
  })
  if (!confirmed) return false
  try {
    const { sync_error, undo } = await deleteDailyLog(entry.id)
    if (sync_error) toast(`${t('Entry deleted.')} ${sync_error}`, 'info', undoAction(undo))
    else toast(t('Entry deleted.'), 'info', undoAction(undo))
    return true
  } catch (err) {
    toastError(err, t('Unable to delete this entry.'))
    return false
  }
}
