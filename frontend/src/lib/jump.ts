/** Opens the quick search (components/JumpDialog.tsx) from a button on the page. */
export const JUMP = 'folio:jump'

export const openJump = () => window.dispatchEvent(new Event(JUMP))
