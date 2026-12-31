/*
 * Offline copies of the site, following MDN's service worker pattern:
 * https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Caching
 *
 * Only registered when someone presses "Save for offline" on the index.
 * New tools need no change here: the list comes from the links on the index.
 */

// Change this when a shared file is added or removed.
const VERSION = "v1";
const CACHE_PREFIX = "nomdetom-tools-";
const CACHE_NAME = CACHE_PREFIX + VERSION;
const APP_STATIC_RESOURCES = [
  "index.html",
  "directory-override.css",
  "unit-conversion-formulas.js",
  "unit-conversion-custom-units.js",
  "manifest.webmanifest",
  "app-icon-192.png",
  "app-icon-512.png",
];
const NETWORK_TIMEOUT_SECONDS = 3;
const BASE = new URL("./", self.location).pathname;

// On install, cache the shared files and every tool the index links to
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const fresh = (file) => new Request(BASE + file, { cache: "reload" });
      await cache.addAll(APP_STATIC_RESOURCES.map(fresh));
      const index = await (await cache.match(BASE + "index.html")).text();
      const links = index.matchAll(/href="(?:\.\/)?([\w-]+\.html)["#?]/g);
      const tools = new Set(Array.from(links, (link) => link[1]));
      // One broken link shouldn't stop the rest being saved.
      await Promise.allSettled(Array.from(tools, (file) => cache.add(fresh(file))));
      await self.skipWaiting();
    })(),
  );
});

// On activate, delete old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

// Fetches the current file and saves it for next time
async function refresh(path) {
  const response = await fetch(path, { cache: "no-cache" });
  if (response.ok && (await caches.has(CACHE_NAME))) {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(path, response.clone());
  }
  return response;
}

async function findSaved(path) {
  return caches.match(path, { cacheName: CACHE_NAME });
}

// Pages: the newest version, or the saved one if offline or too slow
async function networkFirst(path, network) {
  const saved = await findSaved(path);
  if (!saved) return network;
  const timeout = new Promise((resolve) => {
    setTimeout(() => resolve(saved), NETWORK_TIMEOUT_SECONDS * 1000);
  });
  const newest = network.then(
    (response) => (response.ok ? response : saved),
    () => saved,
  );
  return Promise.race([newest, timeout]);
}

// Scripts, styles and icons: the saved one at once, refreshed for next time
async function cacheFirstWithRefresh(path, network) {
  return (await findSaved(path)) || network;
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  const path = url.pathname === BASE ? BASE + "index.html" : url.pathname;
  // Only this site's own files: other projects share the address in folders.
  const file = path.startsWith(BASE) ? path.slice(BASE.length) : "";
  const isPage = /^[\w-]+\.html$/.test(file);
  if (!isPage && !APP_STATIC_RESOURCES.includes(file)) return;

  const network = refresh(path);
  event.waitUntil(network.catch(() => {}));
  event.respondWith(
    isPage ? networkFirst(path, network) : cacheFirstWithRefresh(path, network),
  );
});
