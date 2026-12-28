import { useEffect, useState, type FormEvent } from 'react'

import folioIcon from '../assets/brand/folio-mark.svg'
import googleG from '../assets/figma/google-g.svg'
import {
  AuthApiError,
  loginAccount,
  registerAccount,
  requestPasswordLink,
  resetPassword,
  type AuthFieldErrors,
  type FolioUser,
} from '../lib/authApi'
import { browserTimezone } from '../lib/dates'
import { toastError } from '../lib/feedback'
import { fetchGoogleAvailable } from '../lib/folioApi'
import { goToGoogle } from '../lib/google'
import { t, type Text } from '../lib/i18n'

export type AuthMode = 'login' | 'register' | 'forgot' | 'reset'

const TITLES: Record<AuthMode, Text> = {
  login: 'Welcome back',
  register: 'Create your account',
  forgot: 'Forgot your password?',
  reset: 'Choose a new password',
}

const SUBMIT_LABELS: Record<AuthMode, Text> = {
  login: 'Sign in',
  register: 'Create account',
  forgot: 'Email me a link',
  reset: 'Save and sign in',
}

interface AuthPageProps {
  mode: AuthMode
  onNavigate: (path: string) => void
  onAuthenticated: (user: FolioUser) => void
}

export default function AuthPage({ mode, onNavigate, onAuthenticated }: AuthPageProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({})
  const [googleAvailable, setGoogleAvailable] = useState(false)
  const [openingGoogle, setOpeningGoogle] = useState(false)
  const [linkSent, setLinkSent] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetchGoogleAvailable(controller.signal)
      .then(setGoogleAvailable)
      .catch(() => {
        // Without an answer only the email form is offered; submitting it reports the outage.
      })
    return () => controller.abort()
  }, [])

  const handleGoogle = async () => {
    setOpeningGoogle(true)
    try {
      await goToGoogle('/app')
    } catch (err) {
      toastError(err, t('Unable to open Google sign-in.'))
      setOpeningGoogle(false)
    }
  }

  const isRegister = mode === 'register'
  const isNewPassword = isRegister || mode === 'reset'

  const goTo = (path: string) => {
    setFormError(null)
    setFieldErrors({})
    setLinkSent(false)
    onNavigate(path)
  }

  const submit = () => {
    if (isRegister) {
      return registerAccount({ email: email.trim(), password, timezone_name: browserTimezone() })
    }
    if (mode === 'reset') {
      const link = new URLSearchParams(window.location.search)
      return resetPassword({
        uid: link.get('uid') ?? '',
        token: link.get('token') ?? '',
        password,
      })
    }
    return loginAccount({ email: email.trim(), password })
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)
    setFieldErrors({})

    const form = event.currentTarget
    if (!form.checkValidity()) {
      form.reportValidity()
      return
    }

    setSubmitting(true)
    try {
      if (mode === 'forgot') {
        await requestPasswordLink(email.trim())
        setLinkSent(true)
        return
      }
      const response = await submit()
      if (response.authenticated && response.user) {
        onAuthenticated(response.user)
      }
    } catch (err) {
      if (err instanceof AuthApiError) {
        setFieldErrors(err.fieldErrors)
        setFormError(err.fieldErrors.detail ?? err.message)
      } else {
        setFormError(t('Unable to reach the Folio server. Please try again in a moment.'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="auth-page">
      <a
        href="/"
        className="brand-mark"
        onClick={(e) => {
          e.preventDefault()
          onNavigate('/')
        }}
      >
        <span className="asset-box asset-box--28" aria-hidden="true">
          <img src={folioIcon} alt="" />
        </span>
        <span className="brand-mark-text">Folio</span>
      </a>

      <main key={mode} className="auth-panel panel-swap">
        <h1 className="auth-title">{t(TITLES[mode])}</h1>

        {googleAvailable && (mode === 'login' || isRegister) && (
          <>
            <button
              type="button"
              className="auth-google-btn"
              disabled={openingGoogle}
              onClick={() => void handleGoogle()}
            >
              <span className="asset-box asset-box--18" aria-hidden="true">
                <img src={googleG} alt="" />
              </span>
              <span>{openingGoogle ? t('Opening Google…') : t('Continue with Google')}</span>
            </button>
            <p className="auth-divider">{t('or')}</p>
          </>
        )}

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {mode !== 'reset' && (
            <div className="auth-field">
              <label className="auth-label" htmlFor="auth-email">
                {t('Email')}
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                className="auth-input"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="next"
                required
                autoFocus
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setLinkSent(false)
                  if (fieldErrors.email) {
                    setFieldErrors((prev) => ({ ...prev, email: undefined }))
                  }
                }}
                aria-invalid={fieldErrors.email ? 'true' : 'false'}
                aria-describedby={fieldErrors.email ? 'email-error' : undefined}
              />
              {fieldErrors.email && (
                <p id="email-error" className="auth-field-error">
                  {fieldErrors.email}
                </p>
              )}
            </div>
          )}

          {mode !== 'forgot' && (
            <div className="auth-field">
              <div className="auth-label-row">
                <label className="auth-label" htmlFor="auth-password">
                  {t('Password')}
                </label>
                <button
                  type="button"
                  className="auth-password-toggle"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-pressed={showPassword}
                >
                  {showPassword ? t('Hide') : t('Show')}
                </button>
              </div>
              <input
                id="auth-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                className="auth-input"
                placeholder={isNewPassword ? t('At least 8 characters') : ''}
                autoComplete={isNewPassword ? 'new-password' : 'current-password'}
                minLength={isNewPassword ? 8 : undefined}
                enterKeyHint="done"
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (fieldErrors.password) {
                    setFieldErrors((prev) => ({ ...prev, password: undefined }))
                  }
                }}
                aria-invalid={fieldErrors.password ? 'true' : 'false'}
                aria-describedby={fieldErrors.password ? 'password-error' : undefined}
              />
              {fieldErrors.password && (
                <p id="password-error" className="auth-field-error">
                  {fieldErrors.password}
                </p>
              )}
            </div>
          )}

          {formError && !fieldErrors.email && !fieldErrors.password && (
            <p className="auth-form-error" role="alert">
              {formError}
            </p>
          )}

          {linkSent && (
            <p className="auth-switch" role="status">
              {t('If this address has an account, the link is on its way. It works for one hour.')}
            </p>
          )}

          <button type="submit" className="auth-submit-btn" disabled={submitting || linkSent}>
            {submitting ? t('One moment…') : t(SUBMIT_LABELS[mode])}
          </button>
        </form>

        <p className="auth-switch">
          {mode === 'login' ? (
            <>
              <AuthLink path="/register" label={t('Create an account')} onOpen={goTo} /> ·{' '}
              <AuthLink path="/forgot" label={t('Forgot password?')} onOpen={goTo} />
            </>
          ) : (
            <>
              {isRegister && t('Already have an account? ')}
              <AuthLink path="/login" label={isRegister ? t('Sign in') : t('Back to sign in')} onOpen={goTo} />
            </>
          )}
        </p>
      </main>
    </div>
  )
}

function AuthLink({
  path,
  label,
  onOpen,
}: {
  path: string
  label: string
  onOpen: (path: string) => void
}) {
  return (
    <a
      href={path}
      onClick={(e) => {
        e.preventDefault()
        onOpen(path)
      }}
    >
      {label}
    </a>
  )
}
