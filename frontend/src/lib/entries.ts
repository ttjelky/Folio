import { askConfirm, toast, toastError } from './feedback'
import { deleteDailyLog, type DailyLog } from './folioApi'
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
    ? t('“{title}”, its raw notes and checklist will be deleted, together with its event in Google Calendar. This cannot be undone.', { title })
    : t('“{title}”, its raw notes and checklist will be deleted. This cannot be undone.', { title })
  const confirmed = await askConfirm({
    title: startOver === 'today' ? t('Delete today’s entry?') : t('Delete this entry?'),
    body: startOver ? `${what} ${t('Then you can write it again from scratch.')}` : what,
    confirmLabel: t('Delete entry'),
    danger: true,
  })
  if (!confirmed) return false
  try {
    const { sync_error } = await deleteDailyLog(entry.id)
    if (sync_error) toast(`${t('Entry deleted.')} ${sync_error}`, 'info')
    else toast(t('Entry deleted.'))
    return true
  } catch (err) {
    toastError(err, t('Unable to delete this entry.'))
    return false
  }
}
