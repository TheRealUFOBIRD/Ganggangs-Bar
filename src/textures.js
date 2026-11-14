// Every texture in the game is painted at start-up on a canvas: no image files.
import * as THREE from 'three';

function mk(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function tex(c, repeat) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}

// deterministic random so the bar looks the same for everyone
let seed = 1337;
const R = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function woodTexture(base, dark, planks, repeat) {
  const [c, g] = mk(512, 512);
  g.fillStyle = base; g.fillRect(0, 0, 512, 512);
  const pw = 512 / planks;
  for (let i = 0; i < planks; i++) {
    g.fillStyle = `rgba(0,0,0,${R() * 0.22})`;
    g.fillRect(i * pw, 0, pw, 512);
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.fillRect(i * pw, 0, 2, 512);
    const off = R() * 512;
    g.fillRect(i * pw, off, pw, 2);
  }
  g.strokeStyle = dark;
  for (let i = 0; i < 420; i++) {
    g.globalAlpha = 0.05 + R() * 0.12;
    g.lineWidth = 0.5 + R() * 1.4;
    const x = R() * 512, y = R() * 512, len = 40 + R() * 160, wob = R() * 5;
    g.beginPath();
    g.moveTo(x, y);
    g.bezierCurveTo(x + wob, y + len * 0.3, x - wob, y + len * 0.6, x + wob * 0.5, y + len);
    g.stroke();
  }
  g.globalAlpha = 1;
  return tex(c, repeat);
}

export function feltTexture() {
  const [c, g] = mk(1024, 1024);
  const grad = g.createRadialGradient(512, 512, 60, 512, 512, 512);
  grad.addColorStop(0, '#17705f');
  grad.addColorStop(1, '#0b4238');
  g.fillStyle = grad; g.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 26000; i++) {
    g.fillStyle = R() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
    g.fillRect(R() * 1024, R() * 1024, 2, 2);
  }
  g.strokeStyle = 'rgba(232,196,120,0.55)';
  g.lineWidth = 5;
  g.beginPath(); g.arc(512, 512, 430, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 2;
  g.beginPath(); g.arc(512, 512, 412, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(512, 512, 150, 0, Math.PI * 2); g.stroke();
  g.fillStyle = 'rgba(232,196,120,0.3)';
  g.font = 'italic 900 170px Georgia, serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('G', 512, 522);
  return tex(c);
}

export function brickTexture() {
  const [c, g] = mk(512, 512);
  g.fillStyle = '#17131a'; g.fillRect(0, 0, 512, 512);
  const bh = 32, bw = 86;
  for (let row = 0; row < 16; row++) {
    for (let col = -1; col < 7; col++) {
      const x = col * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
      const l = 14 + R() * 12;
      g.fillStyle = `hsl(${342 + R() * 22}, ${18 + R() * 14}%, ${l}%)`;
      g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
      g.fillStyle = 'rgba(255,255,255,0.03)';
      g.fillRect(x + 2, y + 2, bw - 4, 3);
    }
  }
  for (let i = 0; i < 5000; i++) {
    g.fillStyle = `rgba(0,0,0,${R() * 0.25})`;
    g.fillRect(R() * 512, R() * 512, 2, 2);
  }
  return tex(c, [5, 2]);
}

export function rugTexture() {
  const [c, g] = mk(512, 512);
  g.fillStyle = '#4a1420'; g.fillRect(0, 0, 512, 512);
  g.translate(256, 256);
  const ring = (r, w, col) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); };
  ring(246, 14, '#c79a4b'); ring(226, 4, '#1c0a10'); ring(208, 22, '#7a2231'); ring(150, 3, '#c79a4b');
  for (let i = 0; i < 24; i++) {
    g.rotate(Math.PI / 12);
    g.fillStyle = '#c79a4b';
    g.beginPath(); g.moveTo(0, -200); g.lineTo(9, -182); g.lineTo(0, -164); g.lineTo(-9, -182); g.fill();
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = `rgba(0,0,0,${R() * 0.16})`;
    g.fillRect(R() * 512, R() * 512, 2, 3);
  }
  return tex(c);
}

// ---------------------------------------------------------------------- cards
export const RANK_INFO = {
  A: { name: 'Ace', plural: 'Aces', color: '#ff5d5d', glyph: 'A' },
  K: { name: 'King', plural: 'Kings', color: '#ffb23e', glyph: 'K' },
  Q: { name: 'Queen', plural: 'Queens', color: '#a57bff', glyph: 'Q' },
  J: { name: 'Joker', plural: 'Jokers', color: '#27d9b5', glyph: '★' },
};

