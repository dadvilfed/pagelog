/* Pagelog service worker: offline app shell. Network-first for the app's own files so updates
   arrive as soon as you're online; cached copy when offline. Book APIs and covers are never cached here. */
const CACHE = 'pagelog-v5';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/actions.js', './js/api.js', './js/charts.js', './js/icons.js', './js/images.js', './js/isbn.js', './js/scanner.js', './js/stats.js', './js/store.js', './js/ui.js',
  './js/views/add.js', './js/views/book.js', './js/views/collection.js', './js/views/editions.js', './js/views/home.js', './js/views/library.js',
  './js/views/settings.js', './js/views/sheets.js', './js/views/stats.js',
  './fonts/figtree-latin-wght-normal.woff2', './fonts/figtree-latin-ext-wght-normal.woff2',
  './fonts/fraunces-latin-opsz-normal.woff2', './fonts/fraunces-latin-opsz-italic.woff2',
  './fonts/fraunces-latin-ext-opsz-normal.woff2', './fonts/fraunces-latin-ext-opsz-italic.woff2',
  './icons/icon-192.png', './icons/icon-512.png', './icons/favicon-64.png', './vendor/zxing.min.js'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;   // APIs & covers: straight to network
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      // revalidate with the server every time, so a new version shows up on the next launch
      const res = e.request.mode === 'navigate' ? await fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : await fetch(e.request, { cache: 'no-cache' });
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' ? cache.match('./index.html') : Response.error());
    }
  })());
});
