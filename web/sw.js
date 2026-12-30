const CACHE_NAME = 'orbitdesk-app-v7';
const SHELL_ASSETS = [
  '/app/',
  '/app/index.html',
  '/app/index.css',
  '/app/app.js',
  '/app/device.js',
  '/app/remote-input.js',
  '/app/remote-picture.js',
  '/app/remote-zoom.js',
  '/app/remote-typing.js',
  '/app/remote-sound.js',
  '/app/manifest.webmanifest',
  '/app/assets/icon-192.png',
  '/app/assets/icon-512.png',
  '/app/assets/icon.svg',
  '/app/vendor/base.css',
  '/app/vendor/fonts/archivo-latin-wdth-normal.woff2',
  '/app/vendor/xterm.css',
  '/app/vendor/xterm.mjs',
  '/app/vendor/addon-fit.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/app')) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws') || url.pathname.startsWith('/relay')) return;

  // Network-first so code updates arrive immediately while still supporting offline shell fallback.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('/app/index.html')))
  );
});
