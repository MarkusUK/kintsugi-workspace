'use strict'
// Minimal PWA service worker: enables standalone Home Screen installation without
// intercepting live network navigations or WebSocket traffic.
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting())
})
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim())
})
