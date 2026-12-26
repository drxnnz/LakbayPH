/* Lakbay PH service worker.
   - Navigations: network-first, cached shell when offline.
   - Same-origin assets: stale-while-revalidate, so a deploy lands on the
     next load without breaking offline play.
   - Boundary JSON is cached as it is opened.
   Bump VERSION when the shell changes substantially. */

const VERSION = "lakbay-v56";

const SHELL = [
  "./",
  "./index.html",
  "./app.css",
  "./manifest.webmanifest",
  "./js/app.js",
  "./js/data.js",
  "./js/geo.js",
  "./js/map.js",
  "./js/quiz.js",
  "./js/store.js",
  "./vendor/topojson-client.min.js",
  "./assets/fonts/inter-latin.woff2",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./data/ncr-cities.geo.json"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(VERSION)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== VERSION).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

/** @param {Request} request @param {Response} response */
function cachePut(request, response) {
  if (!response.ok) return;
  const copy = response.clone();
  caches.open(VERSION).then(cache => cache.put(request, copy));
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(response => { cachePut(request, response); return response; })
        .catch(() => caches.match(request).then(hit => hit || caches.match("./index.html")))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(cached => {
      const network = fetch(request)
        .then(response => { cachePut(request, response); return response; })
        .catch(() => cached);
      return cached || network;
    })
  );
});
