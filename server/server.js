// Ganggang's Bar - web + game server.
// Serves the client and runs lobbies over WebSocket, with an HTTP long-poll
// fallback for hosts/proxies that do not pass WebSockets through.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './game.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const MAX_PLAYERS = 4;
const BOT_NAMES = ['Vex', 'Mara', 'Dutch', 'Nyx', 'Bo', 'Sable', 'Rook', 'Juno'];

const sessions = new Map(); // id -> Session
const lobbies = new Map();  // code -> lobby

// ------------------------------------------------------------------ sessions
const WS_GRACE_MS = 12000;
const POLL_EXPIRE_MS = 60000;

class Session {
  constructor() {
    this.id = crypto.randomBytes(9).toString('base64url');
    this.ws = null;
    this.queue = [];
    this.waiter = null;
    this.waiterTimer = null;
    this.graceTimer = null;
    this.lastSeen = Date.now();
    this.lobby = null;
    this.member = null;
    sessions.set(this.id, this);
  }
  attachWs(ws) {
    if (this.graceTimer) {
      clearTimeout(this.graceTimer);
      this.graceTimer = null;
    }
    this.ws = ws;
    this.lastSeen = Date.now();
  }
  detachWs(ws) {
    if (this.ws !== ws) return;
    this.ws = null;
    this.lastSeen = Date.now();
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = setTimeout(() => {
      this.graceTimer = null;
      if (!this.ws && !this.waiter) this.close();
    }, WS_GRACE_MS);
  }
  flushQueueToWs() {
    if (!this.ws || this.ws.readyState !== 1) return;
    while (this.queue.length) {
      this.ws.send(JSON.stringify(this.queue.shift()));
    }
  }
  send(msg) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    if (this.queue.length < 128) this.queue.push(msg);
    this.flush();
  }
  flush() {
    if (this.waiter && this.queue.length) {
      const res = this.waiter;
      this.waiter = null;
      if (this.waiterTimer) {
        clearTimeout(this.waiterTimer);
        this.waiterTimer = null;
      }
      this.lastSeen = Date.now();
      json(res, 200, this.queue.splice(0));
    }
  }
  close() {
    if (this.graceTimer) {
      clearTimeout(this.graceTimer);
      this.graceTimer = null;
    }
    if (this.waiterTimer) {
      clearTimeout(this.waiterTimer);
      this.waiterTimer = null;
    }
    if (!sessions.delete(this.id)) return;
    leaveLobby(this);
    if (this.waiter) { json(this.waiter, 200, []); this.waiter = null; }
  }
}

// ------------------------------------------------------------------- lobbies
const cleanName = (n) => String(n || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 14) || 'Guest';

function newCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = Array.from({ length: 4 }, () => abc[crypto.randomInt(abc.length)]).join('');
  } while (lobbies.has(code));
  return code;
}

const CHARACTERS = 4;
const freeChar = (l) => {
  for (let c = 0; c < CHARACTERS; c++) if (!l.members.some((m) => m.char === c)) return c;
  return 0;
};
const hashPw = (pw) => crypto.createHash('sha256').update(String(pw)).digest('hex');

function lobbyView(l) {
  return {
    t: 'lobby', code: l.code, hostId: l.hostId, isPublic: l.isPublic, locked: !!l.pw, inGame: !!l.game,
    players: l.members.map((m) => ({ id: m.id, name: m.name, bot: m.bot, char: m.char })),
  };
}

function pushLobby(l) {
  const view = lobbyView(l);
  for (const m of l.members) if (m.session) m.session.send({ ...view, you: m.id });
}

function publicList() {
  return [...lobbies.values()]
    .filter((l) => l.isPublic && !l.game && l.members.length < MAX_PLAYERS)
    .slice(0, 30)
    .map((l) => ({
      code: l.code,
      host: (l.members.find((m) => m.id === l.hostId) || {}).name || '?',
      count: l.members.length,
      max: MAX_PLAYERS,
      locked: !!l.pw,
    }));
}

function joinLobby(s, l, name) {
  leaveLobby(s);
  const member = { id: crypto.randomBytes(4).toString('hex'), name: cleanName(name), bot: false, session: s, char: freeChar(l) };
  l.members.push(member);
  s.lobby = l;
  s.member = member;
  pushLobby(l);
}

