const CACHE_NAME = 'so-suc-khoe-tu-quan-v8';
const APP_SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg'];
const SAME_ORIGIN = self.location.origin;

function isCacheableAppRequest(request) {
  const url = new URL(request.url);
  return url.origin === SAME_ORIGIN && (url.pathname.endsWith('/') || url.pathname.endsWith('.html') || url.pathname.endsWith('.js') || url.pathname.endsWith('.css') || url.pathname.endsWith('.svg') || url.pathname.endsWith('.webmanifest') || url.pathname.endsWith('.woff2'));
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || !isCacheableAppRequest(event.request)) return;
  event.respondWith(
    fetch(event.request).then((response) => {
      if (response.ok) void caches.open(CACHE_NAME).then((cache) => cache.put(event.request, response.clone()));
      return response;
    }).catch(() => caches.match(event.request).then((cached) => cached || caches.match('./index.html'))),
  );
});
