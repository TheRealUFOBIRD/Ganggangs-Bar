// Client entry: menus, lobby, first-person controls, HUD, and the event player
// that turns server messages into animations.
import { World } from './world.js';
import { ModelCharacter } from './characters.js';
import { ROSTER } from './roster.js';
import { makeCardArt, RANK_INFO } from './textures.js';
import { updateTweens, wait } from './tween.js';
import { Net } from './net.js';
import { Sfx } from './audio.js';
import { Radio } from './radio.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);

// every playable character (src/roster.js, shared with the server)
export const CHARACTERS = ROSTER;

/** Round profile picture of a character (falls back to its initial). */
function avatar(i, cls = 'avatar') {
  const c = CHARACTERS[i] || CHARACTERS[0];
  const a = el('span', cls);
  a.style.setProperty('--c', c.color);
  const img = new Image();
  img.alt = c.name;
  img.draggable = false;
  img.onerror = () => { img.remove(); a.textContent = c.name[0]; };
  img.src = `assets/portraits/${c.id}.png`;
  a.append(img);
  return a;
}
// which chair each seat takes, by player count (chair 0 faces the bar)
const LAYOUT = { 2: [0, 2], 3: [0, 1, 3], 4: [0, 1, 2, 3], 5: [0, 1, 2, 3, 4], 6: [0, 1, 2, 3, 4, 5] };
const MAX_PLAYERS = 6;
const MOUSE_SENS = 0.0022;

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

const sfx = new Sfx();
let world = null;   // created once fonts are ready (card art uses them)
let radio = null;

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
  document.body.classList.toggle('in-game', name === 'game');
  if (name !== 'game') {
    menuOpen = false;
    show('options', false);
    if (document.pointerLockElement) { ignoreUnlock = true; document.exitPointerLock(); }
  }
  if (radio) radio.setActive(name === 'game'); // the radio plays only at the table
  if (!world) return;
  world.setMode(name === 'game' ? 'seat' : 'menu');
  if (name !== 'game') { show('picker', false); world.setupPlayers(null); }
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
    case 'look':
      // live head direction of another player: not part of the animation queue
      if (G && world) world.setRemoteLook(chairOf(msg.seat), msg.y, msg.p);
      break;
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
    if (!G && ev.t !== 'gameStart') continue; // late events from a game you already left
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
  if (!list.length) { ul.append(el('li', 'empty', 'No open tables right now. Start one!')); return; }
  for (const l of list) {
    const li = el('li');
    const info = el('div', 'li-info');
    info.append(el('b', null, `${l.host}'s table`), el('span', 'muted', `${l.count} of ${l.max} seats${l.locked ? ' · password' : ''}`));
    const b = el('button', 'btn ghost small', l.locked ? 'Unlock' : 'Sit down');
    b.onclick = () => { $('code').value = l.code; $('join-pw').value = ''; join(l.code, ''); };
    li.append(el('span', 'li-code', l.code), info, b);
    ul.append(li);
  }
}

