import { toast } from './feedback'
import { startGoogleConnect } from './folioApi'
import { t, type Text } from './i18n'

const RESULTS: Record<string, { text: Text; tone: 'done' | 'info' | 'error' }> = {
  connected: { text: 'Google Calendar is connected.', tone: 'done' },
  no_calendar: {
    text: 'Signed in, but Folio was not allowed to manage its calendar. Connect it in Settings.',
    tone: 'info',
  },
  cancelled: { text: 'Google sign-in was cancelled.', tone: 'info' },
  expired: { text: 'That Google sign-in expired. Please try again.', tone: 'error' },
  failed: { text: 'Google did not complete the sign-in. Please try again.', tone: 'error' },
  in_use: { text: 'This Google account is linked to another Folio account.', tone: 'error' },
  email_taken: {
    text: 'A Folio account with this email already exists. Sign in with your password, then connect Google in Settings.',
    tone: 'error',
  },
}

/** The server returns from Google with ?google=<result>: report it once and clean the address. */
export function reportGoogleResult() {
  const url = new URL(window.location.href)
  const result = url.searchParams.get('google')
  if (!result) return
  url.searchParams.delete('google')
  window.history.replaceState({}, '', `${url.pathname}${url.search}`)
  const message = RESULTS[result]
  if (message) toast(t(message.text), message.tone)
}

/** Leaves the app for Google's consent page; `next` is where the user comes back to. */
export async function goToGoogle(next: string): Promise<void> {
  const { auth_url } = await startGoogleConnect(next)
  window.location.assign(auth_url)
}
