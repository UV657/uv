/* 枪战对决 PWA 缓存 v2.9.111：核心页网络优先 + 503 自动重试 + 缓存兜底；版本化脚本缓存优先；绝不把 5xx/503 错误页写进缓存 */
const CACHE = 'gunfight-core-v3010';
const VER = '2.9.111';
const CORE = ['./index.html', './manifest.json', './version.json', './icon.svg',
  './game-mqtt.js?v=v' + VER, './game-main.js?v=v' + VER, './game-boot.js?v=v' + VER, './game-lan.js?v=v' + VER];
const RETRY_MS = [0, 350, 900];
function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
function isRetryable(res){ return !res || res.status >= 500 || res.status === 429 || res.status === 408; }
async function fetchWithRetry(req, init){
  let lastErr = null, lastRes = null;
  for(let i = 0; i < RETRY_MS.length; i++){
    if(RETRY_MS[i]) await sleep(RETRY_MS[i]);
    try{
      const r = await fetch(req, init || {});
      if(!isRetryable(r)) return r;
      lastRes = r;
    }catch(e){ lastErr = e; }
  }
  if(lastRes) return lastRes;
  throw lastErr || new Error('network error');
}
async function storeOk(cache, key, res){
  if(!res || !res.ok || res.status !== 200) return;
  try{ await cache.put(key, res.clone()); }catch(e){}
}
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 逐个缓存并重试：GitHub Pages 偶发 503 时不会因为一个资源失败就丢掉整包缓存
    for(const u of CORE){
      try{
        const r = await fetchWithRetry(new Request(u, { cache: 'no-store' }), { cache: 'no-store' });
        await storeOk(cache, u, r);
      }catch(e){}
    }
  })());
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
  const isNav = req.mode === 'navigate' || /\/(index\.html)?$/.test(url.pathname);
  const isVersion = /\/version\.json$/.test(url.pathname);
  const isCore = isNav || isVersion || /\/manifest\.json$|\/icon\.svg$/.test(url.pathname);
  if (isCore) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      let net = null;
      try { net = await fetchWithRetry(req, { cache: 'no-store' }); } catch (err) {}
      if (net && net.ok) {
        if (isNav) await storeOk(cache, './index.html', net);
        else if (isVersion) await storeOk(cache, './version.json', net);
        else await storeOk(cache, req.url, net);
        return net;
      }
      // 网络失败或 5xx/503：用上一份成功缓存兜底，绝不把错误页当成新页面缓存
      let cached = null;
      if (isNav) cached = await cache.match('./index.html');
      else if (isVersion) cached = await cache.match('./version.json');
      else cached = await cache.match(req, { ignoreSearch: true });
      if (!cached && isNav) cached = await cache.match('./');
      if (cached) return cached;
      return net || Response.error();
    })());
    return;
  }
  // 版本化脚本/静态资源：精确匹配缓存（不同 ?v= 版本不会串），未命中则网络下载（失败自动重试）并写回
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // 加载器会带 ?v=版本&h=哈希，预缓存用的是 ?v=v版本；同版本缓存按忽略查询参数匹配，离线回退本机脚本才能命中
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    let net = null;
    try { net = await fetchWithRetry(req); } catch (err) {}
    if (net && net.ok) {
      await storeOk(cache, req, net);
      return net;
    }
    return net || Response.error();
  })());
});
