// Hivemind service worker: caches the app shell only. Never touches /api, WebSockets or non-GET.
const VERSION = 'v1';
const CACHE = `hivemind-shell-${VERSION}`;
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];

/** True only for same-origin GET requests to static shell assets (never /api or websocket paths). */
function isCacheable(request, origin) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== origin) return false;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/ws')) return false;
  if (request.headers.get('upgrade') === 'websocket') return false;
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!isCacheable(request, self.location.origin)) return;
  // Network first so a new deploy is never masked by a stale shell; cache is the offline fallback.
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return res;
      })
      .catch(() => caches.match(request).then((hit) => hit || caches.match('/'))),
  );
});

if (typeof module !== 'undefined') module.exports = { isCacheable, CACHE };
