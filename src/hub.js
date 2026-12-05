// The table: lobby, seats, bots and the running game. Runs in the browser of
// whoever opened the table (the host); the other players' browsers connect to
// it peer to peer (net.js). Every player, the host included, is a "session":
// { id, send(msg) }. Messages are the same ones the old Node server handled.
import { Game } from './game.js';
import { ROSTER } from './roster.js';

export const MAX_PLAYERS = 6;
const BOT_NAMES = ['Vex', 'Mara', 'Dutch', 'Nyx', 'Bo', 'Sable', 'Rook', 'Juno'];
const CHARACTERS = ROSTER.length;

const rnd = (n) => Math.floor(Math.random() * n);
const newId = () => Math.random().toString(16).slice(2, 10);
const cleanName = (n) => String(n || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 14) || 'Guest';

export class Hub {
  /** code: this table's 4-letter code (also its address). onEmpty: everyone left. */
  constructor(code, onEmpty = () => {}) {
    this.lobby = null;
    this.code = code;
    this.onEmpty = onEmpty;
  }

  /** A character nobody at the table has; random so bots aren't always the same. */
  freeChar() {
    const free = [];
    for (let c = 0; c < CHARACTERS; c++) if (!this.lobby.members.some((m) => m.char === c)) free.push(c);
    return free.length ? free[rnd(free.length)] : 0;
  }

  view() {
    const l = this.lobby;
    return {
      t: 'lobby', code: l.code, hostId: l.hostId, isPublic: l.isPublic, locked: !!l.pw, inGame: !!l.game,
      players: l.members.map((m) => ({ id: m.id, name: m.name, bot: m.bot, char: m.char })),
    };
  }

  push() {
    const view = this.view();
    for (const m of this.lobby.members) if (m.session) m.session.send({ ...view, you: m.id });
  }

  /** What the open-tables directory shows for this table (null: not listed). */
  listing() {
    const l = this.lobby;
    if (!l || !l.isPublic || l.game || l.members.length >= MAX_PLAYERS) return null;
    return { code: l.code, host: (l.members.find((m) => m.id === l.hostId) || {}).name || '?', count: l.members.length, max: MAX_PLAYERS, locked: !!l.pw };
  }

  join(s, name) {
    const member = { id: newId(), name: cleanName(name), bot: false, session: s, char: this.freeChar() };
    this.lobby.members.push(member);
    s.member = member;
    this.push();
  }

  /** A player left (or their connection is gone for good). */
  leave(s) {
    const l = this.lobby;
    const m = s.member;
    if (!l || !m) return;
    s.member = null;
    m.session = null;
    if (l.game) {
      // the seat stays, a bot plays it out
      m.bot = true;
      m.name = `${m.name} (bot)`;
      l.game.memberLeft(m);
    } else {
      l.members = l.members.filter((x) => x !== m);
    }
    if (!l.members.some((x) => x.session)) {
      if (l.game) l.game.stop();
      this.onEmpty();
      return;
    }
    this.push();
  }

  /** Close the table: the host left. Everyone else is sent back to the menu. */
  close(msg) {
    const l = this.lobby;
    if (!l) return;
    if (l.game) l.game.stop();
    for (const m of l.members) if (m.session && m.session !== this.hostSession) m.session.send({ t: 'left', msg });
    this.lobby = null;
  }

  handle(s, msg) {
    if (!msg || typeof msg.t !== 'string') return;
    const l = this.lobby;
    const isHost = l && s.member && l.hostId === s.member.id;
    switch (msg.t) {
      case 'create': {
        if (l) return;
        const pw = String(msg.password || '').slice(0, 32);
        this.lobby = { code: this.code, hostId: null, isPublic: !!msg.isPublic, pw: pw || null, members: [], game: null };
        this.hostSession = s;
        this.join(s, msg.name);
        this.lobby.hostId = s.member.id;
        this.push();
        break;
      }
      case 'join': {
        if (!l) return s.send({ t: 'error', msg: 'No table with that code.' });
        if (s.member) return;
        if (l.game) return s.send({ t: 'error', msg: 'That game has already started.' });
        if (l.members.length >= MAX_PLAYERS) return s.send({ t: 'error', msg: 'That table is full.' });
        if (l.pw) {
          if (!msg.password) return s.send({ t: 'needPassword', code: l.code });
          // slow down guessing
          const now = Date.now();
          if (now - (s.lastPwTry || 0) < 1500) return s.send({ t: 'error', msg: 'Too fast. Try again in a moment.' });
          s.lastPwTry = now;
          if (String(msg.password).slice(0, 32) !== l.pw) return s.send({ t: 'needPassword', code: l.code, wrong: true });
        }
        this.join(s, msg.name);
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
        this.push();
        break;
      }
      case 'leave':
        this.leave(s);
        s.send({ t: 'left' });
        break;
      case 'addBot': {
        if (!isHost || l.game || l.members.length >= MAX_PLAYERS) return;
        const used = new Set(l.members.map((m) => m.name));
        const name = BOT_NAMES.find((n) => !used.has(n)) || 'Bot';
        l.members.push({ id: newId(), name, bot: true, session: null, char: this.freeChar() });
        this.push();
        break;
      }
      case 'kick': {
        if (!isHost || l.game) return;
        const m = l.members.find((x) => x.id === msg.id);
        if (!m || m.id === l.hostId) return;
        if (m.session) {
          const target = m.session;
          this.leave(target);
          target.send({ t: 'left', msg: 'The host removed you from the table.' });
          if (target.kicked) target.kicked();
        } else {
          l.members = l.members.filter((x) => x !== m);
          this.push();
        }
        break;
      }
      case 'setPublic':
        if (!isHost || l.game) return;
        l.isPublic = !!msg.isPublic;
        this.push();
        break;
      case 'start': {
        if (!isHost || l.game) return;
        if (l.members.length < 2) return s.send({ t: 'error', msg: 'You need at least 2 players. Add a bot!' });
        l.game = new Game(l, () => {
          l.game = null;
          // seats abandoned mid-game are freed again for the next match
          l.members = l.members.filter((m) => m.session || !m.name.endsWith('(bot)'));
          if (this.lobby === l) this.push();
        });
        this.push();
        l.game.run().catch((e) => console.error('game crashed', e));
        break;
      }
      case 'look': {
        // head direction; up to ~12 per second per player
        const now = Date.now();
        if (!l || !l.game || !s.member || now - (s.lastLook || 0) < 80) return;
        s.lastLook = now;
        l.game.relayLook(s.member, Number(msg.y), Number(msg.p));
        break;
      }
      case 'play':
      case 'call':
      case 'glass':
      case 'ready':
        if (l && l.game && s.member) l.game.onAction(s.member, msg);
        break;
    }
  }
}
