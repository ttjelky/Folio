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
