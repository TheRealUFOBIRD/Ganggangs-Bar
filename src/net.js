// Multiplayer without a game server, so the game runs from static hosting
// (GitHub Pages). Browsers talk to each other directly over WebRTC (PeerJS);
// the free PeerJS cloud server only introduces them.
//
// - Opening a table: this browser runs the table (hub.js: lobby, bots, game)
//   and listens at the address PREFIX + code. The host's own messages go to
//   the hub directly.
// - Joining: connect to PREFIX + code; every message goes to the host's hub
//   and every answer comes back over the same connection.
// - Open tables list: whichever browser holds the address PREFIX + 'directory'
//   keeps the list; hosts of public tables report to it every few seconds. If
//   that browser closes, the next one that needs the list takes the address.
//
// The interface is the one main.js always used: new Net(onMessage, onDown,
// onStatus), connect(), send(msg).
import { Peer } from 'peerjs';
import { Hub } from './hub.js';

const PREFIX = 'ganggangs-bar-v1-';
const DIR_ID = PREFIX + 'directory';
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIAL_MS = 7000;
const LIST_EVERY_MS = 6000;   // hosts report their public table this often
const LIST_EXPIRE_MS = 20000; // the directory forgets tables it hasn't heard from
const GRACE_MS = 20000;       // a guest whose connection drops keeps the seat this long
const RETRY_DELAYS = [800, 1600, 3000, 5000];

const randomCode = () => Array.from({ length: 4 }, () => ABC[Math.floor(Math.random() * ABC.length)]).join('');
const randomId = () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A Peer at a fixed address (or a random one); rejects with the PeerJS error type. */
function openPeer(id) {
  return new Promise((resolve, reject) => {
    const p = id ? new Peer(id, { debug: 0 }) : new Peer({ debug: 0 });
    const fail = (e) => { p.off('open', ok); try { p.destroy(); } catch { /* ignore */ } reject(e); };
    const ok = () => { p.off('error', fail); resolve(p); };
    p.once('open', ok);
    p.once('error', fail);
  });
}

export class Net {
  constructor(onMessage, onDown, onStatus) {
    this.onMessage = onMessage;
    this.onDown = onDown;
    this.onStatus = onStatus || (() => {});
    this.sid = randomId();       // this browser, so a host recognises us after a dropped connection
    this.me = null;              // our own Peer, for dialling (promise)
    // hosting
    this.hub = null;
    this.hostPeer = null;
    this.local = null;
    this.guests = new Map();     // sid -> session
    this.listTimer = null;
    // guest
    this.conn = null;
    this.code = null;
    this.inTable = false;
    this.outbox = [];
    this.retrying = false;
    // directory
    this.dirPeer = null;
    this.dirConn = null;
    this.dirBusy = null;
    this.tables = new Map();     // directory role: code -> { entry, at }
    addEventListener('beforeunload', () => this.shutdown());
  }

  connect() {
    this.ensureDirectory().catch(() => {});
    return Promise.resolve(true);
  }

  // ------------------------------------------------------------- sending
  send(msg) {
    if (!msg || typeof msg.t !== 'string' || msg.t === 'hb') return;
    if (msg.t === 'list') { this.requestList(); return; }
    if (this.hub) {
      if (msg.t === 'leave') { this.stopHosting('The host closed the table.'); this.deliver({ t: 'left' }); return; }
      if (msg.t === 'create' || msg.t === 'join') return;
      this.hub.handle(this.local, structuredClone(msg));
      this.reportTable();
      return;
    }
    if (msg.t === 'create') { this.host(msg); return; }
    if (msg.t === 'join') { this.join(msg); return; }
    if (msg.t === 'leave') {
      this.inTable = false;
      if (this.conn && this.conn.open) {
        this.conn.send(msg);
        const c = this.conn;
        setTimeout(() => c.close(), 400);
      }
      this.conn = null;
      this.deliver({ t: 'left' });
      return;
    }
    if (this.conn && this.conn.open) this.conn.send(msg);
    else if (this.inTable && msg.t !== 'look' && this.outbox.length < 32) this.outbox.push(msg);
  }

  /** Messages to main.js arrive asynchronously, like they did from a server. */
  deliver(msg) { setTimeout(() => this.onMessage(msg), 0); }

  // ------------------------------------------------------------- peers
  ownPeer() {
    if (!this.me) {
      this.me = openPeer(null).then((p) => {
        p.on('disconnected', () => { if (!p.destroyed) p.reconnect(); });
        p.on('error', (e) => { if (e.type === 'network' || e.type === 'server-error') this.me = null; });
        return p;
      }).catch((e) => { this.me = null; throw e; });
    }
    return this.me;
  }

