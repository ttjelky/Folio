import { useSyncExternalStore } from 'react'

/**
 * The light or the dark look. It belongs to the device, not to the account: a phone in bed and a
 * laptop in the sun may differ. `auto` follows the device. The colours are in index.css; the
 * script in index.html does the same as `apply` before the first paint: change both together.
 */
export type Theme = 'auto' | 'light' | 'dark'

const KEY = 'folio_theme'
const CANVAS = { light: '#faf9f6', dark: '#161412' }

const deviceIsDark = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()
let theme = stored()

function stored(): Theme {
  try {
    const value = localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : 'auto'
  } catch {
    return 'auto'
  }
}

function apply() {
  const look = theme === 'auto' ? (deviceIsDark.matches ? 'dark' : 'light') : theme
  document.documentElement.dataset.theme = look
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', CANVAS[look])
}

export function isDark(): boolean {
  return document.documentElement.dataset.theme === 'dark'
}

export function setTheme(next: Theme) {
  theme = next
  try {
    if (next === 'auto') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, next)
  } catch {
    // Without storage the choice lasts until the page is closed.
  }
  apply()
  for (const listener of listeners) listener()
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => theme,
  )
}

apply()
deviceIsDark.addEventListener('change', apply)
// Another tab has changed it.
window.addEventListener('storage', (event) => {
  if (event.key !== KEY && event.key !== null) return
  theme = stored()
  apply()
  for (const listener of listeners) listener()
})
