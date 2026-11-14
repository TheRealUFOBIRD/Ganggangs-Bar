// Connection to the game server: WebSocket first with keepalive + auto-reconnect,
// falling back to HTTP long-polling if WebSockets are blocked or drop.
const HB_INTERVAL_MS = 15000;
const HB_TIMEOUT_MS = 35000;
const RECONNECT_DELAYS = [300, 800, 1500, 2500, 3500, 4500];

export class Net {
  constructor(onMessage, onDown, onStatus) {
    this.onMessage = onMessage;
    this.onDown = onDown;
    this.onStatus = onStatus || (() => {});
    this.mode = null;
    this.sid = null;
    this.ws = null;
    this.outbox = [];
    this.hbTimer = null;
    this.reconnectTimer = null;
    this.lastActivity = Date.now();
    this.reconnecting = false;
    this.closed = false;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (!this.closed && this.reconnecting) this.reconnectNow();
      });
      document.addEventListener('visibilitychange', () => {
        if (!this.closed && document.visibilityState === 'visible') {
          if (this.reconnecting) {
            this.reconnectNow();
          } else if (this.mode === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
            // Probe immediately when returning to a backgrounded tab.
            this.sendRaw({ t: 'hb' });
          } else if (this.mode === 'ws' && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
            this.beginReconnect();
          }
        }
      });
    }
  }

  connect() {
    this.closed = false;
    return this.openSocket(false);
  }

  wsUrl() {
    const url = new URL('ws', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    url.search = this.sid ? `?sid=${encodeURIComponent(this.sid)}` : '';
    return url;
  }

  openSocket(isReconnect) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      try {
        const ws = new WebSocket(this.wsUrl());
        const timer = setTimeout(() => {
          try { ws.close(); } catch { /* ignore */ }
          if (!isReconnect) {
            this.startPolling().then(() => done(true));
          } else {
            done(false);
          }
        }, 4500);

        ws.onmessage = (e) => {
          this.lastActivity = Date.now();
          let msg;
          try { msg = JSON.parse(e.data); } catch { return; }
          if (msg.t === 'hb') return;
          if (msg.t === 'ready') {
            clearTimeout(timer);
            const prevSid = this.sid;
            this.sid = msg.sid || this.sid;
            this.mode = 'ws';
            this.ws = ws;
            this.reconnecting = false;
            this.startHeartbeat();
            this.flushOutbox();
            if (isReconnect) {
              const resumed = !!msg.resumed || (prevSid && msg.sid === prevSid);
              this.onStatus('connected', resumed);
            }
            done(true);
            return;
          }
          this.onMessage(msg);
        };

        ws.onerror = () => {
          clearTimeout(timer);
          if (!settled) {
            if (!isReconnect) {
              this.startPolling().then(() => done(true));
            } else {
              done(false);
            }
          }
        };

        ws.onclose = () => {
          clearTimeout(timer);
          this.stopHeartbeat();
          if (this.ws === ws) this.ws = null;
          if (!settled) {
            if (!isReconnect) {
              this.startPolling().then(() => done(true));
            } else {
              done(false);
            }
            return;
          }
          if (!this.closed && this.mode === 'ws') {
            this.beginReconnect();
          }
        };
      } catch {
        if (!isReconnect) {
          this.startPolling().then(() => done(true));
        } else {
          done(false);
        }
      }
    });
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.lastActivity = Date.now();
    this.hbTimer = setInterval(() => {
      if (this.mode !== 'ws' || !this.ws) return;
      if (Date.now() - this.lastActivity > HB_TIMEOUT_MS) {
        try { this.ws.close(); } catch { /* ignore */ }
        this.beginReconnect();
        return;
      }
      if (this.ws.readyState === WebSocket.OPEN) {
        this.sendRaw({ t: 'hb' });
      }
    }, HB_INTERVAL_MS);
  }

  stopHeartbeat() {
    if (this.hbTimer) {
      clearInterval(this.hbTimer);
      this.hbTimer = null;
    }
  }

  beginReconnect() {
    if (this.reconnecting || this.closed) return;
    this.reconnecting = true;
    this.stopHeartbeat();
    this.attemptIndex = 0;
    this.onStatus('reconnecting');
    this.scheduleNextReconnect(RECONNECT_DELAYS[0]);
  }

  reconnectNow() {
    if (this.closed || !this.reconnecting) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.runReconnectAttempt();
  }

  scheduleNextReconnect(delayMs) {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.runReconnectAttempt();
    }, delayMs);
  }

  async runReconnectAttempt() {
    if (this.closed || !this.reconnecting) return;
    const ok = await this.openSocket(true);
    if (ok) return;

    this.attemptIndex += 1;
    if (this.attemptIndex < RECONNECT_DELAYS.length) {
      this.scheduleNextReconnect(RECONNECT_DELAYS[this.attemptIndex]);
      return;
    }

    // Last resort: try HTTP long-poll fallback with existing sid before giving up.
    if (this.sid) {
      const pollOk = await this.resumePolling();
      if (pollOk) return;
    }

    this.reconnecting = false;
    this.mode = null;
    this.onDown();
  }

  async resumePolling() {
    try {
      const r = await fetch(`api/poll?sid=${encodeURIComponent(this.sid)}`, { cache: 'no-store' });
      if (r.status === 410 || !r.ok) return false;
      this.mode = 'poll';
      this.reconnecting = false;
      this.onStatus('connected', true);
      for (const msg of await r.json()) this.onMessage(msg);
      this.flushOutbox();
      this.pollLoop();
      return true;
    } catch {
      return false;
    }
  }

  async startPolling() {
    try {
      const r = await fetch('api/open', { method: 'POST' });
      if (!r.ok) throw new Error('open failed');
      this.sid = (await r.json()).sid;
      this.mode = 'poll';
      this.reconnecting = false;
      this.flushOutbox();
      this.pollLoop();
    } catch {
      this.onDown();
    }
  }

  async pollLoop() {
    let fails = 0;
    while (this.mode === 'poll' && !this.closed) {
      try {
        const r = await fetch(`api/poll?sid=${encodeURIComponent(this.sid)}`, { cache: 'no-store' });
        if (r.status === 410) break;
        if (!r.ok) throw new Error(`poll ${r.status}`);
        for (const msg of await r.json()) this.onMessage(msg);
        if (fails > 0) this.onStatus('connected', true);
        fails = 0;
      } catch {
        fails += 1;
        if (fails === 2) this.onStatus('reconnecting');
        if (fails > 6) break;
        await new Promise((res) => setTimeout(res, Math.min(3000, fails * 750)));
      }
    }
    if (!this.closed) {
      this.mode = null;
      this.onDown();
    }
  }

  sendRaw(msg) {
    if (this.mode === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  flushOutbox() {
    while (this.outbox.length) {
      const msg = this.outbox.shift();
      this.send(msg);
    }
  }

  send(msg) {
    if (this.reconnecting || !this.mode) {
      if (msg && msg.t !== 'list' && msg.t !== 'hb' && this.outbox.length < 32) {
        this.outbox.push(msg);
      }
      return;
    }
    if (this.mode === 'ws') {
      if (!this.sendRaw(msg)) {
        if (msg && msg.t !== 'list' && msg.t !== 'hb' && this.outbox.length < 32) {
          this.outbox.push(msg);
        }
        this.beginReconnect();
      }
    } else if (this.mode === 'poll') {
      fetch(`api/send?sid=${encodeURIComponent(this.sid)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg),
      }).catch(() => {});
    }
  }
}
