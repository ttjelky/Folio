import { useEffect, useState, type FormEvent } from 'react'

import dotGrowth from '../assets/figma/dot-growth.svg'
import folioIcon from '../assets/brand/folio-mark.svg'
import glyphEng from '../assets/figma/glyph-eng.svg'
import glyphHealth from '../assets/figma/glyph-health.svg'
import glyphStudy from '../assets/figma/glyph-study.svg'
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
  const [firstName, setFirstName] = useState('')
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

  const switchMode = (nextMode: AuthMode) => {
    if (nextMode === mode) return
    setFormError(null)
    setFieldErrors({})
    onNavigate(nextMode === 'login' ? '/login' : '/register')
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
            first_name: firstName.trim(),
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
    <div className="auth-page" data-node-id="61:92">
      <div className="auth-layout">
        <section className="auth-story-column" data-node-id="61:93">
          <a
            href="/"
            className="brand-mark"
            data-node-id="61:94"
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

          <div className="auth-story-copy">
            <h1 className="auth-story-title" data-node-id="61:101">
              A quiet notebook for what you actually did.
            </h1>
            <p className="auth-story-subtitle" data-node-id="61:102">
              Write an unstructured evening brain-dump. Folio organizes it into a readable journal
              entry, compares it with your own 7-day pace, and can add it to your Google Calendar.
            </p>
          </div>

          <article className="auth-preview-card" data-node-id="61:103">
            <div className="auth-preview-top">
              <span className="auth-preview-meta">FRIDAY, DEC 11 · ENTRY #042</span>
              <span className="growth-pill">
                <span className="asset-box asset-box--6" aria-hidden="true">
                  <img src={dotGrowth} alt="" />
                </span>
                <span>Above usual · 15.5 pts</span>
              </span>
            </div>

            <h2 className="auth-preview-title">Tests Before Rain</h2>

            <p className="auth-preview-excerpt">
              Locked down the DailyLog serializer tests in Django, wrapped up 35 NMT math problems,
              and caught a fast 5km run before the rain.
            </p>

            <div className="auth-preview-pillars">
              <span className="pillar-pill pillar-pill--eng">
                <span className="asset-box asset-box--6-5" aria-hidden="true">
                  <img src={glyphEng} alt="" />
                </span>
                <span>Engineering 2.0x</span>
              </span>
              <span className="pillar-pill pillar-pill--study">
                <span className="asset-box asset-box--6-5" aria-hidden="true">
                  <img src={glyphStudy} alt="" />
                </span>
                <span>Study 1.5x</span>
              </span>
              <span className="pillar-pill pillar-pill--health">
                <span className="asset-box asset-box--6-5" aria-hidden="true">
                  <img src={glyphHealth} alt="" />
                </span>
                <span>Health 1.0x</span>
              </span>
            </div>
          </article>
        </section>

        <section className="auth-card" aria-label={isRegister ? 'Create account' : 'Sign in'} data-node-id="61:124">
          <div
            className="auth-mode-switch"
            data-mode={mode}
            role="tablist"
            aria-label="Authentication mode"
            data-node-id="61:125"
          >
            <span className="auth-mode-slider" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={!isRegister}
              className={`auth-mode-tab ${!isRegister ? 'is-active' : ''}`}
              onClick={() => switchMode('login')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isRegister}
              className={`auth-mode-tab ${isRegister ? 'is-active' : ''}`}
              onClick={() => switchMode('register')}
            >
              Create account
            </button>
          </div>

          <div key={mode} className="auth-card-header animate-mode-swap" data-node-id="61:130">
            <h2 className="auth-card-title">
              {isRegister ? 'Start your Folio' : 'Welcome back'}
            </h2>
            <p className="auth-card-subtitle">
              {isRegister
                ? 'Takes 30 seconds — set up your focus pillars right after.'
                : 'Sign in with your email to continue your evening notebook.'}
            </p>
          </div>

          {googleAvailable && (
            <>
              <button
                type="button"
                className="auth-google-btn"
                data-node-id="61:133"
                disabled={openingGoogle}
                onClick={() => void handleGoogle()}
              >
                <span className="asset-box asset-box--18" aria-hidden="true">
                  <img src={googleG} alt="" />
                </span>
                <span>{openingGoogle ? 'Opening Google…' : 'Continue with Google'}</span>
              </button>

              <div className="auth-divider" aria-hidden="true" data-node-id="61:140">
                <span className="auth-divider-line" />
                <span className="auth-divider-label">or with email</span>
                <span className="auth-divider-line" />
              </div>
            </>
          )}

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            {isRegister && (
              <div className="auth-field" data-node-id="61:144">
                <label className="auth-label" htmlFor="auth-first-name">
                  First name
                </label>
                <input
                  id="auth-first-name"
                  name="first_name"
                  type="text"
                  className="auth-input"
                  placeholder="Your name"
                  autoComplete="given-name"
                  enterKeyHint="next"
                  required
                  value={firstName}
                  onChange={(e) => {
                    setFirstName(e.target.value)
                    if (fieldErrors.first_name) {
                      setFieldErrors((prev) => ({ ...prev, first_name: undefined }))
                    }
                  }}
                  aria-invalid={fieldErrors.first_name ? 'true' : 'false'}
                  aria-describedby={fieldErrors.first_name ? 'first-name-error' : undefined}
                />
                {fieldErrors.first_name && (
                  <p id="first-name-error" className="auth-field-error">
                    {fieldErrors.first_name}
                  </p>
                )}
              </div>
            )}

            <div className="auth-field" data-node-id="61:148">
              <label className="auth-label" htmlFor="auth-email">
                Email
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                className="auth-input"
                placeholder="you@example.com"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="next"
                required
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

            <div className="auth-field" data-node-id="61:152">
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

            {formError && !fieldErrors.email && !fieldErrors.password && !fieldErrors.first_name && (
              <p className="auth-form-error" role="alert">
                {formError}
              </p>
            )}

            <button
              type="submit"
              className="auth-submit-btn"
              disabled={submitting}
              data-node-id="61:156"
            >
              {submitting
                ? isRegister
                  ? 'Creating your account…'
                  : 'Signing in…'
                : isRegister
                  ? 'Create account & set up pillars →'
                  : 'Sign in to Folio →'}
            </button>
          </form>

          <p className="auth-footer-note" data-node-id="61:158">
            {googleAvailable
              ? 'Signing in with Google also connects a separate Folio calendar.'
              : isRegister
                ? 'Your notes stay in this Folio. You can connect Google Calendar later in Settings.'
                : 'New here? Create an account above, it takes half a minute.'}
          </p>
        </section>
      </div>
    </div>
  )
}
