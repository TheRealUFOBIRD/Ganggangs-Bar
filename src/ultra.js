// "Ultra" graphics: physically based surface detail for the bar (not the players).
// Every map is generated here at run time from tileable procedural noise: no
// image files, so the project size does not change. Generated the first time
// Ultra is switched on, then cached.
//
// For each surface texture painted in textures.js (tagged with userData.kind):
//   wood    new colour map (growth rings, plank tones, knots, seams, worn varnish)
//           + normal map + roughness map
//   brick   new colour map (chipped bricks, recessed mortar, soot) + normal + roughness
//   leather new colour map (pebbled grain, creases) + normal + roughness
//   felt    keeps its colour (logo), gets a fibre normal map + roughness
//   rug     keeps its colour (pattern), gets a woven normal map + roughness
import * as THREE from 'three';

// ------------------------------------------------------------------ noise
// Deterministic, tileable value noise: lattice coordinates wrap at `period`.
function makeNoise(seed) {
  const perm = new Uint8Array(512);
  let s = seed >>> 0 || 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const val = new Float32Array(256).map(() => rnd());
  const fade = (t) => t * t * (3 - 2 * t);
  /** value noise in 0..1 at (x, y) with lattice period (px, py) */
  function noise(x, y, px, py) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = fade(x - x0), fy = fade(y - y0);
    const xi = ((x0 % px) + px) % px, yi = ((y0 % py) + py) % py;
    const xj = (xi + 1) % px, yj = (yi + 1) % py;
    const h = (a, b) => val[perm[(perm[a & 255] + b) & 255]];
    const a = h(xi, yi), b = h(xj, yi), c = h(xi, yj), d = h(xj, yj);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  /** fractal sum, u/v in 0..1 tile space; fx/fy = base frequency in cells */
  function fbm(u, v, fx, fy, oct = 4) {
    let sum = 0, amp = 0.5, norm = 0;
    for (let o = 0; o < oct; o++) {
      const k = 1 << o;
      sum += amp * noise(u * fx * k, v * fy * k, fx * k, fy * k);
      norm += amp; amp *= 0.5;
    }
    return sum / norm;
  }
  return { noise, fbm, rnd };
}

// ---------------------------------------------------------------- helpers
const yieldFrame = () => new Promise((r) => setTimeout(r, 0));
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** '#rrggbb' as sRGB 0..255 (what a canvas stores). THREE.Color would give linear values. */
function hexRgb(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The pixels of a canvas texture, resampled to size x size (sRGB). */
function pixelsOf(image, size) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.drawImage(image, 0, 0, size, size);
  return g.getImageData(0, 0, size, size).data;
}

function canvasFrom(size, fill) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  fill(img.data);
  g.putImageData(img, 0, 0);
  return c;
}

/** Tileable normal map (OpenGL convention) from a height field via Sobel. */
function normalCanvas(h, size, strength) {
  return canvasFrom(size, (d) => {
    const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
        const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
        let nx = -dx * strength, ny = dy * strength, nz = 1;
        const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
        const i = (y * size + x) * 4;
        d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
      }
    }
  });
}

/** Roughness map: only the green channel is used by three.js. */
function roughCanvas(r, size) {
  return canvasFrom(size, (d) => {
    for (let i = 0; i < size * size; i++) { const v = clamp(r[i]) * 255; d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  });
}

function colorCanvas(col, size) {
  return canvasFrom(size, (d) => {
    for (let i = 0; i < size * size; i++) { d[i * 4] = col[i * 3]; d[i * 4 + 1] = col[i * 3 + 1]; d[i * 4 + 2] = col[i * 3 + 2]; d[i * 4 + 3] = 255; }
  });
}

function texture(canvas, like, srgb, aniso) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.wrapS = like.wrapS; t.wrapT = like.wrapT;
  t.repeat.copy(like.repeat); t.offset.copy(like.offset);
  t.rotation = like.rotation; t.center.copy(like.center); // e.g. the table rim's grain runs around the ring
  t.generateMipmaps = true;
  return t;
}

// ------------------------------------------------------------ generators
// Each returns { color?: Uint8ClampedArray rgb, height: Float32Array, rough: Float32Array }.