// ============================================================== lobby
function renderLobby() {
  const l = lobby;
  const host = l.you === l.hostId;
  $('lobby-code').textContent = l.code;
  $('lobby-lock').textContent = l.locked ? 'Password protected' : l.isPublic ? 'Public table' : 'Private table';
  const slots = $('slots');
  slots.replaceChildren();
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const p = l.players[i];
    const li = el('li', p ? 'slot' : 'slot open');
    if (p) {
      const ch = CHARACTERS[p.char];
      li.style.setProperty('--c', ch.color);
      const who = el('div', 'slot-who');
      who.append(el('b', null, p.name)); // just the player's name (the portrait shows the character)
      li.append(avatar(p.char, 'avatar small'), who);
      const badges = el('div', 'badges');
      if (p.id === l.hostId) badges.append(el('span', 'badge', 'Host'));
      if (p.bot) badges.append(el('span', 'badge', 'Bot'));
      if (p.id === l.you) badges.append(el('span', 'badge you', 'You'));
      li.append(badges);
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
  // pick by picture; the name shows on hover and for your own pick
  CHARACTERS.forEach((c, i) => {
    const holder = l.players.find((p) => p.char === i);
    const mine = me && me.char === i;
    const taken = holder && !holder.bot && !mine;
    const b = el('button', `char${mine ? ' mine' : ''}${holder && !mine ? ' held' : ''}`);
    b.style.setProperty('--c', c.color);
    b.disabled = !!taken;
    b.title = holder && !mine ? `${c.name} · ${holder.name}` : c.name;
    b.setAttribute('aria-label', b.title);
    b.append(avatar(i, 'avatar'));
    if (holder && !mine) b.append(el('span', 'char-tag', holder.bot ? 'Bot' : holder.name));
    b.onclick = () => { sfx.play('select'); net.send({ t: 'pickChar', char: i }); };
    chars.append(b);
  });
  $('char-pick').textContent = me ? CHARACTERS[me.char].name : '';
  show('host-controls', host);
  $('lobby-public').checked = l.isPublic;
  $('btn-bot').disabled = l.players.length >= MAX_PLAYERS;
  $('btn-start').disabled = l.players.length < 2;
  $('lobby-hint').textContent = host
    ? (l.players.length < 2 ? 'Share the code, or add bots to fill the table.' : 'Ready when you are.')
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
// the server picks the chairs (random every game); LAYOUT is only a fallback
/** Where a seat's voice comes from: that player's mouth. Your own voice plays centred. */
const voiceFrom = (seat) => (seat === G.me ? null : world.headPos(chairOf(seat)).add({ x: 0, y: -0.08, z: 0 }));
const chairOf = (seat) => (G.players[seat].chair ?? LAYOUT[G.n][seat]);
const nameOf = (seat) => (seat === G.me ? 'You' : G.players[seat].name);

function announce(main, sub = '', tone = '') {
  const a = $('announce');
  $('announce-main').textContent = main;
  $('announce-sub').textContent = sub;
  a.className = `show ${tone}`;
  clearTimeout(announce.timer);
  announce.timer = setTimeout(() => { a.className = tone; }, 2800);
}

function log(text) {
  const ul = $('log');
  ul.prepend(el('li', null, text));
  while (ul.children.length > 5) ul.lastChild.remove();
}

function bubble(seat, text, tone = '') {
  const tag = G.tags[seat];
  const b = tag.querySelector('.bubble');
  b.textContent = text;
  b.className = `bubble show ${tone}`;
  clearTimeout(tag.timer);
  tag.timer = setTimeout(() => { b.className = 'bubble'; }, 2600);
}

function buildTags() {
  $('tags').replaceChildren();
  $('me-card').replaceChildren();
  G.tags = G.players.map((p) => {
    const tag = el('div', p.seat === G.me ? 'me' : 'tag');
    tag.style.setProperty('--c', CHARACTERS[p.char].color);
    tag.append(el('div', 'bubble'), el('div', 'tag-name'));
    const meta = el('div', 'tag-meta');
    meta.append(el('span', 'shots'), el('span', 'cards'));
    tag.append(meta);
    (p.seat === G.me ? $('me-card') : $('tags')).append(tag);
    return tag;
  });
  refreshTags();
}

function refreshTags() {
  G.players.forEach((p, seat) => {
    const tag = G.tags[seat];
    tag.classList.toggle('out', !G.alive[seat]);
    tag.classList.toggle('turn', G.turn === seat);
    tag.querySelector('.tag-name').textContent = (seat === G.me ? `${p.name} · ${CHARACTERS[p.char].name}` : p.name) + (G.alive[seat] ? '' : ' · out')
      + (G.readyPhase && G.ready && G.ready[seat] ? ' ✓' : '');
    tag.classList.toggle('ready', !!(G.readyPhase && G.ready && G.ready[seat]));
    // cards in hand, drawn as little card backs instead of a number
    // spectating (you are out): the server sends every hand, shown face up
    const cards = tag.querySelector('.cards');
    const n = G.alive[seat] ? G.counts[seat] : 0;
    const faces = !G.alive[G.me] && G.spy && G.alive[seat] ? (G.spy[seat] || []) : null;
    // animated: new cards slide in one after another, played ones lift off and fade
    const mode = faces ? 'f' + faces.join('') : 'b';
    if (cards.dataset.mode !== mode) {
      cards.dataset.mode = mode;
      cards.replaceChildren();
      const list = faces || Array(n).fill(null);
      list.forEach((r, i) => {
        const f = el('i', r ? 'face enter' : 'enter');
        if (r) { f.textContent = r; f.style.color = RANK_INFO[r].color; }
        f.style.animationDelay = `${i * 70}ms`;
        cards.append(f);
      });
    } else if (!faces) {
      const live = [...cards.children].filter((c) => !c.classList.contains('leave'));
      for (let i = live.length; i < n; i++) {
        const f = el('i', 'enter'); f.style.animationDelay = `${(i - live.length) * 70}ms`; cards.append(f);
      }
      for (const c of live.slice(n)) {
        c.classList.remove('enter'); c.classList.add('leave');
        setTimeout(() => c.remove(), 450);
      }
    }
    cards.classList.toggle('spy', !!faces);
    cards.setAttribute('aria-label', faces ? faces.join(' ') : `${n} cards`);
    // shots: built once; a glass that was just drunk tips over and empties
    const shots = tag.querySelector('.shots');
    if (shots.childElementCount !== 6) for (let i = 0; i < 6; i++) shots.append(el('i', G.gone[seat].has(i) ? 'gone' : ''));
    [...shots.children].forEach((g, i) => {
      const gone = G.gone[seat].has(i);
      if (gone && !g.classList.contains('gone')) {
        g.classList.add('drain');
        setTimeout(() => { g.classList.remove('drain'); g.classList.add('gone'); }, 650);
      } else if (!gone) g.classList.remove('gone', 'drain');
    });
  });
}

function toggleCard(i) {
  if (!G || !G.myTurn || i >= G.hand.length) return;
  if (G.selected.has(i)) G.selected.delete(i);
  else if (G.selected.size < 3) G.selected.add(i);
  else return toast('You can lay 3 cards at most.');
  sfx.play('select');
  world.setSelected(G.selected);
  refreshActions();
}

function refreshActions() {
  const mine = G.myTurn;
  const n = G.selected.size;
  const rank = RANK_INFO[G.tableRank];
  $('btn-play').disabled = !mine || n === 0 || G.mustCall; // forced: only LIAR is allowed
  $('play-label').textContent = n ? `Lay ${n} as ${n === 1 ? rank.name : rank.plural}` : `Select cards`;
  // ready vote: a big button in the middle of the screen (E works too)
  const voting = !!G.readyPhase;
  show('ready-pop', voting);
  if (voting) {
    const me = !!(G.ready && G.ready[G.me]);
    const n = G.ready ? G.ready.filter(Boolean).length : 0;
    $('btn-ready').disabled = me;
    $('ready-label').textContent = me ? 'Ready ✓' : 'Ready up';
    $('ready-pop').classList.toggle('done', me);
    $('ready-count').textContent = me ? `Waiting for the others · ${n} of ${G.ready.length} ready` : `${n} of ${G.ready.length} ready`;
  }
  $('btn-liar').disabled = !mine || !G.canCall;
  $('btn-liar').classList.toggle('must', !!(mine && G.mustCall));
  // the action bar is dimmed when it isn't your move; the ready vote counts as your move
  $('hud').classList.toggle('my-turn', mine);
  world.selectable = mine && !G.mustCall;
  let status = '';
  if (G.readyPhase) {
    const n = G.ready ? G.ready.filter(Boolean).length : 0;
    status = G.ready && G.ready[G.me] ? `Waiting for the others · ${n} of ${G.ready.length} ready` : `${TOUCH ? 'Tap Ready up' : 'Press E'} when you're ready · ${n} of ${G.ready.length} ready`;
  } else if (!G.alive[G.me]) status = 'You are out. Look around and enjoy the show.';
  else if (mine) status = `Your turn · the table wants ${rank.plural}`;
  else if (G.turn != null && G.turn >= 0) status = `${nameOf(G.turn)} ${G.turn === G.me ? 'are' : 'is'} thinking…`;
  else if (G.tableRank) status = `${rank.name}'s table`;
  $('status').textContent = status;
  $('status').style.setProperty('--c', rank ? rank.css : '#fff');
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
  G.mustCall = false;
  G.selected.clear();
  world.setSelected(G.selected);
  startTimer(0);
  refreshActions();
}

function sendReady() {
  if (!G || !G.readyPhase || (G.ready && G.ready[G.me])) return;
  sfx.play('click');
  G.ready[G.me] = true; // shown right away; the server confirms with readyState
  refreshTags(); refreshActions();
  net.send({ t: 'ready' });
}

function playSelected() {
  if (G && G.readyPhase) return sendReady();
  if (!G || !G.myTurn || G.mustCall || !G.selected.size) return;
  sfx.play('click');
  G.lastPick = [...G.selected]; // which cards of your hand fly to the table
  net.send({ t: 'play', cards: [...G.selected] });
  endMyTurn();
}
function callLiar() {
  if (!G || !G.myTurn || !G.canCall) return;
  net.send({ t: 'call' });
  endMyTurn();
}
function pickGlass(i) {
  if (!G || !G.picking || G.gone[G.me].has(i)) return;
  G.picking = false;
  sfx.play('click');
  net.send({ t: 'glass', glass: i });
  show('picker', false);
  world.stopPick();
}

$('btn-play').onclick = playSelected;
$('btn-ready').onclick = (e) => { e.currentTarget.blur(); sendReady(); };
$('btn-liar').onclick = callLiar;
// in-game buttons give the focus back after a click, so no key can trigger them later
for (const id of ['btn-play', 'btn-liar']) $(id).addEventListener('click', (e) => e.currentTarget.blur());
$('btn-back').onclick = () => { show('end', false); G = null; if (lobby) { renderLobby(); screen('lobby'); } else screen('menu'); };

// ---------------------------------------------------------- settings
// Personal settings: stored in this browser only, never sent to the server,
// so each player's choices affect only their own game.
// phones and tablets: touch to look and tap to pick, on-screen buttons
const TOUCH = matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
document.body.classList.toggle('touch', TOUCH);
// phones (not tablets) get their own compact layout (style.css: "phone UI")
const phoneCheck = () => document.body.classList.toggle('phone', TOUCH && Math.min(innerWidth, innerHeight) <= 600);
phoneCheck();
addEventListener('resize', phoneCheck);

const toggles = {
  buttons: store.get('gg-buttons', TOUCH ? '1' : '0') === '1',
  sound: store.get('gg-sound', '1') === '1',
  music: store.get('gg-music', '1') === '1',
  soundVol: Number(store.get('gg-sound-vol', '70')),
  musicVol: Number(store.get('gg-music-vol', '50')),
  sens: Number(store.get('gg-sens', '5')),
  quality: store.get('gg-quality', TOUCH ? 'low' : 'high'), // phones: light by default
  aa: store.get('gg-aa', 'off'),
};
const mouseSens = () => MOUSE_SENS * (0.25 + toggles.sens * 0.15); // 1..10, 5 = default

/** Sliders: the filled part of the track follows the value (CSS var --p). */
function paintRange(el) { el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min) * 100) + '%'); }
document.addEventListener('input', (e) => { if (e.target.type === 'range') paintRange(e.target); });

