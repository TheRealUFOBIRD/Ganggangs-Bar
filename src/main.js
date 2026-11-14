// Client entry: menus, lobby, HUD, and the event player that turns server
// messages into animations.
import { World } from './world.js';
import { cardCanvases, RANK_INFO } from './textures.js';
import { updateTweens, wait } from './tween.js';
import { Net } from './net.js';
import { Sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);

export const CHARACTERS = [
  { name: 'Donald', color: '#ff6a55' },
  { name: 'Jeffrey', color: '#3df5e0' },
  { name: 'Charlie', color: '#ffd24a' },
  { name: 'Elon', color: '#b99bff' },
];
const LAYOUT = { 2: [0, 2], 3: [0, 1, 3], 4: [0, 1, 2, 3] };

const canvases = cardCanvases();
const cardUrl = {};
for (const k of Object.keys(canvases)) cardUrl[k] = canvases[k].toDataURL();

const sfx = new Sfx();
const world = new World($('scene'), canvases);
world.sfx = (n) => sfx.play(n);
window.ggWorld = world; // handy in the browser console

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// ============================================================== state
let lobby = null;      // latest lobby snapshot from the server
let G = null;          // running game, client view
const queue = [];      // game events waiting for their animation
let pumping = false;

function toast(text, ms = 2600) {
  const t = $('toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), ms);
}

function screen(name) {
  show('menu', name === 'menu');
  show('lobby', name === 'lobby');
  show('hud', name === 'game');
  world.setMode(name === 'game' ? 'seat' : 'menu');
  if (name !== 'game') { world.stopPick(); show('picker', false); $('hud').classList.remove('picking'); world.setupPlayers(null); }
}

// ================================================================ net
let reconnectToastTimer = null;
let showedReconnectToast = false;
const net = new Net(
  onMessage,
  () => {
    clearTimeout(reconnectToastTimer);
    show('down');
  },
  (status, resumed) => {
    if (status === 'reconnecting') {
      clearTimeout(reconnectToastTimer);
      reconnectToastTimer = setTimeout(() => {
        showedReconnectToast = true;
        toast('Reconnecting to the bar…', 8000);
      }, 900);
    } else if (status === 'connected') {
      clearTimeout(reconnectToastTimer);
      if (!resumed && (lobby || G)) {
        show('down');
        return;
      }
      if (showedReconnectToast) {
        showedReconnectToast = false;
        toast('Back online.');
      }
      if (!lobby && !G) net.send({ t: 'list' });
    }
  },
);

function onMessage(msg) {
  switch (msg.t) {
    case 'lobbies': renderLobbyList(msg.list); break;
    case 'lobby':
      lobby = msg;
      renderLobby();
      if (!G) screen('lobby');
      break;
    case 'left':
      lobby = null; G = null; queue.length = 0;
      show('end', false);
      screen('menu');
      if (msg.msg) toast(msg.msg);
      net.send({ t: 'list' });
      break;
    case 'needPassword':
      $('code').value = msg.code;
      show('pw-row');
      $('join-pw').focus();
      if (msg.wrong) toast('Wrong password.');
      break;
    case 'error': toast(msg.msg); break;
    default:
      queue.push(msg);
      pump();
  }
}

async function pump() {
  if (pumping) return;
  pumping = true;
  while (queue.length) {
    const ev = queue.shift();
    try { if (handlers[ev.t]) await handlers[ev.t](ev); } catch (e) { console.error(e); }
  }
  pumping = false;
}

// =============================================================== menu
const nameInput = $('name');
nameInput.value = store.get('gg-name', '');
nameInput.addEventListener('input', () => store.set('gg-name', nameInput.value));
const myName = () => nameInput.value.trim() || 'Guest';

$('btn-create').onclick = () => {
  sfx.play('click');
  net.send({ t: 'create', name: myName(), isPublic: $('create-public').checked, password: $('create-pw').value });
};
const join = (code, password) => {
  sfx.play('click');
  if (!code) return toast('Enter a lobby code first.');
  net.send({ t: 'join', code, name: myName(), password });
};
$('btn-join').onclick = () => join($('code').value.trim().toUpperCase(), $('join-pw').value);
$('btn-join-pw').onclick = () => join($('code').value.trim().toUpperCase(), $('join-pw').value);
$('code').addEventListener('input', () => { $('code').value = $('code').value.toUpperCase(); show('pw-row', false); $('join-pw').value = ''; });
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join').click(); });
$('join-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join-pw').click(); });
$('btn-refresh').onclick = () => net.send({ t: 'list' });

