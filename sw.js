/*
 * Offline copies of the site, following MDN's service worker pattern:
 * https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Caching
 *
 * Only registered by app.html: when someone asks, or when the installed app is
 * first opened. This saves the app's own files. app.html saves the tools in the
 * groups people choose, so new tools need no change here.
 */

// Change this when a shared file is added or removed.
const VERSION = "v2";
const CACHE_PREFIX = "nomdetom-tools-";
const CACHE_NAME = CACHE_PREFIX + VERSION;
const TOOLS_CACHE = CACHE_PREFIX + "pages"; // filled by app.html
const APP_STATIC_RESOURCES = [
  "app.html",
  "index.html",
  "directory-override.css",
  "unit-conversion-formulas.js",
  "unit-conversion-custom-units.js",
  "manifest.webmanifest",
  "app-icon-192.png",
  "app-icon-512.png",
];
const NETWORK_TIMEOUT_SECONDS = 1;
const BASE = new URL("./", self.location).pathname;

const fresh = (file) => new Request(BASE + file, { cache: "reload" });

async function saveApp() {
  const cache = await caches.open(CACHE_NAME);
  await cache.addAll(APP_STATIC_RESOURCES.map(fresh));
}

// On install, cache the app's own files
self.addEventListener("install", (event) => {
  event.waitUntil(saveApp().then(() => self.skipWaiting()));
});

// Saving again straight after removing revives this worker without an install, so
// app.html asks for the files instead.
self.addEventListener("message", (event) => {
  if (event.data !== "save-app") return;
  const reply = (saved) => event.ports[0].postMessage(saved);
  event.waitUntil(saveApp().then(() => reply(true), () => reply(false)));
});

// The first version kept the tools with the app's files. Keep them when updating:
// there may be no connection to fetch them again.
async function keepTools(oldName) {
  const old = await caches.open(oldName);
  const tools = await caches.open(TOOLS_CACHE);
  for (const request of await old.keys()) {
    const file = new URL(request.url).pathname.slice(BASE.length);
    if (!file.endsWith(".html") || APP_STATIC_RESOURCES.includes(file)) continue;
    if (!(await tools.match(request))) await tools.put(request, await old.match(request));
  }
}

// On activate, delete old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = (await caches.keys())
        .filter((name) => name.startsWith(CACHE_PREFIX))
        .filter((name) => name !== CACHE_NAME && name !== TOOLS_CACHE);
      for (const name of names) {
        await keepTools(name).catch(() => {});
        await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

async function findSaved(path) {
  return (
    (await caches.match(path, { cacheName: CACHE_NAME })) ||
    (await caches.match(path, { cacheName: TOOLS_CACHE }))
  );
}

// Fetches the current file, and updates the saved one if there is one
async function refresh(path) {
  const response = await fetch(path, { cache: "no-cache" });
  if (response.ok) {
    for (const name of [CACHE_NAME, TOOLS_CACHE]) {
      if (await caches.match(path, { cacheName: name })) {
        await (await caches.open(name)).put(path, response.clone());
      }
    }
  }
  return response;
}

// Pages: the newest version, or the saved one if offline or too slow. A tool that
// wasn't saved gets the app menu, which explains, but only when someone opens it:
// app.html must not save the menu under the tool's name.
async function networkFirst(path, network, isVisit) {
  const saved = await findSaved(path);
  if (!saved) {
    return network.catch(
      async () => (isVisit && (await findSaved(BASE + "app.html"))) || Response.error(),
    );
  }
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
    isPage
      ? networkFirst(path, network, event.request.mode === "navigate")
      : cacheFirstWithRefresh(path, network),
  );
});
