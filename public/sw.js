/* StudyHub service worker
 * Offline support is intentionally limited to the public app shell.
 * It never caches Supabase/API responses, auth data, payment data,
 * private product files, payment proofs, or user-specific pages.
 */
const CACHE_VERSION = 'studyhub-shell-v3';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const APP_SHELL = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icons/favicon-32.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
  '/icons/apple-touch-icon.png',
];

const STATIC_PATHS = new Set([
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icons/favicon-32.png',
    '/icon.png',
  '/logo.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
  '/icons/apple-touch-icon.png',
]);

function isSafeStaticRequest(url) {
  return url.origin === self.location.origin
        && (STATIC_PATHS.has(url.pathname) || url.pathname.startsWith('/assets/'));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('studyhub-') && ![SHELL_CACHE, STATIC_CACHE].includes(key))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Page navigations: network first so students always get the newest app.
  // Offline, serve the cached public shell; the app itself still requires
  // login and live data before showing private material.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && url.origin === self.location.origin) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => {
          const shell = await caches.match('/index.html');
          return shell || caches.match('/offline.html');
        })
    );
    return;
  }

  // Only hashed build assets and public brand/manifest files are cached.
  // Everything else (Supabase, APIs, signed/blob downloads) goes
  // straight to the network and is never stored by this service worker.
  if (!isSafeStaticRequest(url)) return;

  event.respondWith(
    caches.open(STATIC_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      const network = fetch(request)
        .then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
