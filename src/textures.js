// Every texture in the game is painted at start-up on a canvas: no image files.
// (Fonts must be loaded before these run; main.js waits for them.)
import * as THREE from 'three';

const SERIF = '"Playfair Display", Georgia, serif';
const COND = '"Barlow Condensed", "Arial Narrow", Arial, sans-serif';

function mk(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

export function tex(c, repeat, linear = false) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}

/** Marks a surface texture so the Ultra mode (ultra.js) can build PBR maps for it. */
function tag(t, kind, args = []) { t.userData = { kind, args }; return t; }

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

function grain(g, w, h, n, a) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = R() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a * 1.6})`;
    g.fillRect(R() * w, R() * h, 1 + R() * 1.5, 1 + R() * 1.5);
  }
}

// ---------------------------------------------------------------- materials
export function woodTexture(base, dark, planks, repeat) {
  const [c, g] = mk(512, 512);
  g.fillStyle = base; g.fillRect(0, 0, 512, 512);
  const pw = 512 / planks;
  for (let i = 0; i < planks; i++) {
    g.fillStyle = `rgba(0,0,0,${R() * 0.22})`;
    g.fillRect(i * pw, 0, pw, 512);
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.fillRect(i * pw, 0, 2, 512);
    g.fillRect(i * pw, R() * 512, pw, 2);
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
  return tag(tex(c, repeat), 'wood', [base, dark, planks]);
}

export function feltTexture(c1 = '#17705f', c2 = '#0b4238', logo = true) {
  const [c, g] = mk(1024, 1024);
  const grad = g.createRadialGradient(512, 512, 60, 512, 512, 512);
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  g.fillStyle = grad; g.fillRect(0, 0, 1024, 1024);
  grain(g, 1024, 1024, 26000, 0.035);
  if (logo) {
    g.strokeStyle = 'rgba(232,196,120,0.55)';
    g.lineWidth = 5;
    g.beginPath(); g.arc(512, 512, 430, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 2;
    g.beginPath(); g.arc(512, 512, 412, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(512, 512, 150, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(232,196,120,0.3)';
    g.font = `italic 900 170px ${SERIF}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('G', 512, 522);
  }
  return tag(tex(c), 'felt');
}

export function brickTexture() {
  const [c, g] = mk(512, 512);
  g.fillStyle = '#17131a'; g.fillRect(0, 0, 512, 512);
  const bh = 32, bw = 86;
  for (let row = 0; row < 16; row++) {
    for (let col = -1; col < 7; col++) {
      const x = col * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
      g.fillStyle = `hsl(${342 + R() * 22}, ${18 + R() * 14}%, ${14 + R() * 12}%)`;
      g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
      g.fillStyle = 'rgba(255,255,255,0.03)';
      g.fillRect(x + 2, y + 2, bw - 4, 3);
    }
  }
  grain(g, 512, 512, 5000, 0.08);
  return tag(tex(c, [5, 2]), 'brick');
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
  return tag(tex(c), 'rug');
}

export function leatherTexture(color) {
  const [c, g] = mk(256, 256);
  g.fillStyle = color; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2200; i++) {
    g.fillStyle = `rgba(0,0,0,${R() * 0.12})`;
    g.beginPath(); g.arc(R() * 256, R() * 256, 1 + R() * 2.5, 0, Math.PI * 2); g.fill();
  }
  grain(g, 256, 256, 3000, 0.03);
  return tag(tex(c, [2, 2]), 'leather', [color]);
}

// ---------------------------------------------------------------------- cards
export const RANK_INFO = {
  A: { name: 'Ace', plural: 'Aces', color: '#a3182e', css: '#ff5d6c' },
  K: { name: 'King', plural: 'Kings', color: '#1d3f8f', css: '#6f9bff' },
  Q: { name: 'Queen', plural: 'Queens', color: '#5a2490', css: '#b98bff' },
};
export const CARD_W = 512, CARD_H = 716;

function foilGradient(g, x0, y0, x1, y1) {
  const f = g.createLinearGradient(x0, y0, x1, y1);
  f.addColorStop(0, '#7a5518');
  f.addColorStop(0.28, '#f6dc8a');
  f.addColorStop(0.5, '#b8862e');
  f.addColorStop(0.72, '#ffe9a6');
  f.addColorStop(1, '#8a6220');
  return f;
}

