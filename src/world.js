// The 3D bar: room, furniture, table, characters, cards, glasses, the
// first-person camera and every animation. The world knows nothing about
// rules; game code (main.js) calls its methods.
//
// Chairs: 0..N-1 around the table (N = 4 for 2-4 players, else the player
// count, up to 6). Chair c sits in frames[c], which is rotated by -c * 360/N deg.
// Chair 0 is at +z and faces the bar (-z). For 5+ players the table top grows
// and every frame moves out by the same amount, so glasses, cards and
// characters keep their size and their distance to the table edge.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { setUltraSurfaces, prepareUltraSurfaces } from './ultra.js';
import * as T from './textures.js';
import { tween, wait, ease, lerp } from './tween.js';
import { createPost } from './post.js';
import { ModelCharacter } from './characters.js';
import { ROSTER } from './roster.js';

const V3 = THREE.Vector3;
const TABLE_Y = 0.78;
const SEAT_R = 1.24;
const MAX_CHAIRS = 6;
const BIG_TABLE_GROW = 0.25; // 5+ players: the table radius grows by this much (m)
const CARD_W = 0.063, CARD_H = 0.088, CARD_T = 0.0011;
const CENTER = new V3(0, 0.86, 0);
const UP = new V3(0, 1, 0);
const DEFAULT_PITCH = -0.45;
const EYE_HEIGHT = 1.34; // first-person eye height, the same whoever you play
// first person, in character space: where your face-up cards float (low, just
// above the table edge, so you look down to check them), and where your
// invisible left hand sits behind them
const FAN_SPOT = new V3(0.0, 0.85, 0.24); // lower and closer, so the shots on the table stay visible
const FAN_SPOT_TURN = new V3(0.0, 1.0, 0.2); // not higher: the table card text on the felt must stay visible // your turn: raised and closer to pick cards (only you see your fan)
const HOLD_SPOT = new V3(0.0, 1.0, 0.48); // behind the cards, fingers up their backs

const std = (o) => new THREE.MeshStandardMaterial(o);
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

/**
 * A playing card with rounded corners. Lies flat: back on +y, face on -y,
 * long side along z. Groups: 0 = back, 1 = face, 2 = edge.
 */
function cardGeometry(w, h, t, r) {
  const s = new THREE.Shape();
  const x0 = -w / 2, y0 = -h / 2;
  s.moveTo(x0 + r, y0);
  s.lineTo(x0 + w - r, y0); s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
  s.lineTo(x0 + w, y0 + h - r); s.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
  s.lineTo(x0 + r, y0 + h); s.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
  s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0);
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 4 });
  const pos = g.attributes.position, uv = g.attributes.uv;
  const capCount = g.groups[0].count; // bottom cap, then top cap
  for (let i = 0; i < capCount; i++) {
    const top = pos.getZ(i) > t / 2;
    let u = (pos.getX(i) + w / 2) / w;
    const v = (pos.getY(i) + h / 2) / h;
    if (!top) u = 1 - u; // the face is seen from the other side
    uv.setXY(i, u, v);
  }
  g.clearGroups();
  g.addGroup(0, capCount / 2, 1);           // bottom cap (z = 0): face
  g.addGroup(capCount / 2, capCount / 2, 0); // top cap (z = t): back
  g.addGroup(capCount, pos.count - capCount, 2);
  g.translate(0, 0, -t / 2);
  g.rotateX(-Math.PI / 2);
  return g;
}

export class World {
  constructor(canvas, cardArt) {
    this.canvas = canvas;
    this.time = 0;
    this.mode = 'menu';
    this.me = -1;
    this.turnChair = -1;
    this._ringColor = new THREE.Color();
    this.cardTurn = true;
    this.pile = [];
    this.lastPlayed = [];
    this.halos = [];
    this.sfx = () => {};
    // first-person view (radians, relative to facing the table)
    this.view = { yaw: 0, pitch: DEFAULT_PITCH };
    this.aim = new THREE.Vector2(0, 0); // NDC point used for picking
    this.hover = null;                  // { type: 'card'|'glass', index }
    this.selectable = false;
    this.selected = new Set();
    this.myHand = [];
    this.raycaster = new THREE.Raycaster();

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07060b);
    this.scene.fog = new THREE.FogExp2(0x0a0812, 0.045);
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.2;

    this.camera = new THREE.PerspectiveCamera(62, 1, 0.03, 40);
    this.camera.position.set(2.6, 1.8, 2.2);
    this.camLook = new V3(0, 1, 0);

    this.buildMaterials(cardArt);
    this.buildRoom();
    this.buildFurniture();
    this.buildTable();
    this.buildLights();
    this.buildSeats();
    this.buildFx();
    this.buildMyFan();
    this.buildTableCard();

    this.post = createPost(r, this.scene, this.camera);
    this.quality = 'high';
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  // ================================================================= build
  buildMaterials(art) {
    const surfaceMat = (side, extra = {}) => std({
      map: T.tex(side.color),
      bumpMap: T.tex(side.surface, null, true), bumpScale: 1.2,
      roughnessMap: T.tex(side.surface, null, true), roughness: 1,
      metalnessMap: T.tex(side.surface, null, true), metalness: 1,
      envMapIntensity: 3.5,
      ...extra,
    });
    this.backMat = surfaceMat(art.back);
    // cards lying on the table sit right under the lamp: a matte back (little
    // gold-foil metal, weak reflections, a touch darker) so they don't shimmer
    this.backMatTable = surfaceMat(art.back, { envMapIntensity: 0.9, metalness: 0.3, bumpScale: 0.8, color: new THREE.Color(0.86, 0.86, 0.86) });
    // Face-up cards (revealed, and lying on the pile) sit right under the table
    // lamp: matte paper with a darker base colour, so they read instead of glare.
    this.faceMats = {};
    for (const k of ['A', 'K', 'Q']) {
      const t = T.tex(art[k].color);
      this.faceMats[k] = std({
        map: t, color: new THREE.Color(0.36, 0.36, 0.36), roughness: 0.95, metalness: 0,
        emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.05, envMapIntensity: 0.25,
      });
    }
    // Your own hand gets a matte, evenly lit version: it floats right under
    // the table lamp, and the glossy foil would reflect it straight at you.
    this.handFaceMats = {};
    for (const k of ['A', 'K', 'Q']) {
      const t = T.tex(art[k].color);
      this.handFaceMats[k] = std({
        map: t, color: new THREE.Color(0.42, 0.42, 0.42), roughness: 0.92, metalness: 0,
        emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.2, envMapIntensity: 0.3,
      });
    }
    this.edgeMat = std({ color: 0xe8dcc0, roughness: 0.7 });
    this.cardGeo = cardGeometry(CARD_W, CARD_H, CARD_T, 0.0045);
    this.fanMat = [this.backMat, this.backMat, this.edgeMat];
  }

  cardMats(rank) {
    return [this.backMatTable, rank ? this.faceMats[rank] : this.backMatTable, this.edgeMat];
  }

  makeCard(rank) {
    const m = new THREE.Mesh(this.cardGeo, this.cardMats(rank));
    m.castShadow = true; m.receiveShadow = true;
    this.scene.add(m);
    return m;
  }