function renderLobbyList(list) {
  const ul = $('lobby-list');
  ul.replaceChildren();
  if (!list.length) { ul.append(el('li', 'empty', 'No open lobbies right now. Create one!')); return; }
  for (const l of list) {
    const li = el('li');
    li.append(el('b', null, `${l.host}'s table`), el('span', 'muted', `${l.count}/${l.max}${l.locked ? ' · password' : ''}`));
    const b = el('button', 'btn small', 'Join');
    b.onclick = () => { $('code').value = l.code; $('join-pw').value = ''; join(l.code, ''); };
    li.append(b);
    ul.append(li);
  }
}

// ============================================================== lobby
function renderLobby() {
  const l = lobby;
  const host = l.you === l.hostId;
  $('lobby-code').textContent = l.code;
  const slots = $('slots');
  slots.replaceChildren();
  for (let i = 0; i < 4; i++) {
    const p = l.players[i];
    const li = el('li', p ? 'slot' : 'slot open');
    if (p) {
      const ch = CHARACTERS[p.char];
      const dot = el('i', 'dot'); dot.style.background = ch.color;
      li.append(dot, el('b', null, p.name), el('span', 'muted', `plays ${ch.name}`));
      if (p.id === l.hostId) li.append(el('span', 'badge', 'Host'));
      if (p.bot) li.append(el('span', 'badge', 'Bot'));
      if (p.id === l.you) li.append(el('span', 'badge you', 'You'));
      if (host && p.id !== l.you) {
        const k = el('button', 'link danger', 'Remove');
        k.onclick = () => net.send({ t: 'kick', id: p.id });
        li.append(k);
      }
    } else li.append(el('span', 'muted', 'Empty seat'));
    slots.append(li);
  }
  const me = l.players.find((p) => p.id === l.you);
  const chars = $('chars');
  chars.replaceChildren();
  CHARACTERS.forEach((c, i) => {
    const holder = l.players.find((p) => p.char === i);
    const mine = me && me.char === i;
    const taken = holder && !holder.bot && !mine;
    const b = el('button', `char${mine ? ' mine' : ''}`);
    b.style.setProperty('--c', c.color);
    b.disabled = !!taken;
    b.append(el('b', null, c.name), el('span', null, mine ? 'You' : holder ? holder.name : 'Free'));
    b.onclick = () => { sfx.play('select'); net.send({ t: 'pickChar', char: i }); };
    chars.append(b);
  });
  show('host-controls', host);
  $('lobby-public').checked = l.isPublic;
  $('btn-bot').disabled = l.players.length >= 4;
  $('btn-start').disabled = l.players.length < 2;
  $('lobby-hint').textContent = host
    ? (l.players.length < 2 ? 'Invite friends with the code, or add bots to fill the table.' : `Ready when you are.${l.locked ? ' This lobby is password protected.' : ''}`)
    : 'Waiting for the host to start the game…';
}

$('btn-bot').onclick = () => { sfx.play('click'); net.send({ t: 'addBot' }); };
$('btn-start').onclick = () => { sfx.play('click'); net.send({ t: 'start' }); };
$('btn-leave').onclick = () => net.send({ t: 'leave' });
$('lobby-public').onchange = () => net.send({ t: 'setPublic', isPublic: $('lobby-public').checked });
$('btn-copy').onclick = async () => {
  const url = `${location.origin}${location.pathname}?join=${lobby.code}`;
  try { await navigator.clipboard.writeText(url); toast('Invite link copied.'); } catch { toast(url, 6000); }
};

