const V = 'isd-v8', SHELL = ['./', './styles.css', './app.js', './store.js', './map.js', './facts.js', './search.js', './trailmaps.js', './pull.js', './vendor/leaflet.js', './vendor/leaflet.css', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './data/latest.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('isd-') && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Network first, so an online visit always gets today's report; the saved copy covers no signal.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return;
  // Resort trail maps the user saved live in their own cache, which app updates never clear.
  if (u.origin !== location.origin) { if (e.request.destination === 'image' && u.hostname !== 'tile.openstreetmap.org') e.respondWith(caches.open('trailmaps-v1').then(c => c.match(u.href)).then(hit => hit ?? fetch(e.request))); return; }
  const key = e.request.mode === 'navigate' ? './' : u.origin + u.pathname;
  e.respondWith((async () => {
    const c = await caches.open(V);
    try { const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000); const r = await fetch(u.href, { cache: 'no-cache', signal: ctl.signal }); clearTimeout(t); if (!r.ok) throw new Error(r.status); await c.put(key, r.clone()); return r; }
    catch { const hit = await c.match(key); if (!hit) return Response.error(); const h = new Headers(hit.headers); h.set('x-saved-copy', '1'); return new Response(await hit.blob(), { headers: h }); }
  })());
});
