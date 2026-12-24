import { askConfirm, toast, toastError } from './feedback'
import { deleteDailyLog, type DailyLog } from './folioApi'

const SOURCE_LABELS: Record<string, string> = {
  builtin: 'Structured by Folio’s built-in rules',
  gemini: 'Written by Gemini',
  openai: 'Written by OpenAI',
  anthropic: 'Written by Claude',
}

export function describeSource(log: DailyLog): string {
  if (log.authoring_mode === 'manual') return 'Written by you'
  return SOURCE_LABELS[log.synthesis_source] ?? 'Structured from your notes'
}

/** Asks first, then deletes. Resolves to true when the entry is gone. */
export async function confirmDeleteEntry(entry: {
  id: number
  day_title: string
  google_event_id: string
}): Promise<boolean> {
  const confirmed = await askConfirm({
    title: 'Delete this entry?',
    body: `“${entry.day_title || 'Evening Entry'}”, its raw notes and checklist will be deleted${
      entry.google_event_id ? ', together with its event in Google Calendar' : ''
    }. This cannot be undone.`,
    confirmLabel: 'Delete entry',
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