function leaveLobby(s) {
  const l = s.lobby;
  if (!l) return;
  const m = s.member;
  s.lobby = null;
  s.member = null;
  m.session = null;
  if (l.game) {
    // Seat stays, a bot plays it out.
    m.bot = true;
    m.name = `${m.name} (bot)`;
    l.game.memberLeft(m);
  } else {
    l.members = l.members.filter((x) => x !== m);
  }
  const humans = l.members.filter((x) => x.session);
  if (!humans.length) {
    if (l.game) l.game.stop();
    lobbies.delete(l.code);
    return;
  }
  if (l.hostId === m.id) l.hostId = humans[0].id;
  pushLobby(l);
}

function handle(s, msg) {
  if (!msg || typeof msg.t !== 'string') return;
  s.lastSeen = Date.now();
  if (msg.t === 'hb') {
    if (s.ws && s.ws.readyState === 1) s.ws.send(JSON.stringify({ t: 'hb' }));
    return;
  }
  const l = s.lobby;
  const isHost = l && s.member && l.hostId === s.member.id;
  switch (msg.t) {
    case 'list':
      s.send({ t: 'lobbies', list: publicList() });
      break;
    case 'create': {
      const pw = String(msg.password || '').slice(0, 32);
      const lobby = { code: newCode(), hostId: null, isPublic: !!msg.isPublic, pw: pw ? hashPw(pw) : null, members: [], game: null };
      lobbies.set(lobby.code, lobby);
      joinLobby(s, lobby, msg.name);
      lobby.hostId = s.member.id;
      pushLobby(lobby);
      break;
    }
    case 'join': {
      const lobby = lobbies.get(String(msg.code || '').toUpperCase().trim());
      if (!lobby) return s.send({ t: 'error', msg: 'No lobby with that code.' });
      if (lobby.game) return s.send({ t: 'error', msg: 'That game has already started.' });
      if (lobby.members.length >= MAX_PLAYERS) return s.send({ t: 'error', msg: 'That lobby is full.' });
      if (lobby.pw) {
        if (!msg.password) return s.send({ t: 'needPassword', code: lobby.code });
        // slow down guessing
        const now = Date.now();
        if (now - (s.lastPwTry || 0) < 1500) return s.send({ t: 'error', msg: 'Too fast. Try again in a moment.' });
        s.lastPwTry = now;
        if (hashPw(String(msg.password).slice(0, 32)) !== lobby.pw) return s.send({ t: 'needPassword', code: lobby.code, wrong: true });
      }
      joinLobby(s, lobby, msg.name);
      break;
    }
    case 'pickChar': {
      if (!l || l.game || !s.member) return;
      const c = Number(msg.char);
      if (!Number.isInteger(c) || c < 0 || c >= CHARACTERS) return;
      const holder = l.members.find((m) => m.char === c);
      if (holder && holder !== s.member) {
        // bots give up their character, humans don't
        if (!holder.bot) return s.send({ t: 'error', msg: 'That character is taken.' });
        holder.char = s.member.char;
      }
      s.member.char = c;
      pushLobby(l);
      break;
    }
    case 'leave':
      leaveLobby(s);
      s.send({ t: 'left' });
      break;
    case 'addBot': {
      if (!isHost || l.game || l.members.length >= MAX_PLAYERS) return;
      const used = new Set(l.members.map((m) => m.name));
      const name = BOT_NAMES.find((n) => !used.has(n)) || 'Bot';
      l.members.push({ id: crypto.randomBytes(4).toString('hex'), name, bot: true, session: null, char: freeChar(l) });
      pushLobby(l);
      break;
    }
    case 'kick': {
      if (!isHost || l.game) return;
      const m = l.members.find((x) => x.id === msg.id);
      if (!m || m.id === l.hostId) return;
      if (m.session) {
        const target = m.session;
        leaveLobby(target);
        target.send({ t: 'left', msg: 'The host removed you from the lobby.' });
      } else {
        l.members = l.members.filter((x) => x !== m);
        pushLobby(l);
      }
      break;
    }
    case 'setPublic':
      if (!isHost || l.game) return;
      l.isPublic = !!msg.isPublic;
      pushLobby(l);
      break;
    case 'start': {
      if (!isHost || l.game) return;
      if (l.members.length < 2) return s.send({ t: 'error', msg: 'You need at least 2 players. Add a bot!' });
      l.game = new Game(l, () => {
        l.game = null;
        // Seats abandoned mid-game are freed again for the next match.
        l.members = l.members.filter((m) => m.session || !m.name.endsWith('(bot)'));
        if (lobbies.has(l.code)) pushLobby(l);
      });
      pushLobby(l);
      l.game.run().catch((e) => console.error('game crashed', e));
      break;
    }
    case 'play':
    case 'call':
    case 'glass':
      if (l && l.game && s.member) l.game.onAction(s.member, msg);
      break;
  }
}

