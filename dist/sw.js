// Jump Trace offline support. The app shell is fetched fresh when online and
// served from cache when offline. The pose tracker and its model are versioned
// files, so they are cached the first time they load and reused afterwards.
const SHELL = 'jump-trace-shell-v1';
const TRACKER = 'jump-trace-tracker-v1';
const shellFiles = ['./', './index.html', './app.js', './style.css', './favicon.svg', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(shellFiles)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('jump-trace-') && key !== SHELL && key !== TRACKER).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  const tracker = (url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('/@mediapipe/tasks-vision@')) ||
    (url.hostname === 'storage.googleapis.com' && url.pathname.startsWith('/mediapipe-models/'));
  if (tracker) {
    event.respondWith(caches.open(TRACKER).then(async cache => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok) void cache.put(request, response.clone());
      return response;
    }));
    return;
  }
  // Library videos and pose files are large and optional, so they are left to the network.
  if (url.origin !== self.location.origin || url.pathname.includes('/dataset/')) return;
  event.respondWith(fetch(request).then(response => {
    if (response.ok) { const copy = response.clone(); void caches.open(SHELL).then(cache => cache.put(request, copy)); }
    return response;
  }).catch(async () => (await caches.match(request, { ignoreSearch: true })) ?? (await caches.match('./index.html')) ?? Response.error()));
});
