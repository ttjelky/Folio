import { askConfirm, toast, toastError } from './feedback'
import { deleteDailyLog, type DailyLog } from './folioApi'

const SOURCE_LABELS: Record<string, string> = {
  builtin: 'Structured by Folio’s built-in rules',
  gemini: 'Written by Gemini',
  openai: 'Written by OpenAI',
  anthropic: 'Written by Claude',
}

export function describeSource(log: Pick<DailyLog, 'authoring_mode' | 'synthesis_source'>): string {
  if (log.authoring_mode === 'manual') return 'Written by you'
  return SOURCE_LABELS[log.synthesis_source] ?? 'Structured from your notes'
}

/**
 * Asks first, then deletes. Resolves to true when the entry is gone.
 * `startOver` words the question for the Dump page, where the day can be written again right away.
 */
export async function confirmDeleteEntry(
  entry: { id: number; day_title: string; google_event_id: string },
  startOver?: string,
): Promise<boolean> {
  const confirmed = await askConfirm({
    title: startOver ? `Delete ${startOver}?` : 'Delete this entry?',
    body: `“${entry.day_title || 'Evening Entry'}”, its raw notes and checklist will be deleted${
      entry.google_event_id ? ', together with its event in Google Calendar' : ''
    }. This cannot be undone.${startOver ? ' Then you can write it again from scratch.' : ''}`,
    confirmLabel: startOver ? 'Delete dump' : 'Delete entry',
    danger: true,
  })
  if (!confirmed) return false
  try {
    const { sync_error } = await deleteDailyLog(entry.id)
    if (sync_error) toast(`Entry deleted. ${sync_error}`, 'info')
    else toast('Entry deleted.')
    return true
  } catch (err) {
    toastError(err, 'Unable to delete this entry.')
    return false
  }
}