function applySettings() {
  sfx.on = toggles.sound;
  sfx.volume = toggles.soundVol / 100;
  if (radio) { radio.setVolume(toggles.musicVol / 100); radio.setOn(toggles.music); }
  if (world) world.setQuality(toggles.quality);
  if (world) world.setAntialias(toggles.aa === 'on');
  $('opt-music').checked = toggles.music;
  $('opt-sound').checked = toggles.sound;
  $('opt-music-vol').value = toggles.musicVol;
  $('opt-sound-vol').value = toggles.soundVol;
  $('opt-sens').value = toggles.sens;
  $('opt-buttons').checked = toggles.buttons || TOUCH;
  $('opt-buttons').disabled = TOUCH; // a phone has no keys: the buttons stay on
  $('opt-sens-val').textContent = String(toggles.sens);
  document.querySelectorAll('input[type=range]').forEach(paintRange);
  $('opt-music-vol').disabled = !toggles.music;
  $('opt-sound-vol').disabled = !toggles.sound;
  for (const b of document.querySelectorAll('[data-quality]')) b.classList.toggle('on', b.dataset.quality === toggles.quality);
  for (const b of document.querySelectorAll('[data-aa]')) b.classList.toggle('on', b.dataset.aa === toggles.aa);
}
const saveSetting = (key, storeKey, value) => { toggles[key] = value; store.set(storeKey, typeof value === 'boolean' ? (value ? '1' : '0') : String(value)); applySettings(); };
$('opt-music').onchange = (e) => saveSetting('music', 'gg-music', e.target.checked);
$('opt-sound').onchange = (e) => { saveSetting('sound', 'gg-sound', e.target.checked); sfx.play('click'); };
$('opt-music-vol').oninput = (e) => saveSetting('musicVol', 'gg-music-vol', Number(e.target.value));
$('opt-sound-vol').oninput = (e) => saveSetting('soundVol', 'gg-sound-vol', Number(e.target.value));
$('opt-sound-vol').onchange = () => sfx.play('select');
$('opt-sens').oninput = (e) => saveSetting('sens', 'gg-sens', Number(e.target.value));
$('opt-buttons').onchange = (e) => { saveSetting('buttons', 'gg-buttons', e.target.checked); sfx.play('click'); };
for (const b of document.querySelectorAll('[data-quality]')) b.onclick = () => { saveSetting('quality', 'gg-quality', b.dataset.quality); sfx.play('click'); };
for (const b of document.querySelectorAll('[data-aa]')) b.onclick = () => { saveSetting('aa', 'gg-aa', b.dataset.aa); sfx.play('click'); };

