import type { MouseEvent } from 'react'

/** Ctrl, Cmd, Shift or the wheel: the browser opens a tab or a window of its own then. */
export const opensElsewhere = (e: Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>) =>
  e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey

/** What an `<a>` to another page of Folio needs: `<a {...linkTo('/app/log', onNavigate)}>`. */
export function linkTo(path: string, onNavigate: (path: string) => void) {
  return {
    href: path,
    onClick: (e: MouseEvent) => {
      // A row around it may open something with a click too.
      e.stopPropagation()
      if (opensElsewhere(e)) return
      e.preventDefault()
      onNavigate(path)
    },
  }
}
