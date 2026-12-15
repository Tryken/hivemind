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

const SHARE_CACHE = 'hivemind-share';

/** HIVE-126: query string of the form page; only text fields, files are stashed separately (max 10 images). */
function shareQuery(form, fileCount) {
  const q = new URLSearchParams();
  for (const k of ['title', 'text', 'url']) {
    const v = form.get(k);
    if (typeof v === 'string' && v.trim()) q.set(k, v.slice(0, 5000));
  }
  if (fileCount > 0) q.set('files', String(fileCount));
  return q.toString();
}

/** Stores shared images in the cache and answers with a redirect to the form (303 so the browser uses GET). */
async function handleShare(request) {
  const form = await request.formData();
  const files = form.getAll('media').filter((f) => typeof f !== 'string' && f.type.startsWith('image/')).slice(0, 10);
  const cache = await caches.open(SHARE_CACHE);
  await Promise.all(
    files.map((f, i) =>
      cache.put(
        `/__share/file/${i}`,
        new Response(f, { headers: { 'content-type': f.type, 'x-file-name': encodeURIComponent(f.name || '') } }),
      ),
    ),
  );
  const qs = shareQuery(form, files.length);
  return Response.redirect(`/teilen${qs ? `?${qs}` : ''}`, 303);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method === 'POST' && new URL(request.url).pathname === '/teilen') {
    event.respondWith(handleShare(request).catch(() => Response.redirect('/teilen', 303)));
    return;
  }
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

/** Reads the push payload (JSON from the server); falls back to a generic message. Only same-origin paths are opened. */
function parsePush(data) {
  let p = {};
  try {
    p = data ? data.json() : {};
  } catch {
    p = {};
  }
  const url = typeof p.url === 'string' && p.url.startsWith('/') && !p.url.startsWith('//') ? p.url : '/';
  return { title: p.title || 'Hivemind', body: p.body || '', url, tag: p.tag || 'hivemind' };
}

self.addEventListener('push', (event) => {
  const m = parsePush(event.data);
  event.waitUntil(
    self.registration.showNotification(m.title, {
      body: m.body,
      tag: m.tag,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: m.url },
    }),
  );
});

// Tap opens the ticket: focus an open window and navigate it, else open a new one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list[0];
      if (open && 'focus' in open) return open.focus().then((c) => (c && 'navigate' in c ? c.navigate(url) : undefined));
      return self.clients.openWindow(url);
    }),
  );
});

if (typeof module !== 'undefined') module.exports = { isCacheable, CACHE, parsePush, shareQuery };
