/*
 * Lets the Sky Overhead page run with no Java app behind it: the sums and downloads happen in worker.js, address
 * search goes straight to OpenStreetMap, star and coastline files come from the jsDelivr CDN, and sw.js keeps a copy
 * of everything so the app opens offline. The page uses window.SkyEngine when it exists, and its own server otherwise.
 */
(function () {
  'use strict';
  const base = document.currentScript.src;
  const worker = new Worker(new URL('worker.js', base));
  const waiting = new Map();
  let next = 0;
  worker.onmessage = e => {
    const {id, ok, value, error} = e.data, w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    ok ? w.resolve(value) : w.reject(new Error(error));
  };
  worker.onerror = e => { for (const w of waiting.values()) w.reject(new Error(e.message || 'worker')); waiting.clear() };
  const call = (op, ...args) => new Promise((resolve, reject) => { const id = ++next; waiting.set(id, {resolve, reject}); worker.postMessage({id, op, args}) });

  // Address search through OpenStreetMap Nominatim: one request a second at most, answers remembered for this visit.
  const places = new Map();
  let queue = Promise.resolve(), lastPlace = 0;
  function place(q) {
    const k = q.trim().toLowerCase();
    if (!k || k.length > 300) return Promise.reject(new Error('bad'));
    if (places.has(k)) return Promise.resolve(places.get(k));
    const job = queue.then(async () => {
      const wait = lastPlace + 1100 - Date.now();
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      lastPlace = Date.now();
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=' + encodeURIComponent(q.trim()), {credentials: 'omit'});
      if (!r.ok) throw new Error('lookup ' + r.status);
      const a = await r.json(); places.set(k, a); return a;
    });
    queue = job.catch(() => {});
    return job;
  }

  const SKYDATA = 'https://cdn.jsdelivr.net/npm/d3-celestial@0.7.35/data/', LAND = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-110m.json';
  const data = n => fetch(n == 'land-110m.json' ? LAND : SKYDATA + n, {credentials: 'omit'}).then(r => r.ok ? r.json() : Promise.reject(new Error('data ' + r.status)));

  window.SkyEngine = {
    sky: (lat, lon, t, step) => call('sky', lat, lon, t, step),
    space: (t, step) => call('space', t, step),
    catalog: () => call('catalog'),
    track: (id, lat, lon, t) => call('track', id, lat, lon, t),
    retry: () => call('retry'),
    place, data,
    stopped: 'Something went wrong in this page. Reload it to start again.'
  };

  // Installable: a manifest for "Install app" / "Add to Home screen", and a service worker for working offline.
  const link = document.createElement('link'); link.rel = 'manifest'; link.href = new URL('manifest.webmanifest', base).href; document.head.append(link);
  const theme = document.createElement('meta'); theme.name = 'theme-color'; theme.content = '#182c3f'; document.head.append(theme);
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register(new URL('sw.js', base)).catch(() => {}));
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});   // ask the browser not to clear the saved lists
})();
