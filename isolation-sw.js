// GitHub Pages cannot set these headers. Pass through without caching.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const { request } = event;
  if (!request.url.startsWith(self.registration.scope)) return;
  if (!["document", "worker", "sharedworker"].includes(request.destination)) return;
  event.respondWith(fetch(request).then(response => {
    const headers = new Headers(response.headers);
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    headers.set("Cross-Origin-Embedder-Policy", "require-corp");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }));
});