// =============================================================== game
const viewOf = (seat) => LAYOUT[G.n][(seat - G.me + G.n) % G.n];
const nameOf = (seat) => (seat === G.me ? 'You' : G.players[seat].name);

function announce(main, sub = '', tone = '') {
  const a = $('announce');
  $('announce-main').textContent = main;
  $('announce-sub').textContent = sub;
  a.className = `show ${tone}`;
  clearTimeout(announce.timer);
  announce.timer = setTimeout(() => { a.className = tone; }, 2600);
}

function log(text) {
  const ul = $('log');
  ul.prepend(el('li', null, text));
  while (ul.children.length > 6) ul.lastChild.remove();
}

function bubble(seat, text, tone = '') {
  const tag = G.tags[seat];
  const b = tag.querySelector('.bubble');
  b.textContent = text;
  b.className = `bubble show ${tone}`;
  clearTimeout(tag.timer);
  tag.timer = setTimeout(() => { b.className = 'bubble'; }, 2400);
}

function buildTags() {
  $('tags').replaceChildren();
  $('me-tag').replaceChildren();
  G.tags = G.players.map((p) => {
    const tag = el('div', 'tag');
    tag.style.setProperty('--c', CHARACTERS[p.char].color);
    tag.append(el('div', 'bubble'), el('div', 'tag-name', p.seat === G.me ? `${p.name} (you)` : p.name));
    const meta = el('div', 'tag-meta');
    meta.append(el('span', 'cards'), el('span', 'shots'));
    tag.append(meta);
    (p.seat === G.me ? $('me-tag') : $('tags')).append(tag);
    return tag;
  });
  refreshTags();
}

function refreshTags() {
  G.players.forEach((p, seat) => {
    const tag = G.tags[seat];
    tag.classList.toggle('out', !G.alive[seat]);
    tag.classList.toggle('turn', G.turn === seat);
    tag.querySelector('.tag-name').textContent = (seat === G.me ? `${p.name} (you)` : p.name) + (G.alive[seat] ? '' : ' · out');
    tag.querySelector('.cards').textContent = G.alive[seat] ? `${G.counts[seat]} cards` : '';
    const shots = tag.querySelector('.shots');
    shots.replaceChildren();
    for (let i = 0; i < 6; i++) shots.append(el('i', G.gone[seat].has(i) ? 'gone' : ''));
  });
}

function renderHand() {
  const hand = $('hand');
  hand.replaceChildren();
  G.hand.forEach((rank, i) => {
    const b = el('button', `hcard${G.selected.has(i) ? ' sel' : ''}`);
    b.style.backgroundImage = `url(${cardUrl[rank]})`;
    b.style.setProperty('--i', i - (G.hand.length - 1) / 2);
    b.title = RANK_INFO[rank].name;
    b.setAttribute('aria-label', `${RANK_INFO[rank].name}, card ${i + 1}`);
    b.onclick = () => toggleCard(i);
    hand.append(b);
  });
  refreshActions();
}

function toggleCard(i) {
  if (!G || i >= G.hand.length) return;
  if (G.selected.has(i)) G.selected.delete(i);
  else if (G.selected.size < 3) G.selected.add(i);
  else return toast('You can lay 3 cards at most.');
  sfx.play('select');
  renderHand();
}

