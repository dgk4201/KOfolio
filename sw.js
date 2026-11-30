const CACHE = 'folio-reader-v14';
const shell = [
  './index.html', './style.css?v=12', './app.js?v=14', './formats.js?v=8', './storage.js?v=7', './manifest.webmanifest?v=8',
  './pagination.js?v=9', './reader-settings.js?v=9', './epub-style.js', './pdf-layout.js', './dictionary.js?v=4',
  './assets/classics.json', './assets/icon-192.png', './assets/icon-512.png',
  './assets/newsreader.woff2', './assets/dm-sans.woff2',
  './vendor/fflate/index.js', './vendor/pdf/pdf.min.mjs', './vendor/pdf/pdf.worker.min.mjs'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(shell);
    const dictionary = [...'abcdefghijklmnopqrstuvwxyz_'].map(letter => './assets/dictionary/' + letter + '.json');
    for (let offset = 0; offset < dictionary.length; offset += 6) {
      await cache.addAll(dictionary.slice(offset, offset + 6));
    }
    try {
      const list = await fetch('./offline-pdf.json').then(response => response.json());
      for (let offset = 0; offset < list.length; offset += 12) {
        await cache.addAll(list.slice(offset, offset + 12));
      }
    } catch (error) {
      console.warn('Additional PDF fonts will be cached when used', error);
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('folio-reader-') && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.status >= 500) return (await caches.match('./index.html')) ?? response;
        return response;
      } catch {
        return (await caches.match('./index.html')) ?? Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const stored = await cache.match(request);
    if (stored) return stored;
    const response = await fetch(request);
    if (response.ok && !response.redirected) await cache.put(request, response.clone());
    return response;
  })());
});
