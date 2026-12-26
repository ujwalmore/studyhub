/* StudyHub service worker (v5)
 * Offline support is intentionally limited to the public app shell.
 * It never caches Supabase/API responses, auth data, payment data,
 * private product files, payment proofs, or user-specific pages.
 *
 * v4 changes:
 * - Precache discovers the hashed Vite build assets from index.html
 *   (and the lazy PDF viewer chunk + pdf.js worker referenced by the
 *   JS), so the shell actually opens offline after the first visit.
 * - Every cached response is content-type checked. A missing hashed
 *   asset must never be cached as HTML (the old SPA rewrite returned
 *   index.html for dead asset URLs, which poisoned the cache).
 * - Icons/manifest are precached at their versioned (?v=4) URLs, the
 *   exact URLs index.html and the manifest request.
 * - Previous static caches are kept readable: hashed asset URLs are
 *   immutable, so a page still running the previous build can finish
 *   loading its lazy chunks after this worker activates.
 */
const CACHE_VERSION = 'studyhub-shell-v5';
const SHELL_CACHE = CACHE_VERSION;
const STATIC_CACHE = 'studyhub-static-v5';
const ICON_VERSION = 'v=4';

const STATIC_URLS = [
  `/manifest.webmanifest?${ICON_VERSION}`,
  `/favicon.ico?${ICON_VERSION}`,
  `/icons/favicon-32.png?${ICON_VERSION}`,
  `/icons/icon-192.png?${ICON_VERSION}`,
  `/icons/icon-512.png?${ICON_VERSION}`,
  `/icons/maskable-512.png?${ICON_VERSION}`,
  `/icons/apple-touch-icon.png?${ICON_VERSION}`,
];

// Public files that may be cached at runtime. Anything not listed here
// (Supabase, APIs, signed/blob downloads) is never stored.
const STATIC_PATHS = new Set([
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icon.png',
  '/logo.png',
  '/icons/favicon-32.png',
  '/icons/favicon-48.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-1024.png',
  '/icons/maskable-512.png',
  '/icons/apple-touch-icon.png',
]);

