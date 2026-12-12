/* 枪战对决：本站已迁移到 https://gunfight.go.altare.global/
   这个 worker 只做一件事——把老缓存全部删掉，别让访问者继续看到迁移前的版本。 */
const CACHE_TAG = 'gunfight-moved-2967';
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.clients.claim();
    const list = await self.clients.matchAll({ type: 'window' });
    list.forEach((c) => { try { c.navigate(c.url); } catch (err) {} });
  })());
});
/* 一律走网络：本站只留跳转页，不缓存任何东西 */
self.addEventListener('fetch', (e) => { e.respondWith(fetch(e.request).catch(() => caches.match(e.request))); });
