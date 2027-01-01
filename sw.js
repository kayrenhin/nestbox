/* Keeps the app working without signal. Change the version whenever any file changes. */
const V = 'nestbox-23', FILES = ['./', 'index.html', 'app.js', 'leaflet.js', 'leaflet.css', 'qr.js', 'logic.js', 'vbs.js', 'vbs-template.js', 'example.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => Promise.all(FILES.map(async f => {
  const r = await fetch(f, { cache: 'reload' }); if (!r.ok) throw new Error(f + ' ' + r.status); await c.put(new URL(f, self.registration.scope).href, r);
}))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('nestbox-') && x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  /* Opening any address in the app gives the saved page, whatever follows the folder name */
  const key = e.request.mode === 'navigate' ? self.registration.scope : u.origin + u.pathname;
  e.respondWith(caches.open(V).then(c => c.match(key)).then(r => r || fetch(e.request)));
});