/** Planks run along v (texture y), like the original wood texture. */
async function genWood(size, base, dark, planks, seed, src) {
  const N = makeNoise(seed);
  const b = hexRgb(base), k = hexRgb(dark);
  const col = new Uint8ClampedArray(size * size * 3), height = new Float32Array(size * size), rough = new Float32Array(size * size);
  // per-plank tone, end joint position, grain phase and a knot or two
  const P = [];
  for (let i = 0; i < planks; i++) {
    P.push({
      tone: 0.82 + N.rnd() * 0.32, warm: (N.rnd() - 0.5) * 0.12, joint: N.rnd(), phase: N.rnd() * 50,
      knots: Array.from({ length: N.rnd() < 0.35 ? 1 : 0 }, () => ({ u: 0.25 + N.rnd() * 0.5, v: N.rnd(), r: 0.006 + N.rnd() * 0.008 })),
    });
  }
  for (let y = 0; y < size; y++) {
    const v = y / size;
    if (y % 24 === 0) await yieldFrame();
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const pi = Math.min(planks - 1, Math.floor(u * planks)), pl = P[pi];
      const lu = u * planks - pi; // 0..1 across the plank
      // growth rings: stretched along the plank, wobbling with noise
      const warp = N.fbm(u, v, planks * 2, 3, 3) * 2.2;
      // knots bend the grain around them and have a small dark core
      let knot = 0, bend = 0;
      for (const kn of pl.knots) {
        const du = (lu - kn.u) / planks, dv = ((v - kn.v + 1.5) % 1) - 0.5;
        const dist = Math.hypot(du * 2.2, dv * 0.55) / kn.r; // stretched along the grain
        if (dist < 8) { knot = Math.max(knot, 1 - smooth(0.6, 1.3, dist)); bend += Math.sign(du || 1) * Math.max(0, 1 - dist / 8) * 0.9; }
      }
      let ring = Math.sin((lu * 16 + warp + bend + pl.phase) * Math.PI);
      ring = Math.pow(Math.abs(ring), 0.8);
      const fine = N.fbm(u, v, planks * 24, 6, 3);
      // seams: between planks and at a staggered end joint
      const edge = Math.min(lu, 1 - lu) * (size / planks);
      const jd = Math.abs(((v - pl.joint + 1.5) % 1) - 0.5) * size;
      const seam = Math.min(edge, jd);
      const gap = 1 - smooth(0.6, 2.2, seam);
      // worn varnish: smoother and lighter in patches
      const wear = smooth(0.55, 0.75, N.fbm(u, v, 3, 3, 4));
      const t = clamp(0.62 + ring * 0.16 + (fine - 0.5) * 0.22) * pl.tone;
      const shade = 1 - knot * 0.55 - gap * 0.65;
      const i = y * size + x;
      // the wood's own High texture (its colour, plank tones and stripes) with
      // finer grain, knots, seams and worn varnish on top: each wood keeps its
      // character and brightness, it only gains detail
      const detail = (0.86 + ring * 0.18 + (fine - 0.5) * 0.16) * (1 - knot * 0.45) * (1 - gap * 0.3) * (1 + wear * 0.07);
      for (let ch = 0; ch < 3; ch++) {
        const orig = src ? src[i * 4 + ch] : (k[ch] + (b[ch] - k[ch]) * t);
        col[i * 3 + ch] = orig * (src ? detail : shade) * (1 + (ch === 0 ? pl.warm : ch === 2 ? -pl.warm : 0) * 0.5);
      }
      height[i] = (1 - gap) * (0.55 + ring * 0.07 + fine * 0.06) - knot * 0.05;
      rough[i] = 0.34 + (1 - ring) * 0.12 + gap * 0.4 + knot * 0.15 - wear * 0.12 + (fine - 0.5) * 0.08;
    }
  }
  return { color: col, height, rough };
}

