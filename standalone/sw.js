/*
 * Spectra service worker: makes the app installable and usable with a weak signal.
 * - App files: network first, so updates show up right away; the saved copy is used offline.
 * - Cover art and fonts: saved the first time they load, then served from the saved copy.
 * - Spotify API calls are never cached here (the app keeps its own offline copy of your library).
 */
const APP = 'spectra-app-v1', MEDIA = 'spectra-media-v1';
const SHELL = ['./', 'index.html', 'mini-dc.js', 'spotify.js', 'spotify-config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== APP && k !== MEDIA).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.origin === self.location.origin) {
    // no-cache: always ask GitHub Pages for the newest copy instead of the phone's 10-minute HTTP cache
    e.respondWith(fresh(req).then((res) => {
      if (res.ok && !url.search.includes('code=')) { const copy = res.clone(); caches.open(APP).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
    return;
  }
  if (/(^|\.)scdn\.co$|spotifycdn\.com$|fonts\.(googleapis|gstatic)\.com$/.test(url.hostname) && !/sdk\.scdn\.co/.test(url.hostname)) {
    e.respondWith(caches.open(MEDIA).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') { c.put(req, res.clone()); trim(c); }
      return res;
    }))));
  }
});
function fresh(r) { try { return fetch(r, { cache: 'no-cache' }); } catch (e) { return fetch(r); } }
let trimming = false;
async function trim(c) {
  if (trimming) return; trimming = true;
  try { const keys = await c.keys(); for (const k of keys.slice(0, Math.max(0, keys.length - 600))) await c.delete(k); } finally { trimming = false; }
}
