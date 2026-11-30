// public/sw.js — Service Worker : navigation + modules en réseau-first (une
// mise à jour = visible immédiatement), gros assets en cache-first.
const VERSION = 'oxide-v9';   // bump v2.3 : runtime de collision PAR match (plusieurs parties simultanées fiables), spawns par équipe côte à côte, dégâts d'impact sur TOUTES les grenades, armes spéciales retirées, CHAPEAUX (boutique + en jeu), invitations en partie fiables (WS dès le menu + panneau stylé), prédiction de mouvement exacte
const STATIC_CACHE = `${VERSION}-static`;
const PRECACHE = [
  '/', '/index.html', '/css/app.css', '/vendor/pixi.min.js', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png'
];
const CACHE_FIRST = ['/vendor/', '/icons/', '/css/'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    await cache.addAll(PRECACHE).catch(() => {});
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    for (const key of keys) if (key !== STATIC_CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api') || url.pathname === '/ws') return;
  if (url.origin !== location.origin) return;

  const cacheFirst = CACHE_FIRST.some(p => url.pathname.startsWith(p));
  if (cacheFirst) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC_CACHE);
      const hit = await cache.match(event.request);
      if (hit) return hit;
      try {
        const res = await fetch(event.request);
        if (res.ok) cache.put(event.request, res.clone());
        return res;
      } catch {
        return new Response('', { status: 504 });
      }
    })());
    return;
  }

  // réseau-first (/, modules /src, manifest) avec repli cache
  event.respondWith((async () => {
    const cache = await caches.open(STATIC_CACHE);
    try {
      const res = await fetch(event.request);
      if (res.ok) cache.put(event.request, res.clone());
      return res;
    } catch {
      const hit = await cache.match(event.request);
      if (hit) return hit;
      if (event.request.mode === 'navigate') {
        const idx = await cache.match('/');
        if (idx) return idx;
      }
      return new Response('', { status: 504 });
    }
  })());
});