// emblems drawn around (0,0), roughly 100 units wide
function emblemPath(g, rank) {
  g.beginPath();
  if (rank === 'K') { // crown
    g.moveTo(-50, 30); g.lineTo(-56, -22); g.lineTo(-28, 4); g.lineTo(0, -40); g.lineTo(28, 4); g.lineTo(56, -22); g.lineTo(50, 30);
    g.closePath();
    g.rect(-50, 36, 100, 14);
  } else if (rank === 'Q') { // tiara
    g.moveTo(-54, 34);
    g.quadraticCurveTo(-58, -6, -36, -14); g.quadraticCurveTo(-30, 8, -16, 6);
    g.quadraticCurveTo(-10, -30, 0, -44); g.quadraticCurveTo(10, -30, 16, 6);
    g.quadraticCurveTo(30, 8, 36, -14); g.quadraticCurveTo(58, -6, 54, 34);
    g.closePath();
  } else { // four-point star
    g.moveTo(0, -52); g.quadraticCurveTo(8, -8, 52, 0); g.quadraticCurveTo(8, 8, 0, 52);
    g.quadraticCurveTo(-8, 8, -52, 0); g.quadraticCurveTo(-8, -8, 0, -52);
    g.closePath();
  }
}

function emblemJewels(g, rank, fill) {
  g.fillStyle = fill;
  const dot = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
  if (rank === 'K') { dot(-56, -28, 7); dot(0, -47, 8); dot(56, -28, 7); }
  else if (rank === 'Q') { dot(0, -52, 8); dot(-36, -20, 5); dot(36, -20, 5); }
  else dot(0, 0, 9);
}

/**
 * Paints one side of a card twice: the colour canvas and a "surface" canvas
 * (R = bump height, G = roughness, B = metalness) so the gold foil shines.
 */
function cardCanvases(paint) {
  const [c, g] = mk(CARD_W, CARD_H);
  const [s, h] = mk(CARD_W, CARD_H);
  paint(g, h);
  return { color: c, surface: s };
}

function paperBase(g, h, tint) {
  const p = g.createRadialGradient(CARD_W / 2, CARD_H * 0.45, 40, CARD_W / 2, CARD_H / 2, CARD_H * 0.75);
  p.addColorStop(0, '#fbf6ea');
  p.addColorStop(1, tint);
  g.fillStyle = p; g.fillRect(0, 0, CARD_W, CARD_H);
  // linen weave
  g.globalAlpha = 0.05;
  g.fillStyle = '#6b5a3a';
  for (let y = 0; y < CARD_H; y += 3) g.fillRect(0, y, CARD_W, 1);
  for (let x = 0; x < CARD_W; x += 3) g.fillRect(x, 0, 1, CARD_H);
  g.globalAlpha = 1;
  grain(g, CARD_W, CARD_H, 9000, 0.025);
  // surface: paper is rough, not metallic, slightly bumpy
  h.fillStyle = 'rgb(110, 185, 0)'; h.fillRect(0, 0, CARD_W, CARD_H);
  for (let i = 0; i < 14000; i++) {
    const v = 90 + R() * 50;
    h.fillStyle = `rgb(${v | 0}, 185, 0)`;
    h.fillRect(R() * CARD_W, R() * CARD_H, 2, 2);
  }
}

const FOIL_SURFACE = 'rgb(200, 60, 255)'; // raised, glossy, metallic

