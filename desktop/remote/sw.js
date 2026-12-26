'use strict'
// Minimal PWA service worker: enables standalone Home Screen installation on iOS/Android
// while always fetching live workspace data and auth state directly from your PC host.
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting())
})
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim())
})
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws') return
  event.respondWith(fetch(event.request))
})
