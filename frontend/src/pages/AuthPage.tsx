import { useEffect, useState, type FormEvent } from 'react'

import folioIcon from '../assets/brand/folio-mark.svg'
import googleG from '../assets/figma/google-g.svg'
import {
  AuthApiError,
  loginAccount,
  registerAccount,
  type AuthFieldErrors,
  type FolioUser,
} from '../lib/authApi'
import { browserTimezone } from '../lib/dates'
import { toastError } from '../lib/feedback'
import { fetchGoogleAvailable } from '../lib/folioApi'
import { goToGoogle } from '../lib/google'

export type AuthMode = 'login' | 'register'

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
      toastError(err, 'Unable to open Google sign-in.')
      setOpeningGoogle(false)
    }
  }

  const isRegister = mode === 'register'

  const switchMode = () => {
    setFormError(null)
    setFieldErrors({})
    onNavigate(isRegister ? '/login' : '/register')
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
      const response = isRegister
        ? await registerAccount({
            email: email.trim(),
            password,
            timezone_name: browserTimezone(),
          })
        : await loginAccount({
            email: email.trim(),
            password,
          })

      if (response.authenticated && response.user) {
        onAuthenticated(response.user)
      }
    } catch (err) {
      if (err instanceof AuthApiError) {
        setFieldErrors(err.fieldErrors)
        setFormError(err.fieldErrors.detail ?? err.message)
      } else {
        setFormError('Unable to reach the Folio server. Please try again in a moment.')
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
        <h1 className="auth-title">{isRegister ? 'Create your account' : 'Welcome back'}</h1>

        {googleAvailable && (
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
              <span>{openingGoogle ? 'Opening Google…' : 'Continue with Google'}</span>
            </button>
            <p className="auth-divider">or</p>
          </>
        )}

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="auth-field">
            <label className="auth-label" htmlFor="auth-email">
              Email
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

          <div className="auth-field">
            <div className="auth-label-row">
              <label className="auth-label" htmlFor="auth-password">
                Password
              </label>
              <button
                type="button"
                className="auth-password-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-pressed={showPassword}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <input
              id="auth-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              className="auth-input"
              placeholder={isRegister ? 'At least 8 characters' : ''}
              autoComplete={isRegister ? 'new-password' : 'current-password'}
              minLength={isRegister ? 8 : undefined}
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

          {formError && !fieldErrors.email && !fieldErrors.password && (
            <p className="auth-form-error" role="alert">
              {formError}
            </p>
          )}

          <button type="submit" className="auth-submit-btn" disabled={submitting}>
            {submitting ? 'One moment…' : isRegister ? 'Create account' : 'Sign in'}
          </button>
        </form>

        <p className="auth-switch">
          {isRegister ? 'Already have an account?' : 'New to Folio?'}{' '}
          <a
            href={isRegister ? '/login' : '/register'}
            onClick={(e) => {
              e.preventDefault()
              switchMode()
            }}
          >
            {isRegister ? 'Sign in' : 'Create an account'}
          </a>
        </p>
      </main>
    </div>
  )
}