function cardFace(rank) {
  const info = RANK_INFO[rank];
  return cardCanvases((g, h) => {
    paperBase(g, h, '#efe4cc');
    const both = (fn) => { fn(g, foilGradient(g, 0, 0, CARD_W, CARD_H)); fn(h, FOIL_SURFACE); };

    // borders: ink hairline + gold foil frame with corner notches
    g.strokeStyle = info.color; g.lineWidth = 3;
    rr(g, 18, 18, CARD_W - 36, CARD_H - 36, 26); g.stroke();
    both((x, s) => {
      x.strokeStyle = s; x.lineWidth = 7;
      rr(x, 32, 32, CARD_W - 64, CARD_H - 64, 18); x.stroke();
      x.lineWidth = 2;
      rr(x, 44, 44, CARD_W - 88, CARD_H - 88, 12); x.stroke();
    });

    // central medallion
    const cx = CARD_W / 2, cy = CARD_H / 2 + 10;
    g.save();
    g.translate(cx, cy);
    const halo = g.createRadialGradient(0, 0, 20, 0, 0, 190);
    halo.addColorStop(0, info.color + '30');
    halo.addColorStop(1, info.color + '00');
    g.fillStyle = halo; g.beginPath(); g.arc(0, 0, 190, 0, Math.PI * 2); g.fill();
    g.strokeStyle = info.color; g.globalAlpha = 0.22; g.lineWidth = 1.5;
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      g.beginPath(); g.moveTo(Math.cos(a) * 128, Math.sin(a) * 128); g.lineTo(Math.cos(a) * 172, Math.sin(a) * 172); g.stroke();
    }
    g.globalAlpha = 1;
    g.restore();
    both((x, s) => {
      x.save(); x.translate(cx, cy);
      x.strokeStyle = s; x.lineWidth = 6; x.beginPath(); x.arc(0, 0, 126, 0, Math.PI * 2); x.stroke();
      x.lineWidth = 2; x.beginPath(); x.arc(0, 0, 112, 0, Math.PI * 2); x.stroke();
      x.restore();
    });
    // the big letter: deep ink with a foil rim
    g.save(); g.translate(cx, cy);
    g.font = `italic 900 210px ${SERIF}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(40,20,0,0.35)'; g.shadowBlur = 10; g.shadowOffsetY = 5;
    g.fillStyle = info.color; g.fillText(rank, 0, 10);
    g.shadowColor = 'transparent';
    g.lineWidth = 3; g.strokeStyle = foilGradient(g, -90, -90, 90, 90); g.strokeText(rank, 0, 10);
    g.restore();
    h.save(); h.translate(cx, cy); h.font = `italic 900 210px ${SERIF}`; h.textAlign = 'center'; h.textBaseline = 'middle';
    h.fillStyle = 'rgb(170, 120, 0)'; h.fillText(rank, 0, 10); // embossed ink
    h.lineWidth = 3; h.strokeStyle = FOIL_SURFACE; h.strokeText(rank, 0, 10);
    h.restore();

    // emblem above the medallion (foil)
    both((x, s) => {
      x.save(); x.translate(cx, cy - 185); x.scale(0.62, 0.62);
      emblemPath(x, rank); x.fillStyle = s; x.fill();
      emblemJewels(x, rank, s === FOIL_SURFACE ? s : info.color);
      x.restore();
    });

    // rank name below
    g.fillStyle = '#2a2026';
    g.font = `600 30px ${COND}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if ('letterSpacing' in g) g.letterSpacing = '10px';
    g.fillText(info.name.toUpperCase(), cx + 5, cy + 178);
    if ('letterSpacing' in g) g.letterSpacing = '0px';

    // corner indices (top-left, and rotated bottom-right)
    const corner = (x) => {
      x.font = `900 76px ${SERIF}`;
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(rank, 0, 0);
    };
    for (const [px, py, rot] of [[86, 100, 0], [CARD_W - 86, CARD_H - 100, Math.PI]]) {
      g.save(); g.translate(px, py); g.rotate(rot);
      g.fillStyle = info.color; corner(g);
      g.translate(0, 64); g.scale(0.26, 0.26);
      emblemPath(g, rank); g.fillStyle = foilGradient(g, -60, -60, 60, 60); g.fill();
      g.restore();
      h.save(); h.translate(px, py); h.rotate(rot);
      h.fillStyle = 'rgb(170, 120, 0)'; corner(h);
      h.translate(0, 64); h.scale(0.26, 0.26);
      emblemPath(h, rank); h.fillStyle = FOIL_SURFACE; h.fill();
      h.restore();
    }
  });
}

