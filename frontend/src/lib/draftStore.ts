import { forgetArticleDrafts } from './articleDraft'
import type { FolioUser } from './authApi'

/** Keeps unsent notes in this browser, so leaving the page does not lose them. */
function keyFor(userId: number, date: string): string {
  return `folio:draft:${userId}:${date}`
}

export function loadDraft(userId: number, date: string): string {
  try {
    return localStorage.getItem(keyFor(userId, date)) ?? ''
  } catch {
    return ''
  }
}

export function saveDraft(userId: number, date: string, text: string) {
  try {
    if (text.trim()) localStorage.setItem(keyFor(userId, date), text)
    else localStorage.removeItem(keyFor(userId, date))
  } catch {
    // Private windows may refuse storage; the text is still on the page.
  }
}

/** The same for the next update of a project; its photos are too large to keep. */
export function loadProjectDraft<T extends object>(userId: number, projectId: number): Partial<T> {
  try {
    return JSON.parse(localStorage.getItem(keyFor(userId, `project-${projectId}`)) ?? '{}') as Partial<T>
  } catch {
    return {}
  }
}

export function saveProjectDraft(userId: number, projectId: number, draft: Record<string, unknown>) {
  const isEmpty = Object.values(draft).every((value) => !value)
  saveDraft(userId, `project-${projectId}`, isEmpty ? '' : JSON.stringify(draft))
}

const LAST_USER = 'folio:user'

/** Who was signed in here last: without a connection the app opens for them. */
export function saveLastUser(user: FolioUser | null) {
  try {
    if (user) localStorage.setItem(LAST_USER, JSON.stringify(user))
    else localStorage.removeItem(LAST_USER)
  } catch {
    // Then the app only opens with a connection.
  }
}

export function loadLastUser(): FolioUser | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_USER) ?? 'null') as FolioUser | null
  } catch {
    return null
  }
}

/** After the account is deleted nothing of it may stay in this browser. */
export function forgetUser(userId: number) {
  void forgetArticleDrafts(userId)
  try {
    for (const key of Object.keys(localStorage)) {
      if (key === LAST_USER || (key.startsWith('folio:') && key.includes(`:${userId}:`))) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // Storage that cannot be read holds nothing.
  }
}