// ----------------------------------------------------- options menu (Esc)
let menuOpen = false;
let ignoreUnlock = false; // we released the mouse ourselves: don't pop the menu
function openOptions() {
  if (menuOpen || !inGame()) return;
  menuOpen = true;
  show('options');
  if (locked()) { ignoreUnlock = true; document.exitPointerLock(); }
}
/**
 * recapture: grab the mouse again (button click). Not when closing with Esc:
 * the browser treats the still-held Esc as "release the mouse", which used to
 * reopen the menu straight away. Your next click captures it instead.
 */
function closeOptions(recapture = true) {
  if (!menuOpen) return;
  menuOpen = false;
  show('options', false);
  if (recapture) capture();
}
function releaseMouse() {
  if (locked()) { ignoreUnlock = true; document.exitPointerLock(); }
}
$('btn-resume').onclick = () => closeOptions(true);
$('btn-options').onclick = () => { sfx.play('click'); openOptions(); };
$('btn-quit').onclick = () => { menuOpen = false; show('options', false); net.send({ t: 'leave' }); };

// ----------------------------------------------------- first person
// The camera follows the mouse directly (no button held) and you always aim
// with the dot in the middle of the screen. The first click also captures the
// mouse (pointer lock) so it can't leave the window; if the browser refuses
// (e.g. inside a preview iframe), plain mouse movement still steers.
const canvas = $('scene');
const locked = () => document.pointerLockElement === canvas;
const inGame = () => G && world && world.mode === 'seat';

/** Act on whatever the crosshair points at. Returns true if it did something. */
function interact() {
  const h = world.hover;
  if (!h) return false;
  if (h.type === 'card') { toggleCard(h.index); return true; }
  if (h.type === 'glass') { pickGlass(h.index); return true; }
  return false;
}

function capture() {
  if (locked() || !canvas.requestPointerLock) return;
  try {
    const p = canvas.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  } catch { /* not allowed here: free mouse movement still works */ }
}

// mousedown / mouseup, not pointer events: while one button is held, pressing a
// second one fires no new pointerdown (only a pointermove), so a left click
// during a right-button zoom was lost.
canvas.addEventListener('mousedown', (e) => {
  if (!inGame() || menuOpen) return;
  if (performance.now() - lastTouch < 800) return; // the browser's copy of a tap
  if (e.button === 0) { const b = aimedButton(); if (b) { b.click(); capture(); return; } }
  if (e.button === 2) { rightDown = true; world.zooming = true; return; }
  if (e.button !== 0) return;
  interact();
  capture();
});
// Right mouse: hold to zoom in a little (it does nothing else).
let rightDown = false;
addEventListener('mouseup', (e) => {
  if (e.button !== 2 || !rightDown) return;
  rightDown = false; world.zooming = false;
});
addEventListener('blur', () => { rightDown = false; world.zooming = false; showDeck(false); });

// ------------------------------------------------- floating buttons, touch
/** The floating button under the crosshair (the mouse is captured), if any. */
function aimedButton() {
  if (!(toggles.buttons || TOUCH)) return null;
  const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  const b = el && el.closest('.fa-btn');
  return b && !b.disabled && b.offsetParent ? b : null;
}
$('fa-play').onclick = () => playSelected();
$('fa-liar').onclick = () => callLiar();
$('watch-prev').onclick = () => cycleWatch(1);
$('watch-next').onclick = () => cycleWatch(-1);
document.querySelector('.deck-hint').onclick = () => showDeck(!$('deck-info').classList.contains('show'));

/** Every frame: the Play / LIAR buttons float just above your cards. */
function placeFloatActions() {
  const box = $('float-actions');
  const on = (toggles.buttons || TOUCH) && !menuOpen && G && G.myTurn && G.alive[G.me] && !G.readyPhase && !G.picking;
  const pos = on ? world.fanScreen() : null;
  box.classList.toggle('show', !!pos);
  if (pos) {
    box.style.left = pos.x + 'px';
    box.style.top = pos.y + 'px';
    const n = G.selected.size;
    $('fa-play').disabled = !n || G.mustCall;
    $('fa-play').textContent = n ? 'Play ' + n : 'Pick cards';
    $('fa-liar').disabled = !G.canCall;
    $('fa-liar').hidden = !G.canCall;
    const aimed = !TOUCH && locked() ? aimedButton() : null;
    for (const b of box.querySelectorAll('.fa-btn')) b.classList.toggle('aim', b === aimed);
  }
  $('watch-nav').classList.toggle('show', !!(!menuOpen && G && G.alive && !G.alive[G.me]));
}