function cardBack() {
  return cardCanvases((g, h) => {
    const W = CARD_W, H = CARD_H;
    g.fillStyle = '#ece0c6'; g.fillRect(0, 0, W, H);
    h.fillStyle = 'rgb(110, 185, 0)'; h.fillRect(0, 0, W, H);
    // inner field: deep oxblood lacquer
    const field = g.createLinearGradient(0, 0, W, H);
    field.addColorStop(0, '#3d0a16'); field.addColorStop(0.5, '#5a1222'); field.addColorStop(1, '#3a0914');
    g.fillStyle = field; rr(g, 30, 30, W - 60, H - 60, 20); g.fill();
    h.fillStyle = 'rgb(120, 110, 0)'; rr(h, 30, 30, W - 60, H - 60, 20); h.fill(); // glossy lacquer

    // guilloche rosettes, mirrored so the back looks the same either way up
    const rosette = (x, cx, cy, r0, r1, petals, col, lw, alpha) => {
      x.save(); x.translate(cx, cy); x.strokeStyle = col; x.lineWidth = lw; x.globalAlpha = alpha;
      for (let k = 0; k < 18; k++) {
        x.beginPath();
        for (let i = 0; i <= 360; i++) {
          const a = (i / 360) * Math.PI * 2;
          const r = r0 + (r1 - r0) * (0.5 + 0.5 * Math.sin(a * petals + k * 0.35));
          const px = Math.cos(a + k * 0.02) * r, py = Math.sin(a + k * 0.02) * r * 1.25;
          i ? x.lineTo(px, py) : x.moveTo(px, py);
        }
        x.stroke();
      }
      x.restore();
    };
    g.save(); rr(g, 30, 30, W - 60, H - 60, 20); g.clip();
    rosette(g, W / 2, H / 2, 120, 210, 12, '#e9c46a', 1, 0.42);
    rosette(g, W / 2, H / 2, 60, 110, 8, '#e9c46a', 1, 0.5);
    // diagonal lattice
    g.strokeStyle = 'rgba(233,196,106,0.13)'; g.lineWidth = 1;
    for (let i = -H; i < W + H; i += 18) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i + H, H); g.stroke();
      g.beginPath(); g.moveTo(i + H, 0); g.lineTo(i, H); g.stroke();
    }
    g.restore();
    h.save(); rr(h, 30, 30, W - 60, H - 60, 20); h.clip();
    rosette(h, W / 2, H / 2, 120, 210, 12, 'rgb(170,70,255)', 1, 0.5);
    h.restore();

    const both = (fn) => { fn(g, foilGradient(g, 0, 0, W, H)); fn(h, FOIL_SURFACE); };
    both((x, s) => {
      x.strokeStyle = s; x.lineWidth = 6; rr(x, 30, 30, W - 60, H - 60, 20); x.stroke();
      x.lineWidth = 2; rr(x, 48, 48, W - 96, H - 96, 12); x.stroke();
      // corner fans
      for (const [cx, cy, rot] of [[48, 48, 0], [W - 48, 48, Math.PI / 2], [W - 48, H - 48, Math.PI], [48, H - 48, -Math.PI / 2]]) {
        x.save(); x.translate(cx, cy); x.rotate(rot);
        for (let i = 0; i < 5; i++) { x.beginPath(); x.arc(0, 0, 18 + i * 9, 0, Math.PI / 2); x.lineWidth = 1.6; x.stroke(); }
        x.restore();
      }
      // centre medallion
      x.save(); x.translate(W / 2, H / 2);
      x.lineWidth = 5; x.beginPath(); x.arc(0, 0, 70, 0, Math.PI * 2); x.stroke();
      x.lineWidth = 2; x.beginPath(); x.arc(0, 0, 58, 0, Math.PI * 2); x.stroke();
      x.restore();
    });
    g.fillStyle = '#3d0a16'; g.beginPath(); g.arc(W / 2, H / 2, 56, 0, Math.PI * 2); g.fill();
    g.font = `italic 900 92px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = foilGradient(g, W / 2 - 50, H / 2 - 50, W / 2 + 50, H / 2 + 50); g.fillText('G', W / 2, H / 2 + 6);
    h.font = `italic 900 92px ${SERIF}`; h.textAlign = 'center'; h.textBaseline = 'middle';
    h.fillStyle = FOIL_SURFACE; h.fillText('G', W / 2, H / 2 + 6);
  });
}

/** { A, K, Q, back } -> { color: canvas, surface: canvas } */
export function makeCardArt() {
  return { A: cardFace('A'), K: cardFace('K'), Q: cardFace('Q'), back: cardBack() };
}

// Size of the round's name printed on the felt (metres) and its distance from
// the table centre; world.js uses the same numbers to place the plane.
export const TABLE_TEXT = { w: 0.6, h: 0.3, r: 0.34 };

/**
 * The round's name printed on the felt in front of you: white letters curved
 * along the round table, like the table's own markings. Drawn so that the top
 * of the canvas points to the table centre.
 */
export function tableLabel(rank) {
  const info = RANK_INFO[rank];
  const W = 1024, H = 512;
  const [c, g] = mk(W, H);
  const pxPerM = W / TABLE_TEXT.w;
  const cx = W / 2, cy = H / 2 - TABLE_TEXT.r * pxPerM; // table centre, above the canvas

  /** Text centred on the bottom of a circle of radius r (px) around the table centre. */
  const arcText = (text, r, font, spacing) => {
    g.font = font;
    const widths = [...text].map((ch) => g.measureText(ch).width + spacing);
    const total = widths.reduce((a, b) => a + b, 0) - spacing;
    let a = -total / 2 / r; // angle from straight down; negative = left
    [...text].forEach((ch, i) => {
      const mid = a + (widths[i] - spacing) / 2 / r;
      g.save();
      g.translate(cx + Math.sin(mid) * r, cy + Math.cos(mid) * r);
      g.rotate(-mid);
      g.fillText(ch, 0, 0);
      g.restore();
      a += widths[i] / r;
    });
  };
  const arcLine = (r, half, width) => {
    g.lineWidth = width;
    g.beginPath();
    g.arc(cx, cy, r, Math.PI / 2 - half, Math.PI / 2 + half);
    g.stroke();
  };

  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(255, 255, 255, 0.95)';
  g.strokeStyle = 'rgba(255, 255, 255, 0.8)';
  arcText('THIS ROUND', 0.285 * pxPerM, `600 30px ${COND}`, 9);
  arcText(`${info.name.toUpperCase()}'S TABLE`, 0.345 * pxPerM, `700 92px ${COND}`, 6);
  arcLine(0.39 * pxPerM, 0.3, 3);
  // a soft fade of the felt-print edges so it sits in the cloth, not on it
  g.globalCompositeOperation = 'destination-in';
  const fade = g.createRadialGradient(cx, cy, 0.22 * pxPerM, cx, cy, 0.44 * pxPerM);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(0.12, 'rgba(0,0,0,1)');
  fade.addColorStop(0.9, 'rgba(0,0,0,1)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fade; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'source-over';
  return tex(c);
}

// ---------------------------------------------------------------- furniture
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
  g.font = `italic 900 150px ${SERIF}`;
  glow('#ff3d81', () => g.strokeText("Ganggang's", 512, 122));
  g.font = `700 78px ${COND}`;
  glow('#2ff3e0', () => g.strokeText('B  A  R', 512, 248));
  glow('#2ff3e0', () => { g.beginPath(); g.moveTo(120, 248); g.lineTo(330, 248); g.moveTo(694, 248); g.lineTo(904, 248); g.stroke(); });
  g.shadowBlur = 0;
  return tex(c);
}

