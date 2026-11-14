// The 3D bar: room, table, characters, cards, glasses and every animation.
// The world knows nothing about rules; game code calls its methods.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as T from './textures.js';
import { tween, wait, ease, lerp } from './tween.js';
import { createPost } from './post.js';
import { ModelCharacter } from './characters.js';

const V3 = THREE.Vector3;
const TABLE_Y = 0.78;
const SEAT_R = 1.24;
const CARD_W = 0.064, CARD_H = 0.09, CARD_T = 0.0012;
const CENTER = new V3(0, 0.86, 0);

const std = (o) => new THREE.MeshStandardMaterial(o);

// ===================================================================== world
export class World {
  constructor(canvas, cardCanvases) {
    this.canvas = canvas;
    this.time = 0;
    this.mode = 'menu';
    this.mouse = new THREE.Vector2();
    this.focus = CENTER.clone();
    this.lookNow = CENTER.clone();
    this.turnView = -1;
    this.pile = [];
    this.lastPlayed = [];
    this.halos = [];
    this.sfx = () => {};

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07060b);
    this.scene.fog = new THREE.FogExp2(0x0a0812, 0.055);
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.2;

    this.camera = new THREE.PerspectiveCamera(58, 1, 0.05, 40);
    this.camera.position.set(2.6, 1.8, 2.2);

    this.tex = T.cardTextures(cardCanvases);
    this.buildMaterials();
    this.buildRoom();
    this.buildTable();
    this.buildLights();
    this.buildSeats();
    this.buildFx();