// Expected content types per extension. A response whose type does not
// match its URL is served to the page but never written to a cache.
const CONTENT_TYPES = {
  '.html': ['text/html'],
  '.js': ['text/javascript', 'application/javascript'],
  '.mjs': ['text/javascript', 'application/javascript'],
  '.css': ['text/css'],
  '.json': ['application/json'],
  '.webmanifest': ['application/manifest+json', 'application/json'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.svg': ['image/svg+xml'],
  '.ico': ['image/x-icon', 'image/vnd.microsoft.icon', 'image/png'],
  '.woff2': ['font/woff2', 'application/font-woff2'],
};

function hasExpectedContentType(url, response) {
  const dot = url.pathname.lastIndexOf('.');
  if (dot === -1) return (response.headers.get('content-type') || '').includes('text/html');
  const expected = CONTENT_TYPES[url.pathname.slice(dot).toLowerCase()];
  if (!expected) return false;
  const actual = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  return expected.includes(actual);
}

function isCacheable(url, response) {
  return response
    && response.status === 200
    && (response.type === 'basic' || response.type === 'default')
    && hasExpectedContentType(url, response);
}

function isSafeStaticRequest(url) {
  return url.origin === self.location.origin
    && (STATIC_PATHS.has(url.pathname) || url.pathname.startsWith('/assets/'));
}

// Fetch + store one URL if (and only if) it comes back with the right
// content type. Failures are non-fatal: one missing icon must not abort
// the whole install the way cache.addAll() would.
async function precacheOne(cache, path) {
  try {
    const url = new URL(path, self.location.origin);
    const response = await fetch(url.href, { cache: 'no-cache' });
    if (!isCacheable(url, response)) return null;
    await cache.put(url.href, response.clone());
    return response;
  } catch {
    return null;
  }
}

// Find the hashed build assets for THIS deploy. index.html names the
// entry JS/CSS; the entry JS names lazy chunks (PDF viewer), which in
// turn name the pdf.js worker. Bounded BFS over same-origin /assets/.
async function discoverBuildAssets(indexResponse) {
  const found = new Set();
  const queue = [];
  const collect = (text, depth) => {
    const patterns = [
      /(?:src|href)="(\/assets\/[\w.-]+\.(?:js|mjs|css))"/g,
      /["'`](\/assets\/[\w.-]+\.(?:js|mjs|css))["'`]/g,
      /["'`]\.\/([\w.-]+\.(?:js|mjs))["'`]/g,
    ];
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const path = match[1].startsWith('/') ? match[1] : `/assets/${match[1]}`;
        if (!found.has(path) && found.size < 24) {
          found.add(path);
          if (depth < 3 && /\.(?:js|mjs)$/.test(path)) queue.push({ path, depth: depth + 1 });
        }
      }
    }
  };

  try { collect(await indexResponse.clone().text(), 0); } catch { return []; }

  while (queue.length) {
    const { path, depth } = queue.shift();
    try {
      const response = await fetch(new URL(path, self.location.origin).href, { cache: 'no-cache' });
      if (response.ok) collect(await response.text(), depth);
    } catch { /* asset precache below reports the real failure */ }
  }
  return [...found];
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    const statik = await caches.open(STATIC_CACHE);

    const [indexResponse] = await Promise.all([
      precacheOne(shell, '/index.html'),
      precacheOne(shell, '/offline.html'),
      ...STATIC_URLS.map((path) => precacheOne(statik, path)),
    ]);

    if (indexResponse) {
      const assets = await discoverBuildAssets(indexResponse);
      await Promise.all(assets.map((path) => precacheOne(statik, path)));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      // Drop old shells, but keep old static caches: their hashed asset
      // URLs are immutable and a still-open page from the previous
      // build may lazy-load from them. Poisoned entries in them are
      // rejected by the content-type check in the fetch handler.
      .filter((key) => key.startsWith('studyhub-')
        && key !== SHELL_CACHE
        && key !== STATIC_CACHE
        && !key.endsWith('-static')
        && !key.includes('-static-'))
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

async function offlineFallback() {
  const shell = await caches.match('/index.html', { cacheName: SHELL_CACHE });
  if (shell && hasExpectedContentType(new URL('/index.html', self.location.origin), shell)) {
    return shell;
  }
  const offline = await caches.match('/offline.html', { cacheName: SHELL_CACHE });
  if (offline) return offline;
  return new Response(
    '<!doctype html><html lang="en"><head><meta charset="UTF-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>StudyHub — Offline</title></head><body>'
    + '<h1>StudyHub</h1><p>You are offline. Please check your internet '
    + 'connection and try again.</p></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  // Range requests (PDF streaming) must go straight to the network;
  // caching a 206 partial response would corrupt later reads.
  if (request.headers.has('range')) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Page navigations: network first so students always get the newest
  // app. Offline, serve the cached public shell; the app itself still
  // requires login and live data before showing private material.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        // Only an extensionless SPA route returning real HTML may
        // refresh the cached shell — never an error page or a file.
        const isSpaRoute = !/\.[^/]+$/.test(url.pathname);
        if (isSpaRoute && isCacheable(new URL('/index.html', url.origin), response)) {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy));
        }
        return response;
      } catch {
        return offlineFallback();
      }
    })());
    return;
  }

  if (!isSafeStaticRequest(url)) return;

  const isBuildAsset = url.pathname.startsWith('/assets/');
  event.respondWith((async () => {
    const cache = await caches.open(STATIC_CACHE);
    // Exact URL match, query included: ?v=4 icons never serve a stale
    // ?v=3 entry, and hashed assets are unique per build.
    let cached = await cache.match(request);
    if (!cached) cached = await caches.match(request); // previous static caches
    if (cached && !hasExpectedContentType(url, cached)) {
      // Poisoned entry (e.g. HTML cached under a .js URL by an older
      // worker): evict it and fall through to the network.
      await cache.delete(request);
      cached = null;
    }

    if (isBuildAsset && cached) return cached; // immutable: cache-first

    const network = fetch(request)
      .then(async (response) => {
        if (isCacheable(url, response)) {
          await cache.put(request, response.clone());
        }
        return response;
      })
      .catch(() => cached || Response.error());

    // Icons/manifest: stale-while-revalidate. Build assets without a
    // cache entry: wait for the network.
    return cached || network;
  })());
});
