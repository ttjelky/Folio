/**
 * Lets Folio open without a connection. It keeps only the empty app: the page and its scripts and
 * styles. Nothing from /api is ever stored here, so no entry can be read from this cache.
 */
const CACHE = 'folio-app'
const SERVER_PATHS = /^\/(api|admin|media|static)(\/|$)/

/** A free server sleeps; the saved app does not wait longer than this for it to wake up. */
const PATIENCE_MS = 500

const filesIn = (html) => html.match(/\/assets\/[\w.-]+/g) ?? []
const savedPage = () => caches.match('/', { ignoreVary: true })

/** A hosting may answer with a page of its own while the server wakes up. */
const isFolio = (html) => html.includes('<div id="root">')

/**
 * Saves the page and what it names. The files of the version before stay until the next one: an open
 * page may still be that version and load its other pages later.
 */
async function keepApp(response) {
  const html = await response.text()
  if (!isFolio(html)) return
  const cache = await caches.open(CACHE)
  const known = await (await cache.match('/', { ignoreVary: true }))?.text()
  if (known === html) return
  const files = new Set(filesIn(html))
  const stay = new Set([...files, ...filesIn(known ?? '')])
  await cache.addAll([...files])
  const headers = { 'Content-Type': 'text/html; charset=utf-8' }
  // The saved page keeps the rules of the real one.
  const policy = response.headers.get('Content-Security-Policy')
  if (policy) headers['Content-Security-Policy'] = policy
  await cache.put('/', new Response(html, { headers }))
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url)
    if (pathname !== '/' && !stay.has(pathname)) await cache.delete(request)
  }
}

/** The page from the server, or the saved one when there is no answer, or none for a while. */
async function openPage(event) {
  const isPage = (response) => response.ok && response.headers.get('Content-Type')?.includes('text/html')
  const answer = fetch(event.request)
  // A later answer is still kept, for the next time.
  event.waitUntil(
    answer.then((response) => (isPage(response) ? keepApp(response.clone()) : undefined)).catch(() => undefined),
  )
  // An address with a dot is a file, never a page of Folio.
  const isFile = new URL(event.request.url).pathname.includes('.')
  const saved = isFile ? undefined : await savedPage()
  if (!saved) return answer.catch(() => Response.error())
  const wait = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS))
  const first = await Promise.race([answer.catch(() => undefined), wait])
  if (!first) return saved
  if (isPage(first) && !isFolio(await first.clone().text())) return saved
  return first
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
    event.respondWith(openPage(event))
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