// touch: drag to look around, tap to pick a card / a shot
let lastTouch = 0, touch = null;
canvas.addEventListener('touchstart', (e) => {
  lastTouch = performance.now();
  if (!inGame() || menuOpen) return;
  e.preventDefault();
  if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen().catch(() => {}); // more room on a phone
  }
  const t = e.changedTouches[0];
  if (!touch) touch = { id: t.identifier, x: t.clientX, y: t.clientY, x0: t.clientX, y0: t.clientY, t0: lastTouch };
}, { passive: false });
canvas.addEventListener('touchmove', (e) => {
  lastTouch = performance.now();
  if (!touch || !inGame()) return;
  e.preventDefault();
  for (const t of e.changedTouches) {
    if (t.identifier !== touch.id) continue;
    const s = 0.0035 * (0.25 + toggles.sens * 0.15);
    world.addLook(-(t.clientX - touch.x) * s, -(t.clientY - touch.y) * s);
    touch.x = t.clientX; touch.y = t.clientY;
  }
}, { passive: false });
canvas.addEventListener('touchend', (e) => {
  lastTouch = performance.now();
  if (!touch) return;
  for (const t of e.changedTouches) {
    if (t.identifier !== touch.id) continue;
    const moved = Math.hypot(t.clientX - touch.x0, t.clientY - touch.y0);
    if (moved < 12 && lastTouch - touch.t0 < 400 && inGame() && !menuOpen) {
      // a tap: pick what is under the finger
      const h = world.pickAtPoint(t.clientX / innerWidth * 2 - 1, -(t.clientY / innerHeight) * 2 + 1);
      if (h && h.type === 'card') toggleCard(h.index);
      else if (h && h.type === 'glass') pickGlass(h.index);
    }
    touch = null;
  }
});
canvas.addEventListener('touchcancel', () => { touch = null; });

// hold F: how many cards of each kind are in this game's deck (2 per rank per
// seat, at least 8: bigger tables play with more cards)
// out of the game: A / D step through the living players' eyes (and your own seat)
function cycleWatch(dir) {
  const n = world.N, mine = chairOf(G.me);
  const list = [-1, ...G.players.map((p) => p.seat).filter((s) => s !== G.me && G.alive[s])
    .sort((a, b) => (chairOf(a) - mine + n) % n - (chairOf(b) - mine + n) % n)];
  const i = Math.max(0, list.indexOf(G.watch));
  G.watch = list[(i + dir + list.length) % list.length];
  refreshWatch();
  if (G.watch >= 0) toast(`Watching ${nameOf(G.watch)}`);
}
// keep the watched hand current (and leave a player who is out)
function refreshWatch() {
  if (!G || G.alive[G.me]) return;
  if (G.watch >= 0 && !G.alive[G.watch]) G.watch = -1;
  world.spectate(G.watch >= 0 ? chairOf(G.watch) : -1, G.watch >= 0 && G.spy ? G.spy[G.watch] || [] : []);
}

function showDeck(on) {
  const box = $('deck-info');
  if (on && G) {
    const per = 2 * Math.max(4, G.n);
    const rows = box.querySelector('.deck-rows');
    rows.replaceChildren(...['A', 'K', 'Q'].map((r) => {
      const row = el('div', 'deck-row' + (r === G.tableRank ? ' on' : ''));
      row.style.setProperty('--rc', RANK_INFO[r].css);
      row.append(el('b', null, String(per)), el('span', null, RANK_INFO[r].plural));
      return row;
    }));
    box.querySelector('.deck-note').textContent = `${per * 3} cards · ${G.n} players${G.n > 4 ? ' (bigger table, more cards)' : ''}`;
  }
  box.classList.toggle('show', !!(on && G));
}
addEventListener('keyup', (e) => { if (e.key.toLowerCase() === 'f') showDeck(false); });
addEventListener('pointermove', (e) => {
  if (!inGame() || menuOpen || e.pointerType === 'touch') return;
  const s = mouseSens();
  world.addLook(-e.movementX * s, -e.movementY * s);
});
canvas.addEventListener('contextmenu', (e) => { if (inGame()) e.preventDefault(); });
document.addEventListener('pointerlockchange', () => {
  document.body.classList.toggle('locked', locked());
  // Esc while the mouse is captured: the browser releases it (the page never
  // sees the key), so that release is what opens the menu
  if (!locked()) {
    if (ignoreUnlock) ignoreUnlock = false;
    else if (inGame()) openOptions();
  }
});

addEventListener('keydown', (e) => {
  // game over: E goes back to the table, no mouse needed
  if (!$('end').classList.contains('hidden') && e.key.toLowerCase() === 'e' && !e.repeat) { $('btn-back').click(); return; }
  if (!G) return;
  if (e.key === 'Escape') {
    if (e.repeat) return;
    if (menuOpen) closeOptions(false); else openOptions();
    return;
  }
  if (menuOpen || e.target.tagName === 'INPUT') return;
  // a game button keeps keyboard focus after a click: Space / Enter would then
  // "press" it again (e.g. a LIAR call nobody meant). Keys are handled below only.
  if (e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) e.preventDefault();
  if (e.repeat) return; // holding a key must not fire it again
  const k = e.key.toLowerCase();
  if (k === 'f') { showDeck(true); return; }
  if (!G.alive[G.me] && (k === 'a' || k === 'd')) { cycleWatch(k === 'd' ? -1 : 1); return; }
  if (G.picking) { if (k >= '1' && k <= '6') pickGlass(Number(k) - 1); return; }
  if (k >= '1' && k <= '5') toggleCard(Number(k) - 1);
  else if (k === 'e' || k === 'enter') playSelected();
  else if (k === 'q' || k === 'l') callLiar();
});

// send where we look, so our character turns its head for everyone else
let lastLook = { y: 9, p: 9 }, lastLookAt = 0;
function sendLook(now) {
  if (!G || !G.alive[G.me] || now - lastLookAt < 100) return;
  const { yaw, pitch } = world.view;
  if (Math.abs(yaw - lastLook.y) < 0.02 && Math.abs(pitch - lastLook.p) < 0.02) return;
  lastLook = { y: yaw, p: pitch }; lastLookAt = now;
  net.send({ t: 'look', y: +yaw.toFixed(3), p: +pitch.toFixed(3) });
}