  /** Open a connection to an address; rejects if nobody is there. */
  async dial(id, ms = DIAL_MS) {
    const me = await this.ownPeer();
    return new Promise((resolve, reject) => {
      const c = me.connect(id, { reliable: true, serialization: 'json' });
      const cleanup = () => { clearTimeout(timer); me.off('error', onPeerError); };
      const timer = setTimeout(() => { cleanup(); try { c.close(); } catch { /* ignore */ } reject(new Error('timeout')); }, ms);
      const onPeerError = (e) => {
        if (e.type === 'peer-unavailable' && String(e.message).includes(id)) { cleanup(); reject(e); }
      };
      me.on('error', onPeerError);
      c.once('open', () => { cleanup(); resolve(c); });
      c.once('error', (e) => { cleanup(); reject(e); });
    });
  }

  // ------------------------------------------------------------- hosting
  async host(msg) {
    let code = null;
    try {
      for (let i = 0; i < 8 && !this.hostPeer; i++) {
        code = randomCode();
        try { this.hostPeer = await openPeer(PREFIX + code); } catch (e) { if (e.type !== 'unavailable-id') throw e; }
      }
      if (!this.hostPeer) throw new Error('no free code');
    } catch {
      this.deliver({ t: 'error', msg: "Couldn't open a table. Check your connection and try again." });
      return;
    }
    const peer = this.hostPeer;
    peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
    peer.on('connection', (c) => this.acceptGuest(c));
    this.hub = new Hub(code, () => {});
    // a copy, like the network would make: the game's own arrays (ready, hands) must not be shared with the client
    this.local = { id: 'host', send: (m) => this.deliver(structuredClone(m)) };
    this.hub.handle(this.local, msg);
    this.listTimer = setInterval(() => this.reportTable(), LIST_EVERY_MS);
    this.reportTable();
  }

  acceptGuest(c) {
    let s = null;
    c.on('data', (m) => {
      if (!m || typeof m.t !== 'string' || !this.hub) return;
      if (m.t === 'hb') return;
      if (m.t === 'hello') {
        // a guest we know (their connection dropped): give them their seat back
        const known = this.guests.get(String(m.sid));
        if (known && known.member) {
          s = known;
          clearTimeout(s.grace);
          s.conn = c;
          for (const q of s.queue.splice(0)) c.send(q);
          if (this.hub.lobby) s.send({ ...this.hub.view(), you: s.member.id });
        } else {
          s = this.newGuest(String(m.sid), c);
        }
        return;
      }
      if (!s) s = this.newGuest(randomId(), c);
      if (s.conn !== c) return;
      this.hub.handle(s, m);
      this.reportTable();
    });
    const lost = () => {
      if (!s || s.conn !== c) return;
      s.conn = null;
      if (!s.member) { this.guests.delete(s.sid); return; }
      // keep the seat a moment: phones drop connections when the screen locks
      s.grace = setTimeout(() => {
        this.guests.delete(s.sid);
        if (this.hub && s.member) { this.hub.leave(s); this.reportTable(); }
      }, GRACE_MS);
    };
    c.on('close', lost);
    c.on('error', lost);
  }

  newGuest(sid, c) {
    const s = {
      sid, conn: c, queue: [], member: null,
      send: (m) => {
        if (s.conn && s.conn.open) s.conn.send(m);
        else if (s.queue.length < 200) s.queue.push(m);
      },
      kicked: () => { const k = s.conn; this.guests.delete(sid); setTimeout(() => k && k.close(), 400); },
    };
    this.guests.set(sid, s);
    return s;
  }

  stopHosting(msg) {
    if (!this.hub) return;
    clearInterval(this.listTimer);
    const code = this.hub.code;
    this.hub.close(msg);
    this.hub = null;
    this.dirSend({ t: 'dir-down', code });
    const peer = this.hostPeer;
    this.hostPeer = null;
    this.guests.clear();
    setTimeout(() => { try { peer.destroy(); } catch { /* ignore */ } }, 600); // let the goodbyes go out
  }

  /** Public tables tell the directory they're open (or that they aren't any more). */
  reportTable() {
    if (!this.hub || !this.hub.lobby) return;
    const entry = this.hub.listing();
    this.dirSend(entry ? { t: 'dir-up', entry } : { t: 'dir-down', code: this.hub.code });
  }

  // ------------------------------------------------------------- joining
  async join(msg) {
    const code = String(msg.code || '').toUpperCase().trim();
    if (!/^[A-Z]{4}$/.test(code)) { this.deliver({ t: 'error', msg: 'No table with that code.' }); return; }
    if (this.conn && this.conn.open && this.code === code) { this.inTable = true; this.conn.send(msg); return; } // e.g. now with the password
    if (this.conn) { const old = this.conn; this.conn = null; this.inTable = false; try { old.close(); } catch { /* ignore */ } }
    this.joined = false;
    let c;
    try { c = await this.dial(PREFIX + code); } catch (e) {
      this.deliver({ t: 'error', msg: e && e.type === 'peer-unavailable' ? 'No table with that code.' : "Couldn't reach that table. Try again." });
      return;
    }
    this.code = code;
    this.inTable = true;
    this.wireHost(c);
    c.send({ t: 'hello', sid: this.sid });
    c.send(msg);
  }