// ---------------------------------------------------------------------- http
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json', '.glb': 'model/gltf-binary',
};

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 4096) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

function serveStatic(urlPath, res) {
  let rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const allowed = rel === 'index.html' || rel === 'style.css' || rel.startsWith('dist/') || rel.startsWith('assets/');
  const file = path.resolve(ROOT, rel);
  if (!allowed || !file.startsWith(ROOT + path.sep)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const cache = rel.startsWith('assets/') ? 'public, max-age=86400' : 'no-cache';
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (p.endsWith('/api/open') && req.method === 'POST') {
    const s = new Session();
    return json(res, 200, { sid: s.id });
  }
  if (p.endsWith('/api/poll')) {
    const s = sessions.get(url.searchParams.get('sid'));
    if (!s) return json(res, 410, { error: 'gone' });
    s.lastSeen = Date.now();
    if (s.graceTimer) {
      clearTimeout(s.graceTimer);
      s.graceTimer = null;
    }
    if (s.waiter) {
      if (s.waiterTimer) {
        clearTimeout(s.waiterTimer);
        s.waiterTimer = null;
      }
      json(s.waiter, 200, []);
    }
    s.waiter = res;
    const clearWaiter = () => {
      if (s.waiter === res) s.waiter = null;
      if (s.waiterTimer) {
        clearTimeout(s.waiterTimer);
        s.waiterTimer = null;
      }
    };
    res.on('close', clearWaiter);
    s.flush();
    if (s.waiter === res) {
      s.waiterTimer = setTimeout(() => {
        if (s.waiter === res) {
          s.waiter = null;
          s.waiterTimer = null;
          s.lastSeen = Date.now();
          json(res, 200, []);
        }
      }, 20000);
    }
    return;
  }
  if (p.endsWith('/api/send') && req.method === 'POST') {
    const s = sessions.get(url.searchParams.get('sid'));
    if (!s) return json(res, 410, { error: 'gone' });
    s.lastSeen = Date.now();
    const body = await readBody(req);
    try { handle(s, body); } catch (e) { console.error(e); }
    return json(res, 200, { ok: true });
  }
  if (p.endsWith('/healthz')) return json(res, 200, { ok: true, lobbies: lobbies.size });
  serveStatic(p, res);
});

// Drop stale sessions that stopped polling or exceeded WS reconnect grace.
setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (!s.ws && !s.graceTimer && !s.waiter && now - s.lastSeen > POLL_EXPIRE_MS) {
      s.close();
    }
  }
}, 10000).unref();

// ----------------------------------------------------------------- websocket
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.endsWith('/ws')) return socket.destroy();
  const resumeSid = url.searchParams.get('sid');
  wss.handleUpgrade(req, socket, head, (ws) => {
    const existing = resumeSid ? sessions.get(resumeSid) : null;
    const resumed = !!existing;
    const s = existing || new Session();
    if (existing && existing.ws && existing.ws !== ws) {
      try { existing.ws.close(1000, 'replaced'); } catch { /* ignore */ }
    }
    s.attachWs(ws);
    ws.isAlive = true;
    ws.missedPings = 0;
    ws.on('pong', () => {
      ws.isAlive = true;
      ws.missedPings = 0;
      s.lastSeen = Date.now();
    });
    ws.on('message', (raw) => {
      ws.isAlive = true;
      ws.missedPings = 0;
      let msg = null;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      try { handle(s, msg); } catch (e) { console.error(e); }
    });
    ws.on('close', () => s.detachWs(ws));
    ws.on('error', () => s.detachWs(ws));
    ws.send(JSON.stringify({ t: 'ready', sid: s.id, resumed }));
    if (resumed) {
      s.flushQueueToWs();
    }
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.missedPings = (ws.missedPings || 0) + 1;
      if (ws.missedPings >= 3) {
        ws.terminate();
        continue;
      }
    }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* ignore */ }
  }
}, 25000).unref();

server.listen(PORT, '0.0.0.0', () => console.log(`Ganggang's Bar running on http://localhost:${PORT}`));