/** Bricks with recessed, rough mortar; matches the original 16 rows x 5.95 bricks layout. */
async function genBrick(size, seed) {
  const N = makeNoise(seed);
  const col = new Uint8ClampedArray(size * size * 3), height = new Float32Array(size * size), rough = new Float32Array(size * size);
  const rows = 16, perRow = 6; // same proportions as textures.js brickTexture, whole bricks so it tiles
  const bh = 1 / rows, bw = 1 / perRow;
  const tones = [];
  for (let r = 0; r < rows; r++) for (let c = -1; c < 8; c++) tones.push({ h: 342 + N.rnd() * 22, s: 0.18 + N.rnd() * 0.16, l: 0.13 + N.rnd() * 0.13, soot: N.rnd() });
  const tmp = new THREE.Color();
  const mortarW = 0.0075;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    if (y % 24 === 0) await yieldFrame();
    const row = Math.floor(v / bh), lv = v / bh - row;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const off = row % 2 ? bw / 2 : 0;
      const cu = (u - off + 1) % 1;
      const ci = Math.floor(cu / bw), lu = cu / bw - ci;
      // distance to the brick edge (in tile units), chipped by noise
      const ex = Math.min(lu, 1 - lu) * bw, ey = Math.min(lv, 1 - lv) * bh;
      const chip = (N.fbm(u, v, 40, 40, 3) - 0.5) * 0.006;
      const e = Math.min(ex, ey) + chip;
      const inBrick = smooth(mortarW * 0.6, mortarW * 1.4, e);
      const bevel = smooth(mortarW, mortarW * 3.2, e);
      const tn = tones[(row * 9 + ci + 9) % tones.length];
      const pits = N.fbm(u, v, 64, 64, 3);
      const blotch = N.fbm(u, v, 12, 12, 4);
      tmp.setHSL(tn.h / 360, tn.s, tn.l * (0.85 + blotch * 0.3) * (1 - tn.soot * 0.25)); // (setHSL works in the working space: these numbers already match the High bricks)
      const mort = 0.075 + pits * 0.035;
      const i = y * size + x;
      col[i * 3] = (tmp.r * inBrick + mort * 1.05 * (1 - inBrick)) * 255;
      col[i * 3 + 1] = (tmp.g * inBrick + mort * (1 - inBrick)) * 255;
      col[i * 3 + 2] = (tmp.b * inBrick + mort * 1.1 * (1 - inBrick)) * 255;
      height[i] = inBrick * (0.62 + bevel * 0.18) + (pits - 0.5) * 0.14 + (blotch - 0.5) * 0.06;
      rough[i] = 0.97 - inBrick * (0.16 + blotch * 0.08) + (pits - 0.5) * 0.1;
    }
  }
  return { color: col, height, rough };
}

/** Pebbled leather: a jittered cell pattern (soft Worley), creases from noise. */
async function genLeather(size, base, seed) {
  const N = makeNoise(seed);
  const b = hexRgb(base);
  const col = new Uint8ClampedArray(size * size * 3), height = new Float32Array(size * size), rough = new Float32Array(size * size);
  const cells = 60;
  const pts = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) pts.push([(i + 0.15 + N.rnd() * 0.7) / cells, (j + 0.15 + N.rnd() * 0.7) / cells]);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    if (y % 24 === 0) await yieldFrame();
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const ci = Math.floor(u * cells), cj = Math.floor(v * cells);
      let d1 = 9, d2 = 9;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = (ci + di + cells) % cells, jj = (cj + dj + cells) % cells;
        const p = pts[jj * cells + ii];
        let dx = p[0] - u, dy = p[1] - v;
        dx -= Math.round(dx); dy -= Math.round(dy);
        const d = Math.hypot(dx, dy) * cells;
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      const ridge = smooth(0, 0.35, d2 - d1);      // 0 in the grooves between pebbles
      const crease = smooth(0.62, 0.7, N.fbm(u, v, 5, 5, 4)) * (1 - smooth(0.7, 0.8, N.fbm(u, v, 5, 5, 4)));
      const tone = 0.86 + N.fbm(u, v, 6, 6, 3) * 0.24;
      const i = y * size + x;
      const s = tone * (0.72 + ridge * 0.28) * (1 - crease * 0.3);
      col[i * 3] = b[0] * s; col[i * 3 + 1] = b[1] * s; col[i * 3 + 2] = b[2] * s;
      height[i] = ridge * 0.5 + (1 - d1) * 0.15 - crease * 0.3;
      rough[i] = 0.42 + (1 - ridge) * 0.25 + crease * 0.15;
    }
  }
  return { color: col, height, rough };
}

/** Felt: visible fine fibres and a faint brushed unevenness, but no bumps. */
async function genFelt(size, seed) {
  const N = makeNoise(seed);
  const height = new Float32Array(size * size), rough = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (x === 0 && y % 24 === 0) await yieldFrame();
    const u = x / size, v = y / size, i = y * size + x;
    const f = N.fbm(u, v, 220, 220, 3);   // fibres
    const b = N.fbm(u, v, 36, 36, 2);     // brushed pile, very gentle
    height[i] = f * 0.5 + b * 0.1;
    rough[i] = 0.9 + (f - 0.5) * 0.08 + (b - 0.5) * 0.06;
  }
  return { height, rough };
}

