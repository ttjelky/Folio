import { useEffect, useEffectEvent } from 'react'

export const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

/** A letter by its place on the keyboard, so that it is the same key in every layout. */
export const isMod = (e: KeyboardEvent, code: string) =>
  (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === code

export const isPlain = (e: KeyboardEvent) => !e.ctrlKey && !e.metaKey && !e.altKey

const inField = (e: KeyboardEvent) =>
  Boolean((e.target as Element | null)?.closest?.('input:not([type="checkbox"]), textarea, select, [contenteditable]'))

/**
 * A key for the whole page. `act` says whether the key was meant for it. Dialogs and menus have their
 * own keys, and in a field a plain key is a letter.
 */
export function useShortcut(act: (e: KeyboardEvent) => boolean) {
  const listen = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open], [role="menu"]')) return
    if (isPlain(e) && inField(e)) return
    if (act(e)) e.preventDefault()
  })
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => listen(e)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
