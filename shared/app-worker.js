/*
 * The service worker behind the four apps. Each app folder has a small sw.js that
 * loads this, because a worker only looks after the folder it's in.
 *
 * app.js decides what is saved. This serves it: the newest version when there's a
 * quick connection, or else the saved one.
 *
 * The overall app has no tools of its own. Its worker shows /radio/x.html as
 * /all/radio/x.html, so the tool stays in that app without a second copy.
 */
const APP = new URL("./", self.location).pathname; // such as "/radio/"
const IS_OVERALL = APP === "/all/";
const CACHE_NAME = "nomdetom-app-" + APP.split("/")[1]; // also in app.js
const NETWORK_TIMEOUT_SECONDS = 1;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Where a file really is
function realPath(path) {
  if (path.endsWith("/")) path += "index.html";
  if (!IS_OVERALL || !path.startsWith(APP)) return path;
  const rest = path.slice(APP.length);
  if (rest.endsWith("/manifest.webmanifest")) return APP + "manifest.webmanifest";
  return rest.includes("/") || rest === "directory-override.css" ? "/" + rest : path;
}

// Only this site's own files: other projects share the address in folders
function isOurs(path) {
  return /^\/(?:(?:all|data|electronics|radio|shared)\/[\w-]+\.\w+|index\.html|directory-override\.css)$/.test(path);
}

const findSaved = (path) => caches.match(path, { cacheName: CACHE_NAME });

// Fetches the current file, and updates the saved one if there is one
async function refresh(path) {
  const response = await fetch(path, { cache: "no-cache" });
  if (response.ok && (await findSaved(path))) {
    await (await caches.open(CACHE_NAME)).put(path, response.clone());
  }
  return response;
}

// As if the file were at the address that was asked for
async function asOwn(response) {
  const { status, statusText, headers } = response;
  return new Response(await response.blob(), { status, statusText, headers });
}

async function answer(path, network, isVisit) {
  const saved = await findSaved(path);
  if (!saved) {
    return network.catch(() =>
      // A tool that wasn't saved: the menu explains.
      isVisit && path !== APP + "index.html"
        ? Response.redirect(APP + "?not-saved")
        : Response.error(),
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

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  const path = realPath(url.pathname);
  if (!isOurs(path)) return;

  const isVisit = event.request.mode === "navigate";
  if (IS_OVERALL && isVisit && /^\/(data|electronics|radio)\/index\.html$/.test(path)) {
    // "Back to index" goes to this app's menu, not the other app's.
    event.respondWith(Response.redirect(APP));
    return;
  }
  const network = refresh(path);
  event.waitUntil(network.catch(() => {}));
  const reply = answer(path, network, isVisit);
  const isShown = isVisit && IS_OVERALL && !path.startsWith(APP);
  event.respondWith(isShown ? reply.then((r) => (r.type === "error" || r.status >= 300 ? r : asOwn(r))) : reply);
});
