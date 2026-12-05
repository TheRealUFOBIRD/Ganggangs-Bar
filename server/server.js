// Ganggang's Bar - local test server.
// The game itself needs no server (it runs from GitHub Pages: players connect
// peer to peer, see src/net.js). This only rebuilds dist/game.js from src/ and
// serves the files at http://localhost:3000, like Pages does. It also hosts the
// portrait tool for developers (GG_DEV=1).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildClient } from './build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json', '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.webm': 'audio/webm', '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.woff2': 'font/woff2', '.jpg': 'image/jpeg',
};

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function serveStatic(req, urlPath, res) {
  let rel;
  try { rel = decodeURIComponent(urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '')); } catch { rel = ''; }
  const allowed = rel === 'index.html' || rel === 'style.css' || rel.startsWith('dist/') || rel.startsWith('assets/');
  const file = path.resolve(ROOT, rel);
  if (!allowed || !file.startsWith(ROOT + path.sep)) { res.writeHead(404); return res.end('Not found'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const headers = {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Accept-Ranges': 'bytes',
    };
    // byte ranges, so audio can stream and seek
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(st.size - Number(m[2]), 0);
      const end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  // Developer tool, off unless GG_DEV=1: index.html?portraits=<id> renders a
  // character's profile picture in the browser and saves it here.
  if (p.endsWith('/api/dev/portrait') && req.method === 'POST' && process.env.GG_DEV === '1') {
    const id = String(url.searchParams.get('id') || '').replace(/[^a-z0-9-]/gi, '');
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 3e6) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      const m = /^data:image\/png;base64,(.+)$/.exec(Buffer.concat(chunks).toString());
      if (!id || !m) return json(res, 400, { error: 'bad portrait' });
      const dir = path.join(ROOT, 'assets', 'portraits');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${id}.png`), Buffer.from(m[1], 'base64'));
      json(res, 200, { ok: true });
    });
    return;
  }
  serveStatic(req, p, res);
});

// Rebuild the client from src/ first (keeps dist/ in sync with any edits),
// then start listening. A failed build falls back to the committed bundle.
buildClient(ROOT)
  .catch((e) => console.error('[build] failed, serving the committed dist/game.js:', e.message))
  .finally(() => server.listen(PORT, '0.0.0.0', () => console.log(`Ganggang's Bar on http://localhost:${PORT}`)));
