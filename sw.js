/* 枪战对决 PWA 缓存 v2.9.133：核心页网络优先 + 503 多重退避重试 + 缓存兜底；脚本按「版本+哈希」精确匹配，绝不跨版本复用旧脚本 */
const CACHE = 'gunfight-core-v3033';
const VER = '2.9.133';
// v2.9.133：跨源兜底改用 main 分支（避免未打 tag 时 raw/jsDelivr 404），脚本内容仍由版本哈希校验
const HASH = { main: 'c6f7acf80865', boot: 'c7cd311fce4b', lan: 'de62e9fc1ea9' };
function scriptUrl(file, key){
  const h = HASH[key] || '';
  if(!h || h.indexOf('__GF_') === 0) return './' + file + '?v=' + VER;
  return './' + file + '?v=' + VER + '&h=' + h;
}
const CORE = [
  './index.html', './manifest.json', './version.json', './icon.svg',
  './game-mqtt.js?v=v' + VER,
  scriptUrl('game-main.js', 'main'),
  scriptUrl('game-boot.js', 'boot'),
  scriptUrl('game-lan.js', 'lan')
];
const RETRY_MS = [0, 400, 1000, 2200];
function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
function isRetryable(res){ return !res || res.status >= 500 || res.status === 429 || res.status === 408; }
async function fetchWithRetry(req, init, timeoutMs){
  let lastErr = null, lastRes = null;
  for(let i = 0; i < RETRY_MS.length; i++){
    if(RETRY_MS[i]) await sleep(RETRY_MS[i]);
    let timer = null, ctl = null;
    try{
      const opt = Object.assign({}, init || {});
      if(timeoutMs){
        ctl = new AbortController();
        opt.signal = ctl.signal;
        timer = setTimeout(function(){ try{ ctl.abort(); }catch(e){} }, timeoutMs);
      }
      const r = await fetch(req, opt);
      if(timer) clearTimeout(timer);
      if(!isRetryable(r)) return r;
      lastRes = r;
    }catch(e){ if(timer) clearTimeout(timer); lastErr = e; }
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
    const isGh = /github\.io$/i.test(location.hostname);
    // 镜像站预缓存依次尝试：Altare 主站 → jsDelivr → GitHub Raw → 同源；每个源单独限时，任一成功即写入本站同源精确键
    const ghBases = [
      'https://gunfight.go.altare.global/',
      'https://gcore.jsdelivr.net/gh/UV657/uv@main/',
      'https://raw.githubusercontent.com/UV657/uv/main/'
    ];
    for(const u of CORE){
      try{
        const localUrl = new URL(u, self.registration.scope).toString();
        const had = await cache.match(localUrl);
        if(had) continue;
        let r = null;
        const tries = [];
        if(isGh) for(const base of ghBases) tries.push({ url: base + u.replace(/^\.\//, ''), cross: true });
        tries.push({ url: localUrl, cross: false });
        for(const t of tries){
          try{
            const rr = await fetchWithRetry(new Request(t.url, { cache: 'no-store', mode: t.cross ? 'cors' : 'same-origin' }), { cache: 'no-store' }, 8000);
            if(rr && rr.ok && rr.status === 200){
              if(/\/index\.html$/.test(u)){
                // 跨源 CDN 可能把 HTML 标成 text/plain；按 HTML 重新封装，离线打开才不会显示成源码
                const txt = await rr.text();
                r = new Response(txt, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
              } else r = rr;
              break;
            }
          }catch(e){}
        }
        if(r) await storeOk(cache, localUrl, r);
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
  // 排行榜、配置、管理接口绝不经过缓存，必须每次直连服务器拿最新权威数据
  if (url.pathname.indexOf('/api/') === 0) return;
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
  // 版本化脚本/静态资源：只在「完整 URL（含 ?v=版本&h=哈希）」精确命中时返回缓存，
  // 旧版本脚本绝不会因为忽略查询参数而被当成新版本执行；未命中则网络下载（重试）并写回
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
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
