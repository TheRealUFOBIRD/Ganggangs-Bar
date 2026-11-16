// Authoritative game engine. One instance per running match.
// Clients only ever learn their own hand; everything else arrives as events.
import { ROSTER } from '../src/roster.js';

const RANKS = ['A', 'K', 'Q'];
// 2 of each rank per seat: 24 cards (8 per rank) for up to 4 players,
// 30 for 5, 36 for 6, so the odds stay the same at a bigger table. No Jokers.
const perRank = (players) => 2 * Math.max(4, players);
const HAND_SIZE = 5;
const GLASSES = 6;
const TURN_MS = 30000;
const PICK_MS = 15000;
const FORCED_MS = 15000;
const READY_MS = 60000; // before the first round everyone presses E; it starts anyway after this // the last one holding cards must call liar: time to press it

const rnd = (n) => Math.floor(Math.random() * n);
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

export class Game {
  constructor(lobby, onEnd) {
    this.lobby = lobby;
    this.onEnd = onEnd;
    this.stopped = false;
    this.roundNo = 0;
    this.last = null;
    this.pending = null;
    this.sleepers = new Set();
    // Random seating: turn order and chairs are shuffled every game, no matter
    // who joined the lobby first.
    const n = lobby.members.length;
    // up to 4 players use the 4 chairs of the normal table; 5 or 6 sit evenly
    // around the bigger table (the client picks the same layout from the count)
    const N = n > 4 ? n : 4;
    const base = { 2: [0, 2], 3: [0, 1, 3] }[n] || Array.from({ length: N }, (_, i) => i);
    const turn = rnd(N); // also rotate the whole layout, so nobody always gets the bar view
    this.chairs = base.map((c) => (c + turn) % N);
    this.perRank = perRank(n);
    this.players = shuffle([...lobby.members]).map((m, seat) => ({
      seat,
      member: m,
      alive: true,
      hand: [],
      drinks: 0,
      glasses: Array.from({ length: GLASSES }, (_, i) => i), // shots still standing
      spiked: rnd(GLASSES),
      claims: 0,
      // bot personality
      bluff: 0.15 + Math.random() * 0.3,
      doubt: -0.08 + Math.random() * 0.2,
    }));
  }

  // ---------------------------------------------------------------- plumbing
  sleep(ms) {
    return new Promise((resolve) => {
      const s = { resolve, timer: setTimeout(() => { this.sleepers.delete(s); resolve(); }, ms) };
      this.sleepers.add(s);
    });
  }

  stop() {
    this.stopped = true;
    for (const s of this.sleepers) { clearTimeout(s.timer); s.resolve(); }
    this.sleepers.clear();
    if (this.pending) this.pending.resolve(null);
  }

  send(p, msg) {
    const s = p.member.session;
    if (s && !p.member.bot) s.send(msg);
  }

  broadcast(msg, perPlayer) {
    for (const p of this.players) this.send(p, perPlayer ? { ...msg, ...perPlayer(p) } : msg);
  }

  counts() { return this.players.map((p) => p.hand.length); }
  alive() { return this.players.filter((p) => p.alive); }
  nextSeat(seat) {
    const n = this.players.length;
    for (let i = 1; i <= n; i++) {
      const p = this.players[(seat + i) % n];
      if (p.alive) return p.seat;
    }
    return seat;
  }

  // A human left: a bot takes over the seat so the match can go on.
  memberLeft(member) {
    const p = this.players.find((x) => x.member === member);
    if (!p) return;
    this.broadcast({ t: 'seatBot', seat: p.seat, name: member.name });
    if (this.readyDone && !this.ready[p.seat]) { this.ready[p.seat] = true; this.readyDone(); }
    if (this.pending && this.pending.seat === p.seat) {
      this.pending.resolve(this.pending.kind === 'glass' ? p.glasses[rnd(p.glasses.length)] : this.botDecide(p));
    }
    if (!this.players.some((x) => !x.member.bot)) this.stop();
  }

  /** Before the first round: wait until every human pressed E (or READY_MS passed). */
  readyCheck() {
    this.ready = this.players.map((p) => p.member.bot);
    return new Promise((resolve) => {
      const finish = () => { clearTimeout(timer); this.readyDone = null; resolve(); };
      const timer = setTimeout(finish, READY_MS);
      this.readyDone = () => {
        this.broadcast({ t: 'readyState', ready: this.ready });
        if (this.ready.every(Boolean)) setTimeout(finish, 900); // a short beat after the last one
      };
      this.broadcast({ t: 'readyCheck', ready: this.ready, ms: READY_MS });
      if (this.ready.every(Boolean)) setTimeout(finish, 1500); // only bots? go on
    });
  }

