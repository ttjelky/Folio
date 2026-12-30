import type { ReactNode } from 'react'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastMessage {
  id: number
  text: string
  tone: 'done' | 'info' | 'error'
  actions: ToastAction[]
}

export interface ConfirmRequest {
  title: string
  body: ReactNode
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
}

export interface PendingConfirm extends ConfirmRequest {
  resolve: (confirmed: boolean) => void
}

interface FeedbackState {
  toasts: ToastMessage[]
  confirm: PendingConfirm | null
}

let state: FeedbackState = { toasts: [], confirm: null }
let nextId = 1
const listeners = new Set<() => void>()

function setState(patch: Partial<FeedbackState>) {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

export const feedbackStore = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  get: () => state,
}

export function dismissToast(id: number) {
  setState({ toasts: state.toasts.filter((item) => item.id !== id) })
}

export function toast(
  text: string,
  tone: ToastMessage['tone'] = 'done',
  action: ToastAction | ToastAction[] = [],
): number {
  const others = state.toasts.filter((item) => item.text !== text)
  const id = nextId++
  setState({ toasts: [...others, { id, text, tone, actions: [action].flat() }].slice(-3) })
  return id
}

export function toastError(err: unknown, fallback: string, action?: ToastAction): number {
  return toast(err instanceof Error && err.message ? err.message : fallback, 'error', action)
}

/** Shows Folio's own confirmation dialog; resolves to false when it is dismissed. */
export function askConfirm(request: ConfirmRequest): Promise<boolean> {
  state.confirm?.resolve(false)
  return new Promise((resolve) => {
    setState({
      confirm: {
        ...request,
        resolve: (confirmed) => {
          setState({ confirm: null })
          resolve(confirmed)
        },
      },
    })
  })
}

/** Set by a page with unsaved work; resolves to false when the user wants to stay. */
let leaveGuard: (() => Promise<boolean>) | null = null

export function setLeaveGuard(guard: (() => Promise<boolean>) | null) {
  leaveGuard = guard
}

export function getLeaveGuard() {
  return leaveGuard
}
