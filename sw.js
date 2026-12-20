/* 枪战对决 PWA 缓存：核心页网络优先（保证每次都是最新版），其余缓存优先，断网也能进 */
const CACHE = 'gunfight-core-v2999';
const CORE = ['./', './index.html', './manifest.json', './version.json', './icon.svg'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE).catch(() => {})));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // 云端/mqtt 一律直连，不缓存
  const core = /\/(index\.html)?$|\/version\.json$|\/manifest\.json$|\/icon\.svg$/.test(url.pathname);
  if (core) {
    e.respondWith(
      fetch(req, { cache: 'no-store' }).then((r) => {
        const cp = r.clone();
        caches.open(CACHE).then((c) => c.put(req, cp)).catch(() => {});
        return r;
      }).catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
    );
  } else {
    e.respondWith(caches.match(req).then((r) => r || fetch(req)));
  }
});
