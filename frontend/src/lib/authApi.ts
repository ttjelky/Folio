import { t } from './i18n'

export interface FolioUser {
  id: number
  first_name: string
  last_name: string
  email: string
  /** Whether the link in a letter to this address was opened. */
  email_confirmed: boolean
  username: string
  onboarding_completed?: boolean
  timezone_name?: string
  /** Empty until it is chosen; then the browser's language is used. */
  language?: '' | 'en' | 'uk'
  llm_provider?: 'gemini' | 'openai' | 'anthropic' | 'local'
  llm_model?: string
  has_custom_api_key?: boolean
  /** An AI writes for this user, with their own key or the server's. */
  ai_ready?: boolean
  article_tone?: 'editorial' | 'concise' | 'reflective'
  auto_sync_calendar?: boolean
  google_calendar_connected: boolean
  google_connected_email: string
  /** False when this server has no Google OAuth credentials. */
  google_available: boolean
  /** False when this server cannot send email. */
  email_available: boolean
  /** "20:30" in the user's time zone; null when there is no evening reminder. */
  reminder_time: string | null
  reminder_by_email: boolean
  /** Public key of this server for notifications (lib/push.ts). */
  push_key: string
  has_github_token: boolean
  /** False for an account that only signs in with Google. */
  has_password: boolean
  date_joined: string
}

export interface AuthSessionResponse {
  authenticated: boolean
  user: FolioUser | null
}

export interface AuthFieldErrors {
  first_name?: string
  email?: string
  password?: string
  detail?: string
}

export class AuthApiError extends Error {
  readonly status: number
  readonly fieldErrors: AuthFieldErrors

  constructor(message: string, status: number, fieldErrors: AuthFieldErrors = {}) {
    super(message)
    this.name = 'AuthApiError'
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

function getCookie(name: string): string | null {
  const cookies = document.cookie ? document.cookie.split('; ') : []
  for (const cookie of cookies) {
    const [key, ...rest] = cookie.split('=')
    if (key === name) {
      return decodeURIComponent(rest.join('='))
    }
  }
  return null
}

async function ensureCsrfToken(): Promise<string> {
  const existing = getCookie('csrftoken')
  if (existing) {
    return existing
  }
  await fetch('/api/auth/csrf/', {
    method: 'GET',
    credentials: 'same-origin',
  })
  return getCookie('csrftoken') ?? ''
}

function parseErrorPayload(payload: unknown): { message: string; fieldErrors: AuthFieldErrors } {
  if (!payload || typeof payload !== 'object') {
    return { message: t('Something went wrong. Please try again.'), fieldErrors: {} }
  }
  const record = payload as Record<string, unknown>
  const fieldErrors: AuthFieldErrors = {}

  const extractFirst = (value: unknown): string | undefined => {
    if (typeof value === 'string') return value
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
    return undefined
  }

  const firstNameError = extractFirst(record.first_name)
  const emailError = extractFirst(record.email)
  const passwordError = extractFirst(record.password)
  const detailError = extractFirst(record.detail) ?? extractFirst(record.non_field_errors)

  if (firstNameError) fieldErrors.first_name = firstNameError
  if (emailError) fieldErrors.email = emailError
  if (passwordError) fieldErrors.password = passwordError
  if (detailError) fieldErrors.detail = detailError

  const message =
    detailError ??
    emailError ??
    passwordError ??
    firstNameError ??
    t('Please check the highlighted fields and try again.')

  return { message, fieldErrors }
}

export async function fetchSession(signal?: AbortSignal): Promise<AuthSessionResponse> {
  const res = await fetch('/api/auth/me/', {
    method: 'GET',
    credentials: 'same-origin',
    signal,
  })
  if (!res.ok) {
    throw new AuthApiError(t('Unable to check session.'), res.status)
  }
  return (await res.json()) as AuthSessionResponse
}

async function postAuth<T>(path: string, input: unknown): Promise<T> {
  const csrfToken = await ensureCsrfToken()
  const res = await fetch(`/api/auth/${path}/`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': csrfToken,
    },
    body: JSON.stringify(input),
  })

  const payload = await res.json().catch(() => null)
  if (!res.ok) {
    const { message, fieldErrors } = parseErrorPayload(payload)
    throw new AuthApiError(message, res.status, fieldErrors)
  }
  return payload as T
}

export async function registerAccount(input: {
  email: string
  password: string
  timezone_name: string
}): Promise<AuthSessionResponse> {
  return postAuth('register', input)
}

export async function loginAccount(input: {
  email: string
  password: string
}): Promise<AuthSessionResponse> {
  return postAuth('login', input)
}

/** The answer is the same whether or not there is such an account. */
export async function requestPasswordLink(email: string): Promise<void> {
  await postAuth('password/forgot', { email })
}

export async function resetPassword(input: {
  uid: string
  token: string
  password: string
}): Promise<AuthSessionResponse> {
  return postAuth('password/reset', input)
}

/** With email the address changes only once the link sent there is opened. */
export async function changeEmail(input: {
  email: string
  password: string
}): Promise<{ sent: boolean; user: FolioUser }> {
  return postAuth('email/change', input)
}

export async function sendConfirmation(): Promise<void> {
  await postAuth('email/send', {})
}

export async function confirmEmail(token: string): Promise<{ email: string }> {
  return postAuth('email/confirm', { token })
}

export async function changePassword(input: { current: string; password: string }): Promise<{ user: FolioUser }> {
  return postAuth('password/change', input)
}

export async function logoutAccount(): Promise<AuthSessionResponse> {
  const csrfToken = await ensureCsrfToken()
  const res = await fetch('/api/auth/logout/', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'X-CSRFToken': csrfToken,
    },
  })
  if (!res.ok) {
    throw new AuthApiError(t('Unable to sign out.'), res.status)
  }
  return (await res.json()) as AuthSessionResponse
}
