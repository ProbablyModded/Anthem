/*
 * Anthem web app service worker: lets the app open again (cold reload) while the server is
 * unreachable, so a service saved on this device can still be edited offline.
 *
 * - Pages: network first, falling back to the cached app shell.
 * - Built assets (/assets/*, hashed), built-in backgrounds, icons: cache first.
 * - Media thumbnails and custom fonts: served from cache, refreshed in the background.
 * - Everything else under /api, and every non-GET request, goes to the network only.
 */
const VERSION = 'anthem-web-v1';
const SHELL = `${VERSION}-shell`;
const ASSETS = `${VERSION}-assets`;
const MEDIA = `${VERSION}-media`;
const MAX_MEDIA = 400;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(['/', '/favicon.svg']))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(key);
}

async function networkFirstPage(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(SHELL);
      await cache.put('/', response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match('/', { cacheName: SHELL });
    return cached ?? new Response('Anthem is offline and this page was never opened on this device.', { status: 503, headers: { 'content-type': 'text/plain' } });
  }
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request, { cacheName });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.status === 200) {
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(request, event) {
  const cached = await caches.match(request, { cacheName: MEDIA });
  const refresh = fetch(request)
    .then(async (response) => {
      if (response.ok && response.status === 200) {
        const cache = await caches.open(MEDIA);
        await cache.put(request, response.clone());
        void trim(MEDIA, MAX_MEDIA);
      }
      return response;
    })
    .catch(() => cached ?? Response.error());
  if (cached) {
    event.waitUntil(refresh.catch(() => undefined));
    return cached;
  }
  return refresh;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    // Public pages that must always be live are left alone.
    if (/^\/(live|share|signage|reset)\//.test(url.pathname)) return;
    event.respondWith(networkFirstPage(request));
    return;
  }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/backgrounds/') || /\.(png|svg|ico|woff2?)$/.test(url.pathname) && !url.pathname.startsWith('/api/')) {
    event.respondWith(cacheFirst(request, ASSETS));
    return;
  }
  if (/^\/api\/media\/[^/]+\/thumb$/.test(url.pathname) || /^\/api\/fonts\/[^/]+\/file$/.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request, event));
  }
});