  wireHost(c) {
    this.conn = c;
    c.on('data', (m) => {
      if (!m || typeof m.t !== 'string' || m.t === 'hb') return;
      if (m.t === 'left') { this.inTable = false; this.outbox.length = 0; }
      if (m.t === 'error' && !this.joined) { // a refused join (full, already playing)
        this.inTable = false;
        setTimeout(() => { if (this.conn === c && !this.inTable) { this.conn = null; c.close(); } }, 300);
      }
      if (m.t === 'lobby') this.joined = true;
      this.onMessage(m);
    });
    const lost = () => { if (this.conn === c) { this.conn = null; this.hostLost(); } };
    c.on('close', lost);
    c.on('error', lost);
  }

  /** The connection to the host dropped: try to get back to the table. */
  async hostLost() {
    if (!this.inTable || this.retrying) return;
    this.retrying = true;
    this.onStatus('reconnecting');
    for (const ms of RETRY_DELAYS) {
      await wait(ms);
      if (!this.inTable) break;
      try {
        const c = await this.dial(PREFIX + this.code, 5000);
        this.wireHost(c);
        c.send({ t: 'hello', sid: this.sid });
        for (const m of this.outbox.splice(0)) c.send(m);
        this.retrying = false;
        this.onStatus('connected', true);
        return;
      } catch { /* try again */ }
    }
    this.retrying = false;
    if (this.inTable) {
      this.inTable = false;
      this.joined = false;
      this.deliver({ t: 'left', msg: 'Lost the connection to the table.' });
    }
  }

  // ------------------------------------------------------------- open tables
  /** Find the directory, or become it if nobody holds the address. */
  ensureDirectory() {
    if (this.dirPeer || (this.dirConn && this.dirConn.open)) return Promise.resolve();
    if (this.dirBusy) return this.dirBusy;
    this.dirBusy = (async () => {
      try {
        const c = await this.dial(DIR_ID, 4000);
        this.dirConn = c;
        c.on('data', (m) => {
          if (m && m.t === 'dir-list' && this.wantList) { this.wantList = false; this.deliver({ t: 'lobbies', list: m.list || [] }); }
        });
        const gone = () => { if (this.dirConn === c) this.dirConn = null; };
        c.on('close', gone);
        c.on('error', gone);
      } catch {
        try {
          const p = await openPeer(DIR_ID);
          this.dirPeer = p;
          p.on('connection', (c) => this.serveDirectory(c));
          p.on('disconnected', () => { if (!p.destroyed) p.reconnect(); });
          p.on('error', (e) => { if (e.type === 'unavailable-id') { this.dirPeer = null; try { p.destroy(); } catch { /* ignore */ } } });
        } catch { /* someone else took it a moment ago: use theirs next time */ }
      } finally {
        this.dirBusy = null;
      }
    })();
    return this.dirBusy;
  }

  serveDirectory(c) {
    c.on('data', (m) => {
      if (!m || typeof m.t !== 'string') return;
      this.dirHandle(m, (reply) => { if (c.open) c.send(reply); });
    });
  }

  dirHandle(m, reply) {
    const now = Date.now();
    if (m.t === 'dir-up' && m.entry && /^[A-Z]{4}$/.test(m.entry.code)) {
      const e = m.entry;
      this.tables.set(e.code, { at: now, entry: { code: e.code, host: String(e.host || '?').slice(0, 20), count: Number(e.count) || 1, max: Number(e.max) || 6, locked: !!e.locked } });
    } else if (m.t === 'dir-down') {
      this.tables.delete(String(m.code));
    } else if (m.t === 'dir-list') {
      for (const [code, t] of this.tables) if (now - t.at > LIST_EXPIRE_MS) this.tables.delete(code);
      reply({ t: 'dir-list', list: [...this.tables.values()].map((t) => t.entry).slice(0, 30) });
    }
  }

  async dirSend(m) {
    try { await this.ensureDirectory(); } catch { /* no directory right now */ }
    if (this.dirPeer) this.dirHandle(m, () => {});
    else if (this.dirConn && this.dirConn.open) this.dirConn.send(m);
  }

  async requestList() {
    if (this.hub || this.inTable) return;
    try { await this.ensureDirectory(); } catch { /* none reachable */ }
    if (this.dirPeer) { this.dirHandle({ t: 'dir-list' }, (reply) => this.deliver({ t: 'lobbies', list: reply.list })); return; }
    this.wantList = true;
    if (this.dirConn && this.dirConn.open) this.dirConn.send({ t: 'dir-list' });
    // nobody answered (no directory reachable): show an empty list
    setTimeout(() => { if (this.wantList) { this.wantList = false; this.deliver({ t: 'lobbies', list: [] }); } }, 5000);
  }

  // ------------------------------------------------------------- closing
  shutdown() {
    if (this.hub) this.stopHosting('The host closed the table.');
    if (this.conn && this.conn.open && this.inTable) this.conn.send({ t: 'leave' });
  }
}
