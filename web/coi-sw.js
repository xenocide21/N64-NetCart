// The fast emulator core needs SharedArrayBuffer, which browsers only give to
// a page served with these two headers. Where the server does not send them,
// this service worker adds them, once the game has a tab of its own (inside
// another site's page only that site can allow it).
"use strict";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.cache === "only-if-cached" && e.request.mode !== "same-origin") return;
  if (new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (!r.status) return r;
    const h = new Headers(r.headers);
    h.set("Cross-Origin-Opener-Policy", "same-origin");
    h.set("Cross-Origin-Embedder-Policy", "require-corp");
    return new Response([204, 205, 304].includes(r.status) ? null : r.body, { status: r.status, statusText: r.statusText, headers: h });
  }));
});
