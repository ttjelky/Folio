import { savePushDevice } from './folioApi'
import { t } from './i18n'

/**
 * The evening reminder as a notification of this browser. The message from the server is empty;
 * public/sw.js writes its text.
 */
export type PushState = 'unavailable' | 'blocked' | 'off' | 'on'

async function registration(): Promise<ServiceWorkerRegistration | null> {
  // An iPhone has PushManager only once Folio is on its home screen.
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return null
  }
  return (await navigator.serviceWorker.getRegistration()) ?? null
}

export async function pushState(): Promise<PushState> {
  const worker = await registration()
  if (!worker) return 'unavailable'
  if (Notification.permission === 'denied') return 'blocked'
  return (await worker.pushManager.getSubscription()) ? 'on' : 'off'
}

function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const text = atob(key.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(text, (char) => char.charCodeAt(0))
}

/** Call it from a click: browsers only ask for permission then. */
export async function turnPushOn(serverKey: string): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error(t('Allow notifications for Folio in the settings of your browser.'))
  }
  const worker = await registration()
  if (!worker) throw new Error(t('This browser cannot show notifications from Folio.'))
  // One made for another server key would refuse the new one.
  await (await worker.pushManager.getSubscription())?.unsubscribe()
  const made = await worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeKey(serverKey),
  })
  try {
    await savePushDevice(made.endpoint, true)
  } catch (err) {
    await made.unsubscribe()
    throw err
  }
}

export async function turnPushOff(): Promise<void> {
  const made = await (await registration())?.pushManager.getSubscription()
  if (!made) return
  await savePushDevice(made.endpoint, false)
  await made.unsubscribe()
}

/** Before someone leaves this browser: their reminders must not come here any more. */
export async function forgetPush(): Promise<void> {
  try {
    await turnPushOff()
  } catch {
    // Signing out matters more. The server drops the address when it stops working.
  }
}
