/*
 * Clears up after the single app that used to cover the whole site. It has been
 * replaced by the apps in /electronics/, /data/, /radio/ and /all/.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("nomdetom-tools-")) await caches.delete(name);
      }
      await self.registration.unregister();
    })(),
  );
});