function cardFace(rank) {
  const info = RANK_INFO[rank];
  const [c, g] = mk(256, 360);
  g.fillStyle = '#f6f1e7'; g.fillRect(0, 0, 256, 360);
  g.strokeStyle = info.color; g.lineWidth = 6;
  rr(g, 14, 14, 228, 332, 18); g.stroke();
  g.fillStyle = info.color;
  g.globalAlpha = 0.12;
  g.beginPath(); g.arc(128, 180, 86, 0, Math.PI * 2); g.fill();
  g.globalAlpha = 1;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 150px "Segoe UI", Arial, sans-serif';
  g.fillText(info.glyph, 128, 188);
  g.font = '800 40px "Segoe UI", Arial, sans-serif';
  g.fillText(info.glyph, 46, 54);
  g.save(); g.translate(210, 306); g.rotate(Math.PI); g.fillText(info.glyph, 0, 0); g.restore();
  g.font = '700 19px "Segoe UI", Arial, sans-serif';
  g.fillStyle = '#2b2530';
  g.fillText(info.name.toUpperCase(), 128, 300);
  return c;
}

function cardBack() {
  const [c, g] = mk(256, 360);
  g.fillStyle = '#161226'; g.fillRect(0, 0, 256, 360);
  g.save();
  rr(g, 16, 16, 224, 328, 16); g.clip();
  g.fillStyle = '#231a3d'; g.fillRect(0, 0, 256, 360);
  g.strokeStyle = 'rgba(255,93,143,0.5)'; g.lineWidth = 2;
  for (let i = -8; i < 16; i++) {
    g.beginPath(); g.moveTo(i * 30, 0); g.lineTo(i * 30 + 360, 360); g.stroke();
    g.beginPath(); g.moveTo(i * 30 + 360, 0); g.lineTo(i * 30, 360); g.stroke();
  }
  g.restore();
  g.strokeStyle = '#ff5d8f'; g.lineWidth = 4;
  rr(g, 16, 16, 224, 328, 16); g.stroke();
  g.fillStyle = '#161226';
  g.beginPath(); g.arc(128, 180, 50, 0, Math.PI * 2); g.fill();
  g.stroke();
  g.fillStyle = '#ff5d8f';
  g.font = 'italic 900 62px Georgia, serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('G', 128, 184);
  return c;
}

export function cardCanvases() {
  return { A: cardFace('A'), K: cardFace('K'), Q: cardFace('Q'), J: cardFace('J'), back: cardBack() };
}

export function cardTextures(canvases) {
  const out = {};
  for (const k of Object.keys(canvases)) out[k] = tex(canvases[k]);
  return out;
}

// --------------------------------------------------------------------- faces
// LED visor expressions; drawn white, tinted per character by the material.
export function visorTextures() {
  const draw = (fn) => {
    const [c, g] = mk(256, 128);
    g.fillStyle = '#000'; g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round';
    fn(g);
    return tex(c);
  };
  const both = (g, fn) => { fn(84); fn(172); };
  return {
    neutral: draw((g) => both(g, (x) => { rr(g, x - 15, 38, 30, 46, 12); g.fill(); })),
    blink: draw((g) => both(g, (x) => { rr(g, x - 19, 58, 38, 9, 4); g.fill(); })),
    happy: draw((g) => both(g, (x) => { g.beginPath(); g.arc(x, 74, 20, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); })),
    nervous: draw((g) => {
      both(g, (x) => { g.beginPath(); g.arc(x + 12, 52, 11, 0, Math.PI * 2); g.fill(); });
      g.lineWidth = 6; g.beginPath(); g.moveTo(98, 100);
      for (let i = 1; i <= 6; i++) g.lineTo(98 + i * 10, i % 2 ? 92 : 100);
      g.stroke();
    }),
    angry: draw((g) => {
      g.beginPath(); g.moveTo(62, 40); g.lineTo(108, 62); g.lineTo(104, 82); g.lineTo(64, 78); g.fill();
      g.beginPath(); g.moveTo(194, 40); g.lineTo(148, 62); g.lineTo(152, 82); g.lineTo(192, 78); g.fill();
    }),
    shock: draw((g) => both(g, (x) => { g.beginPath(); g.arc(x, 62, 20, 0, Math.PI * 2); g.stroke(); })),
    dead: draw((g) => both(g, (x) => {
      g.beginPath(); g.moveTo(x - 17, 44); g.lineTo(x + 17, 80); g.moveTo(x + 17, 44); g.lineTo(x - 17, 80); g.stroke();
    })),
  };
}

export function neonTexture() {
  const [c, g] = mk(1024, 320);
  g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 320);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round';
  const glow = (col, fn) => {
    g.strokeStyle = col; g.shadowColor = col;
    g.shadowBlur = 16; g.lineWidth = 7; g.globalAlpha = 0.9; fn();
    g.shadowBlur = 0; g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.globalAlpha = 0.55; fn();
    g.globalAlpha = 1;
  };
  g.font = 'italic 800 150px Georgia, serif';
  glow('#ff3d81', () => g.strokeText("Ganggang's", 512, 122));
  g.font = '800 78px "Segoe UI", Arial, sans-serif';
  glow('#2ff3e0', () => g.strokeText('B  A  R', 512, 248));
  glow('#2ff3e0', () => { g.beginPath(); g.moveTo(120, 248); g.lineTo(330, 248); g.moveTo(694, 248); g.lineTo(904, 248); g.stroke(); });
  g.shadowBlur = 0;
  return tex(c);
}
