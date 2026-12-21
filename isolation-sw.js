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
  }).catch(error => {
    if (request.mode !== "navigate") throw error;
    return new Response(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Shadow Code · Offline</title>
      <style>body{background:#020617;color:#dbeafe;font:16px system-ui;max-width:28rem;margin:20vh auto;padding:24px}a{color:#67e8f9}</style>
      <h1>Shadow Code</h1><p>Reconnect to open your workspace. The terminal needs an internet connection.</p>
      <a href="./">Try again</a>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }));
});