  add(geo, mat, x, y, z, parent = this.scene) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  glow(color, k = 2) {
    return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), toneMapped: false });
  }

  buildRoom() {
    const add = this.add.bind(this);
    const floorMat = std({ map: T.woodTexture('#3a2418', '#120a06', 8, [5, 4]), roughness: 0.42, metalness: 0.05 });
    add(new THREE.PlaneGeometry(9, 7), floorMat, 0, 0, -0.1).rotation.x = -Math.PI / 2;
    add(new THREE.CircleGeometry(2.05, 64), std({ map: T.rugTexture(), roughness: 0.95 }), 0, 0.006, 0).rotation.x = -Math.PI / 2;

    const wallMat = std({ map: T.brickTexture(), roughness: 0.9 });
    add(new THREE.PlaneGeometry(9, 3.3), wallMat, 0, 1.65, -3.6);
    add(new THREE.PlaneGeometry(9, 3.3), wallMat, 0, 1.65, 3.4).rotation.y = Math.PI;
    add(new THREE.PlaneGeometry(7, 3.3), wallMat, -4.5, 1.65, -0.1).rotation.y = Math.PI / 2;
    add(new THREE.PlaneGeometry(7, 3.3), wallMat, 4.5, 1.65, -0.1).rotation.y = -Math.PI / 2;
    add(new THREE.PlaneGeometry(9, 7), std({ color: 0x0c0a10, roughness: 1 }), 0, 3.3, -0.1).rotation.x = Math.PI / 2;
    // wainscot
    const panel = std({ map: T.woodTexture('#2a1a14', '#0c0705', 14, [6, 1]), roughness: 0.6 });
    add(new THREE.BoxGeometry(9, 1, 0.06), panel, 0, 0.5, -3.57);
    add(new THREE.BoxGeometry(9, 1, 0.06), panel, 0, 0.5, 3.37);
    add(new THREE.BoxGeometry(0.06, 1, 7), panel, -4.47, 0.5, -0.1);
    add(new THREE.BoxGeometry(0.06, 1, 7), panel, 4.47, 0.5, -0.1);
    // ceiling pipes
    const pipe = std({ color: 0x3a3532, roughness: 0.4, metalness: 0.8 });
    // (no ambient occlusion on the pipes: the lamp shade is left out of the AO
    // pass, and the pipe's AO behind it showed through the shade as a dark line)
    for (const z of [-1.2, 1.6]) { const m = add(new THREE.CylinderGeometry(0.05, 0.05, 9, 12), pipe, 0, 3.1, z); m.rotation.z = Math.PI / 2; m.userData.noAO = true; }

    // the bar counter: panelled front on a plinth with a toe kick, brass foot
    // rail, thick rounded top with a padded leather armrest, LED strip under the
    // overhang, chrome tap tower with a drip tray. (Woods tagged for Ultra.)
    const barWood = this.barWood = std({ map: T.woodTexture('#4a2c1c', '#150b06', 10, [3, 1]), roughness: 0.45, envMapIntensity: 0.6 });
    const barDark = std({ map: T.woodTexture('#2e190e', '#0d0603', 6, [3, 1]), roughness: 0.5, envMapIntensity: 0.5 });
    const brassBar = std({ color: 0xc9a14a, roughness: 0.28, metalness: 1 });
    const BZ = -2.55, BF = -2.275;                       // counter centre / front face (z)
    const bxb = (w, h, d, mat, x, y, z) => { const m = add(new THREE.BoxGeometry(w, h, d), mat, x, y, z); m.castShadow = true; return m; };
    bxb(4.6, 0.9, 0.55, barWood, 0, 0.57, BZ);                                   // body
    bxb(4.56, 0.12, 0.5, barDark, 0, 0.06, BZ - 0.035);                           // recessed plinth
    bxb(4.62, 0.03, 0.57, barDark, 0, 0.135, BZ);                                 // base moulding
    // raised panels across the front
    const panels = 8, pw = 4.4 / panels;
    for (let i = 0; i < panels; i++) {
      const x = -2.2 + pw * (i + 0.5);
      bxb(pw - 0.07, 0.6, 0.012, barDark, x, 0.56, BF + 0.006);                   // recessed field
      for (const [fw, fh, fx, fy] of [[pw - 0.04, 0.02, 0, 0.31], [pw - 0.04, 0.02, 0, -0.31], [0.02, 0.62, -(pw - 0.06) / 2, 0], [0.02, 0.62, (pw - 0.06) / 2, 0]]) {
        bxb(fw, fh, 0.016, barWood, x + fx, 0.56 + fy, BF + 0.012);
      }
    }
    // brass foot rail on brackets
    const rail = add(new THREE.CylinderGeometry(0.022, 0.022, 4.4, 16), brassBar, 0, 0.2, BF + 0.11); rail.rotation.z = Math.PI / 2; rail.castShadow = true;
    for (let i = 0; i < 5; i++) {
      const x = -2.0 + i * 1.0;
      const arm = add(new THREE.CylinderGeometry(0.012, 0.012, 0.11, 10), brassBar, x, 0.2, BF + 0.055); arm.rotation.x = Math.PI / 2;
    }
    for (const ex of [-2.2, 2.2]) add(new THREE.SphereGeometry(0.026, 14, 10), brassBar, ex, 0.2, BF + 0.11);
    // thick rounded top and a padded leather armrest along the front edge
    const top = new THREE.Mesh(new RoundedBoxGeometry(4.8, 0.06, 0.72, 3, 0.02), std({ map: T.woodTexture('#3a2014', '#0f0703', 8, [4, 1]), roughness: 0.3, envMapIntensity: 0.7 }));
    top.position.set(0, 1.05, -2.5); top.castShadow = true; top.receiveShadow = true; this.scene.add(top);
    const arm = add(new THREE.CylinderGeometry(0.034, 0.034, 4.74, 16), std({ map: T.leatherTexture('#3e1018'), roughness: 0.5 }), 0, 1.06, -2.14); arm.rotation.z = Math.PI / 2; arm.castShadow = true;
    add(new THREE.BoxGeometry(4.5, 0.02, 0.02), this.glow(0x2ff3e0), 0, 0.98, -2.26).userData.noAO = true;
    const leather = std({ map: T.leatherTexture('#5a1c26'), roughness: 0.5 });
    const chrome = this.chrome = std({ color: 0x9a9a9a, roughness: 0.25, metalness: 1 });
    for (let i = 0; i < 4; i++) {
      const x = -1.65 + i * 1.1;
      add(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 24), leather, x, 0.74, -1.95);
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.72, 10), chrome, x, 0.37, -1.95);
      add(new THREE.CylinderGeometry(0.16, 0.18, 0.025, 24), chrome, x, 0.013, -1.95);
    }

    // tap tower: chrome T-bar with three tapered handles and a drip tray
    const tapX = 1.05;
    const towerProfile = [[0, 0], [0.05, 0], [0.05, 0.01], [0.03, 0.03], [0.026, 0.2], [0, 0.2]].map(([r, y]) => new THREE.Vector2(r, y));
    add(new THREE.LatheGeometry(towerProfile, 20), chrome, tapX, 1.08, -2.6).castShadow = true;
    const bar = add(new THREE.CylinderGeometry(0.024, 0.024, 0.44, 16), chrome, tapX, 1.29, -2.6); bar.rotation.z = Math.PI / 2; bar.castShadow = true;
    const handleProfile = [[0, 0], [0.011, 0], [0.016, 0.02], [0.02, 0.1], [0.017, 0.115], [0, 0.118]].map(([r, y]) => new THREE.Vector2(r, y));
    [0x7a1f2b, 0x1f4f8a, 0xc49a2a].forEach((c, i) => {
      const x = tapX - 0.15 + i * 0.15;
      const spout = add(new THREE.CylinderGeometry(0.008, 0.01, 0.07, 10), chrome, x, 1.25, -2.55); spout.rotation.x = -0.4;
      add(new THREE.CylinderGeometry(0.013, 0.013, 0.03, 12), chrome, x, 1.32, -2.6);
      add(new THREE.LatheGeometry(handleProfile, 14), std({ color: c, roughness: 0.4 }), x, 1.335, -2.6).castShadow = true;
    });
    add(new THREE.BoxGeometry(0.5, 0.018, 0.13), std({ color: 0x1b1a1e, roughness: 0.35, metalness: 0.8 }), tapX, 1.089, -2.48);
    for (let i = 0; i < 9; i++) add(new THREE.BoxGeometry(0.46, 0.004, 0.006), chrome, tapX, 1.099, -2.535 + i * 0.013);

    // back shelves: a softly backlit wall (brightest in the middle), wooden
    // uprights and cornice, shelves with a brass lip and a warm LED strip below
    const glowCanvas = document.createElement('canvas'); glowCanvas.width = 128; glowCanvas.height = 64;
    { const g = glowCanvas.getContext('2d');
      const gr = g.createRadialGradient(64, 36, 4, 64, 32, 80); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.6, '#b8b8b8'); gr.addColorStop(1, '#3c3c3c');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 64);
      for (let x = 0; x < 128; x += 8) { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(x, 0, 1, 64); } }
    const glowTex = new THREE.CanvasTexture(glowCanvas); glowTex.colorSpace = THREE.SRGBColorSpace;
    const backGlow = new THREE.MeshBasicMaterial({ map: glowTex, color: new THREE.Color(1.0, 0.42, 0.14).multiplyScalar(0.62), toneMapped: false });
    add(new THREE.PlaneGeometry(4.3, 1.6), backGlow, 0, 1.95, -3.56).userData.noAO = true;
    for (const ux of [-2.21, 2.21]) bxb(0.08, 1.6, 0.3, barDark, ux, 1.85, -3.43);   // (no cornice: the neon sign hangs up there)
    const ledMat = this.glow(new THREE.Color(1.0, 0.75, 0.4), 1.4);

    // bottles: three shapes (wine, round whisky, tall liqueur), each with a label
    const shapes = [
      [[0, 0], [0.038, 0], [0.04, 0.17], [0.032, 0.2], [0.013, 0.23], [0.013, 0.30], [0.016, 0.305], [0, 0.305]],
      [[0, 0], [0.046, 0], [0.047, 0.13], [0.038, 0.16], [0.016, 0.18], [0.016, 0.23], [0.019, 0.235], [0, 0.235]],
      [[0, 0], [0.033, 0], [0.034, 0.2], [0.024, 0.23], [0.011, 0.25], [0.011, 0.32], [0.014, 0.325], [0, 0.325]],
    ].map((pts) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 16));
    const bodyR = [0.04, 0.047, 0.034], labelY = [0.08, 0.065, 0.1];
    const bottleMat = new THREE.MeshPhysicalMaterial({ roughness: 0.08, transparent: true, opacity: 0.86, envMapIntensity: 2.5 });
    const counts = [0, 0, 0];
    for (let shelf = 0; shelf < 3; shelf++) for (let i = 0; i < 18; i++) counts[(i + shelf * 2) % 3]++;
    const bottleSets = shapes.map((geo, k) => new THREE.InstancedMesh(geo, bottleMat, counts[k]));
    const labels = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 16, 1, true), std({ roughness: 0.8 }), 54);
    const colors = [0x2f7d3a, 0xb5651d, 0x1f4f8a, 0xd8d2c0, 0x7d1f2b, 0x3a8f84, 0xc49a2a];
    const labelColors = [0xefe4cc, 0x1c1a18, 0xc9a14a, 0xefe4cc, 0x7a1f2b];
    const dummy = new THREE.Object3D(), col = new THREE.Color();
    const used = [0, 0, 0];
    let n = 0;
    for (let shelf = 0; shelf < 3; shelf++) {
      const y = 1.3 + shelf * 0.5;
      bxb(4.3, 0.04, 0.26, barWood, 0, y - 0.02, -3.43);                          // shelf
      bxb(4.3, 0.012, 0.01, brassBar, 0, y - 0.006, -3.297);                       // brass lip
      add(new THREE.BoxGeometry(4.2, 0.008, 0.012), ledMat, 0, y - 0.045, -3.32).userData.noAO = true; // LED below
      for (let i = 0; i < 18; i++) {
        const k = (i + shelf * 2) % 3;
        const x = -2 + i * 0.235 + (Math.sin(i * 12.9 + shelf) * 0.03), z = -3.43 + Math.cos(i * 7.3 + shelf * 2) * 0.04;
        const sc = 0.85 + ((i * 7 + shelf * 3) % 5) * 0.07, sy = 0.9 + ((i * 3 + shelf) % 4) * 0.08;
        dummy.position.set(x, y, z); dummy.rotation.set(0, (i * 1.7) % 6.28, 0); dummy.scale.set(sc, sy, sc); dummy.updateMatrix();
        bottleSets[k].setMatrixAt(used[k], dummy.matrix);
        bottleSets[k].setColorAt(used[k], col.set(colors[(i * 5 + shelf * 2) % colors.length]));
        used[k]++;
        // label: a short band around the body
        dummy.position.set(x, y + labelY[k] * sy, z); dummy.scale.set(bodyR[k] * sc * 1.03, 0.06 * sy, bodyR[k] * sc * 1.03); dummy.updateMatrix();
        labels.setMatrixAt(n, dummy.matrix);
        labels.setColorAt(n, col.set(labelColors[(i * 3 + shelf) % labelColors.length]));
        n++;
      }
    }
    for (const b of bottleSets) this.scene.add(b);
    this.scene.add(labels);

    // neon sign
    this.neonMat = new THREE.ShaderMaterial({
      uniforms: { map: { value: T.neonTexture() }, uTime: { value: 0 } },
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */`
        uniform sampler2D map; uniform float uTime; varying vec2 vUv;
        float h(float n){ return fract(sin(n) * 43758.5453); }
        void main(){
          vec3 c = texture2D(map, vUv).rgb;
          float tick = floor(uTime * 9.0);
          float flick = 1.0 - 0.55 * step(0.93, h(tick)) * step(vUv.y, 0.45);   // the "BAR" tube stutters
          float hum = 0.94 + 0.06 * sin(uTime * 55.0);
          gl_FragColor = vec4(c * 1.05 * flick * hum, 1.0);
        }`,
    });
    const neon = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 0.9), this.neonMat);
    neon.position.set(0, 2.83, -3.54);
    neon.userData.noAO = true;
    this.scene.add(neon);
  }

  /** Neon-style text plane (additive, no AO). */
  neonPlane(texture, w, h, x, y, z, rotY) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({
      map: texture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      color: new THREE.Color(1.4, 1.4, 1.4),
    }));
    m.position.set(x, y, z); m.rotation.y = rotY; m.userData.noAO = true;
    this.scene.add(m);
    return m;
  }

  /** Framed picture on a wall. rotY: PI for the front wall, +-PI/2 for side walls. */
  picture(texture, w, h, x, y, z, rotY, frameColor = 0x1a1412) {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = rotY;
    this.add(new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.04), std({ color: frameColor, roughness: 0.45, metalness: 0.2 }), 0, 0, 0, g);
    this.add(new THREE.PlaneGeometry(w, h), std({ map: texture, roughness: 0.55, emissive: 0xffffff, emissiveMap: texture, emissiveIntensity: 0.1 }), 0, 0, 0.021, g);
    this.scene.add(g);
    return g;
  }

  buildFurniture() {
    const add = this.add.bind(this);
    const darkWood = std({ map: T.woodTexture('#3b2216', '#120804', 6, [1, 1]), roughness: 0.45 });
    const brass = std({ color: 0xc9a14a, roughness: 0.3, metalness: 1 });
    const blackMetal = std({ color: 0x1b1a1e, roughness: 0.4, metalness: 0.7 });
    const oxblood = std({ map: T.leatherTexture('#4e1220'), roughness: 0.45 });

    // ------------------------------------------------ front wall (z = 3.4)
    // entrance door: panelled oak in a moulded frame, framed frosted window with
    // glazing bars, brass lever handle and kick plate, iron hinges, threshold.
    // (local +z faces the room; the wood is tagged, so Ultra adds its PBR maps)
    const door = new THREE.Group(); door.position.set(-1.3, 0, 3.36); door.rotation.y = Math.PI;
    const doorWood = std({ map: T.woodTexture('#4a2a17', '#170b05', 3, [1, 1]), roughness: 0.42 });
    const frameWood = std({ map: T.woodTexture('#2c180e', '#0d0603', 2, [1, 2]), roughness: 0.5 });
    const moulding = std({ map: T.woodTexture('#3a2112', '#120804', 2, [1, 1]), roughness: 0.38 });
    const agedBrass = std({ color: 0xb8913f, roughness: 0.32, metalness: 1 });
    const iron = std({ color: 0x1b1917, roughness: 0.55, metalness: 0.6 });
    const box = (w, h, d, mat, x, y, z) => { const m = add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, door); m.castShadow = true; return m; };
    // dark opening behind the leaf (reads as depth), frame and cap moulding
    box(1.0, 2.24, 0.02, std({ color: 0x050405, roughness: 1 }), 0, 1.12, -0.03);
    for (const x of [-0.525, 0.525]) box(0.09, 2.33, 0.08, frameWood, x, 1.165, 0.005);
    box(1.14, 0.1, 0.08, frameWood, 0, 2.355, 0.005);
    box(1.24, 0.035, 0.1, moulding, 0, 2.42, 0.012);
    // the leaf
    box(0.96, 2.2, 0.045, doorWood, 0, 1.1, 0.0125);
    const frameAround = (cx, cy, w, h, t, z) => {
      box(w + t * 2, t, 0.014, moulding, cx, cy + h / 2 + t / 2, z);
      box(w + t * 2, t, 0.014, moulding, cx, cy - h / 2 - t / 2, z);
      box(t, h, 0.014, moulding, cx - w / 2 - t / 2, cy, z);
      box(t, h, 0.014, moulding, cx + w / 2 + t / 2, cy, z);
    };
    // two raised panels below
    for (const x of [-0.2, 0.2]) {
      box(0.3, 0.62, 0.012, doorWood, x, 0.52, 0.041);   // panel
      box(0.22, 0.54, 0.01, doorWood, x, 0.52, 0.051);   // raised field
      frameAround(x, 0.52, 0.3, 0.62, 0.022, 0.042);
    }
    box(0.9, 0.028, 0.014, moulding, 0, 1.0, 0.042);     // middle rail moulding
    // window: frosted glass, framed, split into four panes
    add(new THREE.PlaneGeometry(0.66, 0.82), std({ map: T.frostedTexture(), emissiveMap: T.frostedTexture(), emissive: 0xffc488, emissiveIntensity: 0.32, roughness: 0.15 }), 0, 1.58, 0.0352, door);
    frameAround(0, 1.58, 0.66, 0.82, 0.04, 0.044);
    box(0.016, 0.82, 0.012, moulding, 0, 1.58, 0.041);   // glazing bars
    box(0.66, 0.016, 0.012, moulding, 0, 1.58, 0.041);
    // brass: kick plate, lever handle on a backplate, keyhole
    box(0.86, 0.17, 0.004, agedBrass, 0, 0.115, 0.037);
    box(0.05, 0.22, 0.008, agedBrass, 0.38, 1.02, 0.039);
    const neck = add(new THREE.CylinderGeometry(0.011, 0.013, 0.035, 12), agedBrass, 0.38, 1.07, 0.058, door); neck.rotation.x = Math.PI / 2;
    const lever = add(new THREE.CylinderGeometry(0.009, 0.01, 0.12, 12), agedBrass, 0.33, 1.07, 0.074, door); lever.rotation.z = Math.PI / 2; lever.castShadow = true;
    add(new THREE.SphereGeometry(0.011, 12, 10), agedBrass, 0.27, 1.07, 0.074, door);
    box(0.008, 0.022, 0.004, iron, 0.38, 0.96, 0.044);
    // iron hinges on the hinge side, metal threshold
    for (const y of [0.25, 1.1, 1.95]) box(0.026, 0.11, 0.012, iron, -0.475, y, 0.034);
    box(1.1, 0.015, 0.12, iron, 0, 0.0075, 0.03);
    // exit sign: the text only on the front face (box faces: +x, -x, +y, -y, +z front, -z)
    const signText = std({ map: T.exitSignTexture(), emissive: 0xffffff, emissiveMap: T.exitSignTexture(), emissiveIntensity: 1.6 });
    const signSide = std({ color: 0x1f6b3a, emissive: 0x2fbf6a, emissiveIntensity: 0.35, roughness: 0.5 });
    add(new THREE.BoxGeometry(0.5, 0.18, 0.06), [signSide, signSide, signSide, signSide, signText, signSide], 0, 2.56, 0.03, door);
    this.scene.add(door);
    // coat rack: a turned wooden stand on three curved legs with six curved
    // hooks; a wool coat with collar, belt and buttons, a fedora and a scarf
    const rack = new THREE.Group(); rack.position.set(-2.4, 0, 3.05);
    const rackWood = std({ map: T.woodTexture('#4a2a16', '#140804', 3, [1, 3]), roughness: 0.45, envMapIntensity: 0.5 });
    const pole = [[0, 0.12], [0.03, 0.12], [0.034, 0.16], [0.024, 0.2], [0.022, 1.5], [0.03, 1.56], [0.022, 1.62], [0.024, 1.74], [0.034, 1.78], [0.016, 1.8], [0, 1.8]].map(([r, y]) => new THREE.Vector2(r, y));
    add(new THREE.LatheGeometry(pole, 18), rackWood, 0, 0, 0, rack).castShadow = true;
    add(new THREE.SphereGeometry(0.035, 16, 12), rackWood, 0, 1.83, 0, rack).castShadow = true;
    const curve = (pts) => new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    // three curved legs
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI * 2 / 3 + 0.4, ca = Math.cos(a), sa = Math.sin(a);
      const leg = new THREE.Mesh(new THREE.TubeGeometry(curve([[0, 0.24, 0], [ca * 0.1, 0.12, sa * 0.1], [ca * 0.22, 0.03, sa * 0.22], [ca * 0.27, 0.012, sa * 0.27]]), 16, 0.016, 8), rackWood);
      leg.castShadow = true; rack.add(leg);
      add(new THREE.SphereGeometry(0.018, 10, 8), brass, ca * 0.27, 0.014, sa * 0.27, rack);
    }
    // six curved hooks with brass ball ends
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3, ca = Math.cos(a), sa = Math.sin(a);
      const y = i % 2 ? 1.62 : 1.7;
      const hook = new THREE.Mesh(new THREE.TubeGeometry(curve([[0, y - 0.04, 0], [ca * 0.07, y, sa * 0.07], [ca * 0.13, y + 0.02, sa * 0.13], [ca * 0.16, y + 0.07, sa * 0.16]]), 12, 0.009, 8), rackWood);
      hook.castShadow = true; rack.add(hook);
      add(new THREE.SphereGeometry(0.014, 10, 8), brass, ca * 0.16, y + 0.075, sa * 0.16, rack);
    }
    // the coat: shoulders hanging from a hook, widening to the hem, collar, belt, buttons
    const coatMat = std({ map: T.woolTexture('#9a7346'), roughness: 0.92, side: THREE.DoubleSide });
    // narrow at the hook, square shoulders, a waist, flaring to the hem
    const coatProfile = [[0.015, 0.0], [0.05, -0.012], [0.17, -0.045], [0.2, -0.085], [0.19, -0.2], [0.155, -0.42], [0.17, -0.6], [0.21, -0.88], [0.23, -0.98], [0.232, -1.0]].map(([r, y]) => new THREE.Vector2(r, y));
    const coat = new THREE.Mesh(new THREE.LatheGeometry(coatProfile, 28), coatMat);
    coat.scale.set(1, 1, 0.5); coat.position.set(0.12, 1.66, -0.06); coat.rotation.set(0, 0.5, 0.05);
    coat.castShadow = true; coat.receiveShadow = true; rack.add(coat);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.025, 8, 20), coatMat);
    collar.rotation.set(Math.PI / 2, 0, 0); collar.scale.set(1, 0.55, 1); collar.position.set(0.12, 1.635, -0.06); rack.add(collar);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.158, 0.158, 0.045, 28, 1, true), std({ color: 0x3a2618, roughness: 0.8, side: THREE.DoubleSide }));
    belt.scale.set(1.02, 1, 0.52); belt.position.set(0.12, 1.24, -0.06); belt.rotation.y = 0.5; rack.add(belt);
    for (let i = 0; i < 4; i++) add(new THREE.SphereGeometry(0.009, 8, 6), std({ color: 0x1a1410, roughness: 0.4 }), 0.12 + Math.sin(0.5) * 0.095 + 0.02, 1.48 - i * 0.12, -0.06 + Math.cos(0.5) * 0.095, rack);
    // fedora on the top hook: pinched crown, brim with a slight curl, band
    // (hangs on the hook facing the room, where it can be seen)
    const hat = new THREE.Group(); hat.position.set(-0.075, 1.745, -0.14); hat.rotation.set(-0.35, 0.4, 0.2);
    const felt = std({ color: 0x1f1b1a, roughness: 0.85 });
    const crown = new THREE.Mesh(new THREE.LatheGeometry([[0, 0.12], [0.05, 0.118], [0.078, 0.1], [0.086, 0.04], [0.09, 0]].map(([r, y]) => new THREE.Vector2(r, y)), 24), felt);
    crown.scale.set(1, 1, 0.85); hat.add(crown);
    const brim = new THREE.Mesh(new THREE.LatheGeometry([[0.088, 0.002], [0.14, 0.0], [0.165, 0.012]].map(([r, y]) => new THREE.Vector2(r, y)), 28), std({ color: 0x1f1b1a, roughness: 0.85, side: THREE.DoubleSide }));
    hat.add(brim);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0885, 0.0905, 0.022, 24, 1, true), std({ color: 0x6a1a20, roughness: 0.6 }));
    band.position.y = 0.014; band.scale.set(1, 1, 0.85); hat.add(band);
    hat.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    rack.add(hat);
    // a striped knitted scarf draped over another hook
    const sa2 = Math.PI * 4 / 3;
    const hx = Math.cos(sa2) * 0.15, hz = Math.sin(sa2) * 0.15;
    const scarf = new THREE.Mesh(new THREE.TubeGeometry(curve([[hx - 0.05, 1.0, hz - 0.02], [hx - 0.04, 1.4, hz - 0.01], [hx, 1.7, hz], [hx + 0.05, 1.45, hz + 0.02], [hx + 0.06, 1.1, hz + 0.03]]), 40, 0.028, 10), std({ map: T.scarfTexture(), roughness: 0.95 }));
    scarf.scale.set(1, 1, 0.6); scarf.castShadow = true; rack.add(scarf);
    this.scene.add(rack);
    // neon OPEN sign
    this.neonPlane(T.neonWord('OFFEN', '#ff3048'), 0.9, 0.28, -3.3, 2.15, 3.37, Math.PI);

    // sideboard (mid-century walnut cabinet) with a cathedral tube radio,
    // record sleeves and a plant. Local +z faces the room; woods are tagged,
    // so Ultra adds their PBR maps.
    const side = new THREE.Group(); side.position.set(0.45, 0, 3.12); side.rotation.y = Math.PI;
    const walnut = std({ map: T.woodTexture('#5a3520', '#1c0d06', 5, [2, 1]), roughness: 0.55, envMapIntensity: 0.4 }); // satin: glossy wood mirrored the bright room on the top
    const walnutDark = std({ map: T.woodTexture('#3a2114', '#120804', 4, [1, 1]), roughness: 0.55, envMapIntensity: 0.4 });
    const sb = (w, h, d, mat, x, y, z) => { const m = add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, side); m.castShadow = true; return m; };
    const TOP = 0.835;
    // tapered legs with brass tips
    for (const lx of [-0.54, 0.54]) for (const lz of [-0.16, 0.16]) {
      const leg = add(new THREE.CylinderGeometry(0.02, 0.012, 0.12, 12), walnutDark, lx, 0.06, lz, side);
      leg.rotation.set(lz * 0.5, 0, -lx * 0.12); leg.castShadow = true;
      add(new THREE.CylinderGeometry(0.0125, 0.012, 0.018, 12), brass, lx + lx * 0.012, 0.009, lz + lz * 0.05, side);
    }
    // carcass, top with overhang and an edge moulding, plinth rail
    sb(1.2, 0.68, 0.42, walnut, 0, 0.46, 0);
    // the top is seen at a flat angle, where reflections turned it grey: matte, warm, no room reflection
    const walnutTop = walnut.clone(); walnutTop.color = new THREE.Color(0.62, 0.5, 0.42); walnutTop.roughness = 0.85; walnutTop.envMapIntensity = 0; // seen at a flat angle: no grey sheen
    sb(1.26, 0.035, 0.46, walnutTop, 0, TOP - 0.0175, 0);
    sb(1.27, 0.012, 0.47, walnutDark, 0, TOP - 0.04, 0);
    sb(1.2, 0.03, 0.43, walnutDark, 0, 0.135, 0.002);
    // two drawers with brass bar handles
    for (const x of [-0.3, 0.3]) {
      sb(0.57, 0.13, 0.02, walnut, x, 0.715, 0.212);
      sb(0.14, 0.012, 0.012, brass, x, 0.72, 0.229);
      for (const hx of [-0.06, 0.06]) sb(0.01, 0.01, 0.018, brass, x + hx, 0.72, 0.222);
    }
    sb(1.18, 0.01, 0.012, walnutDark, 0, 0.645, 0.214);                 // shadow line under the drawers
    // two doors: recessed panel, frame moulding, ring pull
    for (const x of [-0.3, 0.3]) {
      sb(0.57, 0.48, 0.02, walnut, x, 0.395, 0.212);
      sb(0.44, 0.36, 0.008, walnutDark, x, 0.395, 0.224);              // recessed panel
      for (const [fw, fh, fx, fy] of [[0.47, 0.016, 0, 0.188], [0.47, 0.016, 0, -0.188], [0.016, 0.39, -0.227, 0], [0.016, 0.39, 0.227, 0]]) sb(fw, fh, 0.012, walnut, x + fx, 0.395 + fy, 0.228);
      const ring = add(new THREE.TorusGeometry(0.018, 0.0035, 8, 20), brass, x + (x < 0 ? 0.235 : -0.235), 0.43, 0.236, side); ring.castShadow = true;
      add(new THREE.CylinderGeometry(0.008, 0.008, 0.01, 12), brass, x + (x < 0 ? 0.235 : -0.235), 0.452, 0.229, side).rotation.x = Math.PI / 2;
    }
    sb(0.004, 0.62, 0.016, std({ color: 0x080504, roughness: 1 }), 0, 0.53, 0.222); // gap between the doors

    // record sleeves leaning in a row, a record peeking out of the front one
    for (let i = 0; i < 5; i++) {
      const sleeveMat = std({ map: T.recordSleeveTexture(i), roughness: 0.75 });
      const sleeve = add(new THREE.BoxGeometry(0.31, 0.31, 0.005), [walnutDark, walnutDark, walnutDark, walnutDark, sleeveMat, sleeveMat], 0.4, TOP + 0.155, -0.07 + i * 0.016, side);
      sleeve.rotation.x = -0.14; sleeve.castShadow = true;
    }
    const vinyl = add(new THREE.CylinderGeometry(0.145, 0.145, 0.003, 48), std({ color: 0x0c0c0d, roughness: 0.35, metalness: 0.1 }), 0.4, TOP + 0.19, 0.012, side);
    vinyl.rotation.set(Math.PI / 2 - 0.14, 0, 0);
    add(new THREE.CylinderGeometry(0.045, 0.045, 0.0035, 32), std({ color: 0xc9402e, roughness: 0.6 }), 0.4, TOP + 0.19, 0.0125, side).rotation.set(Math.PI / 2 - 0.14, 0, 0);

    // the radio: a 1930s "cathedral" set. Arched cabinet with soft bevels, a
    // darker inset front, woven grille cloth behind wooden fretwork, a chrome
    // dial window that glows with the music, bakelite knobs, little feet.
    const radio = this.radio = new THREE.Group(); radio.position.set(-0.17, TOP, 0.0);
    const radioWood = std({ map: T.woodTexture('#7a4420', '#2a1206', 4, [6, 6]), roughness: 0.32 });
    const radioDark = std({ map: T.woodTexture('#3d2010', '#120602', 3, [6, 6]), roughness: 0.36 });
    const arch = (w, h, rad) => {          // a rectangle with a round arch on top, centred on x
      const s = new THREE.Shape();
      s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h - rad);
      s.absarc(0, h - rad, w / 2, 0, Math.PI, false);
      s.lineTo(-w / 2, 0);
      return s;
    };
    const ext = (shape, depth, bevel) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 32 });
    const RW = 0.4, RH = 0.44, RD = 0.2;
    const cab = new THREE.Mesh(ext(arch(RW, RH, RW / 2), RD, 0.012), radioWood);
    cab.position.set(0, 0.02, -RD / 2); cab.castShadow = true; cab.receiveShadow = true; radio.add(cab);
    const front = new THREE.Mesh(ext(arch(RW - 0.06, RH - 0.05, (RW - 0.06) / 2), 0.012, 0.006), radioDark);
    front.position.set(0, 0.045, RD / 2 + 0.008); front.castShadow = true; radio.add(front);
    // grille cloth in the arch, with wooden fretwork over it
    const clothShape = arch(RW - 0.12, 0.2, (RW - 0.12) / 2);
    const cloth = new THREE.Mesh(new THREE.ShapeGeometry(clothShape, 32), std({ map: T.grilleClothTexture(), roughness: 0.95 }));
    cloth.position.set(0, 0.19, RD / 2 + 0.027); radio.add(cloth);
    const clothW = RW - 0.12;
    for (let i = -4; i <= 4; i++) {                         // slats follow the arch
      const x = i * clothW / 10;
      const top = 0.2 - clothW / 2 + Math.sqrt(Math.max(0, (clothW / 2) ** 2 - x * x));
      const slat = add(new THREE.BoxGeometry(0.008, Math.max(0.02, top - 0.012), 0.006), radioWood, x, 0.19 + Math.max(0.02, top - 0.012) / 2 + 0.006, RD / 2 + 0.031, radio);
      slat.castShadow = true;
    }
    // dial window: chrome frame, glowing scale behind glass
    this.dialMat = std({ map: T.radioDialTexture(), emissive: 0xffffff, emissiveMap: T.radioDialTexture(), emissiveIntensity: 0.9 });
    add(new THREE.PlaneGeometry(0.22, 0.05), this.dialMat, 0, 0.125, RD / 2 + 0.027, radio);
    const chrome = std({ color: 0xd8d8d8, roughness: 0.18, metalness: 1 });
    for (const [fw, fh, fx, fy] of [[0.236, 0.008, 0, 0.029], [0.236, 0.008, 0, -0.029], [0.008, 0.066, -0.114, 0], [0.008, 0.066, 0.114, 0]]) add(new THREE.BoxGeometry(fw, fh, 0.008), chrome, fx, 0.125 + fy, RD / 2 + 0.03, radio);
    // knobs: bakelite with a chrome cap and a pointer line
    const bakelite = std({ color: 0x24140a, roughness: 0.35 });
    for (const x of [-0.12, 0, 0.12]) {
      const k = add(new THREE.CylinderGeometry(0.022, 0.025, 0.026, 24), bakelite, x, 0.06, RD / 2 + 0.034, radio); k.rotation.x = Math.PI / 2; k.castShadow = true;
      const cap = add(new THREE.CylinderGeometry(0.012, 0.012, 0.004, 20), chrome, x, 0.06, RD / 2 + 0.049, radio); cap.rotation.x = Math.PI / 2;
      add(new THREE.BoxGeometry(0.003, 0.016, 0.003), std({ color: 0xf0e2c0, roughness: 0.6 }), x, 0.068, RD / 2 + 0.048, radio);
    }
    this.radioLed = add(new THREE.SphereGeometry(0.007, 10, 8), this.glow(0xff8a2a, 3), 0.155, 0.125, RD / 2 + 0.03, radio);
    // little feet
    for (const fx of [-0.16, 0.16]) add(new THREE.BoxGeometry(0.05, 0.02, RD + 0.02), radioDark, fx, 0.01, 0, radio).castShadow = true;
    side.add(radio);

    // plant
    add(new THREE.CylinderGeometry(0.09, 0.07, 0.18, 16), std({ color: 0x7a3b22, roughness: 0.8 }), -0.45, TOP + 0.09, 0, side);
    const leafMat = std({ color: 0x2f5a2a, roughness: 0.7, side: THREE.DoubleSide });
    for (let i = 0; i < 9; i++) {
      const leaf = add(new THREE.SphereGeometry(0.07, 8, 6), leafMat, -0.45 + Math.cos(i * 2.4) * 0.06, TOP + 0.26 + (i % 3) * 0.05, Math.sin(i * 2.4) * 0.06, side);
      leaf.scale.set(0.35, 1.3, 0.12); leaf.rotation.set(Math.sin(i) * 0.6, i * 0.7, Math.cos(i * 1.3) * 0.6);
    }
    this.scene.add(side);
    this.radioPos = new V3(0.63, 1.05, 3.1);

    // wall clock above the sideboard (shows the real time)
    const clock = this.clock = new THREE.Group(); clock.position.set(0.45, 2.3, 3.36); clock.rotation.y = Math.PI;
    // body: a short cylinder; dial: a flat disc on its front (a disc maps the
    // texture upright; the cylinder's cap showed it turned a quarter)
    add(new THREE.CylinderGeometry(0.22, 0.22, 0.04, 40), std({ color: 0xe8dcc4, roughness: 0.5 }), 0, 0, 0, clock).rotation.x = Math.PI / 2;
    add(new THREE.CircleGeometry(0.22, 48), std({ map: T.clockTexture(), roughness: 0.4 }), 0, 0, 0.021, clock);
    const rim = add(new THREE.TorusGeometry(0.225, 0.018, 10, 40), brass, 0, 0, 0.02, clock);
    rim.castShadow = false;
    const handMat = std({ color: 0x1a1414, roughness: 0.5 });
    this.clockHands = [0.12, 0.17, 0.19].map((len, i) => {
      const pivot = new THREE.Group(); pivot.position.z = 0.03 + i * 0.004;
      add(new THREE.BoxGeometry(i === 2 ? 0.004 : 0.012, len, 0.003), i === 2 ? std({ color: 0xa3182e }) : handMat, 0, len / 2 - 0.02, 0, pivot);
      clock.add(pivot);
      return pivot;
    });
    this.scene.add(clock);

    // booth: a classic bar bench (wooden plinth and end panels, piped leather
    // seat, vertically channelled backrest, cap rail) and a bistro table with a
    // candle, two pints on coasters and a drinks card. Local -z is the wall.
    // Wood and leather are tagged, so Ultra adds their PBR maps.
    const booth = new THREE.Group(); booth.position.set(2.7, 0, 3.0); booth.rotation.y = Math.PI;
    const boothWood = std({ map: T.woodTexture('#4a2a18', '#160a05', 4, [2, 1]), roughness: 0.5, envMapIntensity: 0.5 });
    const leatherSeat = std({ map: T.leatherTexture('#5a1626'), roughness: 0.5 });
    const piping = std({ color: 0x2a0a10, roughness: 0.55 });
    const bx = (w, h, d, mat, x, y, z, parent = booth) => { const m = add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent); m.castShadow = true; return m; };
    const rbox = (w, h, d, r, mat, x, y, z, parent = booth) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat); m.position.set(x, y, z);
      m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
    };
    // plinth with a dark toe kick, seat cushion with piping
    bx(1.86, 0.3, 0.5, boothWood, 0, 0.18, -0.01);
    bx(1.84, 0.06, 0.46, std({ color: 0x0c0705, roughness: 1 }), 0, 0.03, -0.03);
    rbox(1.86, 0.13, 0.54, 0.045, leatherSeat, 0, 0.395, 0.0);
    const pipe = add(new THREE.CylinderGeometry(0.009, 0.009, 1.8, 10), piping, 0, 0.395, 0.272, booth); pipe.rotation.z = Math.PI / 2;
    // backrest: six padded vertical channels leaning back a little, back panel behind
    bx(1.9, 0.74, 0.06, boothWood, 0, 0.82, -0.29);
    for (let i = 0; i < 6; i++) {
      const ch = rbox(0.296, 0.62, 0.13, 0.055, leatherSeat, -0.775 + i * 0.31, 0.79, -0.2);
      ch.rotation.x = -0.1;
    }
    // end panels with a rounded cap, and a cap rail along the top
    for (const ex of [-0.965, 0.965]) {
      bx(0.05, 0.98, 0.6, boothWood, ex, 0.49, -0.02);
      rbox(0.07, 0.04, 0.62, 0.015, boothWood, ex, 0.995, -0.02);
    }
    rbox(1.98, 0.04, 0.16, 0.015, boothWood, 0, 1.2, -0.27);

    // bistro table: rounded walnut top with an apron, turned iron column, cross foot
    const tbl = new THREE.Group(); tbl.position.set(0, 0, 0.62);
    const TT = 0.77;                                    // table top surface height
    rbox(1.1, 0.045, 0.6, 0.016, boothWood, 0, TT - 0.0225, 0, tbl);
    bx(0.98, 0.06, 0.48, std({ map: T.woodTexture('#2c180e', '#0d0603', 3, [1, 1]), roughness: 0.6 }), 0, TT - 0.075, 0, tbl);
    const col = new THREE.Mesh(new THREE.LatheGeometry([[0.0, 0.0], [0.06, 0.0], [0.06, 0.025], [0.04, 0.05], [0.032, 0.1], [0.026, 0.55], [0.034, 0.62], [0.06, 0.66], [0.06, 0.68], [0, 0.68]].map(([r, y]) => new THREE.Vector2(r, y)), 20), blackMetal);
    col.castShadow = true; tbl.add(col);
    for (const ry of [Math.PI / 4, -Math.PI / 4]) {
      const foot = bx(0.62, 0.03, 0.06, blackMetal, 0, 0.018, 0, tbl); foot.rotation.y = ry;
      for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.03, 0.032, 0.012, 14), blackMetal, Math.cos(ry) * 0.29 * s, 0.006, -Math.sin(ry) * 0.29 * s, tbl);
    }
    // candle in a red glass holder
    const candleGlass = new THREE.MeshPhysicalMaterial({ color: 0xb3242e, roughness: 0.12, transparent: true, opacity: 0.62, side: THREE.DoubleSide });
    add(new THREE.LatheGeometry([[0, 0], [0.034, 0], [0.04, 0.012], [0.039, 0.07], [0.034, 0.086]].map(([r, y]) => new THREE.Vector2(r, y)), 22), candleGlass, -0.22, TT, 0.02, tbl);
    add(new THREE.CylinderGeometry(0.026, 0.026, 0.045, 16), std({ color: 0xefe2c4, roughness: 0.8, emissive: 0x3a1a00, emissiveIntensity: 0.4 }), -0.22, TT + 0.0275, 0.02, tbl);
    this.flame = add(new THREE.SphereGeometry(0.012, 10, 8), this.glow(0xffb347, 4), -0.22, TT + 0.068, 0.02, tbl);
    this.flame.scale.set(0.8, 1.6, 0.8); this.flame.userData.noAO = true;
    // two pints on cardboard coasters
    const beerGlass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false }); // clear: the beer shows through
    const pint = [[0, 0], [0.029, 0], [0.031, 0.006], [0.036, 0.13], [0.039, 0.15], [0.0385, 0.152]].map(([r, y]) => new THREE.Vector2(r, y));
    for (const [x, z] of [[0.16, 0.1], [0.33, -0.11]]) {
      add(new THREE.CylinderGeometry(0.048, 0.048, 0.004, 24), std({ color: 0xd9c9a4, roughness: 0.9 }), x, TT + 0.002, z, tbl);
      add(new THREE.LatheGeometry(pint, 24), beerGlass, x, TT + 0.004, z, tbl);
      add(new THREE.CylinderGeometry(0.035, 0.028, 0.11, 20), std({ color: 0xb8640c, roughness: 0.25, emissive: 0x4a2000, emissiveIntensity: 0.6 }), x, TT + 0.064, z, tbl); // amber beer
      add(new THREE.CylinderGeometry(0.036, 0.035, 0.018, 20), std({ color: 0xf2ead8, roughness: 0.9 }), x, TT + 0.128, z, tbl);
    }
    // folded drinks card (an A-frame of two printed panels)
    const cardMat = std({ map: T.menuCardTexture(), roughness: 0.85, side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      const panel = add(new THREE.PlaneGeometry(0.075, 0.1), cardMat, 0.42, TT + 0.048, 0.14 + s * 0.017, tbl);
      panel.rotation.set(s * 0.33, s > 0 ? Math.PI : 0, 0); panel.castShadow = true; // printed side outwards on both panels
    }
    booth.add(tbl);
    this.scene.add(booth);
    this.boothLightPos = new V3(2.9, 1.0, 2.4);
    this.picture(T.posterTexture(0), 0.5, 0.7, 2.7, 1.95, 3.37, Math.PI);

    // ------------------------------------------------- left wall (x = -4.5)
    const L = Math.PI / 2;
    // dartboard in an open cabinet
    const dart = new THREE.Group(); dart.position.set(-4.44, 1.72, 0.5); dart.rotation.y = L;
    add(new THREE.BoxGeometry(0.72, 0.78, 0.06), darkWood, 0, 0, 0, dart);
    for (const x of [-0.56, 0.56]) add(new THREE.BoxGeometry(0.36, 0.78, 0.03), darkWood, x, 0, 0.02, dart);
    // body: a short cylinder; face: a flat disc on its front (a disc maps the texture
    // upright with the 20 on top; the cylinder's cap showed it turned a quarter)
    add(new THREE.CylinderGeometry(0.23, 0.23, 0.04, 48), std({ color: 0x141012, roughness: 0.85 }), 0, 0, 0.05, dart).rotation.x = Math.PI / 2;
    add(new THREE.CircleGeometry(0.23, 64), std({ map: T.dartboardTexture(), roughness: 0.85 }), 0, 0, 0.0705, dart);
    for (const [x, y] of [[0.03, 0.02], [-0.06, 0.1], [0.08, -0.07]]) {
      const d = new THREE.Group(); d.position.set(x, y, 0.07); d.rotation.set(-0.2, 0.15, 0);
      add(new THREE.CylinderGeometry(0.004, 0.002, 0.06, 6), chromeLike(), 0, 0, 0.03, d).rotation.x = Math.PI / 2;
      add(new THREE.CylinderGeometry(0.007, 0.007, 0.05, 8), std({ color: 0xa3182e, roughness: 0.4 }), 0, 0, 0.08, d).rotation.x = Math.PI / 2;
      const fin = add(new THREE.BoxGeometry(0.03, 0.001, 0.03), std({ color: 0x2ff3e0, side: THREE.DoubleSide }), 0, 0, 0.115, d);
      fin.rotation.z = 0.7;
      dart.add(d);
    }
    this.scene.add(dart);
    function chromeLike() { return std({ color: 0xcccccc, roughness: 0.2, metalness: 1 }); }
    // chalkboard with the house rules
    this.picture(T.chalkboardTexture(), 0.9, 0.68, -4.46, 1.78, -1.0, L, 0x2a1a10);
    // arcade cabinet
    const arc = new THREE.Group(); arc.position.set(-4.05, 0, 2.3); arc.rotation.y = L;
    const arcBody = std({ color: 0x1b0f2e, roughness: 0.5 });
    add(new THREE.BoxGeometry(0.66, 1.25, 0.7), arcBody, 0, 0.625, 0, arc).castShadow = true;
    add(new THREE.BoxGeometry(0.66, 0.62, 0.42), arcBody, 0, 1.56, -0.14, arc);
    const scr = add(new THREE.PlaneGeometry(0.5, 0.42), std({ map: T.arcadeScreen(), emissive: 0xffffff, emissiveMap: T.arcadeScreen(), emissiveIntensity: 1.3 }), 0, 1.52, 0.08, arc);
    scr.rotation.x = -0.25; scr.userData.noAO = true;
    add(new THREE.PlaneGeometry(0.62, 0.15), std({ map: T.marqueeTexture('Space Bar', '#2ff3e0'), emissive: 0xffffff, emissiveMap: T.marqueeTexture('Space Bar', '#2ff3e0'), emissiveIntensity: 1.2 }), 0, 1.95, 0.075, arc).userData.noAO = true;
    const cp = add(new THREE.BoxGeometry(0.66, 0.06, 0.3), std({ color: 0x2a1240, roughness: 0.4 }), 0, 1.26, 0.38, arc);
    cp.rotation.x = 0.25;
    add(new THREE.CylinderGeometry(0.008, 0.008, 0.08, 8), blackMetal, -0.15, 1.32, 0.38, arc);
    add(new THREE.SphereGeometry(0.022, 12, 10), std({ color: 0xa3182e, roughness: 0.3 }), -0.15, 1.37, 0.38, arc);
    [[0.05, 0xff3d81], [0.13, 0xffd24a], [0.21, 0x2ff3e0]].forEach(([x, c]) => add(new THREE.CylinderGeometry(0.018, 0.018, 0.02, 14), this.glow(c, 1.4), x, 1.31, 0.39, arc));
    // side stripes
    // neon strips up the cabinet sides, ending under the control panel (its underside is at 1.23)
    for (const x of [-0.335, 0.335]) add(new THREE.BoxGeometry(0.005, 1.18, 0.02), this.glow(0xff3d81, 1.6), x, 0.64, 0.34, arc).userData.noAO = true;
    this.scene.add(arc);
    // barrel table with two stools in the corner by the bar
    const barrel = new THREE.Group(); barrel.position.set(-3.7, 0, -2.3);
    add(new THREE.CylinderGeometry(0.3, 0.27, 0.95, 24), std({ map: T.woodTexture('#5a3418', '#1a0c04', 12, [2, 1]), roughness: 0.6 }), 0, 0.475, 0, barrel).castShadow = true;
    for (const y of [0.12, 0.83]) add(new THREE.TorusGeometry(0.285, 0.012, 6, 32), blackMetal, 0, y, 0, barrel).rotation.x = Math.PI / 2;
    add(new THREE.CylinderGeometry(0.42, 0.42, 0.04, 28), darkWood, 0, 0.97, 0, barrel);
    add(new THREE.BoxGeometry(0.12, 0.12, 0.003), std({ color: 0xf2ead8, roughness: 0.9 }), 0.1, 0.995, 0.05, barrel).rotation.y = 0.4;
    for (const a of [0.6, 2.4]) {
      const st = new THREE.Group(); st.position.set(Math.cos(a) * 0.65, 0, Math.sin(a) * 0.65);
      add(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 20), oxblood, 0, 0.74, 0, st);
      add(new THREE.CylinderGeometry(0.02, 0.02, 0.72, 8), this.chrome, 0, 0.37, 0, st);
      add(new THREE.CylinderGeometry(0.15, 0.17, 0.02, 20), this.chrome, 0, 0.01, 0, st);
      barrel.add(st);
    }
    this.scene.add(barrel);
    // wall sconces
    this.sconce(-4.44, 2.15, 1.5, L); // (the one between the dartboard and the house rules was removed)

    // ------------------------------------------------ right wall (x = 4.5)
    const Rr = -Math.PI / 2;
    // pool table: wooden frame with rounded rails and diamond sights, green
    // cushions, six pockets with leather cups, turned legs; numbered balls,
    // triangle rack, chalk, a turned cue. Long side along z. (Wood tagged for Ultra.)
    const pool = new THREE.Group(); pool.position.set(3.2, 0, 0.25);
    const rail = std({ map: T.woodTexture('#4a2412', '#140804', 6, [1, 2]), roughness: 0.4, envMapIntensity: 0.6 });
    const poolCloth = std({ map: T.feltTexture('#245a9c', '#123056', false), roughness: 0.95 });
    const ink = std({ color: 0x060606, roughness: 0.9 });
    const PY = 0.81;                                          // playing surface
    const rb = (w, h, d, r, mat, x, y, z) => { const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; pool.add(m); return m; };
    // body (apron) and slate bed with the poolCloth
    rb(1.26, 0.2, 2.4, 0.03, rail, 0, 0.69, 0);
    add(new THREE.BoxGeometry(1.14, 0.02, 2.28), poolCloth, 0, PY, 0, pool);
    // rounded rails, green cushions on their inside, diamond sights on top
    for (const s of [-1, 1]) {
      rb(0.13, 0.07, 2.52, 0.025, rail, s * 0.635, PY + 0.03, 0);
      rb(1.4, 0.07, 0.13, 0.025, rail, 0, PY + 0.03, s * 1.205);
      add(new THREE.BoxGeometry(0.035, 0.04, 2.12), poolCloth, s * 0.553, PY + 0.022, 0, pool);
      add(new THREE.BoxGeometry(0.98, 0.04, 0.035), poolCloth, 0, PY + 0.022, s * 1.123, pool);
      for (const dz of [-0.84, -0.56, -0.28, 0.28, 0.56, 0.84]) add(new THREE.CylinderGeometry(0.007, 0.007, 0.003, 10), std({ color: 0xf2ece0, roughness: 0.3, metalness: 0.2 }), s * 0.64, PY + 0.066, dz, pool);
      for (const dx of [-0.28, 0, 0.28]) add(new THREE.CylinderGeometry(0.007, 0.007, 0.003, 10), std({ color: 0xf2ece0, roughness: 0.3, metalness: 0.2 }), dx, PY + 0.066, s * 1.21, pool);
    }
    // pockets: dark holes in the corners and the long sides, leather cups below
    for (const [x, z] of [[-0.56, -1.13], [0.56, -1.13], [-0.585, 0], [0.585, 0], [-0.56, 1.13], [0.56, 1.13]]) {
      add(new THREE.CylinderGeometry(0.055, 0.055, 0.075, 18), ink, x, PY + 0.01, z, pool);
      const cup = add(new THREE.SphereGeometry(0.062, 14, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), std({ map: T.leatherTexture('#1a0c08'), roughness: 0.6 }), x, PY - 0.035, z, pool);
      cup.castShadow = true;
    }
    // turned legs
    const legProfile = [[0, 0], [0.06, 0], [0.07, 0.03], [0.05, 0.08], [0.044, 0.28], [0.066, 0.4], [0.05, 0.48], [0.06, 0.55], [0.072, 0.6], [0, 0.6]].map(([r, y]) => new THREE.Vector2(r, y));
    for (const [x, z] of [[-0.5, -1.06], [0.5, -1.06], [-0.5, 1.06], [0.5, 1.06]]) add(new THREE.LatheGeometry(legProfile, 18), rail, x, 0, z, pool).castShadow = true;
    // numbered balls in a triangle, the cue ball and chalk
    const ballGeo = new THREE.SphereGeometry(0.028, 24, 16);
    const order = [1, 9, 2, 10, 8, 3, 11, 4, 12, 5, 13, 6, 14, 7, 15];
    let b = 0;
    for (let row = 0; row < 5; row++) for (let i = 0; i <= row; i++) {
      const ball = add(ballGeo, std({ map: T.poolBallTexture(order[b]), roughness: 0.24, envMapIntensity: 0.35 }), (i - row / 2) * 0.058, PY + 0.038, -0.55 - row * 0.05, pool);
      ball.rotation.set(b * 1.3, b * 2.1, b * 0.7); ball.castShadow = true; b++;
    }
    add(ballGeo, std({ map: T.poolBallTexture(0), roughness: 0.24, envMapIntensity: 0.35 }), 0.1, PY + 0.038, 0.6, pool).castShadow = true;
    add(new THREE.BoxGeometry(0.022, 0.022, 0.022), std({ color: 0x2a6ac9, roughness: 0.9 }), 0.635, PY + 0.077, -0.4, pool);
    // a turned cue lying on the table: tip, white ferrule, maple shaft, black wrap, dark butt
    const cueProfile = [[0, 0], [0.016, 0], [0.016, 0.22], [0.013, 0.3], [0.013, 0.5], [0.011, 0.52], [0.009, 1.38], [0.0065, 1.42], [0.0065, 1.44], [0, 1.45]].map(([r, y]) => new THREE.Vector2(r, y));
    const cueMat = std({ map: T.woodTexture('#c49a5a', '#5a3a1a', 2, [1, 1]), roughness: 0.4 });
    const makeCue = (parent) => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.LatheGeometry(cueProfile, 12), cueMat));
      const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.2, 12), std({ color: 0x141414, roughness: 0.7 })); wrap.position.y = 0.4; g.add(wrap);
      const butt = new THREE.Mesh(new THREE.CylinderGeometry(0.0163, 0.0163, 0.2, 12), std({ map: T.woodTexture('#3a1a0c', '#100502', 2, [1, 1]), roughness: 0.35 })); butt.position.y = 0.11; g.add(butt);
      const fer = new THREE.Mesh(new THREE.CylinderGeometry(0.0066, 0.0066, 0.02, 10), std({ color: 0xf2ece0, roughness: 0.4 })); fer.position.y = 1.425; g.add(fer);
      g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      parent.add(g); return g;
    };
    const cue = makeCue(pool); cue.position.set(-0.2, PY + 0.02, 0.85); cue.rotation.set(-Math.PI / 2, 0, 0.35); cue.rotation.order = 'ZXY';
    this.scene.add(pool);
    // three-shade billiard lamp on a brass bar, hanging from two rods
    const lamp = new THREE.Group(); lamp.position.set(3.2, 1.86, 0.25);
    const lampBrass = std({ color: 0xc9a14a, roughness: 0.3, metalness: 1 });
    const bar = add(new THREE.CylinderGeometry(0.012, 0.012, 1.3, 12), lampBrass, 0, 0.2, 0, lamp); bar.rotation.x = Math.PI / 2;
    for (const z of [-0.55, 0.55]) add(new THREE.CylinderGeometry(0.004, 0.004, 1.3, 6), blackMetal, 0, 0.85, z, lamp);
    const shadeProfile = [[0.018, 0.16], [0.05, 0.155], [0.12, 0.1], [0.165, 0.02], [0.172, 0.0]].map(([r, y]) => new THREE.Vector2(r, y));
    const shadeMat = std({ color: 0x1d5a32, roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide, emissive: 0x0a2a14, emissiveIntensity: 0.5 });
    for (const z of [-0.5, 0, 0.5]) {
      add(new THREE.CylinderGeometry(0.008, 0.008, 0.05, 8), lampBrass, 0, 0.175, z, lamp);
      add(new THREE.LatheGeometry(shadeProfile, 28), shadeMat, 0, 0, z, lamp).castShadow = false;
      const glowDisc = add(new THREE.CircleGeometry(0.15, 28), this.glow(0xfff0d0, 1.6), 0, 0.012, z, lamp); glowDisc.rotation.x = Math.PI / 2; glowDisc.userData.noAO = true;
    }
    this.scene.add(lamp);
    // cue rack
    const cueRack = new THREE.Group(); cueRack.position.set(4.44, 1.25, -1.6); cueRack.rotation.y = Rr;
    add(new THREE.BoxGeometry(0.5, 0.1, 0.06), darkWood, 0, -0.55, 0, cueRack);
    add(new THREE.BoxGeometry(0.5, 0.08, 0.06), darkWood, 0, 0.55, 0, cueRack);
    for (let i = 0; i < 4; i++) { const c = makeCue(cueRack); c.position.set(-0.18 + i * 0.12, -0.7, 0.05); }
    this.scene.add(cueRack);
    this.picture(T.posterTexture(2), 0.5, 0.7, 4.46, 1.9, -0.55, Rr);
    this.picture(T.posterTexture(1), 0.5, 0.7, 4.46, 1.9, 2.25, Rr);
    this.neonPlane(T.neonWord('BILLARD', '#2ff3e0'), 1.1, 0.34, 4.47, 2.62, 0.85, Rr);
    for (const z of [-2.6, 1.55]) this.sconce(4.44, 2.15, z, Rr);
  }

  sconce(x, y, z, rotY) {
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rotY;
    this.add(new THREE.BoxGeometry(0.08, 0.16, 0.02), std({ color: 0xc9a14a, roughness: 0.3, metalness: 1 }), 0, 0, 0, g);
    const shade = this.add(new THREE.CylinderGeometry(0.05, 0.09, 0.14, 18, 1, true), new THREE.MeshStandardMaterial({ color: 0xf2d9a8, emissive: 0xffb860, emissiveIntensity: 1.3, side: THREE.DoubleSide }), 0, 0.04, 0.09, g);
    shade.userData.noAO = true;
    this.scene.add(g);
  }

  buildTable() {
    const s = this.tableTop = new THREE.Group();
    this.scene.add(s);
    const wood = std({ map: T.woodTexture('#5a3521', '#1a0d07', 6, [2, 1]), roughness: 0.38 });
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.8, 0.06, 72), wood);
    top.position.y = TABLE_Y - 0.032; top.castShadow = top.receiveShadow = true;
    s.add(top);
    const felt = new THREE.Mesh(new THREE.CircleGeometry(0.75, 72), std({ map: T.feltTexture(), roughness: 0.96 }));
    felt.rotation.x = -Math.PI / 2; felt.position.y = TABLE_Y; felt.receiveShadow = true;
    s.add(felt);
    // padded rim in dark mahogany: grain running around the ring (texture turned
    // a quarter so its grain follows the ring), tinted so it stays deep brown
    const rimTex = T.woodTexture('#5a2a18', '#1a0806', 2, [16, 1]);
    rimTex.center.set(0.5, 0.5); rimTex.rotation = Math.PI / 2;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.785, 0.038, 14, 80), std({ map: rimTex, color: new THREE.Color(0.36, 0.3, 0.28), roughness: 0.38, metalness: 0.05 }));
    rim.rotation.x = Math.PI / 2; rim.position.y = TABLE_Y + 0.004; rim.castShadow = rim.receiveShadow = true;
    s.add(rim);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 0.7, 20), wood);
    leg.position.y = 0.37; leg.castShadow = true;
    this.scene.add(leg);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.05, 36), wood);
    foot.position.y = 0.03; foot.castShadow = foot.receiveShadow = true;
    this.scene.add(foot);

    // turn marker: a glowing arc on the felt in front of whoever is to act
    this.ringMat = new THREE.ShaderMaterial({
      uniforms: { uDir: { value: new THREE.Vector2(0, -1) }, uOn: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(0xffc45e) } },
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */`
        uniform vec2 uDir; uniform float uOn, uTime; uniform vec3 uColor; varying vec2 vUv;
        void main(){
          vec2 p = vUv - 0.5;
          float r = length(p) * 2.0;
          float d = dot(normalize(p + 1e-5), normalize(uDir));
          float arc = smoothstep(0.80, 0.97, d);
          float band = smoothstep(0.84, 0.90, r) * (1.0 - smoothstep(0.93, 0.985, r));
          float soft = smoothstep(0.35, 0.95, r) * (1.0 - smoothstep(0.9, 1.0, r)) * 0.16;
          float pulse = 0.75 + 0.25 * sin(uTime * 4.0);
          gl_FragColor = vec4(uColor * (band * 2.2 * pulse + soft) * arc * uOn, 1.0);
        }`,
    });
    const ring = new THREE.Mesh(new THREE.CircleGeometry(0.75, 64), this.ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = TABLE_Y + 0.0015;
    ring.userData.noAO = true;
    s.add(ring);
    this.ringAngle = 0;
  }

  buildLights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x8a7fb5, 0x1a0f0a, 0.5));

    this.lampBase = new THREE.Color(0xffd2a0);
    this.lampTint = this.lampBase.clone();
    const spot = this.spot = new THREE.SpotLight(this.lampBase, 15, 6, 1.12, 0.55, 1.4);
    spot.position.set(0, 2.22, 0);
    spot.target.position.set(0, 0, 0);
    spot.castShadow = true;
    spot.shadow.mapSize.set(2048, 2048);
    // far enough to reach every corner of the room: a shorter range left a
    // thin dashed dark ring on the floor where the shadow map ended
    spot.shadow.camera.near = 0.3; spot.shadow.camera.far = 8;
    spot.shadow.bias = -0.0004; spot.shadow.normalBias = 0.012;
    spot.shadow.radius = 5;
    s.add(spot, spot.target);

    // pendant lamp
    const metal = std({ color: 0x15131a, roughness: 0.35, metalness: 0.9, side: THREE.DoubleSide });
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.3, 0.2, 40, 1, true), metal);
    shade.position.y = 2.32;
    s.add(shade);
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.29, 0.19, 40, 1, true),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.72, 0.4).multiplyScalar(1.1), side: THREE.BackSide, toneMapped: false }));
    // glowing inside: kept out of the AO pass (AO would black out its deep inside)
    inner.position.y = 2.318; inner.userData.noAO = true;
    // Ultra: the inside of the shade glows brightest by the bulb, dimmer towards the rim
    this.lampInner = inner;
    this.lampInnerUltra = new THREE.ShaderMaterial({
      side: THREE.BackSide, toneMapped: false,
      vertexShader: 'varying float vY; void main(){ vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */`
        varying float vY;
        void main(){
          float k = smoothstep(-0.095, 0.095, vY);           // 0 at the rim, 1 by the bulb
          vec3 c = mix(vec3(0.55, 0.33, 0.16), vec3(1.25, 0.95, 0.62), k * k);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    s.add(inner);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), this.glow(new THREE.Color(1.0, 0.8, 0.55), 4));
    bulb.position.y = 2.27; bulb.userData.noAO = true;
    s.add(bulb);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.9, 6), metal);
    cord.position.y = 2.86;
    s.add(cord);

    const pl = (c, i, x, y, z, d = 9) => { const l = new THREE.PointLight(c, i, d, 1.6); l.position.set(x, y, z); s.add(l); return l; };
    this.neonLight = pl(0xff3d81, 9, 0, 2.6, -2.9);
    pl(0xff9a4a, 5, 0, 1.7, -3.0);
    pl(0x2ff3e0, 4, -3.9, 2.1, 1.4);
    pl(0x8a5cff, 4, 3.9, 2.1, -1.4);
    pl(0xfff0d0, 6, 3.2, 1.6, 0.25, 3.5);  // pool lamp
    this.boothLight = pl(0xffa040, 2.2, this.boothLightPos.x, this.boothLightPos.y, this.boothLightPos.z, 3);

    // Ultra only: soft area lights from the glowing bottle shelf and the neon sign
    RectAreaLightUniformsLib.init();
    const area = (c, i, w, h, x, y, z, look) => { const l = new THREE.RectAreaLight(c, i, w, h); l.position.set(x, y, z); l.lookAt(...look); l.visible = false; s.add(l); return l; };
    const spotU = (c, i, dist, angle, pen, pos, target, shadow) => {
      const l = new THREE.SpotLight(c, i, dist, angle, pen, 1.6);
      l.position.set(...pos); l.target.position.set(...target);
      if (shadow) { l.castShadow = true; l.shadow.mapSize.set(1024, 1024); l.shadow.bias = -0.0006; l.shadow.normalBias = 0.02; l.shadow.camera.near = 0.2; }
      l.visible = false; s.add(l, l.target); return l;
    };
    this.ultraLights = [
      area(0xff8a3c, 2.2, 4.3, 1.6, 0, 1.95, -3.5, [0, 1.6, 0]),
      area(0xff3d81, 4.5, 1.8, 0.45, 0, 2.62, -3.48, [0, 1.2, 0]),
      // the pendant lamp also lights the ceiling through its open top
      spotU(0xffd2a0, 2.2, 2.2, 1.1, 1, [0, 2.36, 0], [0, 3.3, 0], false),
      // pool table lamp and a down-light on the bar and bottle shelf, with shadows
      spotU(0xfff0d0, 4.5, 3.2, 0.95, 0.65, [3.2, 1.55, 0.25], [3.2, 0, 0.25], true), // (stronger bleached the balls)
      spotU(0xffb070, 7, 4.2, 0.55, 0.8, [0, 3.05, -2.75], [0, 1.1, -3.3], true), // narrow: the bar only, not the table
    ];
  }

  buildSeats() {
    this.frames = [];
    this.glasses = [];
    const leather = std({ map: T.leatherTexture('#5a1c26'), roughness: 0.48 });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, transparent: true, opacity: 0.3, side: THREE.DoubleSide, envMapIntensity: 3, depthWrite: false });
    const glassGeo = new THREE.LatheGeometry(
      [[0, 0], [0.019, 0], [0.0235, 0.058], [0.021, 0.058], [0.0175, 0.007], [0, 0.007]].map((p) => new THREE.Vector2(p[0], p[1])), 22);
    const liquidGeo = new THREE.CylinderGeometry(0.0198, 0.0172, 0.034, 20);
    liquidGeo.translate(0, 0.017, 0);
    const hitGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.09, 10);
    hitGeo.translate(0, 0.045, 0);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.liquidMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uA: { value: new THREE.Color(0xff8a1f) }, uB: { value: new THREE.Color(0xffd86b) } },
      vertexShader: /* glsl */`
        varying vec3 vN; varying vec3 vV; varying float vY;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vY = position.y / 0.034;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uA, uB; uniform float uTime; varying vec3 vN; varying vec3 vV; varying float vY;
        void main(){
          float f = pow(1.0 - max(dot(normalize(vN), normalize(vV)), 0.0), 2.0);
          vec3 c = mix(uA * 0.55, uB, smoothstep(0.0, 1.0, vY));
          c += f * uB * 0.9 + 0.08 * sin(uTime * 2.0 + vY * 9.0);
          gl_FragColor = vec4(c * 0.9, 1.0);
        }`,
    });

    for (let v = 0; v < MAX_CHAIRS; v++) {
      const f = new THREE.Group();
      f.rotation.y = -v * Math.PI / 2;
      this.scene.add(f);
      this.frames.push(f);

      const stool = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.18, 0.07, 28), leather);
      seat.position.y = 0.5; seat.castShadow = seat.receiveShadow = true;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.47, 10), this.chrome);
      post.position.y = 0.24; post.castShadow = true;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.025, 28), this.chrome);
      base.position.y = 0.013;
      stool.add(seat, post, base);
      stool.position.z = SEAT_R;
      f.add(stool);
      (this.stools ||= []).push(stool);

      const set = [];
      for (let k = 0; k < 6; k++) {
        const a = (k - 2.5) * 0.135;
        const g = new THREE.Group();
        const home = new V3(Math.sin(a) * 0.56, TABLE_Y + 0.001, Math.cos(a) * 0.56);
        g.position.copy(home);
        const glass = new THREE.Mesh(glassGeo, glassMat);
        glass.castShadow = true; glass.renderOrder = 2;
        const liquid = new THREE.Mesh(liquidGeo, this.liquidMat);
        liquid.position.y = 0.008;
        const hit = new THREE.Mesh(hitGeo, hitMat);
        hit.userData.glass = k;
        g.add(liquid, glass, hit);
        f.add(g);
        set.push({ g, liquid, home, hit });
      }
      this.glasses.push(set);
    }
    // One character per roster entry, created (and downloaded) the first time
    // it is needed. The four menu regulars load straight away.
    this.chars = [];
    for (let i = 0; i < 4; i++) this.getChar(i);
    this.charAt = new Array(MAX_CHAIRS).fill(null);
    this.setLayout(4);
  }

  /** n chairs around the table: 4 (2-4 players) or 5 / 6 (bigger table). */
  setLayout(n) {
    this.N = n;
    const grow = n > 4 ? BIG_TABLE_GROW : 0;
    const k = (0.785 + grow) / 0.785;
    this.tableTop.scale.set(k, 1, k);
    this.frames.forEach((f, c) => {
      f.rotation.y = -c * Math.PI * 2 / n;
      f.position.set(0, 0, grow).applyAxisAngle(UP, f.rotation.y);
      f.visible = c < n;
    });
  }

  /** The character for roster index i, loading it on first use. */
  getChar(i) {
    if (!this.chars[i]) {
      const c = new ModelCharacter(ROSTER[i] || ROSTER[0], this.cardGeo, this.fanMat);
      c.group.position.z = SEAT_R; c.group.rotation.y = Math.PI;
      this.chars[i] = c;
    }
    return this.chars[i];
  }

  /** Download the given characters and compile their shaders (before a game starts). */
  async preload(styles) {
    await Promise.all(styles.map((i) => this.getChar(i).loaded));
    const tmp = [];
    for (const i of styles) {
      const c = this.chars[i];
      if (!c.group.parent) { this.scene.add(c.group); tmp.push(c); }
    }
    this.scene.updateMatrixWorld();
    try {
      if (this.renderer.compileAsync) await this.renderer.compileAsync(this.scene, this.camera);
      const fading = styles.map((i) => this.chars[i]);
      await this.compileFade(fading);
      // and for the other look, so a quality switch mid-game doesn't compile them then
      const q = this.quality || 'high', other = q === 'ultra' ? 'high' : 'ultra';
      this.holdFrame = true; // the screen keeps the last frame instead of flashing the other look
      this.setQuality(other);
      await setUltraSurfaces(this.scene, other === 'ultra', this.renderer);
      await this.renderer.compileAsync(this.scene, this.camera);
      await this.compileFade(fading);
      this.setQuality(q);
      await setUltraSurfaces(this.scene, q === 'ultra', this.renderer);
    } catch { /* compiling early is only an optimisation */ }
    this.holdFrame = false;
    tmp.forEach((c) => c.group.removeFromParent());
  }

  buildFx() {
    // soft light shaft under the lamp
    const shaftMat = new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(1.0, 0.8, 0.55) }, uTime: { value: 0 }, uRays: { value: 0 } },
      vertexShader: /* glsl */`
        varying vec3 vN; varying vec3 vV; varying float vH; varying float vAng;
        void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vH = uv.y; vAng = atan(position.x, position.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; uniform float uTime, uRays; varying vec3 vN; varying vec3 vV; varying float vH; varying float vAng;
        void main(){
          // clamp: with MSAA the edge samples see vH slightly below 0, and pow() of a
          // negative number is NaN, which the post chain turned into a black dotted
          // ring (the beam's bottom rim, around the table at chest height)
          float h = clamp(vH, 0.0, 1.0);
          float facing = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.2);
          float a = facing * smoothstep(0.0, 0.25, h) * pow(h, 1.6) * 0.085;
          gl_FragColor = vec4(uColor * a, 1.0);
        }`,
    });
    this.shaftMat = shaftMat;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 1.25, 1.5, 48, 1, true), shaftMat);
    shaft.position.y = 1.5; shaft.userData.noAO = true;
    this.scene.add(shaft);
    this.shaft = shaft;

    // Ultra: volumetric light. For each pixel of the cone the shader marches
    // along the view ray through the lit, dusty air and adds up the scattered
    // light: brightest under the bulb, falling off with distance, soft-edged,
    // with slowly drifting 3D dust density. (Additive, so it can never darken.)
    this.volumeMat = new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
      uniforms: { uColor: { value: new THREE.Color(1.0, 0.78, 0.5) }, uTime: { value: 0 }, uStrength: { value: 0.3 } },
      vertexShader: 'varying vec3 vW; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
      fragmentShader: /* glsl */`
        uniform vec3 uColor; uniform float uTime, uStrength; varying vec3 vW;
        float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float noise(vec3 x) {
          vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }
        void main() {
          vec3 dir = normalize(vW - cameraPosition);
          const int N = 28;
          float stepL = 2.6 / float(N);
          // jitter the start per pixel: no banding between the steps
          vec3 p = vW + dir * stepL * hash(vec3(gl_FragCoord.xy, 0.0));
          float acc = 0.0;
          for (int i = 0; i < N; i++) {
            float y = p.y;
            if (y > 0.76 && y < 2.25) {
              float rc = 0.12 + (2.25 - y) * 0.7533;          // cone radius at this height
              float inside = smoothstep(0.0, 0.3, (rc - length(p.xz)) / rc);
              if (inside > 0.0) {
                vec3 d = p - vec3(0.0, 2.27, 0.0);
                float fall = 1.0 / (1.0 + dot(d, d) * 1.6);   // weaker away from the bulb
                vec3 q = p * 3.2 + vec3(0.0, -uTime * 0.06, uTime * 0.04);
                float n = noise(q) * 0.65 + noise(q * 2.3 + 7.1) * 0.35;
                // thick up by the lamp, thin at face height: players seen through the
                // lower cone must not get a milky veil
                float hw = mix(0.12, 1.0, smoothstep(1.05, 1.95, y));
                acc += inside * fall * hw * (0.3 + 1.2 * n * n) * smoothstep(0.76, 0.95, y) * stepL;
              }
            }
            p += dir * stepL;
          }
          gl_FragColor = vec4(uColor * acc * uStrength, 1.0);
        }`,
    });
    this.volume = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 1.25, 1.5, 48, 1, true), this.volumeMat);
    this.volume.position.y = 1.5; this.volume.userData.noAO = true; this.volume.visible = false;
    this.scene.add(this.volume);

    // dust drifting through the light
    const N = 150, pos = new Float32Array(N * 3), seedA = new Float32Array(N); // fewer, finer specks
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2, rad = Math.sqrt(Math.random()) * 1.3;
      pos[i * 3] = Math.cos(a) * rad; pos[i * 3 + 1] = 0.85 + Math.random() * 1.4; pos[i * 3 + 2] = Math.sin(a) * rad;
      seedA[i] = Math.random() * 100;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seedA, 1));
    this.dustMat = new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uScale: { value: 1 } },
      vertexShader: /* glsl */`
        attribute float aSeed; uniform float uTime, uScale; varying float vA;
        void main(){
          vec3 p = position;
          p.x += sin(uTime * 0.21 + aSeed) * 0.12; p.z += cos(uTime * 0.17 + aSeed * 1.3) * 0.12;
          p.y += sin(uTime * 0.13 + aSeed * 2.1) * 0.1;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float cone = 1.0 - smoothstep(0.2, 1.25, length(p.xz) / max(2.3 - p.y, 0.2));
          vA = cone * (0.35 + 0.65 * abs(sin(uTime * 0.7 + aSeed)));
          gl_PointSize = uScale * 3.6 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        varying float vA;
        void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(1.0, 0.85, 0.65) * (1.0 - smoothstep(0.0, 0.5, d)) * max(vA, 0.0) * 0.45, 1.0); }`,
    });
    this.scene.add(new THREE.Points(geo, this.dustMat));

    // glow under the glass you are about to pick
    this.pickHalo = new THREE.Mesh(new THREE.CircleGeometry(0.06, 32), new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec2 vUv; void main(){ float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(vec3(1.0, 0.72, 0.25) * pow(1.0 - min(d, 1.0), 1.6) * 2.2, 1.0); }',
    }));
    this.pickHalo.rotation.x = -Math.PI / 2;
    this.pickHalo.visible = false;
    this.pickHalo.userData.noAO = true;
    this.scene.add(this.pickHalo);

    // soft glow shaped like a card: a blurred rounded rectangle that fades to nothing
    // at the plane's edges (a plain colour made a hard-edged square)
    const gc = document.createElement('canvas'); gc.width = 256; gc.height = 256;
    const gx = gc.getContext('2d');
    // (the card covers the middle ~45%: the shape reaches well past its edges)
    gx.filter = 'blur(22px)';
    gx.fillStyle = '#fff';
    gx.beginPath();
    if (gx.roundRect) gx.roundRect(46, 42, 164, 172, 40); else gx.rect(46, 42, 164, 172);
    gx.fill();
    const glowTex = new THREE.CanvasTexture(gc); // linear: keeps the soft falloff bright
    this.haloMat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  }

  /** Your own cards, face up, held in front of you. */
  buildMyFan() {
    this.myFan = new THREE.Group();
    this.myFan.visible = false;
    this.myFanCards = [];
    for (let i = 0; i < 5; i++) {
      const pivot = new THREE.Group();
      const card = new THREE.Mesh(this.cardGeo, this.cardMats('A'));
      // face toward +z (the eye), long side up; the extra half turn in the
      // card's own plane keeps the picture upright (top of the art at the top)
      card.rotation.set(-Math.PI / 2, Math.PI, 0);
      card.scale.setScalar(1.5);
      card.userData.card = i;
      card.castShadow = true;
      pivot.add(card);
      this.myFan.add(pivot);
      this.myFanCards.push({ pivot, card, lift: 0, glow: 0, mats: null });
    }
    this.scene.add(this.myFan);
  }

  /** The table card that hovers over the table at the start of each round. */
  buildTableCard() {
    const g = this.tableCard = new THREE.Group();
    g.position.set(0, 1.12, 0);
    g.visible = false;
    this.tableCardMesh = new THREE.Mesh(this.cardGeo, this.cardMats('A'));
    this.tableCardMesh.rotation.set(-Math.PI / 2, Math.PI, 0); // upright, see buildMyFan
    this.tableCardMesh.scale.setScalar(3.4);
    g.add(this.tableCardMesh);
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.6), new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(1, 0.75, 0.35) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 uColor; varying vec2 vUv; void main(){ vec2 p = (vUv - 0.5) * vec2(2.0, 1.7); float d = length(p); gl_FragColor = vec4(uColor * pow(max(1.0 - d, 0.0), 2.2) * 0.35, 1.0); }',
    }));
    halo.userData.noAO = true;
    // not added: a camera-facing glow plane cut through the spinning card and
    // lit up half of it. The card stays matte, lit only by the room.
    this.tableCardHalo = halo;
    // "KING'S TABLE": printed flat on the felt in front of your own seat, readable
    // from where you sit. Every client places it at its own player's chair, so
    // each player only sees their own copy.
    // white felt print; colour below 1 so the lamp doesn't push it into bloom
    this.tableText = new THREE.Mesh(new THREE.PlaneGeometry(T.TABLE_TEXT.w, T.TABLE_TEXT.h), new THREE.MeshStandardMaterial({
      // printed felt ink: muted warm cream, fully matte, so the lamp can't make it glow
      transparent: true, depthWrite: false, roughness: 1, metalness: 0, envMapIntensity: 0, color: new THREE.Color(0.44, 0.41, 0.35),
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    this.tableText.rotation.x = -Math.PI / 2; // lying flat, top of the text toward the centre
    this.tableText.position.set(0, TABLE_Y + 0.002, T.TABLE_TEXT.r); // centred at its radius, toward your chair
    this.tableText.renderOrder = 1;
    this.tableText.visible = false;
    // Always in the scene (brightness 0 while the card is hidden): inside the
    // hidden card group it didn't count as a light, so the first table card
    // added a light and every material (all characters too) had to recompile:
    // a lag at the start of the first round.
    this.tableCardLight = new THREE.PointLight(0xffd090, 0, 2.2, 1.6);
    this.tableCardLight.position.set(0, 1.12, 0);
    this.scene.add(this.tableCardLight);
    this.scene.add(g);
    this.labelTex = {};
  }

  /**
   * Behind the loading screen: compile every shader and upload every texture
   * now, so nothing stutters the first time a card, label or glass appears.
   */
  async warmUp() {
    const extras = this.showRoundProps();
    this.uploadTextures();
    this.camera.updateMatrixWorld();
    if (this.renderer.compileAsync) await this.renderer.compileAsync(this.scene, this.camera);
    else this.renderer.compile(this.scene, this.camera);
    // run the whole post-processing chain a few times so its passes compile too
    for (let i = 0; i < 3; i++) {
      this.post.render(0.016);
      await new Promise((r) => requestAnimationFrame(r));
    }
    this.hideRoundProps(extras);
  }

  /** Upload every texture in the scene to the GPU (also the ones behind the camera). */
  uploadTextures() {
    const seen = new Set();
    this.scene.traverse((o) => {
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) for (const v of Object.values(m)) if (v && v.isTexture && !seen.has(v)) { seen.add(v); this.renderer.initTexture(v); }
    });
    for (const t of Object.values(this.labelTex)) this.renderer.initTexture(t);
  }

  /** Make the things that only appear during a round visible (for compiling). Returns temp meshes. */
  showRoundProps() {
    const extras = [];
    // things that are normally hidden until a round starts
    this.myFan.visible = true;
    this.myFanCards.forEach((fc) => { fc.pivot.visible = true; fc.card.material = [this.backMat, this.handFaceMats.A, this.edgeMat]; });
    this.tableCard.visible = true;
    this.tableCardMesh.material = [this.handFaceMats.K, this.handFaceMats.K, this.edgeMat];
    for (const r of ['A', 'K', 'Q']) if (!this.labelTex[r]) this.labelTex[r] = T.tableLabel(r);
    this.tableText.material.map = this.labelTex.A;
    this.tableText.material.opacity = 1;
    this.frames[0].add(this.tableText);
    this.tableText.visible = true;
    this.pickHalo.visible = true;
    for (const r of ['A', 'K', 'Q']) {
      for (const mats of [this.cardMats(r), [this.backMat, this.handFaceMats[r], this.edgeMat]]) {
        const m = this.makeCard(null);
        m.material = mats;
        m.position.set(0, 1.1, 0);
        extras.push(m);
      }
    }
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), this.haloMat.clone());
    this.scene.add(halo); extras.push(halo);
    return extras;
  }

  hideRoundProps(extras) {
    extras.forEach((m) => this.scene.remove(m));
    this.myFan.visible = false;
    this.tableCard.visible = false;
    this.tableText.visible = false;
    this.tableText.removeFromParent();
    this.pickHalo.visible = false;
  }

  // ============================================================== utilities
  resize() {
    const w = innerWidth, h = innerHeight;
    const pr = Math.min(devicePixelRatio || 1, this.quality === 'ultra' ? 2 : this.quality === 'high' ? 1.75 : 1);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep a usable horizontal field of view on narrow windows
    const need = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(48)) / this.camera.aspect);
    this.baseFov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(need), 62, this.camera.aspect < 1 ? 115 : 95); // upright phone: wider, so the table still fits
    this.camera.fov = this.baseFov * (1 - 0.4 * (this.zoomT || 0));
    this.camera.updateProjectionMatrix();
    this.post.setSize(w, h, pr);
    this.dustMat.uniforms.uScale.value = h * pr / 900 * 1.7;
  }

  /**
   * Loading screen: build the Ultra maps and compile Ultra's shader variants
   * (area lights, normal/roughness maps), so switching to Ultra later is
   * instant, even if it is never used. onProgress(0..1).
   */
  async prepareUltra(onProgress = () => {}) {
    await prepareUltraSurfaces(this.scene, this.renderer, (d, n) => onProgress(0.7 * d / n));
    await this.compileLooks((f) => onProgress(0.7 + 0.3 * f));
    onProgress(1);
  }

  /**
   * Compile every shader both looks need (Ultra lights change the shaders of
   * every lit material): the bar, all loaded characters, the round-only props,
   * the post passes (AO sample counts) and the shadow maps. Ends in the current
   * quality, so later switches only swap what is already on the GPU.
   */
  async compileLooks(onProgress = () => {}) {
    const q = this.quality || 'high';
    const tmp = this.chars.filter((c) => c && c.ready && !c.group.parent);
    tmp.forEach((c) => this.scene.add(c.group));
    const extras = this.showRoundProps();
    this.uploadTextures();
    const looks = q === 'ultra' ? ['high', 'ultra'] : ['ultra', q];
    for (let i = 0; i < looks.length; i++) {
      this.setQuality(looks[i]);
      await setUltraSurfaces(this.scene, looks[i] === 'ultra', this.renderer);
      this.scene.updateMatrixWorld();
      this.camera.updateMatrixWorld();
      try { if (this.renderer.compileAsync) await this.renderer.compileAsync(this.scene, this.camera); } catch { /* compiled on first use */ }
      await this.compileFade(this.chars.filter((c) => c && c.group.parent));
      // render the whole chain so the post passes and shadow maps are built too
      for (let k = 0; k < 2; k++) { this.post.render(0.016); await new Promise((r) => requestAnimationFrame(r)); }
      onProgress((i + 1) / looks.length);
    }
    this.hideRoundProps(extras);
    tmp.forEach((c) => c.group.removeFromParent());
  }

  /** Options menu: FXAA on the final image. */
  setAntialias(on) { this.post.setAntialias(on); }

  /** 'low' | 'high' | 'ultra' (ultra: PBR surfaces, area lights, sharper shadows, finer AO) */
  setQuality(q) {
    this.quality = q;
    const ultra = q === 'ultra';
    this.post.setQuality(q);
    const sh = ultra ? 4096 : 2048;
    if (this.spot.shadow.mapSize.x !== sh) {
      // both sizes stay on the GPU (built while loading), so a switch never reallocates
      this.shadowMaps = this.shadowMaps || {};
      if (this.spot.shadow.map) this.shadowMaps[this.spot.shadow.mapSize.x] = this.spot.shadow.map;
      this.spot.shadow.mapSize.set(sh, sh);
      this.spot.shadow.map = this.shadowMaps[sh] || null;
    }
    for (const l of this.ultraLights) l.visible = ultra;
    this.scene.environmentIntensity = 0.2; // (stronger in Ultra made the table rim glare)
    this.shaft.visible = !ultra;
    this.volume.visible = ultra;
    if (!this.lampInnerBase) this.lampInnerBase = this.lampInner.material;
    this.lampInner.material = ultra ? this.lampInnerUltra : this.lampInnerBase;
    // generated on first use (a second or two), then cached
    setUltraSurfaces(this.scene, ultra, this.renderer).catch((e) => console.warn('ultra surfaces:', e));
    this.resize();
  }

  chairForward(c) { return new V3(0, 0, -1).applyAxisAngle(UP, -c * Math.PI * 2 / this.N); }
  chairPos(c) { return this.frames[c].localToWorld(new V3(0, 0, SEAT_R)); }

  handOrigin(c) {
    if (c === this.me && this.myFan.visible) return this.myFan.getWorldPosition(new V3());
    if (this.charAt[c]) return this.charAt[c].fan.getWorldPosition(new V3());
    return this.frames[c].localToWorld(new V3(0, 1.0, SEAT_R - 0.4));
  }

  headPos(c) {
    if (this.charAt[c]) return this.charAt[c].getHead(new V3());
    return this.frames[c].localToWorld(new V3(0, 1.4, SEAT_R));
  }

  /** Screen position (px) just above your floating cards, or null when they are hidden. */
  fanScreen() {
    if (!this.myFan.visible) return null;
    // the cards' outline on screen: the buttons go just above its top edge
    const box = new THREE.Box3().setFromObject(this.myFan);
    if (box.isEmpty()) return null;
    let top = Infinity, minX = Infinity, maxX = -Infinity;
    const p = new V3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(this.camera);
      if (p.z > 1) return null;
      const x = (p.x * 0.5 + 0.5) * innerWidth, y = (-p.y * 0.5 + 0.5) * innerHeight;
      top = Math.min(top, y); minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    }
    return { x: (minX + maxX) / 2, y: Math.max(top - 12, 60) };
  }

  /** Picks whatever is under a screen point (NDC -1..1), e.g. a tap on a phone. */
  pickAtPoint(x, y) { return this.pickAt(new THREE.Vector2(x, y)); }

  /** screen position (px) for the name tag of a chair, or null when not visible */
  tagPos(c) {
    const p = this.headPos(c);
    p.y += 0.28;
    p.project(this.camera);
    if (p.z > 1 || Math.abs(p.x) > 1.12 || p.y < -1.1) return null; // above the top edge: clamped by the HUD
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight };
  }

  /** Direction the local player is looking (world space). */
  viewDir(out = new V3()) {
    const f = new V3(0, 0, -1).applyAxisAngle(UP, this.viewBase || 0); // the seat you look from (turns smoothly when spectating)
    out.copy(f).applyAxisAngle(UP, this.view.yaw);
    const side = new V3().crossVectors(out, UP).normalize();
    return out.applyAxisAngle(side, this.view.pitch);
  }

  addLook(dYaw, dPitch) {
    this.view.yaw = THREE.MathUtils.clamp(this.view.yaw + dYaw, -1.75, 1.75);
    this.view.pitch = THREE.MathUtils.clamp(this.view.pitch + dPitch, -1.05, 0.85);
  }

  // ============================================================= game hooks
  /**
   * players: [{ chair, style }] or null for the menu backdrop.
   * me: the local player's chair (first person), or -1.
   */
  setupPlayers(players, me = -1, bartender = -1) {
    this.me = me;
    this.setLayout(players && players.length > 4 ? players.length : 4);
    this.occupied = new Array(MAX_CHAIRS).fill(false);
    this.charAt = new Array(MAX_CHAIRS).fill(null);
    this.chars.forEach((c) => { if (!c) return; c.group.removeFromParent(); c.group.visible = true; c.standing = false; c.reset(); c.setFirstPerson(false); c.setCount(players ? 0 : 5); });
    // a character nobody plays works the bar: standing behind the counter, hands on it
    if (bartender >= 0 && players) {
      const c = this.getChar(bartender);
      c.reset(); c.setFirstPerson(false); c.setCount(0);
      c.standing = true;
      c.group.position.set(-0.55, 0, -3.08); // behind the counter (front edge at z -2.28), facing the room
      c.group.rotation.set(0, 0, 0);
      this.scene.add(c.group);
    }
    const list = players || [0, 1, 2, 3].map((i) => ({ chair: i, style: i }));
    for (const p of list) {
      this.occupied[p.chair] = true;
      const c = this.getChar(p.style);
      c.reset(); c.setFirstPerson(false); c.setCount(players ? 0 : 5);
      this.frames[p.chair].add(c.group);
      this.charAt[p.chair] = c;
      // Your own body is not drawn for you (it still animates invisibly, so the
      // camera, hands and glasses follow it); everyone else sees it normally.
      c.group.visible = p.chair !== me;
      if (p.chair === me) { c.setFirstPerson(true); c.setAngles(this.view.yaw, this.view.pitch); }
    }
    this.glasses.forEach((set, v) => set.forEach((gl) => {
      gl.g.visible = this.occupied[v];
      gl.g.position.copy(gl.home); gl.g.rotation.set(0, 0, 0); gl.g.scale.setScalar(1);
      gl.liquid.visible = true; gl.liquid.scale.y = 1;
    }));
    this.view.yaw = 0; this.view.pitch = DEFAULT_PITCH;
    this.dead = false; this.followHeadUntil = 0; this.watch = -1;
    this.viewBase = -Math.max(me, 0) * Math.PI * 2 / this.N;
    this.carry = null;
    this.setMyHand([]);
    this.stopPick();
    this.clearTable(true);
    this.setTurn(-1);
    this.tableCard.visible = false;
    this.tableText.visible = false;
    this.tableText.removeFromParent();
    const u = this.post ? this.post.uniforms : null;
    if (u) { u.uDanger.value = 0; u.uFade.value = 0; u.uWoozy.value = 0; }
  }

  setMode(mode) { this.mode = mode; }

  setRemoteLook(c, yaw, pitch) { if (this.charAt[c] && c !== this.me) this.charAt[c].setAngles(yaw, pitch); }
  clearLook(c) { if (this.charAt[c] && c !== this.me) this.charAt[c].angles = null; }

  /** cardTurn: false while c is picking a shot (your cards then stay low, out of the way). */
  setTurn(c, cardTurn = true) {
    this.turnChair = c;
    this.cardTurn = cardTurn;
    for (const ch of this.chars) if (ch) ch.look.copy(c >= 0 ? this.headPos(c) : CENTER);
    // whoever is thinking studies their own cards
    if (c >= 0 && this.charAt[c]) this.charAt[c].fan.getWorldPosition(this.charAt[c].look);
  }

  setHandCount(c, n) { if (this.charAt[c]) this.charAt[c].setCount(c === this.me ? 0 : n); }
  setExpr(c, name, seconds) { if (this.charAt[c]) this.charAt[c].setExpr(name, seconds); }

  /** Your own cards (ranks), shown face up in your fan. */
  /** pop: the little grow-in animation (for a new deal, not when cards leave the hand). */
  /**
   * Out of the game: look through chair c's eyes, their hand face up in front
   * of you like your own (c = -1: back to watching from your seat).
   */
  spectate(c, hand = []) {
    const prev = this.charAt[this.watch];
    if (prev && this.watch !== c) { prev.setFirstPerson(false); prev.holdOverride = null; // shown again once the camera has flown clear of their head
      const back = prev;
      clearTimeout(back.showTimer);
      back.showTimer = setTimeout(() => { if (this.charAt[this.watch] !== back && this.charAt[this.me] !== back) this.fadeIn(back, 0.35); }, 250);
    }
    this.watch = this.charAt[c] ? c : -1;
    if (this.watch >= 0) { this.charAt[c].setFirstPerson(true); this.charAt[c].group.visible = false; } // their body would hide the cards
    this.setMyHand(this.watch >= 0 ? hand : [], false);
  }

  /**
   * Compile the transparent variant of these characters' materials (a material
   * turning transparent gets a new shader), so fadeIn() never stalls a frame.
   */
  async compileFade(chars) {
    // draw them once, see-through at opacity 0 and never culled: the real draw
    // builds exactly the shaders the fade will use (compile() missed some)
    const meshes = [], mats = new Map();
    chars.forEach((c) => c && c.group.traverse((o) => {
      if (!o.isMesh) return;
      meshes.push([o, o.frustumCulled]); o.frustumCulled = false;
      for (const m of [].concat(o.material)) if (!mats.has(m)) mats.set(m, [m.transparent, m.opacity]);
    }));
    const vis = chars.map((c) => c && c.group.visible);
    chars.forEach((c) => c && (c.group.visible = true));
    for (const m of mats.keys()) { m.transparent = true; m.opacity = 0; }
    try { this.post.render(0.016); } catch { /* compiled on first use */ } // through the post chain: same buffers as a real frame
    for (const [m, [tr, op]] of mats) { m.transparent = tr; m.opacity = op; }
    meshes.forEach(([o, fc]) => { o.frustumCulled = fc; });
    chars.forEach((c, i) => c && (c.group.visible = vis[i]));
  }

  /** Show a character again, fading it in from transparent. */
  fadeIn(ch, secs) {
    const mats = [];
    ch.group.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (!mats.some((x) => x.m === m)) mats.push({ m, op: m.opacity, tr: m.transparent }); });
    for (const x of mats) { x.m.transparent = true; x.m.opacity = 0; }
    ch.group.visible = true;
    const id = ch.fadeId = (ch.fadeId || 0) + 1;
    tween(secs, (t) => { if (ch.fadeId === id) for (const x of mats) x.m.opacity = x.op * t; })
      .then(() => { for (const x of mats) { x.m.opacity = x.op; x.m.transparent = x.tr; } });
  }

  setMyHand(ranks, pop = true) {
    this.myHand = ranks.slice();
    this.selected = new Set();
    const n = ranks.length;
    this.myFan.visible = n > 0 && this.me >= 0 && (!this.dead || this.watch >= 0);
    this.myFanCards.forEach((fc, i) => {
      fc.pivot.visible = i < n;
      if (i >= n) return;
      // per-card materials so one card can glow when hovered or selected
      const face = this.handFaceMats[ranks[i]].clone();
      fc.card.material = [this.backMat, face, this.edgeMat];
      fc.face = face;
      fc.pivot.rotation.z = -(i - (n - 1) / 2) * 0.16;
      fc.pivot.position.set((i - (n - 1) / 2) * 0.02, 0, i * 0.0035);
      fc.lift = 0; fc.glow = 0;
    });
    if (n && pop) {
      const s0 = this.myFan.scale.x;
      tween(0.35, (t) => this.myFan.scale.setScalar(lerp(0.6, 1, t)), ease.back).then(() => this.myFan.scale.setScalar(s0 > 0 ? 1 : 1));
    }
  }

  setSelected(set) { this.selected = new Set(set); }

  flash(hex, seconds = 1.2) {
    const from = new THREE.Color(hex);
    tween(seconds, (t) => this.lampTint.copy(from).lerp(this.lampBase, t), ease.in);
  }

  /** Raycast from the aim point; returns { type: 'card'|'glass', index } or null. */
  pickAt(ndc) {
    if (this.mode !== 'seat' || this.me < 0) return null;
    this.raycaster.setFromCamera(ndc, this.camera);
    const targets = [];
    if (this.myFan.visible) for (const fc of this.myFanCards) if (fc.pivot.visible) targets.push(fc.card);
    if (this.pick) for (const k of this.pick.remaining) targets.push(this.glasses[this.me][k].hit);
    if (!targets.length) return null;
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return null;
    if (hit.object.userData.card != null) return { type: 'card', index: hit.object.userData.card };
    return { type: 'glass', index: hit.object.userData.glass };
  }

  // ----------------------------------------------- choosing a glass to drink
  startPick(remaining) {
    this.pick = { remaining: new Set(remaining) };
  }

  stopPick() {
    this.pick = null;
    this.pickHalo.visible = false;
    if (this.glasses && this.me >= 0) for (const gl of this.glasses[this.me]) if (!this.carry || this.carry.gl !== gl) { gl.g.position.y = gl.home.y; gl.g.scale.setScalar(1); }
  }

  // ------------------------------------------------------------ animations
  async clearTable(instant) {
    const cards = this.pile.splice(0);
    this.lastPlayed = [];
    this.halos.splice(0).forEach((h) => this.scene.remove(h));
    if (!cards.length) return;
    if (!instant) {
      await tween(0.4, (t) => cards.forEach((c) => { c.scale.setScalar(1 - t); c.position.y += 0.002; }), ease.in);
    }
    cards.forEach((c) => this.scene.remove(c));
  }

  /** The round's table card rises over the table, hovers for ~5 s, then sinks away. */
  async showTableCard(rank) {
    const g = this.tableCard;
    // both sides show the face; each side's UVs already read correctly
    this.tableCardMesh.material = [this.handFaceMats[rank], this.handFaceMats[rank], this.edgeMat];
    // the round's name on the felt in front of you (stays for the whole round)
    if (!this.labelTex[rank]) this.labelTex[rank] = T.tableLabel(rank);
    const text = this.tableText;
    if (this.me >= 0) {
      text.material.map = this.labelTex[rank];
      text.material.needsUpdate = true;
      text.material.opacity = 0;
      this.frames[this.me].add(text);
      text.visible = true;
      tween(0.8, (t) => { text.material.opacity = t; });
    }
    this.tableCardHalo.material.uniforms.uColor.value.set(T.RANK_INFO[rank].css).lerp(new THREE.Color(1, 0.8, 0.4), 0.5);
    g.visible = true;
    g.userData.t0 = this.time;
    this.sfx('reveal');
    await tween(0.7, (t) => {
      g.scale.setScalar(t); g.position.y = lerp(0.85, 1.12, t);
      this.tableCardLight.intensity = t * 0.8;
    }, ease.back);
    await wait(4.6);
    await tween(0.6, (t) => {
      g.scale.setScalar(1 - t); g.position.y = lerp(1.12, 0.85, t);
      this.tableCardLight.intensity = (1 - t) * 0.8;
    }, ease.in);
    g.visible = false;
  }

  /** Deal animation: counts[chair] cards fly from the centre to each chair. */
  async deal(counts) {
    const jobs = [];
    let i = 0;
    const got = new Array(MAX_CHAIRS).fill(0);
    for (let round = 0; round < 5; round++) {
      for (let c = 0; c < this.N; c++) {
        if (round >= (counts[c] || 0)) continue;
        const delay = i++ * 0.075;
        jobs.push((async () => {
          await wait(delay);
          const card = this.makeCard(null);
          const from = new V3(0, TABLE_Y + 0.03, 0);
          const to = c === this.me ? this.frames[c].localToWorld(new V3(0, FAN_SPOT.y, SEAT_R - FAN_SPOT.z)) : this.handOrigin(c);
          const spin = Math.random() * 6;
          this.sfx('card');
          await tween(0.34, (t) => {
            card.position.lerpVectors(from, to, t);
            card.position.y += Math.sin(t * Math.PI) * 0.12;
            card.rotation.y = spin + t * 5;
          }, ease.out);
          this.scene.remove(card);
          this.setHandCount(c, ++got[c]);
        })());
      }
    }
    await Promise.all(jobs);
  }

  /** A chair slides `count` face-down cards onto the pile. */
  /** remaining: your hand after this play (your own cards only), shown right away. */
  /**
   * remaining: your hand after this play; picked: the indices you laid (your own
   * cards only). Those cards then fly from their spot in your hand to the pile.
   */
  async playCards(c, count, remaining = null, picked = null) {
    const actor = this.charAt[c];
    const fromMyFan = c === this.me && this.myFan.visible;
    const fanPos = fromMyFan ? this.myFan.getWorldPosition(new V3()) : null;
    // where each laid card sits in your hand right now (before the hand closes up)
    let picks = null;
    if (fromMyFan && picked && picked.length === count) {
      this.myFan.updateMatrixWorld(true);
      picks = picked.map((i) => {
        const fc = this.myFanCards[i];
        if (!fc || !fc.pivot.visible) return null;
        return { pos: fc.card.getWorldPosition(new V3()), quat: fc.card.getWorldQuaternion(new THREE.Quaternion()), rank: this.myHand[i] };
      });
      if (picks.some((p) => !p)) picks = null;
    }
    if (remaining) this.setMyHand(remaining, false); // the rest of your hand stays up (hidden only when empty)
    if (actor && picks) {
      // your own cards already fly from your hand: the (invisible) arm just follows along
      actor.setRight('reach');
      wait(0.5 + count * 0.14).then(() => { actor.setRight('rest'); actor.leanWant = 0; });
    } else if (actor) {
      // right hand picks from the fan, then stretches out over the table
      if (c !== this.me) actor.look.copy(CENTER);
      actor.setRight('fan');
      await wait(0.3);
      actor.setRight('reach');
      actor.leanWant = 1;
      await wait(0.3);
      wait(0.2 + count * 0.14).then(() => { actor.setRight('rest'); actor.leanWant = 0; });
    }
    // your own cards leave from the floating fan; others' from their hand
    const from = fanPos || (actor ? actor.getGrip(new V3()) : this.handOrigin(c));
    this.lastPlayed = [];
    const jobs = [];
    for (let i = 0; i < count; i++) {
      const pk = picks && picks[i];
      const card = this.makeCard(pk ? pk.rank : null);
      card.visible = false;
      if (pk) {
        // it starts as the very card in your hand: same spot, angle, size and face
        card.position.copy(pk.pos); card.quaternion.copy(pk.quat); card.scale.setScalar(1.5);
        card.visible = true;
      }
      const a = Math.random() * Math.PI * 2, rad = 0.03 + Math.random() * 0.1;
      const to = new V3(Math.cos(a) * rad, TABLE_Y + 0.002 + this.pile.length * (CARD_T + 0.0003), Math.sin(a) * rad);
      to.addScaledVector(new V3(from.x, 0, from.z).normalize(), 0.07);
      const yawTo = Math.random() * Math.PI * 2, yawFrom = yawTo + 2.5;
      this.pile.push(card);
      this.lastPlayed.push(card);
      card.userData.rest = { pos: to.clone(), yaw: yawTo };
      jobs.push((async () => {
        await wait(i * 0.14);
        card.visible = true;
        this.sfx('card');
        if (pk) {
          // from the hand: shrink to table size and turn face down while it flies
          const qTo = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yawTo, 0));
          await tween(0.5, (t) => {
            card.position.lerpVectors(pk.pos, to, t);
            card.position.y += Math.sin(t * Math.PI) * 0.08;
            card.quaternion.slerpQuaternions(pk.quat, qTo, t);
            card.scale.setScalar(lerp(1.5, 1, t));
          }, ease.out);
          return;
        }
        await tween(0.46, (t) => {
          card.position.lerpVectors(from, to, t);
          card.position.y += Math.sin(t * Math.PI) * 0.1;
          card.rotation.set(0, lerp(yawFrom, yawTo, t), 0);
        }, ease.out);
      })());
    }
    await Promise.all(jobs);
    if (fromMyFan && this.myHand.length) this.myFan.visible = !this.dead;
  }

  /** Orientation that shows a card's face to the camera, upright. */
  faceCameraQuat(pos) {
    const toCam = this.camera.position.clone().sub(pos).normalize();
    const camUp = new V3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const y = toCam.clone().negate();                 // face (-y) toward the camera
    const z = camUp.clone().addScaledVector(y, -camUp.dot(y)).normalize().negate(); // card top
    const x = new V3().crossVectors(y, z);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  }

  /** Flip the last played cards up toward the local camera. */
  async reveal(ranks, truth) {
    const cards = this.lastPlayed;
    const n = cards.length;
    const color = new THREE.Color(truth ? 0x2bff9a : 0xff3355);
    const camFlat = this.camera.position.clone().setY(0);
    const toCam = camFlat.lengthSq() > 0.01 ? camFlat.normalize() : new V3(0, 0, 1);
    const right = new V3().crossVectors(UP, toCam).normalize();
    await Promise.all(cards.map(async (card, i) => {
      card.material = this.cardMats(ranks[i]);
      const p0 = card.position.clone(), q0 = card.quaternion.clone();
      const p1 = new V3(0, 1.12, 0).addScaledVector(toCam, 0.32).addScaledVector(right, (i - (n - 1) / 2) * 0.13);
      const q1 = this.faceCameraQuat(p1);
      await wait(i * 0.16);
      this.sfx('flip');
      await tween(0.6, (t) => {
        card.position.lerpVectors(p0, p1, t);
        card.quaternion.slerpQuaternions(q0, q1, t);
        card.scale.setScalar(lerp(1, 1.55, t));
      }, ease.back);
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W * 2.6, CARD_H * 2.3), this.haloMat.clone());
      halo.material.color.copy(color).multiplyScalar(0.9);
      halo.material.opacity = 0;
      halo.position.copy(p1).addScaledVector(toCam, -0.012);
      halo.lookAt(this.camera.position);
      halo.userData.noAO = true;
      this.scene.add(halo);
      this.halos.push(halo);
      tween(0.3, (t) => { halo.material.opacity = t * 0.9; });
    }));
    this.flash(truth ? 0x7dffb0 : 0xff4a4a, 1.6);
  }

  async unreveal() {
    const cards = this.lastPlayed;
    this.halos.splice(0).forEach((h) => this.scene.remove(h));
    await Promise.all(cards.map((card) => {
      const p0 = card.position.clone(), q0 = card.quaternion.clone(), rest = card.userData.rest;
      const q1 = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, rest.yaw, 0));
      return tween(0.5, (t) => {
        card.position.lerpVectors(p0, rest.pos, t);
        card.quaternion.slerpQuaternions(q0, q1, t);
        card.scale.setScalar(lerp(1.55, 1, t));
      });
    }));
  }

  /** Caller jabs a finger at the accused. */
  pointAt(cFrom, cTo) {
    const c = this.charAt[cFrom];
    if (!c) return;
    c.setRight('point', this.headPos(cTo));
    c.leanWant = 0.6;
    wait(1.7).then(() => { c.setRight('rest'); c.leanWant = 0; });
  }

  /** The loser of a call downs glass `k`. Resolves once the outcome has played. */
  async drink(cIdx, k, out) {
    const gl = this.glasses[cIdx][k];
    const frame = this.frames[cIdx];
    const u = this.post.uniforms;
    const c = this.charAt[cIdx];
    const me = cIdx === this.me;
    const home = gl.home;
    this.stopPick();
    this.setExpr(cIdx, 'nervous', 3);
    if (c) {
      // the hand goes to the glass, carries it to the mouth, tips it, puts it back
      const homeWorld = frame.localToWorld(home.clone());
      if (!me) c.look.copy(homeWorld);
      c.leanWant = 0.9;
      c.setRight('grip', homeWorld.clone().add(new V3(0, 0.03, 0)));
      await wait(0.6);
      this.sfx('lift');
      this.carry = { gl, c, frame, tilt: 0 };
      c.leanWant = 0;
      if (!me) c.look.copy(CENTER);
      const mouth = me
        ? this.camera.position.clone().addScaledVector(this.viewDir(), 0.16).add(new V3(0, -0.09, 0))
        : c.getMouth(new V3()).add(new V3(0, -0.07, 0));
      c.setRight('grip', mouth);
      await wait(0.75);
      this.sfx('gulp');
      await tween(0.7, (t) => { this.carry.tilt = t; gl.liquid.scale.y = Math.max(1 - t, 0.02); if (me) u.uWoozy.value = t * 0.7; }, ease.linear);
      gl.liquid.visible = false;
      await wait(0.2);
      tween(0.35, (t) => { this.carry.tilt = 1 - t; });
      c.leanWant = 0.9;
      c.setRight('grip', homeWorld.clone().add(new V3(0, 0.03, 0)));
      await wait(0.65);
      this.carry = null;
      const p0 = gl.g.position.clone();
      tween(0.15, (t) => { gl.g.position.lerpVectors(p0, home, t); gl.g.rotation.set(0, 0, 0); });
      c.leanWant = 0;
      c.setRight('rest');
    }
    // suspense
    this.sfx('heart');
    await tween(1.1, (t) => { if (me) u.uWoozy.value = 0.7 + Math.sin(t * Math.PI) * 0.5; });
    if (out) {
      this.sfx('out');
      this.flash(0xff2a2a, 2.2);
      tween(0.4, (t) => { u.uDanger.value = Math.sin(t * Math.PI) * 0.9 + (me ? t * 0.35 : 0); });
      if (me) {
        // you go limp too: the camera rides your head down, then you watch as a ghost
        this.dead = true;
        this.myFan.visible = false;
        this.ghostEye = this.frames[cIdx].localToWorld(new V3(0, 1.55, SEAT_R + 0.1));
        this.followHeadUntil = this.time + 3.2;
        if (c) c.startRagdoll();
        tween(1.2, (t) => { u.uFade.value = t * 0.45; u.uWoozy.value = 1.2 + t; }, ease.in);
        await wait(0.75);
        this.sfx('thud');
        await wait(1.4);
        await tween(1.2, (t) => { u.uFade.value = 0.45 * (1 - t); u.uWoozy.value = 2.2 * (1 - t); u.uDanger.value = 0.35 * (1 - t); });
      } else {
        c.startRagdoll();
        await wait(0.75);
        this.sfx('thud');
        await wait(1.3);
      }
    } else {
      this.sfx('safe');
      this.flash(0x9dffc4, 1.2);
      this.setExpr(cIdx, 'happy', 2.5);
      await tween(0.8, (t) => { if (me) u.uWoozy.value = 1.2 * (1 - t); });
    }
  }

  /** Radio level 0..1 from the music analyser: the dial breathes with the beat. */
  setRadioLevel(level) {
    this.dialMat.emissiveIntensity = 0.75 + level * 0.9;
    this.radioLed.material.color.setRGB(1, 0.54, 0.16).multiplyScalar(1.5 + level * 4);
  }

  // ================================================================== frame
  update(dt) {
    const t = this.time += dt;

    // Ultra: the dust in the volumetric light cone drifts
    this.shaftMat.uniforms.uTime.value = t;
    if (this.volumeMat) this.volumeMat.uniforms.uTime.value = t;

    // hold right mouse button: zoom in a little (this.zooming is set by main.js)
    const zt = this.zoomT || 0, zGoal = this.zooming ? 1 : 0;
    if (zt !== zGoal && this.baseFov) {
      this.zoomT = Math.abs(zGoal - zt) < 0.002 ? zGoal : zt + (zGoal - zt) * Math.min(1, dt * 10);
      this.camera.fov = this.baseFov * (1 - 0.4 * this.zoomT);
      this.camera.updateProjectionMatrix();
    }

    // local player's head follows the view
    if (this.me >= 0 && this.charAt[this.me] && !this.dead) this.charAt[this.me].setAngles(this.view.yaw, this.view.pitch);
    for (const c of this.chars) if (c && c.group.parent) c.update(t, dt);
    // standing characters (no skeleton to sit with) push their stool away
    this.stools.forEach((s, i) => { s.visible = i < this.N && !(this.charAt[i] && this.charAt[i].hidesStool); });
    if (this.carry) {
      const { gl, c, frame, tilt } = this.carry;
      gl.g.position.copy(frame.worldToLocal(c.getGrip(new V3()))).y -= 0.03;
      gl.g.rotation.x = tilt * 1.3;
    }
    if (this.mode === 'menu') {
      const who = Math.floor(Math.abs(t) / 4) % 4;
      const at = this.headPos(who);
      this.chars.forEach((c) => c.look.copy(c === this.charAt[who] ? CENTER : at));
    }

    this.neonMat.uniforms.uTime.value = t;
    this.liquidMat.uniforms.uTime.value = t;
    this.dustMat.uniforms.uTime.value = t;
    this.ringMat.uniforms.uTime.value = t;
    this.post.uniforms.uTime.value = t;
    this.spot.color.copy(this.lampTint);
    this.spot.intensity = (this.quality === 'ultra' ? 11.5 : 15) * (1 + Math.sin(t * 13) * 0.006); // Ultra adds light from elsewhere: a dimmer table lamp keeps the table from blowing out
    // candle flicker
    const fl = 0.85 + Math.sin(t * 17) * 0.06 + Math.sin(t * 5.3) * 0.08;
    this.flame.scale.set(0.8, 1.6 * fl, 0.8);
    this.boothLight.intensity = 2.2 * fl;
    // clock shows the real local time
    const now = new Date();
    const sec = now.getSeconds() + now.getMilliseconds() / 1000, min = now.getMinutes() + sec / 60, hr = (now.getHours() % 12) + min / 60;
    this.clockHands[0].rotation.z = -hr / 12 * Math.PI * 2;
    this.clockHands[1].rotation.z = -min / 60 * Math.PI * 2;
    this.clockHands[2].rotation.z = -sec / 60 * Math.PI * 2;

    // hovering table card
    if (this.tableCard.visible) {
      const k = t - this.tableCard.userData.t0;
      this.tableCardMesh.rotation.z = 0;
      this.tableCard.rotation.y = k * 1.1;
      this.tableCardMesh.position.y = Math.sin(k * 2.2) * 0.02;
    }

    // turn ring
    const ring = this.ringMat.uniforms;
    ring.uOn.value = lerp(ring.uOn.value, this.turnChair >= 0 ? 1 : 0, damp(6, dt));
    if (this.turnChair >= 0) {
      const want = this.turnChair * Math.PI * 2 / this.N;
      let d = want - this.ringAngle;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.ringAngle += d * damp(7, dt);
      ring.uDir.value.set(-Math.sin(this.ringAngle), -Math.cos(this.ringAngle));
      // red while someone picks and drinks a shot; otherwise teal (you) or gold
      const ringWant = !this.cardTurn ? 0xff2a3c : this.turnChair === this.me ? 0x4dffd2 : 0xffc45e;
      ring.uColor.value.lerp(this._ringColor.set(ringWant), damp(7, dt));
    }

    // ---------------------------------------------------------- camera
    if (this.mode === 'menu' || this.me < 0) {
      const k = damp(2.6, dt);
      const a = t * 0.06 + 0.6;
      const want = new V3(Math.sin(a) * 2.9, 1.72 + Math.sin(t * 0.2) * 0.08, Math.cos(a) * 2.75 - 0.05);
      this.camera.position.lerp(want, k);
      this.camLook.lerp(new V3(0, 1.0, 0), k);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.camLook);
    } else {
      const c = this.charAt[this.me];
      // spectating: the view turns with the camera as it flies to the next seat
      const baseWant = -(this.dead && this.watch >= 0 ? this.watch : Math.max(this.me, 0)) * Math.PI * 2 / this.N;
      if (this.dead) this.viewBase += Math.atan2(Math.sin(baseWant - this.viewBase), Math.cos(baseWant - this.viewBase)) * damp(4, dt);
      else this.viewBase = baseWant;
      const dir = this.viewDir();
      let eye;
      if (this.dead && t < this.followHeadUntil && c) {
        eye = c.getHead(new V3()).add(new V3(0, 0.12, 0)); // ride the fall
      } else if (this.dead && this.watch >= 0) {
        eye = this.frames[this.watch].localToWorld(new V3(0, EYE_HEIGHT, SEAT_R - 0.04)); // someone else's eyes
      } else if (this.dead) {
        eye = this.ghostEye;                        // watch from where you sat
      } else {
        // the same standard eye height for every character (your own body is
        // invisible anyway); leaning in to lay cards moves you a little forward
        const lean = c ? c.lean : 0;
        eye = this.frames[this.me].localToWorld(new V3(0, EYE_HEIGHT - lean * 0.03, SEAT_R - 0.04 - lean * 0.1));
        eye.addScaledVector(dir, 0.05);
      }
      const falling = this.dead && t < this.followHeadUntil;
      if (this.dead && !falling) {
        // spectating: glide around the table (not through it) to the next view
        const p = this.camera.position, k = damp(4, dt);
        const a0 = Math.atan2(p.x, p.z), a1 = Math.atan2(eye.x, eye.z);
        const r = lerp(Math.hypot(p.x, p.z), Math.hypot(eye.x, eye.z), k);
        const a = a0 + Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)) * k;
        const travel = Math.abs(Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)));
        // lift a little while travelling, so the flight clears heads
        p.set(Math.sin(a) * r, lerp(p.y, eye.y + Math.min(travel, 1) * 0.35, k), Math.cos(a) * r);
      } else this.camera.position.lerp(eye, this.dead ? damp(20, dt) : 1);
      // while you fall, you stare at the table you are falling from
      this.camera.lookAt(falling ? CENTER : this.camera.position.clone().add(dir));
    }
    if (this.debugCam) { this.camera.position.fromArray(this.debugCam.pos); this.camera.lookAt(...this.debugCam.look); }
    this.camera.updateMatrixWorld();

    // ------------------------------------------- your cards and glasses
    const meChar = this.dead && this.watch >= 0 ? this.charAt[this.watch] : this.me >= 0 ? this.charAt[this.me] : null;
    if (this.myFan.visible) {
      // on your turn the fan eases up and towards you
      this.fanTurnT = lerp(this.fanTurnT || 0, this.turnChair === this.me && this.cardTurn ? 1 : 0, damp(6, dt));
      const spot = FAN_SPOT.clone().lerp(FAN_SPOT_TURN, this.fanTurnT);
      const anchor = meChar ? meChar.group.localToWorld(spot) : this.frames[this.me].localToWorld(new V3(0, spot.y, SEAT_R - spot.z));
      this.myFan.position.lerp(anchor, damp(14, dt));
      this.myFan.lookAt(this.camera.position);
    }
    if (meChar) meChar.holdOverride = this.myFan.visible ? HOLD_SPOT : null;
    this.hover = this.pickAt(this.aim);
    if (this.myFan.visible) {
      this.myFanCards.forEach((fc, i) => {
        if (!fc.pivot.visible) return;
        const sel = this.selected.has(i);
        const hot = this.selectable && this.hover && this.hover.type === 'card' && this.hover.index === i;
        fc.lift = lerp(fc.lift, sel ? 0.03 : hot ? 0.012 : 0, damp(16, dt));
        fc.glow = lerp(fc.glow, sel ? 1 : hot ? 0.5 : 0, damp(16, dt));
        fc.card.position.y = 0.055 + fc.lift;
        if (fc.face) {
          // white normally, a teal tint when aimed at or selected
          fc.face.emissive.setRGB(lerp(1, 0.4, fc.glow), 1, lerp(1, 0.9, fc.glow));
          fc.face.emissiveIntensity = 0.2 + fc.glow * 0.16;
        }
      });
    }
    if (this.pick && this.me >= 0) {
      const hk = this.hover && this.hover.type === 'glass' ? this.hover.index : -1;
      this.pickHalo.visible = hk >= 0;
      this.glasses[this.me].forEach((gl, k) => {
        if (!this.pick.remaining.has(k)) return;
        const hot = k === hk;
        const y = gl.home.y + (hot ? 0.035 : 0.006 + Math.sin(t * 4 + k * 0.9) * 0.004);
        gl.g.position.y = lerp(gl.g.position.y, y, damp(14, dt));
        gl.g.scale.setScalar(lerp(gl.g.scale.x, hot ? 1.25 : 1, damp(14, dt)));
        if (hot) this.pickHalo.position.copy(this.frames[this.me].localToWorld(gl.home.clone())).setY(TABLE_Y + 0.002);
      });
    }

    if (!this.holdFrame) this.post.render(dt); // held while preload() compiles the other look
  }
}
