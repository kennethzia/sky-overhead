/*
 * Sky Overhead's service worker: keeps the app's own files and the star and coastline data on the device so the app
 * opens without a connection. The app's files are fetched fresh when online (so updates arrive) and from the saved
 * copy when not. Star and coastline files never change, so the saved copy is used first. Satellite lists are not
 * handled here: worker.js stores them itself, under CelesTrak's rules.
 */
const SHELL = 'sky-overhead-app-v1', DATA = 'sky-overhead-data';
const FILES = ['./', 'index.html', 'engine.js', 'worker.js', 'orbit.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('sky-overhead-app-') && k != SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, url = new URL(r.url);
  if (r.method != 'GET') return;
  if (url.origin == location.origin && !url.pathname.includes('/store/')) {
    e.respondWith(fetch(r).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put(r, copy)) }
      return res;
    }).catch(() => caches.match(r, {ignoreSearch: true}).then(m => m || caches.match('index.html'))));
  } else if (url.hostname == 'cdn.jsdelivr.net') {
    e.respondWith(caches.open(DATA).then(async c => {
      const hit = await c.match(r);
      if (hit) return hit;
      const res = await fetch(r);
      if (res.ok) c.put(r, res.clone());
      return res;
    }));
  }
});