function refreshActions() {
  const mine = G.myTurn;
  const n = G.selected.size;
  const rank = RANK_INFO[G.tableRank];
  $('btn-play').disabled = !mine || n === 0;
  $('btn-play').textContent = n ? `Play ${n} as ${n === 1 ? rank.name : rank.plural}` : 'Select cards';
  $('btn-liar').disabled = !mine || !G.canCall;
  $('hud').classList.toggle('my-turn', mine);
  let status = '';
  if (!G.alive[G.me]) status = 'You are out. Watching the rest of the game.';
  else if (mine) status = G.canCall ? 'Your turn: lay 1–3 cards, or call the last player a liar.' : 'Your turn: lay 1–3 cards.';
  else if (G.turn != null && G.turn >= 0) status = `Waiting for ${nameOf(G.turn)}…`;
  $('status').textContent = status;
}

function startTimer(ms) {
  const bar = $('timer-bar');
  bar.style.transition = 'none';
  bar.style.width = ms ? '100%' : '0%';
  if (!ms) return;
  void bar.offsetWidth;
  bar.style.transition = `width ${ms}ms linear`;
  bar.style.width = '0%';
}

function endMyTurn() {
  G.myTurn = false;
  G.selected.clear();
  startTimer(0);
  refreshActions();
}

$('btn-play').onclick = () => {
  if (!G || !G.myTurn || !G.selected.size) return;
  net.send({ t: 'play', cards: [...G.selected] });
  endMyTurn();
  renderHand();
};
$('btn-liar').onclick = () => {
  if (!G || !G.myTurn || !G.canCall) return;
  net.send({ t: 'call' });
  endMyTurn();
};
function pickGlass(i) {
  if (!G || !G.picking || G.gone[G.me].has(i)) return;
  G.picking = false;
  sfx.play('click');
  net.send({ t: 'glass', glass: i });
  show('picker', false);
  $('hud').classList.remove('picking');
  world.stopPick();
}
$('btn-quit').onclick = () => net.send({ t: 'leave' });
$('btn-back').onclick = () => { show('end', false); G = null; if (lobby) { renderLobby(); screen('lobby'); } else screen('menu'); };

$('btn-sound').onclick = () => { sfx.on = !sfx.on; $('btn-sound').textContent = `Sound ${sfx.on ? 'on' : 'off'}`; sfx.play('click'); };
let quality = store.get('gg-quality', 'high');
const applyQuality = () => { world.setQuality(quality); $('btn-quality').textContent = `Quality: ${quality}`; };
$('btn-quality').onclick = () => { quality = quality === 'high' ? 'low' : 'high'; store.set('gg-quality', quality); applyQuality(); };

addEventListener('keydown', (e) => {
  if (!G || e.target.tagName === 'INPUT') return;
  if (G.picking) { if (e.key >= '1' && e.key <= '6') pickGlass(Number(e.key) - 1); return; }
  if (e.key >= '1' && e.key <= '5') toggleCard(Number(e.key) - 1);
  else if (e.key === 'Enter') $('btn-play').click();
  else if (e.key.toLowerCase() === 'l') $('btn-liar').click();
});

