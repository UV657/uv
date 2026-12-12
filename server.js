/* 枪战对决 · 静态服务器（零依赖，Node 18+）
 * 用途：在 Altare 的 Node 模板里直接跑起来，把 public/ 里的单文件游戏发给玩家。
 * 关键点：
 *  1) index.html / version.json / sw.js 绝不强缓存，否则玩家永远拿不到新版本；
 *  2) 其余静态资源带 ETag + max-age，省流量；
 *  3) 文本资源走 gzip（index.html 1.1MB → 约 200KB），首屏快很多；
 *  4) 默认 MIME 里补上 .webmanifest/.svg/.json；
 *  5) 监听 process.env.PORT / SERVER_PORT / 命令行参数（Altare 各面板注入的变量名不同），默认 3000。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.join(__dirname, 'public');
const ARG_PORT = Number(process.env.npm_config_port || (process.argv[2] || 0));
const PORT = Number(process.env.PORT || process.env.SERVER_PORT || ARG_PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};
// 这些文件必须每次回源：版本号、Service Worker、入口页
const NO_CACHE = new Set(['index.html', 'version.json', 'sw.js', 'manifest.json']);

const gzipCache = new Map(); // path -> {etag, buf}

function resolveSafe(urlPath) {
  let p = decodeURIComponent(urlPath.split('?')[0]);
  if (p === '/' || p === '') p = '/index.html';
  const abs = path.join(ROOT, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!abs.startsWith(ROOT)) return null;
  return abs;
}

function etagOf(buf) {
  return '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"';
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end('Method Not Allowed');
  }
  let abs = resolveSafe(req.url || '/');
  if (!abs) { res.writeHead(400); return res.end('Bad Request'); }

  // 目录 → index.html
  try {
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) abs = path.join(abs, 'index.html');
  } catch (e) { /* ignore */ }

  let buf;
  try { buf = fs.readFileSync(abs); }
  catch (e) {
    // SPA 兜底：找不到就回首页（只对无扩展名的路径，避免把 sw.js 之类也吞掉）
    if (!path.extname(abs)) {
      try { abs = path.join(ROOT, 'index.html'); buf = fs.readFileSync(abs); }
      catch (e2) { res.writeHead(404); return res.end('Not Found'); }
    } else {
      res.writeHead(404); return res.end('Not Found');
    }
  }

  const name = path.basename(abs);
  const ext = path.extname(abs).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const etag = etagOf(buf);
  const isText = /^(text\/|application\/(json|manifest\+json)|image\/svg)/.test(type);
  const acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');

  const headers = {
    'Content-Type': type,
    ETag: etag,
    'Cache-Control': NO_CACHE.has(name) ? 'no-cache, must-revalidate' : 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
    // 游戏要全屏、要触摸、要麦克风以外的都不需要；这里只放自己用的权限
    'Referrer-Policy': 'no-referrer',
  };
  if (acceptsGzip && isText && buf.length > 1024) headers['Content-Encoding'] = 'gzip';
  headers['Vary'] = 'Accept-Encoding';

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }

  const body = (headers['Content-Encoding'] === 'gzip')
    ? gzipBuf(abs, buf)
    : buf;
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  res.end(body);
});

function gzipBuf(abs, buf) {
  const c = gzipCache.get(abs);
  if (c && c.etag === etagOf(buf)) return c.buf;
  const gz = zlib.gzipSync(buf, { level: 6 });
  gzipCache.set(abs, { etag: etagOf(buf), buf: gz });
  return gz;
}

server.listen(PORT, HOST, () => {
  console.log('[枪战对决] serving ' + ROOT + ' on http://' + HOST + ':' + PORT);
});