export function neonWord(text, color, w = 512, h = 160, size = 96) {
  const [c, g] = mk(w, h);
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${size}px ${COND}`;
  if ('letterSpacing' in g) g.letterSpacing = `${size * 0.12}px`;
  g.strokeStyle = color; g.shadowColor = color; g.shadowBlur = 14; g.lineWidth = 6; g.strokeText(text, w / 2, h / 2);
  g.shadowBlur = 0; g.strokeStyle = '#fff'; g.globalAlpha = 0.55; g.lineWidth = 2; g.strokeText(text, w / 2, h / 2);
  return tex(c);
}

export function dartboardTexture() {
  const [c, g] = mk(512, 512);
  g.translate(256, 256);
  g.fillStyle = '#111'; g.beginPath(); g.arc(0, 0, 254, 0, Math.PI * 2); g.fill();
  const nums = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const seg = (Math.PI * 2) / 20;
  const ring = (r0, r1, colA, colB) => {
    for (let i = 0; i < 20; i++) {
      const a0 = -Math.PI / 2 - seg / 2 + i * seg;
      g.fillStyle = i % 2 ? colB : colA;
      g.beginPath(); g.arc(0, 0, r1, a0, a0 + seg); g.arc(0, 0, r0, a0 + seg, a0, true); g.fill();
    }
  };
  ring(0, 200, '#141414', '#eadcb8');
  ring(186, 200, '#b3242e', '#1f7a43');
  ring(110, 124, '#b3242e', '#1f7a43');
  g.fillStyle = '#1f7a43'; g.beginPath(); g.arc(0, 0, 22, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#b3242e'; g.beginPath(); g.arc(0, 0, 10, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#b8b8b8'; g.lineWidth = 1.5;
  for (let i = 0; i < 20; i++) {
    const a = -Math.PI / 2 - seg / 2 + i * seg;
    g.beginPath(); g.moveTo(Math.cos(a) * 22, Math.sin(a) * 22); g.lineTo(Math.cos(a) * 200, Math.sin(a) * 200); g.stroke();
  }
  for (const r of [22, 110, 124, 186, 200]) { g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); }
  g.fillStyle = '#e8e8e8'; g.font = `600 28px ${COND}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  nums.forEach((n, i) => { const a = -Math.PI / 2 + i * seg; g.fillText(String(n), Math.cos(a) * 226, Math.sin(a) * 226); });
  return tex(c);
}

export function clockTexture() {
  const [c, g] = mk(256, 256);
  g.translate(128, 128);
  g.fillStyle = '#efe6d2'; g.beginPath(); g.arc(0, 0, 124, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#2b2120'; g.font = `700 30px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const rom = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  rom.forEach((r, i) => { const a = -Math.PI / 2 + (i / 12) * Math.PI * 2; g.font = `700 ${r.length > 2 ? 20 : 26}px ${SERIF}`; g.fillText(r, Math.cos(a) * 96, Math.sin(a) * 96); });
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    g.fillRect(Math.cos(a) * 116 - 1, Math.sin(a) * 116 - 1, i % 5 ? 2 : 4, i % 5 ? 2 : 4);
  }
  g.font = `italic 700 16px ${SERIF}`; g.fillText("Ganggang's", 0, 40);
  return tex(c);
}

export function arcadeScreen() {
  const [c, g] = mk(256, 320);
  g.fillStyle = '#05010e'; g.fillRect(0, 0, 256, 320);
  const colors = ['#ff3d81', '#2ff3e0', '#ffd24a', '#8a5cff'];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 8; x++) {
    g.fillStyle = colors[(x + y) % 4];
    g.fillRect(22 + x * 27, 40 + y * 22, 18, 12);
  }
  g.fillStyle = '#2ff3e0'; g.fillRect(110, 250, 36, 10); g.fillRect(124, 240, 8, 10);
  g.fillStyle = '#fff'; g.font = `700 22px ${COND}`; g.textAlign = 'center';
  g.fillText('INSERT COIN', 128, 205);
  g.fillStyle = '#ffd24a'; g.font = `700 16px ${COND}`; g.fillText('HI-SCORE  777 000', 128, 24);
  for (let y = 0; y < 320; y += 3) { g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, y, 256, 1); }
  return tex(c);
}