// ------------------------------------------------------ server events
const handlers = {
  async gameStart(ev) {
    G = {
      me: ev.you, players: ev.players, n: ev.players.length,
      hand: [], selected: new Set(), tableRank: 'A', myTurn: false, canCall: false, turn: -1,
      alive: ev.players.map(() => true), drinks: ev.players.map(() => 0), counts: ev.players.map(() => 0), tags: [],
      gone: ev.players.map(() => new Set()), picking: false,
    };
    show('picker', false);
    $('hud').classList.remove('picking');
    world.stopPick();
    $('log').replaceChildren();
    show('end', false);
    screen('game');
    world.setupPlayers(ev.players.map((p) => ({ view: viewOf(p.seat), style: p.char })));
    buildTags();
    renderHand();
    announce('Take a seat', 'Six shots each. One of yours is spiked.');
  },

  async round(ev) {
    G.tableRank = ev.tableRank;
    G.alive = ev.alive;
    G.turn = -1; G.myTurn = false;
    G.hand = []; G.selected.clear();
    G.counts = ev.counts.map(() => 0);
    renderHand();
    refreshTags();
    world.setTurn(-1);
    await world.clearTable();
    G.players.forEach((p) => world.setHandCount(viewOf(p.seat), 0));
    const rank = RANK_INFO[ev.tableRank];
    $('table-rank').textContent = rank.plural;
    $('table-pill').style.setProperty('--c', rank.color);
    $('round-pill').textContent = `Round ${ev.n}`;
    announce(`Round ${ev.n}`, `Table card: ${rank.plural}`);
    log(`Round ${ev.n}: table card is ${rank.plural}.`);
    const perView = [0, 0, 0, 0];
    ev.counts.forEach((c, seat) => { perView[viewOf(seat)] = c; });
    await world.deal(perView);
    G.counts = ev.counts;
    G.hand = ev.hand || [];
    renderHand();
    refreshTags();
  },

  async turn(ev) {
    G.turn = ev.seat;
    G.canCall = ev.canCall;
    world.setTurn(viewOf(ev.seat));
    refreshTags();
    if (ev.mustCall) {
      announce(`${nameOf(ev.seat)} ${ev.seat === G.me ? 'are' : 'is'} the last one holding cards`, 'Forced to call liar', 'warn');
      G.myTurn = false;
    } else if (ev.seat === G.me) {
      G.myTurn = true;
      sfx.play('turn');
      startTimer(ev.ms);
    }
    refreshActions();
  },

  async played(ev) {
    const rank = RANK_INFO[G.tableRank];
    const v = viewOf(ev.seat);
    if (ev.seat === G.me) { G.hand = ev.hand; endMyTurn(); renderHand(); }
    G.counts = ev.counts;
    world.setHandCount(v, ev.counts[ev.seat]);
    refreshTags();
    const claim = `${ev.count} × ${ev.count === 1 ? rank.name : rank.plural}`;
    bubble(ev.seat, claim);
    log(`${nameOf(ev.seat)} laid ${claim}.`);
    if (ev.tell) world.setExpr(v, 'nervous', 1.6);
    await world.playCards(v, ev.count);
  },

  async called(ev) {
    if (ev.caller === G.me) endMyTurn();
    G.turn = -1;
    refreshTags();
    world.setTurn(-1);
    world.pointAt(viewOf(ev.caller), viewOf(ev.target));
    world.setExpr(viewOf(ev.target), 'shock', 3);
    bubble(ev.caller, 'LIAR!', 'liar');
    sfx.play('liar');
    world.flash(0xff5a5a, 0.9);
    await wait(0.9);
    await world.reveal(ev.cards, ev.truth);
    const shown = ev.cards.map((c) => RANK_INFO[c].name).join(', ');
    const who = nameOf(ev.loser);
    announce(ev.truth ? 'It was the truth' : 'Caught lying', `${shown} · ${who} ${ev.loser === G.me ? 'drink' : 'drinks'}`, ev.truth ? 'good' : 'bad');
    log(`${nameOf(ev.caller)} called ${nameOf(ev.target)}: ${ev.truth ? 'truth' : 'lie'} (${shown}).`);
    await wait(2.3);
    await world.unreveal();
  },

  async choose(ev) {
    world.setTurn(viewOf(ev.seat));
    if (ev.seat !== G.me || !ev.ms) {
      announce(`${nameOf(ev.seat)} ${ev.seat === G.me ? 'pick' : 'picks'} a shot`, 'One of them is spiked…', 'warn');
      return;
    }
    G.picking = true;
    show('picker');
    $('hud').classList.add('picking');
    world.startPick(ev.remaining, pickGlass);
    sfx.play('turn');
    const bar = $('picker-bar');
    bar.style.transition = 'none'; bar.style.width = '100%';
    void bar.offsetWidth;
    bar.style.transition = `width ${ev.ms}ms linear`; bar.style.width = '0%';
  },

  async drink(ev) {
    const v = viewOf(ev.seat);
    const who = nameOf(ev.seat);
    G.picking = false;
    show('picker', false);
    $('hud').classList.remove('picking');
    world.stopPick();
    G.gone[ev.seat].add(ev.glass);
    world.setTurn(-1);
    await world.drink(v, ev.glass, ev.out);
    G.drinks[ev.seat]++;
    if (ev.out) {
      G.alive[ev.seat] = false;
      G.counts[ev.seat] = 0;
      announce(`${who} ${ev.seat === G.me ? 'are' : 'is'} out`, 'That one was spiked.', 'bad');
      log(`${who} drank the spiked shot.`);
      if (ev.seat === G.me) { G.hand = []; renderHand(); }
    } else {
      announce(`${who} ${ev.seat === G.me ? 'survive' : 'survives'}`, `${6 - G.drinks[ev.seat]} shots left`, 'good');
      log(`${who} drank and stayed upright.`);
    }
    refreshTags();
    refreshActions();
  },

  async seatBot(ev) {
    toast(`${ev.name.replace(' (bot)', '')} left. A bot took over.`);
    G.players[ev.seat].name = ev.name;
    refreshTags();
  },

  async gameOver(ev) {
    world.setTurn(-1);
    const won = ev.winner === G.me;
    sfx.play(won ? 'win' : 'lose');
    $('end-title').textContent = won ? 'You win' : `${ev.name} wins`;
    $('end-sub').textContent = won ? 'Last one upright. The bar is yours.' : 'Better luck at the next table.';
    await wait(1.2);
    show('end');
  },
};