    this.post = createPost(r, this.scene, this.camera);
    this.quality = 'high';
    this.resize();
    addEventListener('resize', () => this.resize());
    addEventListener('pointermove', (e) => {
      this.mouse.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
      if (this.pick) this.pick.hover = this.glassAt(e.clientX, e.clientY);
      canvas.style.cursor = this.pick && this.pick.hover >= 0 ? 'pointer' : '';
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.pick) return;
      const k = this.glassAt(e.clientX, e.clientY);
      if (k >= 0) this.pick.onPick(k);
    });
  }

  // ----------------------------------------------- choosing a glass to drink
  /** Let the local player click one of their own glasses. */
  startPick(remaining, onPick) {
    this.pick = { remaining: new Set(remaining), hover: -1, onPick };
    this.focus.set(0, 0.2, 1.0); // glance down at your own shots
  }

  stopPick() {
    if (!this.pick) return;
    this.pick = null;
    this.canvas.style.cursor = '';
    this.pickHalo.visible = false;
    this.focus.copy(CENTER);
  }

  /** Index of the pickable glass under a screen point, or -1. */
  glassAt(x, y) {
    let best = -1, bestD = 46 * innerHeight / 720;
    const p = new V3();
    this.glasses[0].forEach((gl, k) => {
      if (!this.pick.remaining.has(k)) return;
      p.copy(gl.home); p.y += 0.03;
      this.frames[0].localToWorld(p).project(this.camera);
      const d = Math.hypot((p.x * 0.5 + 0.5) * innerWidth - x, (-p.y * 0.5 + 0.5) * innerHeight - y);
      if (d < bestD) { bestD = d; best = k; }
    });
    return best;
  }

  // ------------------------------------------------------------------ build
  buildMaterials() {
    const edge = std({ color: 0xe9e3d6, roughness: 0.7 });
    const face = (k) => std({ map: this.tex[k], roughness: 0.48, emissive: 0xffffff, emissiveMap: this.tex[k], emissiveIntensity: 0.16 });
    this.cardGeo = new THREE.BoxGeometry(CARD_W, CARD_T, CARD_H);
    this.backMat = face('back');
    this.faceMats = { A: face('A'), K: face('K'), Q: face('Q'), J: face('J') };
    this.edgeMat = edge;
    this.fanMat = [edge, edge, this.backMat, this.backMat, edge, edge];
  }

  cardMats(rank) {
    return [this.edgeMat, this.edgeMat, this.backMat, rank ? this.faceMats[rank] : this.backMat, this.edgeMat, this.edgeMat];
  }

  makeCard(rank) {
    const m = new THREE.Mesh(this.cardGeo, this.cardMats(rank));
    m.castShadow = true; m.receiveShadow = true;
    this.scene.add(m);
    return m;
  }

  buildRoom() {
    const s = this.scene;
    const add = (geo, mat, x, y, z, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.receiveShadow = true; m.castShadow = shadow;
      s.add(m);
      return m;
    };
    const floorMat = std({ map: T.woodTexture('#3a2418', '#120a06', 8, [5, 4]), roughness: 0.42, metalness: 0.05 });
    add(new THREE.PlaneGeometry(9, 7), floorMat, 0, 0, -0.1, false).rotation.x = -Math.PI / 2;
    const rug = add(new THREE.CircleGeometry(2.05, 64), std({ map: T.rugTexture(), roughness: 0.95 }), 0, 0.006, 0, false);
    rug.rotation.x = -Math.PI / 2;

    const wallMat = std({ map: T.brickTexture(), roughness: 0.9 });
    add(new THREE.PlaneGeometry(9, 3.3), wallMat, 0, 1.65, -3.6, false);
    add(new THREE.PlaneGeometry(9, 3.3), wallMat, 0, 1.65, 3.4, false).rotation.y = Math.PI;
    add(new THREE.PlaneGeometry(7, 3.3), wallMat, -4.5, 1.65, -0.1, false).rotation.y = Math.PI / 2;
    add(new THREE.PlaneGeometry(7, 3.3), wallMat, 4.5, 1.65, -0.1, false).rotation.y = -Math.PI / 2;
    add(new THREE.PlaneGeometry(9, 7), std({ color: 0x0c0a10, roughness: 1 }), 0, 3.3, -0.1, false).rotation.x = Math.PI / 2;
    // wainscot along the walls
    const panel = std({ map: T.woodTexture('#2a1a14', '#0c0705', 14, [6, 1]), roughness: 0.6 });
    add(new THREE.BoxGeometry(9, 1, 0.06), panel, 0, 0.5, -3.57);
    add(new THREE.BoxGeometry(0.06, 1, 7), panel, -4.47, 0.5, -0.1);
    add(new THREE.BoxGeometry(0.06, 1, 7), panel, 4.47, 0.5, -0.1);

    // the bar
    const barWood = std({ map: T.woodTexture('#4a2c1c', '#150b06', 10, [3, 1]), roughness: 0.4 });
    add(new THREE.BoxGeometry(4.6, 1.02, 0.55), barWood, 0, 0.51, -2.55);
    add(new THREE.BoxGeometry(4.8, 0.06, 0.72), std({ color: 0x1a1210, roughness: 0.18, metalness: 0.3 }), 0, 1.05, -2.5);
    const strip = add(new THREE.BoxGeometry(4.5, 0.02, 0.02), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x2ff3e0).multiplyScalar(2), toneMapped: false }), 0, 0.98, -2.26, false);
    strip.userData.noAO = true;
    for (let i = 0; i < 4; i++) {
      const x = -1.65 + i * 1.1;
      add(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 24), std({ color: 0x5a1c26, roughness: 0.5 }), x, 0.74, -1.95);
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.72, 10), std({ color: 0x999999, roughness: 0.25, metalness: 1 }), x, 0.37, -1.95);
      add(new THREE.CylinderGeometry(0.16, 0.18, 0.025, 24), std({ color: 0x888888, roughness: 0.3, metalness: 1 }), x, 0.013, -1.95);
    }

    // back shelves with bottles
    const back = add(new THREE.PlaneGeometry(4.3, 1.6), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.42, 0.14).multiplyScalar(0.55), toneMapped: false }), 0, 1.95, -3.56, false);
    back.userData.noAO = true;
    const profile = [[0, 0], [0.04, 0], [0.042, 0.15], [0.016, 0.21], [0.016, 0.29], [0.02, 0.3], [0, 0.3]].map((p) => new THREE.Vector2(p[0], p[1]));
    const bottleMat = new THREE.MeshPhysicalMaterial({ roughness: 0.08, transparent: true, opacity: 0.86, envMapIntensity: 2.5 });
    const bottles = new THREE.InstancedMesh(new THREE.LatheGeometry(profile, 16), bottleMat, 54);
    const colors = [0x2f7d3a, 0xb5651d, 0x1f4f8a, 0xd8d2c0, 0x7d1f2b, 0x3a8f84, 0xc49a2a];
    const dummy = new THREE.Object3D(), col = new THREE.Color();
    let n = 0;
    for (let shelf = 0; shelf < 3; shelf++) {
      const y = 1.3 + shelf * 0.5;
      add(new THREE.BoxGeometry(4.3, 0.035, 0.24), barWood, 0, y - 0.018, -3.43);
      for (let i = 0; i < 18; i++) {
        dummy.position.set(-2 + i * 0.235 + (Math.sin(i * 12.9 + shelf) * 0.03), y, -3.43 + Math.cos(i * 7.3 + shelf * 2) * 0.04);
        const sc = 0.8 + ((i * 7 + shelf * 3) % 5) * 0.09;
        dummy.scale.set(sc, 0.85 + ((i * 3 + shelf) % 4) * 0.1, sc);
        dummy.updateMatrix();
        bottles.setMatrixAt(n, dummy.matrix);
        bottles.setColorAt(n, col.set(colors[(i * 5 + shelf * 2) % colors.length]));
        n++;
      }
    }
    bottles.castShadow = false;
    s.add(bottles);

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
    s.add(neon);

    // framed posters on the side walls
    const frame = std({ color: 0x1a1412, roughness: 0.5 });
    [[-4.44, 1.9, -1.4, 0x2ff3e0], [-4.44, 1.9, 1.2, 0xff3d81], [4.44, 1.9, -1.4, 0xffb23e], [4.44, 1.9, 1.2, 0xa57bff]].forEach(([x, y, z, c]) => {
      add(new THREE.BoxGeometry(0.05, 0.9, 0.66), frame, x, y, z);
      const art = add(new THREE.PlaneGeometry(0.54, 0.78), std({ color: c, roughness: 0.6, emissive: c, emissiveIntensity: 0.12 }), x + (x < 0 ? 0.03 : -0.03), y, z, false);
      art.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2;
    });
  }

  buildTable() {
    const s = this.scene;
    const wood = std({ map: T.woodTexture('#5a3521', '#1a0d07', 6, [2, 1]), roughness: 0.38 });
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.8, 0.06, 72), wood);
    top.position.y = TABLE_Y - 0.032; top.castShadow = top.receiveShadow = true;
    s.add(top);
    const felt = new THREE.Mesh(new THREE.CircleGeometry(0.75, 72), std({ map: T.feltTexture(), roughness: 0.96 }));
    felt.rotation.x = -Math.PI / 2; felt.position.y = TABLE_Y; felt.receiveShadow = true;
    s.add(felt);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.785, 0.038, 14, 80), std({ color: 0x24110d, roughness: 0.35, metalness: 0.1 }));
    rim.rotation.x = Math.PI / 2; rim.position.y = TABLE_Y + 0.004; rim.castShadow = rim.receiveShadow = true;
    s.add(rim);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 0.7, 20), wood);
    leg.position.y = 0.37; leg.castShadow = true;
    s.add(leg);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.05, 36), wood);
    foot.position.y = 0.03; foot.castShadow = foot.receiveShadow = true;
    s.add(foot);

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
    const spot = this.spot = new THREE.SpotLight(this.lampBase, 26, 6, 1.12, 0.55, 1.4);
    spot.position.set(0, 2.22, 0);
    spot.target.position.set(0, 0, 0);
    spot.castShadow = true;
    spot.shadow.mapSize.set(2048, 2048);
    spot.shadow.camera.near = 0.3; spot.shadow.camera.far = 4;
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
    inner.position.y = 2.318; inner.userData.noAO = true;
    s.add(inner);
    this.bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.8, 0.55).multiplyScalar(4), toneMapped: false });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), this.bulbMat);
    bulb.position.y = 2.27; bulb.userData.noAO = true;
    s.add(bulb);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.9, 6), metal);
    cord.position.y = 2.86;
    s.add(cord);

    const pl = (c, i, x, y, z) => { const l = new THREE.PointLight(c, i, 9, 1.6); l.position.set(x, y, z); s.add(l); return l; };
    this.neonLight = pl(0xff3d81, 9, 0, 2.6, -2.9);
    pl(0xff9a4a, 5, 0, 1.7, -3.0);
    pl(0x2ff3e0, 5, -3.9, 2.1, 1.4);
    pl(0x8a5cff, 5, 3.9, 2.1, 1.4);
  }

  buildSeats() {
    this.frames = [];
    this.chars = [];
    this.glasses = [];
    const leather = std({ color: 0x5a1c26, roughness: 0.48 });
    const chrome = std({ color: 0x9a9a9a, roughness: 0.25, metalness: 1 });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, transparent: true, opacity: 0.3, side: THREE.DoubleSide, envMapIntensity: 3, depthWrite: false });
    const glassGeo = new THREE.LatheGeometry(
      [[0, 0], [0.019, 0], [0.0235, 0.058], [0.021, 0.058], [0.0175, 0.007], [0, 0.007]].map((p) => new THREE.Vector2(p[0], p[1])), 22);
    const liquidGeo = new THREE.CylinderGeometry(0.0198, 0.0172, 0.034, 20);
    liquidGeo.translate(0, 0.017, 0);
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

    for (let v = 0; v < 4; v++) {
      const f = new THREE.Group();
      f.rotation.y = -v * Math.PI / 2;
      this.scene.add(f);
      this.frames.push(f);

      const stool = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.18, 0.07, 28), leather);
      seat.position.y = 0.5; seat.castShadow = seat.receiveShadow = true;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.47, 10), chrome);
      post.position.y = 0.24; post.castShadow = true;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.025, 28), chrome);
      base.position.y = 0.013;
      stool.add(seat, post, base);
      stool.position.z = SEAT_R;
      f.add(stool);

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
        g.add(liquid, glass);
        f.add(g);
        set.push({ g, liquid, home });
      }
      this.glasses.push(set);
    }
    // One character per player slot (index = server seat), moved to whichever
    // chair that player occupies from the local point of view.
    this.chars = [
      new ModelCharacter('assets/models/trump.glb', this.cardGeo, this.fanMat,
        { cloth: 2e-6, hands: 2e-6, material: 2e-6, face: 1e-4, eyes: 1e-4 }, true),
      new ModelCharacter('assets/models/epstein.glb', this.cardGeo, this.fanMat),
      new ModelCharacter('assets/models/kirk.glb', this.cardGeo, this.fanMat),
      new ModelCharacter('assets/models/elon.glb', this.cardGeo, this.fanMat),
    ];
    for (const c of this.chars) { c.group.position.z = SEAT_R; c.group.rotation.y = Math.PI; }
    this.charAt = [null, null, null, null];
    this.setupPlayers(null);
  }

  buildFx() {
    // soft light shaft under the lamp
    this.shaftMat = new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(1.0, 0.8, 0.55) } },
      vertexShader: /* glsl */`
        varying vec3 vN; varying vec3 vV; varying float vH;
        void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vH = uv.y; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; varying vec3 vN; varying vec3 vV; varying float vH;
        void main(){
          float facing = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);
          float a = facing * smoothstep(0.0, 0.25, vH) * pow(vH, 1.6) * 0.085;
          gl_FragColor = vec4(uColor * a, 1.0);
        }`,
    });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 1.25, 1.5, 48, 1, true), this.shaftMat);
    shaft.position.y = 1.5; shaft.userData.noAO = true;
    this.scene.add(shaft);

    // dust drifting through the light
    const N = 260, pos = new Float32Array(N * 3), seedA = new Float32Array(N);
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
          gl_PointSize = uScale * 5.0 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        varying float vA;
        void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(1.0, 0.85, 0.65) * (1.0 - smoothstep(0.0, 0.5, d)) * max(vA, 0.0) * 0.55, 1.0); }`,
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

    this.haloMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  }

  // -------------------------------------------------------------- utilities
  resize() {
    const w = innerWidth, h = innerHeight;
    const pr = Math.min(devicePixelRatio || 1, this.quality === 'high' ? 1.75 : 1);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the side seats in frame on narrow windows
    const need = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(50)) / this.camera.aspect);
    this.camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(need), 60, 95);
    this.camera.updateProjectionMatrix();
    this.post.setSize(w, h, pr);
    this.dustMat.uniforms.uScale.value = h * pr / 900 * 1.7;
  }

  setQuality(q) {
    this.quality = q;
    this.post.setQuality(q === 'high');
    this.renderer.shadowMap.enabled = true;
    this.resize();
  }

  handOrigin(v) {
    if (v === 0 || !this.charAt[v]) return new V3(0, 1.02, 1.5).applyAxisAngle(new V3(0, 1, 0), -v * Math.PI / 2);
    return this.charAt[v].fan.getWorldPosition(new V3());
  }

  /** Caller jabs a finger at the accused. */
  pointAt(vFrom, vTo) {
    const c = this.charAt[vFrom];
    if (!c) return;
    c.setRight('point', vTo === 0 ? new V3(0, 1.3, 1.6) : this.headPos(vTo));
    c.leanWant = 0.6;
    wait(1.7).then(() => { c.setRight('rest'); c.leanWant = 0; });
  }

  headPos(v) {
    if (this.charAt[v]) return this.charAt[v].getHead(new V3());
    return this.frames[v].localToWorld(new V3(0, 1.4, SEAT_R));
  }

  /** screen position (px) for the name tag of a seat, or null when behind the camera */
  tagPos(v) {
    const p = this.headPos(v);
    p.y += 0.3;
    p.project(this.camera);
    if (p.z > 1) return null;
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight };
  }

  // ------------------------------------------------------------- game hooks
  /** players: [{view, style}] or null for the menu backdrop (all seats filled). */
  setupPlayers(players) {
    this.occupied = [false, false, false, false];
    this.charAt = [null, null, null, null];
    this.chars.forEach((c) => { c.group.removeFromParent(); c.reset(); c.setCount(players ? 0 : 5); });
    const list = players || [0, 1, 2, 3].map((i) => ({ view: i, style: i }));
    for (const p of list) {
      this.occupied[p.view] = true;
      if (players && p.view === 0) continue; // first person: you don't see yourself
      const c = this.chars[p.style % this.chars.length];
      this.frames[p.view].add(c.group);
      this.charAt[p.view] = c;
    }
    this.glasses.forEach((set, v) => set.forEach((gl) => {
      gl.g.visible = this.occupied[v];
      gl.g.position.copy(gl.home); gl.g.rotation.set(0, 0, 0);
      gl.liquid.visible = true; gl.liquid.scale.y = 1;
    }));
    this.carry = null;
    this.clearTable(true);
    this.setTurn(-1);
    const u = this.post ? this.post.uniforms : null;
    if (u) { u.uDanger.value = 0; u.uFade.value = 0; u.uWoozy.value = 0; }
  }

  setMode(mode) { this.mode = mode; }

  setTurn(v) {
    this.turnView = v;
    if (v >= 0) this.focus.copy(v === 0 ? CENTER : this.headPos(v));
    else this.focus.copy(CENTER);
    for (const c of this.chars) c.look.copy(v > 0 ? this.headPos(v) : (v === 0 ? new V3(0, 1.4, 1.6) : CENTER));
    // whoever is thinking studies their own cards
    if (v > 0 && this.charAt[v]) this.charAt[v].fan.getWorldPosition(this.charAt[v].look);
  }

  setHandCount(v, n) { if (this.charAt[v]) this.charAt[v].setCount(n); }
  setExpr(v, name, seconds) { if (this.charAt[v]) this.charAt[v].setExpr(name, seconds); }

  flash(hex, seconds = 1.2) {
    const from = new THREE.Color(hex);
    tween(seconds, (t) => this.lampTint.copy(from).lerp(this.lampBase, t), ease.in);
  }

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

  /** Deal animation: counts[v] cards fly from the centre to each seat. */
  async deal(counts) {
    const jobs = [];
    let i = 0;
    const got = [0, 0, 0, 0];
    for (let round = 0; round < 5; round++) {
      for (let v = 0; v < 4; v++) {
        if (round >= (counts[v] || 0)) continue;
        const delay = i++ * 0.075;
        jobs.push((async () => {
          await wait(delay);
          const card = this.makeCard(null);
          const from = new V3(0, TABLE_Y + 0.03, 0), to = this.handOrigin(v);
          const spin = Math.random() * 6;
          this.sfx('card');
          await tween(0.34, (t) => {
            card.position.lerpVectors(from, to, t);
            card.position.y += Math.sin(t * Math.PI) * 0.12;
            card.rotation.y = spin + t * 5;
          }, ease.out);
          this.scene.remove(card);
          this.setHandCount(v, ++got[v]);
        })());
      }
    }
    await Promise.all(jobs);
  }

  /** A seat slides `count` face-down cards onto the pile. */
  async playCards(v, count) {
    const actor = this.charAt[v];
    if (actor) {
      // right hand picks from the fan, then stretches out over the table
      actor.look.copy(CENTER);
      actor.setRight('fan');
      await wait(0.3);
      actor.setRight('reach');
      actor.leanWant = 1;
      await wait(0.3);
      wait(0.2 + count * 0.14).then(() => { actor.setRight('rest'); actor.leanWant = 0; });
    }
    const from = actor ? actor.getGrip(new V3()) : this.handOrigin(v);
    this.lastPlayed = [];
    const jobs = [];
    for (let i = 0; i < count; i++) {
      const card = this.makeCard(null);
      card.visible = false;
      const a = Math.random() * Math.PI * 2, rad = 0.03 + Math.random() * 0.1;
      const to = new V3(Math.cos(a) * rad, TABLE_Y + 0.002 + this.pile.length * (CARD_T + 0.0003), Math.sin(a) * rad);
      // bias the landing spot a little toward whoever played
      to.addScaledVector(new V3(from.x, 0, from.z).normalize(), 0.07);
      const yawTo = Math.random() * Math.PI * 2, yawFrom = yawTo + 2.5;
      this.pile.push(card);
      this.lastPlayed.push(card);
      card.userData.rest = { pos: to.clone(), yaw: yawTo };
      jobs.push((async () => {
        await wait(i * 0.14);
        card.visible = true;
        this.sfx('card');
        await tween(0.46, (t) => {
          card.position.lerpVectors(from, to, t);
          card.position.y += Math.sin(t * Math.PI) * 0.1;
          card.rotation.set(0, lerp(yawFrom, yawTo, t), 0);
        }, ease.out);
      })());
    }
    await Promise.all(jobs);
  }

  /** Flip the last played cards up toward the camera. */
  async reveal(ranks, truth) {
    const cards = this.lastPlayed;
    const n = cards.length;
    const color = new THREE.Color(truth ? 0x2bff9a : 0xff3355);
    await Promise.all(cards.map(async (card, i) => {
      card.material = this.cardMats(ranks[i]);
      const p0 = card.position.clone(), yaw0 = card.rotation.y;
      const p1 = new V3((i - (n - 1) / 2) * 0.125, 1.16, 0.42);
      await wait(i * 0.16);
      this.sfx('flip');
      await tween(0.6, (t) => {
        card.position.lerpVectors(p0, p1, t);
        card.rotation.set(lerp(0, Math.PI + 1.02, t), lerp(yaw0, 0, t), 0);
        card.scale.setScalar(lerp(1, 1.55, t));
      }, ease.back);
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W * 2.1, CARD_H * 2.0), this.haloMat.clone());
      halo.material.color.copy(color).multiplyScalar(0.9);
      halo.material.opacity = 0;
      halo.position.copy(p1).add(new V3(0, -0.006, -0.012));
      halo.rotation.x = -0.55;
      halo.userData.noAO = true;
      this.scene.add(halo);
      this.halos.push(halo);
      tween(0.3, (t) => { halo.material.opacity = t * 0.55; });
    }));
    this.flash(truth ? 0x7dffb0 : 0xff4a4a, 1.6);
  }

  async unreveal() {
    const cards = this.lastPlayed;
    this.halos.splice(0).forEach((h) => this.scene.remove(h));
    await Promise.all(cards.map((card) => {
      const p0 = card.position.clone(), rest = card.userData.rest, rx = card.rotation.x;
      return tween(0.5, (t) => {
        card.position.lerpVectors(p0, rest.pos, t);
        card.rotation.set(lerp(rx, Math.PI, t), 0, lerp(0, rest.yaw, t));
        card.scale.setScalar(lerp(1.55, 1, t));
      });
    }));
  }

  /** The loser of a call downs glass `k`. Resolves once the outcome has played. */
  async drink(v, k, out) {
    const gl = this.glasses[v][k];
    const frame = this.frames[v];
    const u = this.post.uniforms;
    const c = this.charAt[v];
    const me = !c;
    this.focus.copy(me ? CENTER : this.headPos(v));
    const home = gl.home;
    this.setExpr(v, 'nervous', 3);
    if (c) {
      // the hand goes to the glass, carries it to the mouth, tips it, puts it back
      const homeWorld = frame.localToWorld(home.clone());
      c.look.copy(homeWorld);
      c.leanWant = 0.9;
      c.setRight('grip', homeWorld.clone().add(new V3(0, 0.03, 0)));
      await wait(0.6);
      this.sfx('lift');
      this.carry = { gl, c, frame, tilt: 0 };
      c.leanWant = 0;
      c.look.copy(CENTER);
      c.setRight('grip', c.getMouth(new V3()).add(new V3(0, -0.07, 0)));
      await wait(0.75);
      this.sfx('gulp');
      await tween(0.7, (t) => { this.carry.tilt = t; gl.liquid.scale.y = Math.max(1 - t, 0.02); }, ease.linear);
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
    } else {
      const target = frame.worldToLocal(new V3(0, 1.41, 1.5).applyAxisAngle(new V3(0, 1, 0), -v * Math.PI / 2));
      await wait(0.5);
      this.sfx('lift');
      await tween(0.8, (t) => { gl.g.position.lerpVectors(home, target, t); gl.g.position.y += Math.sin(t * Math.PI) * 0.05; });
      this.sfx('gulp');
      await tween(0.7, (t) => {
        gl.g.rotation.x = t * 1.35;
        gl.liquid.scale.y = Math.max(1 - t, 0.02);
        u.uWoozy.value = t * 0.7;
      }, ease.linear);
      gl.liquid.visible = false;
      await wait(0.25);
      await tween(0.7, (t) => { gl.g.position.lerpVectors(target, home, t); gl.g.rotation.x = (1 - t) * 1.35; gl.g.position.y += Math.sin(t * Math.PI) * 0.04; });
    }
    // suspense
    this.sfx('heart');
    await tween(1.1, (t) => { if (me) u.uWoozy.value = 0.7 + Math.sin(t * Math.PI) * 0.5; });
    if (out) {
      this.sfx('out');
      this.flash(0xff2a2a, 2.2);
      tween(0.4, (t) => { u.uDanger.value = Math.sin(t * Math.PI) * 0.9 + (me ? t * 0.35 : 0); });
      if (me) {
        tween(1.2, (t) => { u.uFade.value = t * 0.82; u.uWoozy.value = 1.2 + t; }, ease.in);
        await wait(1.6);
        await tween(1.0, (t) => { u.uFade.value = 0.82 * (1 - t); u.uWoozy.value = 2.2 * (1 - t); u.uDanger.value = 0.35 * (1 - t); });
      } else {
        // limp: topples off the stool, away from the table
        c.startRagdoll();
        await wait(0.75);
        this.sfx('thud');
        await wait(1.3);
      }
    } else {
      this.sfx('safe');
      this.flash(0x9dffc4, 1.2);
      this.setExpr(v, 'happy', 2.5);
      await tween(0.8, (t) => { if (me) u.uWoozy.value = 1.2 * (1 - t); });
    }
    this.focus.copy(CENTER);
  }

  // ------------------------------------------------------------------ frame
  update(dt) {
    const t = this.time += dt;
    for (const c of this.chars) if (c.group.parent) c.update(t, dt);
    if (this.carry) {
      // a glass in someone's hand follows the grip
      const { gl, c, frame, tilt } = this.carry;
      gl.g.position.copy(frame.worldToLocal(c.getGrip(new V3()))).y -= 0.03;
      gl.g.rotation.x = tilt * 1.3;
    }
    if (this.mode === 'menu') {
      // idle chatter on the backdrop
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
    this.spot.intensity = 15 * (1 + Math.sin(t * 13) * 0.006);

    // glass picking: your remaining shots bob, the hovered one lifts and glows
    if (this.pick) {
      this.pickHalo.visible = this.pick.hover >= 0;
      this.glasses[0].forEach((gl, k) => {
        if (!this.pick.remaining.has(k)) return;
        const hot = k === this.pick.hover;
        const y = gl.home.y + (hot ? 0.035 : 0.006 + Math.sin(t * 4 + k * 0.9) * 0.004);
        gl.g.position.y = lerp(gl.g.position.y, y, 1 - Math.exp(-dt * 14));
        gl.g.scale.setScalar(lerp(gl.g.scale.x, hot ? 1.25 : 1, 1 - Math.exp(-dt * 14)));
        if (hot) this.pickHalo.position.set(gl.home.x, TABLE_Y + 0.002, gl.home.z);
      });
    } else {
      for (const gl of this.glasses[0]) if (gl.g.scale.x !== 1) gl.g.scale.setScalar(1);
    }

    // turn ring
    const ring = this.ringMat.uniforms;
    ring.uOn.value = lerp(ring.uOn.value, this.turnView >= 0 ? 1 : 0, 1 - Math.exp(-dt * 6));
    if (this.turnView >= 0) {
      const want = this.turnView * Math.PI / 2;
      let d = want - this.ringAngle;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.ringAngle += d * (1 - Math.exp(-dt * 7));
      ring.uDir.value.set(-Math.sin(this.ringAngle), -Math.cos(this.ringAngle));
      ring.uColor.value.set(this.turnView === 0 ? 0x4dffd2 : 0xffc45e);
    }

    // camera
    const k = 1 - Math.exp(-dt * 2.6);
    const want = new V3(), look = new V3();
    if (this.mode === 'menu') {
      const a = t * 0.06 + 0.6;
      want.set(Math.sin(a) * 2.9, 1.72 + Math.sin(t * 0.2) * 0.08, Math.cos(a) * 2.75 - 0.05);
      look.set(0, 1.0, 0);
    } else {
      want.set(this.mouse.x * 0.07, 1.54 - this.mouse.y * 0.035, 1.8);
      look.copy(CENTER).lerp(this.focus, 0.1);
      look.x += this.mouse.x * 0.12; look.y -= this.mouse.y * 0.06;
    }
    this.camera.position.lerp(want, k);
    this.lookNow.lerp(look, k);
    this.camera.lookAt(this.lookNow);
    if (this.debugCam) { this.camera.position.fromArray(this.debugCam.pos); this.camera.lookAt(...this.debugCam.look); }

    this.post.render(dt);
  }
}
