/* Auto PDF Splitter — offline cache + share target */
const CACHE = 'pdf-splitter-pro-v10';
const FILES = ['./', './index.html', './config.js', './accounts.js', './auth.html', './manifest.webmanifest', './icon-192.png', './icon-512.png',
  './privacy.html', './terms.html', './refund.html', './contact.html'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== 'shared-file').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // A PDF shared to the app from another Android app
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      try {
        const form = await e.request.formData();
        const file = form.get('pdf');
        if (file && file.size) {
          const c = await caches.open('shared-file');
          await c.put('shared-pdf', new Response(file, { headers: { 'x-name': encodeURIComponent(file.name || 'shared.pdf'), 'content-type': 'application/pdf' } }));
        }
      } catch (err) {}
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // App shell: network first (so updates arrive), cache when offline
  e.respondWith(
    // always ask the server (revalidate) so a new upload shows up at once
    fetch(e.request, { cache: 'no-cache' }).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
  );
});
