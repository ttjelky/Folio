/**
 * Lets Folio open without a connection. It keeps only the empty app: the page and its scripts and
 * styles. Nothing from /api is ever stored here, so no entry can be read from this cache.
 */
const CACHE = 'folio-app'
const SERVER_PATHS = /^\/(api|admin|media|static)(\/|$)/

/** Saves the page and what it names, and forgets the files of the version before. */
async function keepApp(response) {
  const html = await response.text()
  const cache = await caches.open(CACHE)
  const files = new Set(html.match(/\/assets\/[\w.-]+/g) ?? [])
  const known = await cache.match('/', { ignoreVary: true })
  if (known && (await known.text()) === html) return
  await cache.addAll([...files])
  await cache.put('/', new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url)
    if (pathname !== '/' && !files.has(pathname)) await cache.delete(request)
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(fetch('/', { cache: 'no-store' }).then(keepApp))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin || SERVER_PATHS.test(url.pathname)) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then(
        (response) => {
          const isPage = response.ok && response.headers.get('Content-Type')?.includes('text/html')
          if (isPage) event.waitUntil(keepApp(response.clone()).catch(() => undefined))
          return response
        },
        async () => (await caches.match('/', { ignoreVary: true })) ?? Response.error(),
      ),
    )
    return
  }

  // Names in /assets carry a hash of the content, so a saved file is never out of date. Servers mark
  // them with Vary: Origin, which would hide a file saved here from the page's own request.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request, { ignoreVary: true }).then(async (saved) => {
        if (saved) return saved
        const response = await fetch(request)
        if (response.ok) {
          const copy = response.clone()
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)))
        }
        return response
      }),
    )
  }
})

/* The interface leaves the words here in its language (src/lib/i18n.ts). */
async function reminderWords() {
  try {
    const saved = await caches.match('/reminder', { cacheName: 'folio-reminder' })
    if (saved) return await saved.json()
  } catch {
    // Without storage the reminder is in English.
  }
  return { title: 'What did you do today?', body: 'A few rough lines are enough.' }
}

/* The evening reminder. The message is empty, so nothing about the user passes the push service. */
self.addEventListener('push', (event) => {
  event.waitUntil(
    reminderWords().then(({ title, body }) =>
      self.registration.showNotification(title, { body, icon: '/icon-192.png', tag: 'evening-reminder' }),
    ),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async (windows) => {
      const open = windows.find((client) => new URL(client.url).pathname.startsWith('/app'))
      // An open page may hold unsaved text, so it is only brought to the front.
      if (open) await open.focus()
      else await self.clients.openWindow('/app')
    }),
  )
})