export function marqueeTexture(text, color) {
  const [c, g] = mk(512, 128);
  const bg = g.createLinearGradient(0, 0, 512, 0);
  bg.addColorStop(0, '#12051f'); bg.addColorStop(0.5, '#2a0b3d'); bg.addColorStop(1, '#12051f');
  g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
  g.font = `italic 900 70px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = color; g.shadowBlur = 20; g.fillStyle = color; g.fillText(text, 256, 68);
  return tex(c);
}

export function chalkboardTexture() {
  const [c, g] = mk(512, 384);
  g.fillStyle = '#1d2420'; g.fillRect(0, 0, 512, 384);
  grain(g, 512, 384, 6000, 0.03);
  g.fillStyle = 'rgba(255,255,255,0.05)';
  for (let i = 0; i < 30; i++) { g.save(); g.translate(R() * 512, R() * 384); g.rotate(R() * 3); g.fillRect(-60, -6, 120, 12); g.restore(); }
  const line = (txt, y, size, col = '#f2efe6', font = COND) => {
    g.save(); g.translate(256, y); g.rotate((R() - 0.5) * 0.04);
    g.font = `600 ${size}px ${font}`; g.fillStyle = col; g.textAlign = 'center'; g.globalAlpha = 0.88;
    g.fillText(txt, 0, 0); g.restore();
  };
  line('HOUSE RULES', 62, 46, '#ffd9a0');
  line('Lügner trinken.', 128, 36);
  line('Kurze  2 €', 184, 36);
  line('Happy Hour 18 – 20 Uhr', 238, 32);
  line('Kein Anschreiben!', 292, 32, '#ff9aa8');
  line('~ Ganggang', 346, 30, '#bde8ff', SERIF);
  return tex(c);
}

export function posterTexture(kind) {
  const [c, g] = mk(256, 360);
  if (kind === 0) { // live music
    const bg = g.createLinearGradient(0, 0, 0, 360);
    bg.addColorStop(0, '#1a0f2e'); bg.addColorStop(1, '#ff3d81');
    g.fillStyle = bg; g.fillRect(0, 0, 256, 360);
    g.fillStyle = '#ffd24a'; g.beginPath(); g.arc(128, 150, 70, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1a0f2e'; for (let i = 0; i < 6; i++) g.fillRect(40, 120 + i * 13, 176, 5);
    g.fillStyle = '#fff'; g.font = `italic 900 40px ${SERIF}`; g.textAlign = 'center'; g.fillText('LIVE', 128, 270);
    g.font = `600 22px ${COND}`; g.fillText('FREITAG  ·  22 UHR', 128, 305);
  } else if (kind === 1) { // poker night
    g.fillStyle = '#0e3b30'; g.fillRect(0, 0, 256, 360);
    g.strokeStyle = '#e9c46a'; g.lineWidth = 4; g.strokeRect(14, 14, 228, 332);
    g.fillStyle = '#e9c46a'; g.font = `italic 900 46px ${SERIF}`; g.textAlign = 'center';
    g.fillText('Liar’s', 128, 90); g.fillText('Night', 128, 140);
    g.font = `600 22px ${COND}`; g.fillText('JEDEN DONNERSTAG', 128, 300);
    g.fillStyle = '#f6efe0'; for (let i = 0; i < 3; i++) { g.save(); g.translate(98 + i * 30, 215); g.rotate((i - 1) * 0.3); g.fillRect(-22, -32, 44, 64); g.restore(); }
  } else { // whisky ad
    g.fillStyle = '#2a1408'; g.fillRect(0, 0, 256, 360);
    const b = g.createLinearGradient(0, 80, 0, 300); b.addColorStop(0, '#ffb347'); b.addColorStop(1, '#7a3a08');
    g.fillStyle = b; g.fillRect(98, 120, 60, 170); g.fillRect(116, 80, 24, 44);
    g.fillStyle = '#f2e3c4'; g.fillRect(104, 180, 48, 50);
    g.fillStyle = '#f2e3c4'; g.font = `italic 900 34px ${SERIF}`; g.textAlign = 'center'; g.fillText('Old Gang', 128, 50);
    g.font = `600 18px ${COND}`; g.fillText('AGED 12 YEARS', 128, 330);
  }
  return tex(c);
}

/**
 * Pool ball n (0 = cue ball, 1-8 solids, 9-15 stripes), for a sphere's
 * equirectangular UVs: a coloured body or band, white number circles front and back.
 */
export function poolBallTexture(n) {
  const cols = ['#f6f1e4', '#f2c100', '#1f4fbf', '#d8231f', '#5a2a8a', '#f07a10', '#1a7a3a', '#7a1a1a', '#111111'];
  const [c, g] = mk(256, 128);
  const col = cols[n > 8 ? n - 8 : n];
  if (n > 8) { g.fillStyle = '#f6f1e4'; g.fillRect(0, 0, 256, 128); g.fillStyle = col; g.fillRect(0, 36, 256, 56); }
  else { g.fillStyle = col; g.fillRect(0, 0, 256, 128); }
  if (n > 0) for (const cx of [64, 192]) {
    g.save(); g.translate(cx, 64); g.scale(0.5, 1);    // squashed: the sphere stretches u twice as much
    g.fillStyle = '#f6f1e4'; g.beginPath(); g.arc(0, 0, 26, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#111111'; g.font = `700 30px ${COND}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.scale(2, 1); g.fillText(String(n), 0, 1);
    g.restore();
  }
  return tex(c);
}