  // ------------------------------------------------------------------ inputs
  onAction(member, msg) {
    if (msg.t === 'ready') {
      const p = this.players.find((x) => x.member === member);
      if (p && this.readyDone && !this.ready[p.seat]) { this.ready[p.seat] = true; this.readyDone(); }
      return;
    }
    const pend = this.pending;
    if (!pend) return;
    const p = this.players[pend.seat];
    if (p.member !== member) return;
    if (pend.kind === 'glass') {
      if (msg.t === 'glass' && p.glasses.includes(msg.glass)) pend.resolve(msg.glass);
      return;
    }
    if (msg.t === 'call') {
      if (pend.canCall) pend.resolve({ call: true });
    } else if (msg.t === 'play' && !pend.callOnly) {
      const idx = Array.isArray(msg.cards) ? [...new Set(msg.cards)] : [];
      const ok = idx.length >= 1 && idx.length <= 3 &&
        idx.every((i) => Number.isInteger(i) && i >= 0 && i < p.hand.length);
      if (ok) pend.resolve({ idx });
    }
  }

  /** callOnly: the player must call liar (everyone else is out of cards). */
  humanAct(p, canCall, callOnly = false) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(callOnly ? { call: true } : { idx: [0] }), (callOnly ? FORCED_MS : TURN_MS) + 1500);
      const done = (a) => {
        clearTimeout(timer);
        if (this.pending && this.pending.seat === p.seat) this.pending = null;
        resolve(a);
      };
      this.pending = { seat: p.seat, canCall, callOnly, resolve: done };
    });
  }

  /** The loser picks which of their remaining shots to drink. */
  humanPick(p) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(p.glasses[rnd(p.glasses.length)]), PICK_MS + 1500);
      const done = (g) => {
        clearTimeout(timer);
        if (this.pending && this.pending.seat === p.seat) this.pending = null;
        resolve(g);
      };
      this.pending = { seat: p.seat, kind: 'glass', resolve: done };
    });
  }

  // -------------------------------------------------------------------- bots
  isValid(c) { return c === this.tableRank; }

  /**
   * Eliminated players spectate: they get every hand (to show above the name
   * tags). Players still in the game never receive this, so nobody can peek.
   */
  spectatorHands(o) { return o.alive ? {} : { hands: this.players.map((x) => x.hand.slice()) }; }

  /** Relay where a human is looking, so their character turns its head. */
  relayLook(member, yaw, pitch) {
    const p = this.players.find((x) => x.member === member);
    if (!p || !p.alive || !Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    const msg = { t: 'look', seat: p.seat, y: Math.round(yaw * 100) / 100, p: Math.round(pitch * 100) / 100 };
    for (const o of this.players) if (o !== p) this.send(o, msg);
  }

  /** The loser picks a shot and drinks it. Returns whether they're out, null if the game stopped. */
  async drinkFor(loser) {
    let glass;
    if (loser.member.bot) {
      this.broadcast({ t: 'choose', seat: loser.seat, remaining: loser.glasses, ms: 0 });
      await this.sleep(1400);
      glass = loser.glasses[rnd(loser.glasses.length)];
    } else {
      this.broadcast({ t: 'choose', seat: loser.seat, remaining: loser.glasses, ms: PICK_MS });
      glass = await this.humanPick(loser);
    }
    if (this.stopped || glass == null) return null;
    loser.glasses = loser.glasses.filter((g) => g !== glass);
    loser.drinks++;
    const out = glass === loser.spiked;
    if (out) { loser.alive = false; loser.hand = []; }
    // died: a random other living player comments on it (same speaker and line for everyone)
    let quip = null;
    if (out) {
      const others = this.alive().filter((o) => o !== loser);
      if (others.length) quip = { seat: others[rnd(others.length)].seat, line: rnd(1000) };
    }
    this.broadcast({ t: 'drink', seat: loser.seat, glass, out, quip });
    // safe: ~4 s drink animation + the survivor's voice line (up to ~3 s) before the next round
    // out: the comment starts ~5.4 s in and lasts up to ~3 s
    await this.sleep(out ? 9600 : 8400);
    return out;
  }

  botDecide(p) {
    const valid = [], junk = [];
    p.hand.forEach((c, i) => (this.isValid(c) ? valid : junk).push(i));
    const last = this.last;
    if (last && this.players[last.seat].hand.length > 0) {
      const n = last.cards.length;
      const target = this.players[last.seat];
      // PER_RANK of the table rank exist; whatever I hold, they can't have.
      const possible = this.perRank - valid.length;
      let prob = [0, 0.1, 0.24, 0.46][n] + valid.length * 0.06 + p.doubt;
      if (target.claims > possible) prob = 1;
      else if (target.claims >= 4) prob += 0.2;
      if (valid.length === 0) prob += 0.12;
      if (Math.random() < prob) return { call: true };
    }
    const take = (arr, k) => shuffle([...arr]).slice(0, k);
    const wantBluff = junk.length > 0 && (valid.length === 0 || Math.random() < p.bluff);
    if (wantBluff) {
      const k = Math.random() < 0.72 ? 1 : 2;
      return { idx: take(junk, Math.min(k, junk.length)) };
    }
    const r = Math.random();
    const k = r < 0.5 ? 1 : r < 0.88 ? 2 : 3;
    return { idx: take(valid, Math.min(k, valid.length)) };
  }

  async botAct(p) {
    await this.sleep(1600 + Math.random() * 2200);
    return this.botDecide(p);
  }

  // -------------------------------------------------------------------- flow
  async run() {
    // bartender: a random character nobody plays. Only rigged ones (static models
    // are baked into a sitting shape and cannot stand).
    const used = new Set(this.players.map((p) => p.member.char));
    const free = ROSTER.map((e, i) => i).filter((i) => !used.has(i) && (!ROSTER[i].rig || ROSTER[i].rig === 'valve'));
    const bartender = free.length ? free[rnd(free.length)] : -1;
    this.broadcast({
      t: 'gameStart', bartender,
      players: this.players.map((p) => ({ seat: p.seat, chair: this.chairs[p.seat], name: p.member.name, bot: p.member.bot, char: p.member.char })),
    }, (p) => ({ you: p.seat }));
    // everyone settles in and presses E (ready); bots are ready at once
    await this.readyCheck();

    let starter = this.players[rnd(this.players.length)].seat;
    while (!this.stopped && this.alive().length > 1) starter = await this.round(starter);

    if (!this.stopped) {
      const w = this.alive()[0];
      this.broadcast({ t: 'gameOver', winner: w.seat, name: w.member.name });
    }
    this.onEnd();
  }

  async round(starter) {
    this.roundNo++;
    const deck = [];
    for (const r of RANKS) for (let i = 0; i < this.perRank; i++) deck.push(r);
    shuffle(deck);
    for (const p of this.players) {
      p.hand = p.alive ? deck.splice(0, HAND_SIZE) : [];
      p.claims = 0;
    }
    this.tableRank = RANKS[rnd(3)];
    this.last = null;

    this.broadcast({
      t: 'round', n: this.roundNo, tableRank: this.tableRank, counts: this.counts(), starter,
      alive: this.players.map((p) => p.alive),
    }, (p) => ({ hand: p.hand, ...this.spectatorHands(p) }));
    await this.sleep(3600);

    let cur = starter;
    while (!this.stopped) {
      const p = this.players[cur];
      if (!p.alive || p.hand.length === 0) { cur = this.nextSeat(cur); continue; }

      // whoever got rid of all their cards is safe this round: they are skipped
      // and their last play can't be called. The last one still holding cards
      // (everyone else emptied their hand) loses the round and drinks.
      const othersWithCards = this.players.some((o) => o !== p && o.alive && o.hand.length > 0);
      if (!othersWithCards && this.players.filter((o) => o.alive).length > 1) {
        this.broadcast({ t: 'stuck', seat: cur });
        await this.sleep(3200);
        if (this.stopped) return starter;
        const r = await this.drinkFor(p);
        if (r == null) return starter;
        return this.nextSeat(cur); // the next player starts the next round
      }
      const canCall = !!this.last && this.players[this.last.seat].hand.length > 0;
      this.broadcast({ t: 'turn', seat: cur, canCall, mustCall: false, ms: TURN_MS });
      const action = p.member.bot ? await this.botAct(p) : await this.humanAct(p, canCall);
      if (this.stopped || !action) return starter;

      if (action.call) {
        const target = this.players[this.last.seat];
        const truth = this.last.cards.every((c) => this.isValid(c));
        const loser = truth ? p : target;
        this.broadcast({
          t: 'called', caller: cur, target: target.seat, cards: this.last.cards,
          truth, loser: loser.seat,
        });
        await this.sleep(6200);
        if (this.stopped) return starter;
        if ((await this.drinkFor(loser)) == null) return starter;
        // whoever was right starts the next round: the caller if the liar was caught,
        // the accused if they told the truth (the winner of the call never drank, so is alive)
        return truth ? target.seat : p.seat;
      }

      const idx = action.idx.sort((a, b) => b - a);
      const cards = idx.map((i) => p.hand.splice(i, 1)[0]);
      const lying = !cards.every((c) => this.isValid(c));
      p.claims += cards.length;
      this.last = { seat: cur, cards };
      // Bots sometimes give themselves away (and sometimes fake it).
      const tell = p.member.bot && Math.random() < (lying ? 0.42 : 0.1);
      // 3 cards at once: another living player comments on it (same speaker and line for everyone)
      let quip = null;
      if (cards.length === 3) {
        const others = this.alive().filter((o) => o !== p);
        if (others.length) quip = { seat: others[Math.floor(Math.random() * others.length)].seat, line: Math.floor(Math.random() * 1000) };
      }
      this.broadcast({ t: 'played', seat: cur, count: cards.length, counts: this.counts(), tell, quip },
        (o) => ({ ...(o === p ? { hand: p.hand } : {}), ...this.spectatorHands(o) }));
      await this.sleep(1900);
      cur = this.nextSeat(cur);
    }
    return starter;
  }
}
