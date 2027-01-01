import { useEffect, useState } from 'react'

import { confirmEmail } from '../lib/authApi'
import { t } from '../lib/i18n'
import { linkTo } from '../lib/links'

// One request for one link, also when React draws the page twice.
let asked: { token: string; answer: Promise<{ email: string }> } | null = null

function confirmOnce(token: string) {
  if (asked?.token !== token) asked = { token, answer: confirmEmail(token) }
  return asked.answer
}

/** Opened from the letter that proves an email address. */
export default function ConfirmPage({ onConfirmed, onNavigate }: { onConfirmed: () => void; onNavigate: (path: string) => void }) {
  const [email, setEmail] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let gone = false
    confirmOnce(new URLSearchParams(window.location.search).get('token') ?? '').then(
      (answer) => {
        if (gone) return
        setEmail(answer.email)
        onConfirmed()
      },
      (err: unknown) => {
        if (!gone) setError(err instanceof Error ? err.message : t('Please try again.'))
      },
    )
    return () => {
      gone = true
    }
  }, [onConfirmed])

  return (
    <main className="page-state" role={error ? 'alert' : 'status'}>
      <h1 className="page-state__title">
        {email ? t('Your email is confirmed') : error ? t('The email is not confirmed') : t('One moment…')}
      </h1>
      {(email || error) && <p className="page-state__copy">{email ?? error}</p>}
      {(email || error) && (
        <a className="onb-continue-btn" {...linkTo(email ? '/app' : '/app/settings?section=account', onNavigate)}>
          {email ? t('Open Folio') : t('Open Settings')}
        </a>
      )}
    </main>
  )
}