/** Herringbone wool for the coat: zig-zag twill columns, fine fibre noise. */
export function woolTexture(base) {
  const [c, g] = mk(256, 256);
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  const col = 16;
  for (let x = 0; x < 256; x += col) {
    const dir = (x / col) % 2 ? 1 : -1;
    for (let y = -col; y < 256 + col; y += 4) {
      g.strokeStyle = (y / 4) % 2 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.16)';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + col, y + dir * col * 0.6); g.stroke();
    }
  }
  grain(g, 256, 256, 9000, 0.05);
  return tex(c, [3, 3]);
}

/** A knitted scarf: wide colour stripes and a knit rib. */
export function scarfTexture() {
  const [c, g] = mk(64, 256);
  const cols = ['#8a1c24', '#e9dcc0', '#8a1c24', '#22324a'];
  for (let i = 0; i < 16; i++) { g.fillStyle = cols[i % cols.length]; g.fillRect(0, i * 16, 64, 16); }
  for (let x = 0; x < 64; x += 4) { g.fillStyle = 'rgba(0,0,0,0.14)'; g.fillRect(x, 0, 1, 256); }
  grain(g, 64, 256, 1500, 0.06);
  return tex(c, [1, 2]);
}

/** Small folded drinks card for the booth table. */
export function menuCardTexture() {
  const [c, g] = mk(192, 256);
  g.fillStyle = '#efe4cc'; g.fillRect(0, 0, 192, 256);
  g.strokeStyle = '#b08a3e'; g.lineWidth = 3; g.strokeRect(9, 9, 174, 238);
  g.fillStyle = '#5a1420'; g.font = `italic 900 30px ${SERIF}`; g.textAlign = 'center';
  g.fillText('Drinks', 96, 54);
  g.fillStyle = '#3a2a1e'; g.font = `600 15px ${COND}`;
  ['Beer · 4', 'Shot · 2', 'Whisky · 6', 'House Red · 5', 'Liar\'s Mix · 7'].forEach((s, i) => g.fillText(s, 96, 96 + i * 28));
  g.fillStyle = '#b08a3e'; g.fillRect(70, 232, 52, 2);
  grain(g, 192, 256, 1200, 0.04);
  return tex(c);
}

/** Woven speaker cloth of an old tube radio: warm, with a fine basket weave and a faint pattern. */
export function grilleClothTexture() {
  if (grilleClothTexture.cache) return grilleClothTexture.cache;
  const [c, g] = mk(256, 256);
  g.fillStyle = '#8a6a3e'; g.fillRect(0, 0, 256, 256);
  // basket weave: alternating bright / dark thread pairs
  for (let y = 0; y < 256; y += 4) for (let x = 0; x < 256; x += 4) {
    const over = ((x >> 2) + (y >> 2)) & 1;
    g.fillStyle = over ? 'rgba(255,230,180,0.16)' : 'rgba(40,24,10,0.22)';
    g.fillRect(x, y, over ? 4 : 3, over ? 3 : 4);
  }
  // faint woven-in diamond pattern
  g.strokeStyle = 'rgba(60,35,15,0.28)'; g.lineWidth = 2;
  for (let i = -256; i < 512; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 256, 256); g.stroke(); g.beginPath(); g.moveTo(i + 256, 0); g.lineTo(i, 256); g.stroke(); }
  grain(g, 256, 256, 2500, 0.05);
  return (grilleClothTexture.cache = tex(c, [3, 3]));
}

