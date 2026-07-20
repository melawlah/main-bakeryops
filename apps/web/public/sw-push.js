// Push notification handlers, imported into the Workbox-generated service
// worker via VitePWA workbox.importScripts (see vite.config.ts). Kept separate
// so Workbox owns caching + precache while this owns push/notificationclick.

self.addEventListener('push', (event) => {
  if (!event.data) return

  const data = event.data.json()

  const options = {
    body: data.body,
    icon: '/icon-192.png',
    badge: '/icon-72.png',
    vibrate: [100, 50, 100],
    data: {
      url: data.url ?? '/',
      dateOfArrival: Date.now(),
    },
    actions: data.url ? [{ action: 'open', title: 'Open BakeryOps' }] : [],
  }

  event.waitUntil(self.registration.showNotification(data.title ?? 'BakeryOps', options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()

  const url = (event.notification.data && event.notification.data.url) || '/'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // If a window is already open, focus + navigate it; else open a new one.
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.focus()
          client.navigate(url)
          return
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(url)
      }
    }),
  )
})