// ------------------------------------------------------ server events
const handlers = {
  async gameStart(ev) {
    G = {
      me: ev.you, players: ev.players, n: ev.players.length,
      hand: [], selected: new Set(), tableRank: null, myTurn: false, canCall: false, turn: -1,
      alive: ev.players.map(() => true), drinks: ev.players.map(() => 0), counts: ev.players.map(() => 0), tags: [],
      gone: ev.players.map(() => new Set()), picking: false, watch: -1,
    };
    show('picker', false);
    $('log').replaceChildren();
    show('end', false);
    // characters not seen yet are downloaded (and their shaders compiled) first
    const styles = ev.players.map((p) => p.char);
    if (ev.bartender >= 0) styles.push(ev.bartender); // loads with the players
    if (styles.some((i) => !world.chars[i] || !world.chars[i].ready)) {
      show('seating');
      await world.preload(styles);
      show('seating', false);
    } else await world.preload(styles);
    screen('game');
    world.setupPlayers(ev.players.map((p) => ({ chair: chairOf(p.seat), style: p.char })), chairOf(G.me), ev.bartender);
    buildTags();
    refreshActions();
    announce('Take a seat', 'Six shots each. One of yours is spiked.');
  },

  async readyCheck(ev) {
    G.readyPhase = true;
    G.ready = ev.ready;
    announce('Take your time', "Press E when you're ready", 'warn');
    refreshTags(); refreshActions();
  },

  async readyState(ev) {
    G.ready = ev.ready;
    refreshTags(); refreshActions();
  },

  async round(ev) {
    G.readyPhase = false;
    G.tableRank = ev.tableRank;
    G.roundNo = ev.n;
    G.alive = ev.alive;
    G.turn = -1; G.myTurn = false;
    G.hand = []; G.selected.clear();
    G.counts = ev.counts.map(() => 0);
    world.setMyHand([]);
    refreshTags();
    refreshActions();
    world.setTurn(-1);
    await world.clearTable();
    G.players.forEach((p) => world.setHandCount(chairOf(p.seat), 0));
    const rank = RANK_INFO[ev.tableRank];
    $('round-no').textContent = String(ev.n);
    log(`Round ${ev.n}: ${rank.name}'s table.`);
    world.showTableCard(ev.tableRank); // hovers over the table for ~5 s
    sfx.table(ev.tableRank); // narrator: "Queen's table"
    const perChair = [0, 0, 0, 0, 0, 0];
    ev.counts.forEach((c, seat) => { perChair[chairOf(seat)] = c; });
    await world.deal(perChair);
    G.counts = ev.counts;
    G.spy = ev.hands || null; // everyone's hand, only sent to players who are out
    refreshWatch();
    G.hand = ev.hand || [];
    world.setMyHand(G.hand);
    refreshTags();
    refreshActions();
  },

  async turn(ev) {
    G.turn = ev.seat;
    G.canCall = ev.canCall;
    world.setTurn(chairOf(ev.seat));
    refreshTags();
    G.mustCall = !!ev.mustCall && ev.seat === G.me;
    if (G.mustCall) {
      // everyone else is out of cards: you have to call liar (the button pulses;
      // the server calls it for you only if the timer runs out)
      announce('You are the last one holding cards', 'Call LIAR!', 'warn');
      G.myTurn = true;
      sfx.play('turn');
      startTimer(ev.ms);
    } else if (ev.mustCall) {
      announce(`${nameOf(ev.seat)} is the last one holding cards`, 'Forced to call liar', 'warn');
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
    const c = chairOf(ev.seat);
    if (ev.seat === G.me) { G.hand = ev.hand; endMyTurn(); }
    G.counts = ev.counts;
    if (ev.hands) { G.spy = ev.hands; refreshWatch(); }
    world.setHandCount(c, ev.counts[ev.seat]);
    refreshTags();
    const claim = `${ev.count} × ${ev.count === 1 ? rank.name : rank.plural}`;
    bubble(ev.seat, claim);
    // voice lines in a row: "2 Queens" (whoever laid them), "Huh, I'm outta cards" (same
    // player, if that was their last), "Ain't no way" (another player, after 3 cards)
    let next = sfx.claim(ev.count, G.tableRank, voiceFrom(ev.seat));
    if (ev.counts[ev.seat] === 0) {
      next = sfx.outOfCards(voiceFrom(ev.seat), next);
      // out of cards: safe for the rest of the round, skipped until the next one
      announce(ev.seat === G.me ? 'You are out of cards' : `${nameOf(ev.seat)} is out of cards`, 'Safe this round', 'good');
    }
    if (ev.quip) sfx.threeCards(ev.quip.line, voiceFrom(ev.quip.seat), next);
    log(`${nameOf(ev.seat)} laid ${claim}.`);
    if (ev.tell) world.setExpr(c, 'nervous', 1.6);
    // your own hand: the played cards leave it at once, the rest stays in view
    let picked = null;
    if (ev.seat === G.me) {
      // the server lays card 0 when your timer runs out
      picked = G.lastPick && G.lastPick.length === ev.count ? G.lastPick : [0];
      G.lastPick = null;
    }
    await world.playCards(c, ev.count, ev.seat === G.me ? G.hand : null, picked);
  },

  /** Everyone else emptied their hand: the last one holding cards drinks. */
  async stuck(ev) {
    G.turn = -1;
    refreshTags();
    refreshActions();
    world.setTurn(-1);
    world.setExpr(chairOf(ev.seat), 'shock', 3);
    const me = ev.seat === G.me;
    announce(me ? 'You are the last one holding cards' : `${nameOf(ev.seat)} is the last one holding cards`, me ? 'Drink' : 'Drinks', 'bad');
    log(`${nameOf(ev.seat)} was the last one holding cards.`);
  },

  async called(ev) {
    if (ev.caller === G.me) endMyTurn();
    G.turn = -1;
    refreshTags();
    refreshActions();
    world.setTurn(-1);
    world.pointAt(chairOf(ev.caller), chairOf(ev.target));
    world.setExpr(chairOf(ev.target), 'shock', 3);
    bubble(ev.caller, 'LIAR!', 'liar');
    sfx.play('liar', voiceFrom(ev.caller)); // the caller shouts it
    world.flash(0xff5a5a, 0.9);
    await wait(0.9);
    await world.reveal(ev.cards, ev.truth);
    const shown = ev.cards.map((x) => RANK_INFO[x].name).join(', ');
    const who = nameOf(ev.loser);
    announce(ev.truth ? 'It was the truth' : 'Caught lying', `${shown} · ${who} ${ev.loser === G.me ? 'drink' : 'drinks'}`, ev.truth ? 'good' : 'bad');
    // the loser complains: one random voice line, from the "caught lying" set or,
    // if the accused told the truth, the "wrong accusation" set. The pick is
    // derived from game state every client shares, so all players hear the same line.
    const drinksSoFar = G.drinks.reduce((a, b) => a + b, 0);
    const pick = Math.abs(Math.floor(Math.sin(G.roundNo * 12.9898 + ev.loser * 78.233 + drinksSoFar * 37.719) * 43758.5453));
    // ev.loser is the one who talks: the liar if caught, the caller if it was the truth
    sfx.drinker(pick, ev.truth, voiceFrom(ev.loser));
    log(`${nameOf(ev.caller)} called ${nameOf(ev.target)}: ${ev.truth ? 'truth' : 'lie'} (${shown}).`);
    await wait(2.3);
    await world.unreveal();
  },

  async choose(ev) {
    world.setTurn(chairOf(ev.seat), false);
    if (ev.seat !== G.me || !ev.ms) {
      announce(`${nameOf(ev.seat)} ${ev.seat === G.me ? 'pick' : 'picks'} a shot`, 'One of them is spiked…', 'warn');
      return;
    }
    G.picking = true;
    show('picker');
    world.view.pitch = Math.min(world.view.pitch, -0.55); // glance down at your shots
    world.startPick(ev.remaining);
    sfx.play('turn');
    const bar = $('picker-bar');
    bar.style.transition = 'none'; bar.style.width = '100%';
    void bar.offsetWidth;
    bar.style.transition = `width ${ev.ms}ms linear`; bar.style.width = '0%';
  },

  async drink(ev) {
    const c = chairOf(ev.seat);
    const who = nameOf(ev.seat);
    G.picking = false;
    show('picker', false);
    world.stopPick();
    G.gone[ev.seat].add(ev.glass);
    world.setTurn(c, false); // the table light stays on the drinker, in red
    // spiked: another living player comments ("Serves you right") just after the body hits the floor
    if (ev.out && ev.quip) sfx.died(ev.quip.line, voiceFrom(ev.quip.seat), 5.4);
    await world.drink(c, ev.glass, ev.out);
    world.setTurn(-1);
    G.drinks[ev.seat]++;
    if (ev.out) {
      G.alive[ev.seat] = false;
      G.counts[ev.seat] = 0;
      world.clearLook(c);
      announce(`${who} ${ev.seat === G.me ? 'are' : 'is'} out`, 'That one was spiked.', 'bad');
      log(`${who} drank the spiked shot.`);
      if (ev.seat === G.me) { G.hand = []; world.setMyHand([]); toast('Press A / D to watch through the other players’ eyes'); }
      else refreshWatch();
    } else {
      announce(`${who} ${ev.seat === G.me ? 'survive' : 'survives'}`, `${6 - G.drinks[ev.seat]} shots left`, 'good');
      // "Haha I'm alive", from the drinker; same line on every screen (derived from round/seat/drinks)
      const pick = Math.abs(Math.floor(Math.sin(G.roundNo * 7.31 + ev.seat * 19.17 + G.drinks[ev.seat] * 3.7) * 43758.5453));
      sfx.survived(pick, voiceFrom(ev.seat));
      log(`${who} drank and stayed upright.`);
    }
    refreshTags();
    refreshActions();
  },

  async seatBot(ev) {
    toast(`${ev.name.replace(' (bot)', '')} left. A bot took over.`);
    G.players[ev.seat].name = ev.name;
    world.clearLook(chairOf(ev.seat));
    refreshTags();
  },

  async gameOver(ev) {
    world.setTurn(-1);
    const won = ev.winner === G.me;
    sfx.play(won ? 'win' : 'lose');
    $('end-title').textContent = won ? 'You win' : `${ev.name} wins`;
    $('end-sub').textContent = won ? 'Last one upright. The bar is yours.' : 'Better luck at the next table.';
    await wait(1.2);
    releaseMouse();
    show('end');
  },
};

// =============================================================== loop
let last = performance.now();
function frame(now) {
  // keep the loop alive whatever happens inside one frame
  requestAnimationFrame(frame);
  try { step(now); } catch (e) { console.error(e); }
}
function step(now) {
  const dt = Math.max(0, Math.min((now - last) / 1000, 0.1));
  last = now;
  // catch up if the tab was in the background and events piled up
  updateTweens(dt * (queue.length > 2 ? 5 : 1));
  world.update(dt);
  if (radio) radio.update();
  sfx.setListener(world.camera); // voices come from where each player sits
  placeFloatActions();
  if (G) {
    sendLook(now);
    G.players.forEach((p, seat) => {
      if (seat === G.me) return;
      const tag = G.tags[seat];
      if (!tag) return; // tags are built once the characters are seated
      const pos = world.tagPos(chairOf(seat));
      if (!pos) { tag.style.opacity = 0; return; }
      tag.style.opacity = '';
      const half = tag.offsetWidth / 2 + 10;
      const x = Math.min(Math.max(pos.x, half), innerWidth - half);
      tag.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${Math.max(pos.y, 84).toFixed(1)}px)`;
    });
    const h = world.hover;
    const hot = h && ((h.type === 'card' && G.myTurn) || h.type === 'glass');
    $('crosshair').classList.toggle('hot', !!hot);
  }
}

// ============================================================== start
// ------------------------------------------------------- loading screen
// Everything heavy happens here, before the player sees the bar: fonts, card
// art, the four character models, sound clips, every shader and texture.
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
let loadShown = 0;
function setLoad(frac, text) {
  loadShown = Math.max(loadShown, Math.min(frac, 1));
  // the last step jumps straight to full: a slide could not finish while the
  // main thread is busy compiling, so the bar used to stop short of the end
  if (loadShown >= 1) $('loader-fill').style.transition = 'none';
  $('loader-fill').style.width = `${(loadShown * 100).toFixed(1)}%`;
  $('loader-pct').textContent = `${Math.round(loadShown * 100)}%`;
  // the step names (text) are only for reading the code: the screen always says "Compiling shaders"
}

async function boot() {
  setLoad(0.02, 'Polishing the glasses…');
  // the card art and signs are painted with the web fonts: wait for them
  const fonts = ['900 italic 64px "Playfair Display"', '900 64px "Playfair Display"', '700 32px "Barlow Condensed"', '600 32px "Barlow Condensed"'];
  await Promise.race([
    Promise.all(fonts.map((f) => document.fonts.load(f))).catch(() => {}),
    new Promise((r) => setTimeout(r, 3000)),
  ]);
  setLoad(0.08, 'Printing the cards…');
  await nextFrame(); await nextFrame(); // let the loading screen paint first

  // model downloads report their bytes; the bar follows the total
  const bytes = {};
  ModelCharacter.onProgress = (url, loaded, total) => { bytes[url] = { loaded, total: total || loaded || 1 }; };
  let clips = 0, clipsTotal = 1;
  const sounds = sfx.prefetch((done, total) => { clips = done; clipsTotal = total; });

  world = new World(canvas, makeCardArt());
  setLoad(0.18, 'Seating the regulars…');
  const models = Promise.all(world.chars.map((c) => c.loaded));
  let modelsDone = false;
  models.then(() => { modelsDone = true; });
  while (!modelsDone) {
    const list = Object.values(bytes);
    const got = list.reduce((a, b) => a + b.loaded, 0), all = list.reduce((a, b) => a + b.total, 0);
    const modelFrac = list.length < world.chars.length ? got / Math.max(all, 1) * (list.length / world.chars.length) : got / Math.max(all, 1);
    const ready = world.chars.filter((c) => c.ready).length;
    setLoad(0.18 + 0.58 * modelFrac, `Seating the regulars… ${ready} of ${world.chars.length}`);
    await nextFrame();
  }
  setLoad(0.78, 'Tuning the radio…');
  await Promise.race([sounds, new Promise((r) => setTimeout(r, 8000))]);
  setLoad(0.8 + 0.04 * (clips / clipsTotal), 'Lighting the lamp…');
  world.setupPlayers(null);
  await nextFrame();
  await world.warmUp();
  // Ultra graphics: generated and compiled now, so switching to it later is instant
  setLoad(0.86, 'Polishing the wood…');
  await world.prepareUltra((f) => setLoad(0.86 + 0.13 * f, 'Polishing the wood…'));
  setLoad(1, 'Doors open');
  world.sfx = (n) => sfx.play(n);
  window.ggWorld = world; // handy in the browser console
  radio = new Radio(world);
  radio.onTrack = (title) => {
    const np = $('now-playing');
    np.querySelector('span').textContent = title;
    np.classList.add('show');
    clearTimeout(np.timer);
    np.timer = setTimeout(() => np.classList.remove('show'), 6000);
  };
  // browsers allow audio only after a gesture: switch the radio on at the first one
  const wake = () => {
    const ctx = sfx.ensure();
    radio.start(ctx).then(() => applySettings());
  };
  addEventListener('pointerdown', wake, { once: true });
  addEventListener('keydown', wake, { once: true });
  applySettings();
  screen(G ? 'game' : lobby ? 'lobby' : 'menu');

  // Developer aid: ?inspect=<chair> shows a close-up of one character with the
  // UI hidden; add &fall=1 to knock that character off the stool.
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
  if (params.has('cast')) {
    // developer aid: ?cast=8,9,10,11 seats those roster characters at the menu table
    const styles = params.get('cast').split(',').map(Number).slice(0, 6);
    await world.preload(styles);
    world.setupPlayers(styles.map((style, chair) => ({ chair, style })));
    world.chars.forEach((c) => c && c.group.parent && c.setCount(5));
  }
  if (params.has('portraits')) {
    // developer tool: re-render every character's profile picture (needs GG_DEV=1 on the server)
    const { makePortraits } = await import('./portraits.js');
    window.ggPortraits = await makePortraits(world, params.get('portraits') === '1' ? null : params.get('portraits'));
  }
  last = performance.now();
  requestAnimationFrame(frame);
  // reveal the bar (after a moment on the full progress bar)
  await nextFrame();
  await new Promise((r) => setTimeout(r, 350));
  $('loader').classList.add('done');
  setTimeout(() => $('loader').remove(), 900);

  // first visit: the bar and "Press anything to start"; any key or click opens the menu
  // (skipped for invite links, which go straight to the Join form)
  const menu = $('menu');
  const start = (e) => {
    if (!menu.classList.contains('attract')) return;
    if (e && e.type === 'keydown') e.preventDefault(); // the key does not land in the name field
    menu.classList.remove('attract');
    removeEventListener('keydown', start, true);
    removeEventListener('pointerdown', start, true);
  };
  if (params.has('join') || G || lobby) start();
  else {
    addEventListener('keydown', start, true);
    addEventListener('pointerdown', start, true);
  }
}

boot();
net.connect().then(() => {
  net.send({ t: 'list' });
  setInterval(() => { if (!lobby && !G) net.send({ t: 'list' }); }, 5000);
  const code = new URLSearchParams(location.search).get('join');
  if (code) { $('code').value = code.toUpperCase().slice(0, 4); toast('Enter your name, then press Join.'); }
});