/** A printed record sleeve: simple bold vintage covers, worn edges. */
export function recordSleeveTexture(i) {
  const [c, g] = mk(256, 256);
  const pal = [['#c9402e', '#f2e2c0', '#1e1a18'], ['#1f4f8a', '#f0d36a', '#f4ead8'], ['#e7b43c', '#2a2422', '#c9402e'], ['#2f6a4f', '#f2e2c0', '#e7b43c'], ['#1e1a18', '#c9402e', '#f2e2c0']][i % 5];
  g.fillStyle = pal[0]; g.fillRect(0, 0, 256, 256);
  g.fillStyle = pal[1];
  if (i % 3 === 0) { for (let r = 110; r > 10; r -= 22) { g.beginPath(); g.arc(128, 128, r, 0, Math.PI * 2); g.fillStyle = (r / 22) % 2 ? pal[1] : pal[0]; g.fill(); } }
  else if (i % 3 === 1) { for (let k = 0; k < 6; k++) g.fillRect(0, 30 + k * 36, 256, 16); }
  else { g.beginPath(); g.moveTo(0, 256); g.lineTo(256, 0); g.lineTo(256, 256); g.fill(); g.fillStyle = pal[2]; g.beginPath(); g.arc(90, 90, 46, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = pal[2]; g.font = `700 30px ${COND}`; g.textAlign = 'left';
  g.fillText(['JAZZ NIGHT', 'SWING', 'THE BLUES', 'SOUL', 'BAR TUNES'][i % 5], 16, 238);
  // worn edges and ring wear
  g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 3; g.beginPath(); g.arc(128, 128, 112, 0.3, 2.2); g.stroke();
  const edge = g.createLinearGradient(0, 0, 256, 256); edge.addColorStop(0, 'rgba(0,0,0,0)'); edge.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = edge; g.fillRect(0, 0, 256, 256);
  grain(g, 256, 256, 3000, 0.06);
  return tex(c);
}

export function radioDialTexture() {
  const [c, g] = mk(512, 96);
  const bg = g.createLinearGradient(0, 0, 0, 96);
  bg.addColorStop(0, '#ffcf7a'); bg.addColorStop(1, '#e08a2a');
  g.fillStyle = bg; g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#3a1d05'; g.strokeStyle = '#3a1d05'; g.textAlign = 'center';
  g.font = `600 20px ${COND}`;
  for (let i = 0; i <= 40; i++) {
    const x = 26 + i * 11.5;
    g.fillRect(x, 58, 1.5, i % 5 ? 10 : 20);
    if (i % 5 === 0) g.fillText(String(88 + i / 2), x, 46);
  }
  g.font = `italic 700 16px ${SERIF}`; g.fillText('UKW · Ganggang FM', 256, 20);
  return tex(c);
}

export function exitSignTexture() {
  const [c, g] = mk(256, 96);
  g.fillStyle = '#0d3b1e'; g.fillRect(0, 0, 256, 96);
  g.fillStyle = '#7dffa8'; g.font = `700 56px ${COND}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('AUSGANG', 128, 50);
  return tex(c);
}

/** Frosted door window lit from outside, with gold-leaf lettering. */
export function frostedTexture() {
  if (frostedTexture.cache) return frostedTexture.cache;
  const [c, g] = mk(330, 410);
  // warm light behind the glass: brightest in the middle
  const glow = g.createRadialGradient(165, 190, 20, 165, 205, 300);
  glow.addColorStop(0, '#e9d3a6'); glow.addColorStop(0.55, '#c9a874'); glow.addColorStop(1, '#8a6a42');
  g.fillStyle = glow; g.fillRect(0, 0, 330, 410);
  // frost: fine speckle and a few soft vertical streaks
  for (let i = 0; i < 26; i++) {
    g.fillStyle = `rgba(255,255,255,${0.02 + R() * 0.04})`;
    g.fillRect(R() * 330, 0, 2 + R() * 10, 410);
  }
  grain(g, 330, 410, 14000, 0.05);
  // gold leaf: "Ganggang's" on an arc, "BAR" below, thin border line
  const gold = g.createLinearGradient(0, 120, 0, 290);
  gold.addColorStop(0, '#f6dc94'); gold.addColorStop(0.5, '#c9962e'); gold.addColorStop(1, '#8f6418');
  g.strokeStyle = 'rgba(120,80,20,0.55)'; g.lineWidth = 2; g.strokeRect(22, 22, 286, 366);
  g.save(); g.translate(165, 330);
  g.font = `italic 900 40px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const word = "Ganggang's", rad = 175, span = 1.05;
  for (let i = 0; i < word.length; i++) {
    const a = -Math.PI / 2 - span / 2 + span * (i + 0.5) / word.length;
    g.save(); g.rotate(a + Math.PI / 2); g.translate(0, -rad);
    g.lineWidth = 4; g.strokeStyle = 'rgba(60,35,10,0.7)'; g.strokeText(word[i], 0, 0);
    g.fillStyle = gold; g.fillText(word[i], 0, 0);
    g.restore();
  }
  g.restore();
  g.font = `700 46px ${COND}`; g.textAlign = 'center';
  if ('letterSpacing' in g) g.letterSpacing = '14px';
  g.lineWidth = 4; g.strokeStyle = 'rgba(60,35,10,0.7)'; g.strokeText('BAR', 172, 268);
  g.fillStyle = gold; g.fillText('BAR', 172, 268);
  return (frostedTexture.cache = tex(c));
}