/** Rug: woven threads plus a little pile fuzz. */
async function genRug(size, seed) {
  const N = makeNoise(seed);
  const height = new Float32Array(size * size), rough = new Float32Array(size * size);
  const t = 340;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (x === 0 && y % 24 === 0) await yieldFrame();
    const u = x / size, v = y / size, i = y * size + x;
    const wx = Math.sin(u * t * Math.PI * 2), wy = Math.sin(v * t * Math.PI * 2);
    const over = ((Math.floor(u * t) + Math.floor(v * t)) & 1) ? wx : wy;
    const fuzz = N.fbm(u, v, 90, 90, 3);
    height[i] = 0.5 + over * 0.12 + (fuzz - 0.5) * 0.4;
    rough[i] = 0.93 + (fuzz - 0.5) * 0.08;
  }
  return { height, rough };
}

// -------------------------------------------------------------- applying
const cache = new Map();

/** Build (or reuse) the Ultra maps for one tagged texture. */
async function mapsFor(tex, aniso) {
  const k = tex.userData;
  const key = JSON.stringify([k.kind, k.args || []]);
  if (!cache.has(key)) {
    let out, size, strength;
    if (k.kind === 'wood') {
      const [base, dark, planks] = k.args;
      size = 512; strength = 1.6;
      out = await genWood(size, base, dark, planks, 7 + planks * 31 + base.length, tex.image ? pixelsOf(tex.image, size) : null);
    } else if (k.kind === 'brick') { size = 1024; strength = 3.2; out = await genBrick(size, 11); }
    else if (k.kind === 'leather') { size = 512; strength = 1.7; out = await genLeather(size, k.args[0], 23); }
    else if (k.kind === 'felt') { size = 1024; strength = 0.85; out = await genFelt(size, 31); }
    else if (k.kind === 'rug') { size = 1024; strength = 1.1; out = await genRug(size, 41); }
    else return null;
    await yieldFrame();
    const maps = {
      color: out.color ? colorCanvas(out.color, size) : null,
      normal: normalCanvas(out.height, size, strength),
      rough: roughCanvas(out.rough, size),
    };
    cache.set(key, maps);
    await yieldFrame();
  }
  const m = cache.get(key);
  return {
    map: m.color ? texture(m.color, tex, true, aniso) : null,
    normalMap: texture(m.normal, tex, false, aniso),
    roughnessMap: texture(m.rough, tex, false, aniso),
  };
}

function taggedMaterials(scene) {
  const mats = new Set();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      const t = m && (m.userData.ultraOrig ? m.userData.ultraOrig.map : m.map);
      if (t && t.userData && t.userData.kind) mats.add(m);
    }
  });
  return [...mats];
}

/**
 * Loading screen: generate all Ultra maps now and upload them to the GPU, so a
 * later switch to Ultra is instant. onProgress(done, total).
 */
export async function prepareUltraSurfaces(scene, renderer, onProgress = () => {}) {
  const mats = taggedMaterials(scene);
  const aniso = renderer.capabilities.getMaxAnisotropy();
  let done = 0;
  for (const m of mats) {
    if (!m.userData.ultraMaps) {
      const orig = m.userData.ultraOrig ? m.userData.ultraOrig.map : m.map;
      m.userData.ultraMaps = await mapsFor(orig, aniso);
      const u = m.userData.ultraMaps;
      if (u) for (const t of [u.map, u.normalMap, u.roughnessMap]) if (t) renderer.initTexture(t);
    }
    onProgress(++done, mats.length);
  }
}

/**
 * Switch the bar's surfaces between the normal look and Ultra.
 * Characters are never touched (only materials whose colour map was painted
 * by textures.js carry userData.kind).
 */
export async function setUltraSurfaces(scene, on, renderer) {
  const mats = taggedMaterials(scene);
  const aniso = renderer.capabilities.getMaxAnisotropy();
  for (const m of mats) {
    if (on) {
      if (m.userData.ultraOn) continue;
      if (!m.userData.ultraOrig) m.userData.ultraOrig = { map: m.map, normalMap: m.normalMap, roughnessMap: m.roughnessMap, roughness: m.roughness, normalScale: m.normalScale.clone() };
      if (!m.userData.ultraMaps) m.userData.ultraMaps = await mapsFor(m.userData.ultraOrig.map, aniso);
      const u = m.userData.ultraMaps;
      if (!u) continue;
      if (u.map) m.map = u.map;
      m.normalMap = u.normalMap;
      m.roughnessMap = u.roughnessMap;
      m.roughness = 1;
      m.normalScale.set(1, 1);
      m.userData.ultraOn = true;
    } else {
      const o = m.userData.ultraOrig;
      if (!o || !m.userData.ultraOn) continue;
      m.map = o.map; m.normalMap = o.normalMap; m.roughnessMap = o.roughnessMap; m.roughness = o.roughness; m.normalScale.copy(o.normalScale);
      m.userData.ultraOn = false;
    }
    m.needsUpdate = true;
  }
}