// =============================================================== loop
let last = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - last) / 1000, 0.1));
  last = now;
  // catch up if the tab was in the background and events piled up
  updateTweens(dt * (queue.length > 2 ? 5 : 1));
  world.update(dt);
  if (G) {
    G.players.forEach((p, seat) => {
      if (seat === G.me) return;
      const pos = world.tagPos(viewOf(seat));
      const tag = G.tags[seat];
      if (!pos) { tag.style.opacity = 0; return; }
      tag.style.opacity = '';
      const half = tag.offsetWidth / 2 + 10;
      const x = Math.min(Math.max(pos.x, half), innerWidth - half);
      tag.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${Math.max(pos.y, 112).toFixed(1)}px)`;
    });
  }
  requestAnimationFrame(frame);
}

// ============================================================== start
applyQuality();
screen('menu');

// Developer aid: ?inspect=<0-3> shows a close-up of one character with the UI
// hidden; add &fall=1 to knock that character off the stool after 2 seconds.
const params = new URLSearchParams(location.search);
if (params.has('inspect')) {
  const i = Number(params.get('inspect')) || 0;
  $('ui').style.display = 'none';
  const wide = params.has('fall') || params.has('wide');
  setTimeout(() => {
    const h = world.headPos(i);
    const out = h.clone().setY(0).normalize();
    const side = { x: -out.z, z: out.x };
    world.debugCam = wide
      ? { pos: [h.x + out.x * 1.0 + side.x * 1.9, 1.35, h.z + out.z * 1.0 + side.z * 1.9], look: [h.x + out.x * 0.2, 0.6, h.z + out.z * 0.2] }
      : { pos: [h.x * 0.45 + side.x * 0.25, h.y + 0.03, h.z * 0.45 + side.z * 0.25], look: [h.x, h.y - 0.1, h.z] };
  }, 1500);
  if (params.has('fall')) setTimeout(() => world.drink(i, 2, true), 3000);
}
requestAnimationFrame(frame);
net.connect().then(() => {
  show('loading', false);
  net.send({ t: 'list' });
  setInterval(() => { if (!lobby && !G) net.send({ t: 'list' }); }, 5000);
  const code = new URLSearchParams(location.search).get('join');
  if (code) { $('code').value = code.toUpperCase().slice(0, 4); toast('Enter your name, then press Join.'); }
});
