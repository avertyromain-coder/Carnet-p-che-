// Changer VERSION à chaque mise à jour. Les données (IndexedDB) ne sont jamais touchées ici.
const VERSION = 'carnet-1.0.0', TILES = 'tiles-v1';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'style.css', 'app.js', 'data.js', 'parser.js', 'db.js', 'services.js', 'voice.js', 'stats.js', 'backup.js', 'map.js', 'icon-192.png', 'icon-512.png', 'maskable-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('carnet-') && k !== VERSION).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('message', e => e.data === 'activate' && skipWaiting());
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) {
    e.respondWith(caches.open(VERSION).then(async c => await c.match(e.request, { ignoreSearch: true }) || fetch(e.request)));
  } else if (u.hostname === 'tile.openstreetmap.org') {
    // Seules les tuiles déjà consultées sont conservées (pas de téléchargement en masse).
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(e.request); if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok || r.type === 'opaque') { await c.put(e.request, r.clone()); const k = await c.keys(); if (k.length > 400) await c.delete(k[0]); }
      return r;
    }));
  }
});
