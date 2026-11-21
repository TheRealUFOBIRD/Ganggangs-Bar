// Rigged GLB characters, animated procedurally.
//
// The rigs come from different tools with different bone names and local axes,
// so nothing here relies on bone-local axes. Limbs are "aimed" in world space,
// arms are solved with two-bone IK toward hand targets, hands are oriented from
// a finger/palm frame measured in the rest pose, and a knocked-out character is
// handed to a small verlet ragdoll.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
// models in assets/models are meshopt-compressed (gltf-transform optimize): 5-8x smaller
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const V3 = THREE.Vector3;
const Q = THREE.Quaternion;
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

const side = (L) => ({
  arm: new RegExp(L ? '(leftarm_|upper_arm_l_)' : '(rightarm_|upper_arm_r_)', 'i'),
  fore: new RegExp(L ? '(leftforearm_|lower_arm_l_)' : '(rightforearm_|lower_arm_r_)', 'i'),
  hand: new RegExp(L ? '(lefthand_|^hand_l_)' : '(righthand_|^hand_r_)', 'i'),
  upleg: new RegExp(L ? '(leftupleg_|upper_leg_l_)' : '(rightupleg_|upper_leg_r_)', 'i'),
  leg: new RegExp(L ? '(leftleg_|lower_leg_l_)' : '(rightleg_|lower_leg_r_)', 'i'),
  foot: new RegExp(L ? '(leftfoot_|^foot_l_)' : '(rightfoot_|^foot_r_)', 'i'),
  toe: new RegExp(L ? '(lefttoebase_|^toe_l_)' : '(righttoebase_|^toe_r_)', 'i'),
});
const FINGER = /(thumb|index|middle|ring|pink)/i;

/** Bone name patterns for rigs that don't use Mixamo/Avatar style names. */
const RIGS = {
  humanoid: {
    hips: /hips?_/i, spine: /spine/i, head: /head_\d/i,
    side,
  },
  valve: { // Source engine biped (Terminator). three.js turns spaces in names into "_".
    hips: /root[ _]hips/i, spine: /^spine_\d/i, head: /head[ _]neck[ _]upper/i,
    side: (L) => {
      const s = L ? 'left' : 'right';
      const re = (rest) => new RegExp(`^${rest.replace(/ /g, '[ _]')}`, 'i');
      return {
        arm: re(`arm ${s} shoulder 2`), fore: re(`arm ${s} elbow`), hand: re(`arm ${s} wrist`),
        upleg: re(`leg ${s} thigh`), leg: re(`leg ${s} knee`), foot: re(`leg ${s} foot`), toe: /$^/,
      };
    },
  },
  repo: { // R.E.P.O. robot
    hips: /^hips_/i, spine: /^torso_\d/i, head: /^head_/i,
    side: (L) => {
      const s = L ? 'L' : 'R';
      return {
        arm: new RegExp(`^arm_${s}_`, 'i'), fore: new RegExp(`^shoulder_${s}_`, 'i'), hand: new RegExp(`^hand_${s}_`, 'i'),
        upleg: new RegExp(`^leg_${s}_`, 'i'), leg: new RegExp(`^legs_${s}_`, 'i'), foot: new RegExp(`^foot_${s}_`, 'i'), toe: /$^/,
      };
    },
  },
};
const SEAT_TOP = 0.535;

/** Model-space points of all meshes, plus their bounds (y up). */
function measure(model) {
  model.updateWorldMatrix(true, true);
  const inv = model.matrixWorld.clone().invert();
  const meshes = [];
  model.traverse((o) => { if (o.isMesh && o.geometry.attributes.position) meshes.push(o); });
  const v = new V3(), pts = [];
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const o of meshes) {
    const m = inv.clone().multiply(o.matrixWorld);
    const p = o.geometry.attributes.position;
    for (let k = 0; k < p.count; k++) {
      v.fromBufferAttribute(p, k).applyMatrix4(m);
      pts.push(v.x, v.y, v.z);
      b.minX = Math.min(b.minX, v.x); b.maxX = Math.max(b.maxX, v.x);
      b.minY = Math.min(b.minY, v.y); b.maxY = Math.max(b.maxY, v.y);
      b.minZ = Math.min(b.minZ, v.z); b.maxZ = Math.max(b.maxZ, v.z);
    }
  }
  b.H = b.maxY - b.minY; b.cx = (b.minX + b.maxX) / 2; b.cz = (b.minZ + b.maxZ) / 2;
  return { meshes, inv, pts, b };
}

/** Apply fn(vertexInModelSpace, normalInModelSpace) to every vertex of the model. */
function deform(model, meshes, inv, fn) {
  const v = new V3(), n = new V3();
  for (const o of meshes) {
    const g = o.geometry;
    const m = inv.clone().multiply(o.matrixWorld), mi = m.clone().invert();
    const nm = new THREE.Matrix3().getNormalMatrix(m), nmi = new THREE.Matrix3().getNormalMatrix(mi);
    const p = g.attributes.position, nr = g.attributes.normal;
    for (let k = 0; k < p.count; k++) {
      v.fromBufferAttribute(p, k).applyMatrix4(m);
      if (nr) n.fromBufferAttribute(nr, k).applyMatrix3(nm);
      if (!fn(v, nr ? n : null)) continue;
      v.applyMatrix4(mi);
      p.setXYZ(k, v.x, v.y, v.z);
      if (nr) { n.applyMatrix3(nmi).normalize(); nr.setXYZ(k, n.x, n.y, n.z); }
    }
    p.needsUpdate = true;
    if (nr) nr.needsUpdate = true;
    g.computeBoundingBox(); g.computeBoundingSphere();
  }
}

const smooth01 = (e0, e1, x) => { const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

/**
 * Procedural sitting for meshes without a skeleton: thighs swing forward 90deg
 * at the hips, shins swing back down at the knees (soft blend around both
 * joints). The model faces +z, y is up. hip/knee are fractions of the height.
 * Returns the hip height (model units) so the model can be put on the stool.
 */
function sitDown(model, hip = 0.48, knee = 0.26) {
  const { meshes, inv, pts, b } = measure(model);
  const H = b.H, hipY = b.minY + hip * H, kneeY = b.minY + knee * H;
  // legs stay within the hips' width (hanging arms are further out)
  let hipHalf = 0;
  for (let i = 0; i < pts.length; i += 3) {
    const y = pts[i + 1];
    if (y > hipY - 0.06 * H && y < hipY + 0.02 * H) hipHalf = Math.max(hipHalf, Math.abs(pts[i] - b.cx));
  }
  if (!hipHalf) hipHalf = 0.12 * H;
  const zone = 0.05 * H;
  const hipPivot = new V3(0, hipY, b.cz);
  const kneeFull = new V3(0, kneeY, b.cz).sub(hipPivot).applyAxisAngle(new V3(1, 0, 0), -Math.PI / 2).add(hipPivot);
  const X = new V3(1, 0, 0);
  deform(model, meshes, inv, (v, n) => {
    if (v.y > hipY + zone) return false;
    // the width limit keeps hanging arms out; arms never reach below the knee, so
    // flared trouser legs down there (wider than the hips) must bend too, or they
    // stay standing and stretch a sheet from the knee to the floor
    if (v.y > kneeY + zone && Math.abs(v.x - b.cx) > hipHalf * 1.08) return false;
    const wHip = smooth01(hipY + zone, hipY - zone, v.y);
    const wKnee = smooth01(kneeY + zone, kneeY - zone, v.y);
    if (wHip <= 0) return false;
    // thigh forward (with the knee), then the shin back down around the moved knee
    const a1 = -Math.PI / 2 * wHip, a2 = Math.PI / 2 * wKnee;
    v.sub(hipPivot).applyAxisAngle(X, a1).add(hipPivot);
    if (n) n.applyAxisAngle(X, a1);
    if (wKnee > 0) {
      const kneeNow = new V3(v.x, kneeFull.y, kneeFull.z);
      v.sub(kneeNow).applyAxisAngle(X, a2).add(kneeNow);
      if (n) n.applyAxisAngle(X, a2);
    }
    return true;
  });
  return { hipY, minY: b.minY, H, cz: b.cz };
}

/**
 * A tiny procedural "rig" for meshes exported in a T-pose without a skeleton:
 * finds the shoulders from the mesh itself and swings everything outside the
 * torso down around them, blending over a short zone so the shoulder bends
 * instead of tearing. Works in the model's own space (y up, arms along x).
 */
function lowerArms(model, degrees = 78, elbowDeg = 0, shoulderFrac = 0) {
  model.updateWorldMatrix(true, true);
  const inv = model.matrixWorld.clone().invert();
  const meshes = [];
  model.traverse((o) => { if (o.isMesh && o.geometry.attributes.position) meshes.push(o); });
  // measure in model space
  const v = new V3();
  const pts = [];
  for (const o of meshes) {
    const m = inv.clone().multiply(o.matrixWorld);
    const p = o.geometry.attributes.position;
    for (let k = 0; k < p.count; k++) { v.fromBufferAttribute(p, k).applyMatrix4(m); pts.push(v.x, v.y, v.z); }
  }
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]);
    minY = Math.min(minY, pts[i + 1]); maxY = Math.max(maxY, pts[i + 1]);
    minZ = Math.min(minZ, pts[i + 2]); maxZ = Math.max(maxZ, pts[i + 2]);
  }
  const H = maxY - minY, cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  // torso width at the hips (arms are far above there)
  let hip = 0;
  for (let i = 0; i < pts.length; i += 3) {
    const y = (pts[i + 1] - minY) / H;
    if (y > 0.4 && y < 0.52) hip = Math.max(hip, Math.abs(pts[i] - cx));
  }
  if (!hip) hip = 0.12 * H;
  const shoulder0 = Math.min(hip * 1.25, 0.2 * H);
  // arm height: where the far-out vertices are
  const armYs = [];
  for (let i = 0; i < pts.length; i += 3) if (Math.abs(pts[i] - cx) > shoulder0 + 0.12 * H) armYs.push(pts[i + 1]);
  if (armYs.length < 4) return false; // arms already down
  armYs.sort((a, b) => a - b);
  const armY = armYs[armYs.length >> 1];
  // the arm bends at the armpit: the chest's half width just below the arms (in a
  // T-pose only the torso is there). The hip-based guess sits too far out on wide
  // clothes and leaves a stub of arm sticking out sideways.
  let chest = 0;
  for (let i = 0; i < pts.length; i += 3) {
    const y = pts[i + 1];
    if (y > armY - 0.14 * H && y < armY - 0.07 * H) chest = Math.max(chest, Math.abs(pts[i] - cx));
  }
  // shoulderFrac (roster `shoulder`): where the arm starts, as a fraction of the height, for
  // bodies that are not human-shaped (SpongeBob's sponge is wider than a human shoulder)
  const shoulder = shoulderFrac ? shoulderFrac * H : chest > 0.05 * H ? Math.min(shoulder0, chest) : shoulder0;
  const zone = 0.09 * H;
  const rad = THREE.MathUtils.degToRad(degrees);
  const smooth = (e0, e1, x) => { const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const n = new V3(), q = new Q(), Z = new V3(0, 0, 1);
  // optional elbow: the forearm turns forward (+z) about the elbow, halfway along the arm
  const qe = new Q(), Y = new V3(0, 1, 0);
  const reach = Math.max(maxX - cx, cx - minX);
  const elbowD = (reach - shoulder) * 0.47, ezone = 0.035 * H;
  const erad = THREE.MathUtils.degToRad(elbowDeg);
  for (const o of meshes) {
    const g = o.geometry;
    const m = inv.clone().multiply(o.matrixWorld), mi = m.clone().invert();
    const rotM = new THREE.Matrix3().getNormalMatrix(m), rotMi = new THREE.Matrix3().getNormalMatrix(mi);
    const p = g.attributes.position, nr = g.attributes.normal;
    for (let k = 0; k < p.count; k++) {
      v.fromBufferAttribute(p, k).applyMatrix4(m);
      const dx = v.x - cx, ax = Math.abs(dx);
      if (ax <= shoulder) continue;
      // only the arm: near arm height close to the body, anything further out
      const nearArm = Math.abs(v.y - armY) < zone * 1.6 || ax > shoulder + 0.1 * H;
      if (!nearArm || v.y < armY - 0.2 * H) continue; // nothing well below the arms (legs, hips)
      const w = smooth(shoulder, shoulder + zone, ax);
      if (w <= 0) continue;
      const side = Math.sign(dx);
      // elbow first, while the arm still lies along x
      const we = erad ? smooth(elbowD - ezone, elbowD + ezone, ax - shoulder) : 0;
      qe.setFromAxisAngle(Y, -side * erad * we);
      if (we > 0) {
        const elbow = new V3(cx + side * (shoulder + elbowD), armY, cz);
        v.sub(elbow).applyQuaternion(qe).add(elbow);
      }
      q.setFromAxisAngle(Z, -side * rad * w);
      const pivot = new V3(cx + side * shoulder, armY, v.z);
      v.sub(pivot).applyQuaternion(q).add(pivot).applyMatrix4(mi);
      p.setXYZ(k, v.x, v.y, v.z);
      if (nr) {
        n.fromBufferAttribute(nr, k).applyMatrix3(rotM).applyQuaternion(qe).applyQuaternion(q).applyMatrix3(rotMi).normalize();
        nr.setXYZ(k, n.x, n.y, n.z);
      }
    }
    p.needsUpdate = true;
    if (nr) nr.needsUpdate = true;
    g.computeBoundingBox(); g.computeBoundingSphere();
  }
  return true;
}
const isLeft = (name) => /left|_l_/i.test(name);

// Characters keep a matte look under the bar's strong lamps: glossy or metallic
// exports otherwise shine and glow. Robots may stay a little more metallic.
const ROBOTS = new Set(['terminator', 'repo', 'walle']);
function matte(m, metalCap) {
  if (!m || m.userData.matte || !('roughness' in m)) return;
  m.userData.matte = true;
  m.envMapIntensity = Math.min(m.envMapIntensity ?? 1, 0.55);
  if ('specularIntensity' in m) m.specularIntensity = Math.min(m.specularIntensity, 0.45);
  if ('clearcoat' in m) m.clearcoat = 0;
  // clamp in the shader, so it also holds where roughness / metalness come from a texture
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = max(roughnessFactor, 0.72);')
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n\tmetalnessFactor = min(metalnessFactor, ${metalCap.toFixed(2)});`);
  };
  m.customProgramCacheKey = () => 'matte' + metalCap;
  m.needsUpdate = true;
}

function findBone(root, re) {
  let hit = null;
  root.traverse((o) => { if (!hit && o.isBone && re.test(o.name)) hit = o; });
  return hit;
}

const _a = new V3(), _b = new V3(), _q = new Q(), _wq = new Q(), _pq = new Q(), _m = new THREE.Matrix4();
const wpos = (bone, out = new V3()) => bone.getWorldPosition(out);

/** Apply a world-space rotation to a bone. */
function spin(bone, worldQ) {
  bone.getWorldQuaternion(_wq).premultiply(worldQ);
  bone.parent.getWorldQuaternion(_pq).invert();
  bone.quaternion.copy(_pq.multiply(_wq));
  bone.updateMatrixWorld(true);
}

/** Rotate `bone` (world space) so the line bone->end points along `dir`. */
function aim(bone, end, dir) {
  wpos(bone, _a); wpos(end, _b);
  _b.sub(_a).normalize();
  spin(bone, _q.setFromUnitVectors(_b, dir));
}

/** Two-bone IK: put `hand` at `target`, bending toward `pole`. */
function ik(arm, fore, hand, target, pole) {
  const S = wpos(arm), E0 = wpos(fore), H0 = wpos(hand);
  const a = S.distanceTo(E0), b = E0.distanceTo(H0);
  const d = target.clone().sub(S);
  const L = THREE.MathUtils.clamp(d.length(), Math.abs(a - b) + 1e-4, (a + b) * 0.999);
  const dir = d.normalize();
  const x = (a * a - b * b + L * L) / (2 * L);
  const h = Math.sqrt(Math.max(a * a - x * x, 0));
  const p = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (p.lengthSq() < 1e-8) p.set(0, -1, 0);
  p.normalize();
  const E = S.clone().addScaledVector(dir, x).addScaledVector(p, h);
  const T = S.clone().addScaledVector(dir, L);
  aim(arm, fore, E.clone().sub(S).normalize());
  aim(fore, hand, T.sub(E).normalize());
}

/** Quaternion of the frame whose x axis is `f` and whose y axis is `p` (made perpendicular). */
function frameQuat(f, p, out = new Q()) {
  const x = f.clone().normalize();
  const y = p.clone().addScaledVector(x, -p.dot(x)).normalize();
  const z = new V3().crossVectors(x, y);
  return out.setFromRotationMatrix(_m.makeBasis(x, y, z));
}

// right-hand poses: where the fingers point (f) and where the palm faces (p), in
// character space, written for a hand on the +x side (x is mirrored for the other)
const HAND_POSE = {
  rest: { f: [-0.25, 0.0, 1], p: [0, -1, 0], curl: 0.22 },
  fan: { f: [-0.6, 0.35, 0.7], p: [0.4, -0.5, -0.6], curl: 0.5 },
  reach: { f: [-0.1, -0.15, 1], p: [0, -1, 0.1], curl: 0.1 },
  grip: { f: [-0.55, 0.25, 0.8], p: [-1, 0, -0.2], curl: 0.75 },
  point: { f: [0, 0, 1], p: [0, -1, 0], curl: 0.05 },
};

export class ModelCharacter {
  /** Download progress hook for the loading screen: (url, bytesLoaded, bytesTotal). */
  static onProgress = () => {};

  /**
   * meshFix: { materialName: scale } for exports whose meshes lost their node
   * transform: each part is stored mirrored through the origin at its own scale.
   */
  /** entry: a src/roster.js entry (id, rig, pose, height, yaw, meshFix, palmsUp). */
  constructor(entry, fanGeo, fanMat) {
    const url = `assets/models/${entry.id}.glb`;
    this.entry = entry;
    this.meshFix = entry.meshFix || null;
    this.palmsUp = !!entry.palmsUp; // rest pose has the palms facing up instead of down
    this.group = new THREE.Group();
    this.wrap = new THREE.Group();
    this.group.add(this.wrap);
    this.ready = false;
    this.phase = Math.random() * 10;
    this.time = 0;
    this.yaw = 0; this.pitch = 0;
    this.lean = 0; this.leanWant = 0; this.recoil = 0;
    this.nervousUntil = 0; this.nodUntil = 0;
    this.look = new V3(0, 0.86, 0);
    this.ragdoll = null;
    // Human players drive the head with angles (radians, relative to facing
    // the table): yaw > 0 turns to the character's left, pitch > 0 looks up.
    this.angles = null; // { yaw, pitch } or null to use this.look
    this.firstPerson = false;
    this.twist = 0;

    // right hand state (character space)
    this.rightMode = 'rest';
    this.rightCustom = new V3();
    this.rightGoal = new V3(0.22, 0.84, 0.42);
    this.handF = new V3(...HAND_POSE.rest.f);
    this.handP = new V3(...HAND_POSE.rest.p);
    this.curlR = 0.2;

    this.fan = new THREE.Group();
    this.fan.position.set(0, 1.0, 0.4);
    this.fanCards = [];
    for (let i = 0; i < 5; i++) {
      const pivot = new THREE.Group();
      const card = new THREE.Mesh(fanGeo, fanMat);
      card.rotation.x = Math.PI / 2;
      card.position.set(0, 0.055, i * 0.0022);
      card.castShadow = true;
      pivot.add(card);
      this.fan.add(pivot);
      this.fanCards.push(pivot);
    }
    this.group.add(this.fan);
    this.setCount(0);

    this.loaded = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url, (e) => ModelCharacter.onProgress(url, e.loaded, e.total))
      .then((gltf) => this.setup(gltf.scene))
      .catch((e) => console.warn('Could not load character', url, e));
  }

  // ------------------------------------------------------------------ setup
  setup(model) {
    // parts the roster wants gone (e.g. Guts's sword)
    if (this.entry.hide) {
      const drop = [];
      model.traverse((o) => { if (o.isMesh && this.entry.hide.includes(o.name)) drop.push(o); });
      drop.forEach((o) => o.removeFromParent());
    }
    const metalCap = ROBOTS.has(this.entry.id) ? 0.6 : 0.3;
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      for (const m of [].concat(o.material)) matte(m, metalCap);
      const s = this.meshFix && this.meshFix[o.material.name];
      if (s) {
        const g = o.geometry;
        g.attributes.position.applyMatrix4(new THREE.Matrix4().makeScale(-s, -s, -s));
        g.attributes.position.needsUpdate = true;
        // A point mirror turns every triangle inside out: flip the winding back.
        // The authored normals already point outwards in the final space, so
        // they are kept as they are (smooth shading, no seams).
        if (g.index) {
          const ix = g.index;
          for (let i = 0; i < ix.count; i += 3) { const t = ix.getX(i + 1); ix.setX(i + 1, ix.getX(i + 2)); ix.setX(i + 2, t); }
          ix.needsUpdate = true;
        }
        if (!g.attributes.normal) g.computeVertexNormals();
        if (g.attributes.tangent) g.deleteAttribute('tangent');
        o.material.side = THREE.FrontSide;
      }
    });
    const rig = RIGS[this.entry.rig || 'humanoid'];
    if (!rig) return this.setupStatic(model);
    const b = {
      hips: findBone(model, rig.hips),
      spine: findBone(model, rig.spine),
      head: findBone(model, rig.head),
      L: {}, R: {},
    };
    for (const k of ['L', 'R']) {
      const re = rig.side(k === 'L');
      for (const part of Object.keys(re)) b[k][part] = findBone(model, re[part]);
    }
    const need = [b.hips, b.spine, b.head, b.L.arm, b.L.fore, b.L.hand, b.R.arm, b.R.fore, b.R.hand, b.L.upleg, b.L.leg, b.L.foot, b.R.upleg, b.R.leg, b.R.foot];
    if (need.some((x) => !x)) {
      console.warn(`${this.entry.id}: rig is missing bones, animating it as a static model`);
      return this.setupStatic(model);
    }
    this.b = b;
    this.wrap.add(model);
    this.group.updateWorldMatrix(true, true);

    const local = (bone) => this.group.worldToLocal(wpos(bone));
    // face +z: toes point forward; without toe bones, use the shoulders
    if (b.L.toe && b.R.toe) {
      const f = local(b.L.toe).sub(local(b.L.foot)).add(local(b.R.toe)).sub(local(b.R.foot));
      if (Math.hypot(f.x, f.z) > 1e-6) this.wrap.rotation.y = -Math.atan2(f.x, f.z);
    } else {
      const right = local(b.R.arm).sub(local(b.L.arm));
      const f = new V3(0, 1, 0).cross(right);
      if (Math.hypot(f.x, f.z) > 1e-6) this.wrap.rotation.y = -Math.atan2(f.x, f.z);
    }
    if (this.entry.yaw) this.wrap.rotation.y += THREE.MathUtils.degToRad(this.entry.yaw);
    this.group.updateWorldMatrix(true, true);
    // normalise height: ankle -> base of skull is about 1.5 m
    const h = local(b.head).y - Math.min(local(b.L.foot).y, local(b.R.foot).y);
    this.wrap.scale.setScalar(1.5 / Math.max(h, 1e-6));
    this.group.updateWorldMatrix(true, true);
    this.baseQuat = this.wrap.quaternion.clone();
    b.L.s = Math.sign(local(b.L.arm).x) || 1;
    b.R.s = Math.sign(local(b.R.arm).x) || -1;

    // Hands: remember, in each hand bone's own space, which way the fingers
    // point and which way the palm faces (rest pose = T-pose, palms down).
    const gq = this.group.getWorldQuaternion(new Q());
    const down = new V3(0, -1, 0).applyQuaternion(gq);
    this.fingers = { L: [], R: [] };
    const fingerBones = [];
    model.traverse((o) => { if (o.isBone && FINGER.test(o.name)) fingerBones.push(o); });
    for (const k of ['L', 'R']) {
      const hand = b[k].hand;
      const mid = fingerBones.find((o) => /middle/i.test(o.name) && isLeft(o.name) === (k === 'L'));
      const f = mid ? wpos(mid).sub(wpos(hand)) : wpos(hand).sub(wpos(b[k].fore));
      f.normalize();
      const p = down.clone().addScaledVector(f, -down.dot(f)).normalize();
      const inv = hand.getWorldQuaternion(new Q()).invert();
      b[k].fLocal = f.clone().applyQuaternion(inv);
      b[k].pLocal = p.clone().applyQuaternion(inv);
      if (this.palmsUp) b[k].pLocal.negate();
      for (const bone of fingerBones) {
        if (isLeft(bone.name) !== (k === 'L')) continue;
        const child = bone.children.find((c) => c.isBone);
        const dir = (child ? wpos(child).sub(wpos(bone)) : wpos(bone).sub(wpos(bone.parent))).normalize();
        const axis = new V3().crossVectors(dir, p);
        if (axis.lengthSq() < 1e-6) continue;
        axis.normalize().applyQuaternion(bone.getWorldQuaternion(new Q()).invert());
        this.fingers[k].push({ bone, axis, amount: /thumb/i.test(bone.name) ? 0.35 : 1 });
      }
    }

    this.rest = [];
    const posed = new Set(need);
    for (const k of ['L', 'R']) for (const f of this.fingers[k]) posed.add(f.bone);
    for (const bone of posed) this.rest.push([bone, bone.quaternion.clone()]);
    this.ready = true;
  }

  /**
   * Models without a usable skeleton (Steve, SpongeBob, WALL-E, a house…):
   * scaled to the roster height, then either standing at the table (the stool
   * is hidden) or sitting on the stool. The whole model turns, leans and
   * topples instead of individual limbs.
   */
  setupStatic(model) {
    const e = this.entry;
    const pose = e.pose || 'stand';
    const holder = new THREE.Group(); // pivot at the model's bottom centre
    holder.add(model);
    // A skeleton we don't animate can still deform the mesh badly (Maxwell's rest
    // pose doesn't match his mesh): show skinned meshes as plain meshes.
    const skinned = [];
    model.traverse((o) => { if (o.isSkinnedMesh) skinned.push(o); });
    if (e.bake) { model.updateMatrixWorld(true); skinned.forEach((o) => o.skeleton.update()); }
    for (const o of skinned) {
      // bake: the mesh only looks right with its skeleton applied (Niko): apply
      // the rest pose to every vertex once, then keep it as a plain mesh
      let geo = o.geometry;
      if (e.bake) {
        geo = geo.clone();
        const p = geo.attributes.position, v = new V3();
        // per vertex: the bone-weighted skin matrix, applied to the position and
        // the normal (fresh float buffers: compressed exports store them as
        // normalised integers, which would clip the baked values)
        const n = geo.attributes.normal, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
        const bones = o.skeleton.bones.map((b, j) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, o.skeleton.boneInverses[j]));
        const pos = new Float32Array(p.count * 3), nor = n ? new Float32Array(p.count * 3) : null;
        const M = new THREE.Matrix4(), N = new THREE.Matrix3();
        for (let i = 0; i < p.count; i++) {
          M.elements.fill(0);
          for (let k = 0; k < 4; k++) {
            const w = sw.getComponent(i, k);
            if (!w) continue;
            const e = bones[si.getComponent(i, k)].elements;
            for (let q = 0; q < 16; q++) M.elements[q] += e[q] * w;
          }
          M.premultiply(o.bindMatrixInverse).multiply(o.bindMatrix);
          v.fromBufferAttribute(p, i).applyMatrix4(M).toArray(pos, i * 3);
          if (n) v.fromBufferAttribute(n, i).applyMatrix3(N.setFromMatrix4(M)).normalize().toArray(nor, i * 3);
        }
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        if (n) geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); else geo.computeVertexNormals();
        geo.deleteAttribute('skinIndex'); geo.deleteAttribute('skinWeight');
      }
      const m = new THREE.Mesh(geo, o.material);
      m.name = o.name;
      m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale);
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
      o.parent.add(m);
      o.removeFromParent();
    }
    // T-posed exports: bring the arms down to the sides
    if (e.tpose) lowerArms(model, typeof e.tpose === 'number' ? e.tpose : 78, e.elbow || 0, e.shoulder || 0);
    let seat = null;
    if (pose === 'sit') seat = sitDown(model, e.hip || 0.48, e.knee || 0.26); // bend at hips and knees
    model.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(model, true);
    const size = box.getSize(new V3());
    const cx = (box.min.x + box.max.x) / 2;
    let s, h, baseY, headY, chestY;
    if (seat) {
      // standing height decides the scale; the hips rest on the stool
      s = (e.height || 1.8) / Math.max(seat.H, 1e-6);
      model.position.set(-cx, -seat.hipY, -seat.cz + 0.06 / s);
      baseY = SEAT_TOP + 0.02;
      const above = (box.max.y - seat.hipY) * s; // seat to top of the head
      h = seat.H * s;
      headY = baseY + above - 0.07 * h;
      chestY = baseY + above * 0.45;
    } else {
      s = (e.height || 1.8) / Math.max(size.y, 1e-6);
      model.position.set(-cx, -box.min.y, -(box.min.z + box.max.z) / 2);
      h = size.y * s;
      baseY = pose === 'seat' ? SEAT_TOP : 0;
      headY = baseY + h * (pose === 'stand' ? 0.9 : 0.8);
      chestY = baseY + h * 0.5;
    }
    holder.scale.setScalar(s);
    this.wrap.add(holder);
    this.holder = holder;
    const depth = size.z * s;
    this.static = {
      pose, h, baseY,
      baseZ: pose === 'stand' ? 0.05 : -(e.back || 0), // back: sit further from the table
      yaw0: THREE.MathUtils.degToRad(e.yaw || 0),
      head: new V3(0, headY, seat ? 0.06 : Math.min(depth * 0.35, 0.12)),
    };
    this.hidesStool = pose === 'stand';
    this.wrap.position.set(0, baseY, this.static.baseZ);
    this.wrap.rotation.set(0, this.static.yaw0, 0);
    // cards float in front of the body, backs to the table
    this.fan.position.set(0, Math.max(0.94, chestY), 0.3);
    this.fan.rotation.set(-0.25, 0, 0);
    this.baseQuat = this.wrap.quaternion.clone();
    this.ready = true;
  }

  updateStatic(t, dt) {
    const st = this.static;
    if (this.fall) {
      // topple backwards off the stool / onto the floor, a little to one side
      this.fall.t += Math.min(dt, 0.05);
      const k = Math.min(1, (this.fall.t / 0.75) ** 2);
      const bounce = this.fall.t > 0.75 ? Math.max(0, Math.sin((this.fall.t - 0.75) * 14) * 0.06 * Math.exp(-(this.fall.t - 0.75) * 6)) : 0;
      this.wrap.rotation.set(-k * 1.45 + bounce, st.yaw0 + this.fall.side * k * 0.35, this.fall.side * k * 0.25);
      this.wrap.position.set(this.fall.side * k * 0.15, lerp(st.baseY, 0.02, k), st.baseZ + k * 0.25);
      return;
    }
    this.lean = lerp(this.lean, this.leanWant, damp(7, dt));
    this.recoil = Math.max(0, this.recoil - dt * 1.4);
    // turn the whole body toward what it looks at (players: their view)
    let wantYaw;
    if (this.angles) wantYaw = THREE.MathUtils.clamp(this.angles.yaw * 0.6, -0.7, 0.7);
    else {
      const local = this.group.worldToLocal(this.look.clone());
      wantYaw = THREE.MathUtils.clamp(Math.atan2(local.x, local.z) * 0.5, -0.5, 0.5);
    }
    this.yaw = lerp(this.yaw, wantYaw, damp(5, dt));
    // no head bone: the whole model tips forward / back with the player's view
    // (relative to the usual look down at the table, pitch -0.45)
    const wantPitch = this.angles ? THREE.MathUtils.clamp(-(this.angles.pitch + 0.45) * 0.35, -0.22, 0.22) : 0;
    this.pitch = lerp(this.pitch, wantPitch, damp(5, dt));
    const jitter = t < this.nervousUntil ? Math.sin(t * 34) * 0.025 : 0;
    const nod = t < this.nodUntil ? Math.sin((this.nodUntil - t) * 12) * 0.06 : 0;
    const breathe = Math.sin(t * 1.6 + this.phase);
    const recoil = Math.sin(Math.min(this.recoil, 1) * Math.PI) * 0.1;
    this.wrap.rotation.set(this.lean * 0.14 - recoil + nod + this.pitch, st.yaw0 + this.yaw, jitter);
    this.wrap.position.set(0, st.baseY + breathe * 0.004, st.baseZ);
    // the "hand" is invisible: whatever it holds (a glass) floats to the goal
    const want = new V3();
    const mode = this.rightMode;
    if (mode === 'grip' || mode === 'point') want.copy(this.rightCustom);
    else if (mode === 'reach') want.set(0, 0.93, 0.8);
    else want.set(-0.2, 0.84, 0.4);
    this.rightGoal.lerp(want, damp(mode === 'rest' ? 6 : 11, dt));
  }

  // --------------------------------------------------------------- controls
  setCount(n) {
    this.fanCards.forEach((p, i) => {
      p.visible = i < n;
      p.rotation.z = -(i - (n - 1) / 2) * 0.2;
    });
  }

  /** 'rest' | 'fan' | 'reach' | 'grip' (with a world-space target) | 'point' (world target) */
  setRight(mode, worldTarget = null) {
    this.rightMode = mode;
    if (worldTarget) this.rightCustom.copy(this.group.worldToLocal(worldTarget.clone()));
  }

  setExpr(name, seconds = 2) {
    if (name === 'nervous') this.nervousUntil = this.time + Math.min(seconds, 3);
    else if (name === 'shock') this.recoil = 1;
    else if (name === 'happy') this.nodUntil = this.time + 1.2;
  }

  setOut(out) { this.fan.visible = !out && !this.firstPerson; }

  /** Local player: hide the head (the camera sits there) and the card backs. */
  setFirstPerson(on) {
    this.firstPerson = on;
    this.holdOverride = null;
    this.fan.visible = !on;
    const apply = () => { if (this.b) this.b.head.scale.setScalar(on ? 0.001 : 1); };
    if (this.ready) apply(); else this.loaded.then(apply);
  }

  setAngles(yaw, pitch) {
    if (!this.angles) this.angles = { yaw: 0, pitch: 0 };
    this.angles.yaw = THREE.MathUtils.clamp(yaw, -1.7, 1.7);
    this.angles.pitch = THREE.MathUtils.clamp(pitch, -1.1, 0.9);
  }

  /** Where the eyes are (world), for the first-person camera. */
  getEye(target) {
    if (!this.ready) return this.group.localToWorld(target.set(0, 1.36, 0.05));
    if (this.static) return this.group.localToWorld(target.copy(this.static.head).add(new V3(0, 0.02, 0.08)));
    wpos(this.b.head, target);
    const gq = this.group.getWorldQuaternion(new Q());
    return target.add(new V3(0, 0.085, 0.07).applyQuaternion(gq));
  }

  reset() {
    this.ragdoll = null;
    this.fall = null;
    if (this.static) {
      this.wrap.rotation.set(0, this.static.yaw0, 0);
      this.wrap.position.set(0, this.static.baseY, this.static.baseZ);
    }
    this.angles = null;
    this.twist = 0;
    this.lean = this.leanWant = this.recoil = 0;
    this.rightMode = 'rest';
    this.setOut(false);
    if (this.baseQuat) this.wrap.quaternion.copy(this.baseQuat);
  }

  /** world position of the face (name tag anchor / where a glass goes) */
  getHead(target) {
    if (this.ready && this.static) {
      // follows the topple: the head point is carried by the model
      const p = this.static.head.clone();
      p.y -= this.static.baseY; p.z -= this.static.baseZ; // relative to the pivot
      return this.wrap.localToWorld(p);
    }
    if (this.ready) { wpos(this.b.head, target); target.y += 0.1; return target; }
    return this.group.localToWorld(target.set(0, 1.3, 0));
  }

  /** world position of the mouth */
  getMouth(target) {
    if (!this.ready) return this.getHead(target);
    if (this.static) return this.group.localToWorld(target.copy(this.static.head).add(new V3(0, -0.06, 0.14)));
    wpos(this.b.head, target);
    target.y += 0.045;
    return target.addScaledVector(new V3(0, 0, 1).applyQuaternion(this.group.getWorldQuaternion(new Q())), 0.11);
  }

  /** where something held in the right hand sits (world) */
  getGrip(target) {
    if (!this.ready) return this.fan.getWorldPosition(target);
    if (this.static) return this.group.localToWorld(target.copy(this.rightGoal));
    const hand = this.b.R.hand, hq = hand.getWorldQuaternion(new Q());
    wpos(hand, target);
    return target.addScaledVector(this.b.R.fLocal.clone().applyQuaternion(hq), 0.075)
      .addScaledVector(this.b.R.pLocal.clone().applyQuaternion(hq), 0.035);
  }

  // ---------------------------------------------------------------- ragdoll
  /** Go limp and fall off the stool. `push` is a character-space shove. */
  startRagdoll(push = new V3(Math.random() < 0.5 ? -1 : 1, 0, -0.5)) {
    if (!this.ready || this.ragdoll || this.fall) return;
    this.setOut(true);
    if (this.static) { this.fall = { t: 0, side: Math.sign(push.x) || 1 }; return; }
    const b = this.b;
    const P = {};
    const add = (name, bone, r, lift = 0) => {
      const p = this.group.worldToLocal(wpos(bone));
      p.y += lift;
      P[name] = { p, prev: p.clone(), r };
    };
    for (const k of ['L', 'R']) {
      add('hip' + k, b[k].upleg, 0.1); add('sh' + k, b[k].arm, 0.08);
      add('el' + k, b[k].fore, 0.05); add('ha' + k, b[k].hand, 0.04);
      add('kn' + k, b[k].leg, 0.06); add('ft' + k, b[k].foot, 0.05);
    }
    add('head', b.head, 0.11, 0.09);
    const links = [];
    const link = (x, y, stiff = 1) => links.push([P[x], P[y], P[x].p.distanceTo(P[y].p), stiff]);
    link('hipL', 'hipR'); link('shL', 'shR'); link('hipL', 'shL'); link('hipR', 'shR'); link('hipL', 'shR'); link('hipR', 'shL');
    link('head', 'shL'); link('head', 'shR'); link('head', 'hipL', 0.5); link('head', 'hipR', 0.5);
    for (const k of ['L', 'R']) { link('sh' + k, 'el' + k); link('el' + k, 'ha' + k); link('hip' + k, 'kn' + k); link('kn' + k, 'ft' + k); }
    // keep limbs from folding flat through themselves
    for (const k of ['L', 'R']) { link('sh' + k, 'ha' + k, 0.04); link('hip' + k, 'ft' + k, 0.04); link('kn' + k, 'sh' + k, 0.03); }

    const h = 1 / 120;
    push.normalize();
    for (const part of Object.values(P)) {
      const w = THREE.MathUtils.clamp((part.p.y - 0.3) / 0.9, 0, 1.3); // the top goes first
      const v = new V3(push.x * 1.9 * w, 0.6 * w, push.z * 1.9 * w - 0.2);
      part.prev.copy(part.p).addScaledVector(v, -h);
    }
    this.ragdoll = { P, links, h, acc: 0, age: 0, plus: b.L.s > 0 ? 'L' : 'R' };
  }

  stepRagdoll(dt) {
    const rd = this.ragdoll;
    rd.age += dt;
    if (rd.age > 9) return; // asleep
    rd.acc += Math.min(dt, 0.05);
    const TABLE_Z = 1.24, TABLE_R = 0.87, TABLE_TOP = 0.8, SEAT_R = 0.2, SEAT_TOP = 0.535;
    while (rd.acc >= rd.h) {
      rd.acc -= rd.h;
      for (const part of Object.values(rd.P)) {
        const { p, prev } = part;
        const vx = (p.x - prev.x) * 0.992, vy = (p.y - prev.y) * 0.992, vz = (p.z - prev.z) * 0.992;
        prev.copy(p);
        p.x += vx; p.y += vy - 9.81 * rd.h * rd.h; p.z += vz;
      }
      for (let it = 0; it < 8; it++) {
        for (const [A, B, len, stiff] of rd.links) {
          _a.subVectors(B.p, A.p);
          const d = _a.length() || 1e-6;
          _a.multiplyScalar(((d - len) / d) * 0.5 * stiff);
          A.p.add(_a); B.p.sub(_a);
        }
        for (const part of Object.values(rd.P)) {
          const { p, prev, r } = part;
          const rest = (y, grip) => { p.y = y; prev.x = lerp(prev.x, p.x, grip); prev.z = lerp(prev.z, p.z, grip); if (prev.y < p.y) prev.y = lerp(prev.y, p.y, 0.6); };
          if (p.y < r) rest(r, 0.35);
          // stool seat: slide off the top, never pass through the side
          const ds = Math.hypot(p.x, p.z);
          if (ds < SEAT_R + r && p.y < SEAT_TOP + r && p.y > SEAT_TOP - 0.09) {
            if (prev.y >= SEAT_TOP + r - 0.04) rest(SEAT_TOP + r, 0.04);
            else { const k = (SEAT_R + r) / (ds || 1e-6); p.x *= k; p.z *= k; }
          }
          // table: land on top or get pushed back out from under the rim
          const tz = p.z - TABLE_Z, dtb = Math.hypot(p.x, tz);
          if (dtb < TABLE_R + r && p.y < TABLE_TOP + r && p.y > 0.68) {
            if (prev.y >= TABLE_TOP + r - 0.04) rest(TABLE_TOP + r, 0.3);
            else { const k = (TABLE_R + r) / (dtb || 1e-6); p.x *= k; p.z = TABLE_Z + tz * k; }
          }
        }
      }
    }
  }

  poseRagdoll() {
    const b = this.b, rd = this.ragdoll, P = rd.P;
    const gq = this.group.getWorldQuaternion(new Q());
    const W = (v) => v.clone().applyQuaternion(gq);
    const minus = rd.plus === 'L' ? 'R' : 'L';
    const midSh = P.shL.p.clone().add(P.shR.p).multiplyScalar(0.5);
    const midHip = P.hipL.p.clone().add(P.hipR.p).multiplyScalar(0.5);
    const right = P['sh' + rd.plus].p.clone().sub(P['sh' + minus].p).normalize();
    const up = midSh.clone().sub(midHip);
    up.addScaledVector(right, -up.dot(right)).normalize();
    const fwd = new V3().crossVectors(right, up);
    this.wrap.quaternion.setFromRotationMatrix(_m.makeBasis(right, up, fwd)).multiply(this.baseQuat);
    this.wrap.updateMatrixWorld(true);
    const cur = this.group.worldToLocal(wpos(b.L.upleg)).add(this.group.worldToLocal(wpos(b.R.upleg))).multiplyScalar(0.5);
    this.wrap.position.add(midHip.sub(cur));
    this.wrap.updateMatrixWorld(true);
    for (const k of ['L', 'R']) {
      aim(b[k].upleg, b[k].leg, W(P['kn' + k].p.clone().sub(P['hip' + k].p).normalize()));
      aim(b[k].leg, b[k].foot, W(P['ft' + k].p.clone().sub(P['kn' + k].p).normalize()));
      aim(b[k].arm, b[k].fore, W(P['el' + k].p.clone().sub(P['sh' + k].p).normalize()));
      aim(b[k].fore, b[k].hand, W(P['ha' + k].p.clone().sub(P['sh' + k].p.clone().lerp(P['el' + k].p, 1)).normalize()));
      for (const f of this.fingers[k]) f.bone.quaternion.multiply(_q.setFromAxisAngle(f.axis, 0.3 * f.amount));
    }
    // head lolls toward where the head particle went
    const headDir = P.head.p.clone().sub(midSh).normalize();
    spin(b.head, new Q().slerp(new Q().setFromUnitVectors(W(up), W(headDir)), 0.9));
  }

  // ------------------------------------------------------------------ frame
  update(t, dt) {
    this.time = t;
    if (!this.ready) return;
    if (this.static) return this.updateStatic(t, dt);
    const b = this.b;
    for (const [bone, q] of this.rest) bone.quaternion.copy(q);

    if (this.ragdoll) {
      this.stepRagdoll(dt);
      this.poseRagdoll();
      return;
    }

    this.wrap.quaternion.copy(this.baseQuat);
    this.wrap.updateMatrixWorld(true);
    const gq = this.group.getWorldQuaternion(new Q());
    const D = (x, y, z) => new V3(x, y, z).normalize().applyQuaternion(gq);
    const toWorld = (v) => this.group.localToWorld(v.clone());
    const breathe = Math.sin(t * 1.6 + this.phase);
    const sway = Math.sin(t * 0.45 + this.phase * 1.7);

    this.lean = lerp(this.lean, this.leanWant, damp(7, dt));
    this.recoil = Math.max(0, this.recoil - dt * 1.4);
    const recoil = Math.sin(Math.min(this.recoil, 1) * Math.PI) * 0.16;

    // legs: seated, feet shifting a little (or straight down for the bartender)
    for (const k of ['L', 'R']) {
      const s = b[k].s;
      if (this.standing) {
        aim(b[k].upleg, b[k].leg, D(s * 0.03, -1, 0.02));
        aim(b[k].leg, b[k].foot, D(0, -1, 0.03));
      } else {
        aim(b[k].upleg, b[k].leg, D(s * 0.14 + sway * 0.01, -0.06, 1));
        aim(b[k].leg, b[k].foot, D(0, -1, 0.1 + sway * 0.03 * s));
      }
    }
    if (this.standing && !this.legLen) {
      const k = b.L;
      this.legLen = wpos(k.upleg).distanceTo(wpos(k.leg)) + wpos(k.leg).distanceTo(wpos(k.foot));
    }
    // torso; a human player looking far to the side turns the shoulders too
    aim(b.spine, b.head, D(sway * 0.025, 1, 0.05 + this.lean * 0.3 - recoil + breathe * 0.006));
    const twistWant = this.angles ? THREE.MathUtils.clamp(this.angles.yaw * 0.4, -0.55, 0.55) : 0;
    this.twist = lerp(this.twist, twistWant, damp(8, dt));
    if (Math.abs(this.twist) > 1e-4) spin(b.spine, _q.setFromAxisAngle(D(0, 1, 0), this.twist));

    // sit the hips on the stool before solving the arms against fixed targets
    const hips = this.group.worldToLocal(wpos(b.hips));
    this.wrap.position.x -= hips.x;
    this.wrap.position.y += (this.standing ? this.legLen + 0.08 : 0.64) - hips.y; // standing: feet on the floor
    this.wrap.position.z += -0.04 - hips.z;
    this.wrap.updateMatrixWorld(true);

    // left hand holds the fan in front of the chest
    const sL = b.L.s, sR = b.R.s;
    // first person: the left hand goes to wherever the world put your face-up cards
    // bartender: both hands rest on the counter top in front (STAND_HANDS)
    const hold = this.holdOverride
      ? this.holdOverride.clone()
      : this.standing ? new V3(sL * 0.24, 1.1 + breathe * 0.003, 0.34)
      : new V3(sL * ((this.entry.hold && this.entry.hold.x) ?? 0.1) + sway * 0.006, ((this.entry.hold && this.entry.hold.y) ?? 0.985) + breathe * 0.004, 0.33 + this.lean * 0.05);
    ik(b.L.arm, b.L.fore, b.L.hand, toWorld(hold), D(sL * 0.6, -1, -0.25));
    this.orientHand('L', D(-sL * 0.3, 0.9, 0.3), D(-sL * 0.25, -0.2, -1));
    this.curl('L', 0.55);

    // right hand: rests on the table edge, picks a card, lays it, lifts a glass…
    const want = new V3();
    const mode = this.rightMode;
    if (mode === 'fan') want.copy(hold).add(new V3(sR * 0.07, 0.07, 0.03));
    else if (mode === 'reach') want.set(sR * 0.04, 0.93, 0.8);
    else if (mode === 'grip' || mode === 'point') want.copy(this.rightCustom);
    else if (this.standing) want.set(sR * 0.24, 1.1, 0.34);
    else if (this.firstPerson) want.set(sR * 0.27, 0.8, 0.28); // resting low, out of your face
    else want.set(sR * 0.2 + sway * 0.004, 0.835, 0.4);
    this.rightGoal.lerp(want, damp(mode === 'rest' ? 6 : 11, dt));
    ik(b.R.arm, b.R.fore, b.R.hand, toWorld(this.rightGoal), D(sR * 0.7, -1, -0.3));
    const pose = HAND_POSE[mode] || HAND_POSE.rest;
    const k2 = damp(10, dt);
    if (mode === 'point') {
      // fingers along the arm
      const armDir = this.group.worldToLocal(wpos(b.R.hand)).sub(this.group.worldToLocal(wpos(b.R.fore))).normalize();
      this.handF.lerp(armDir, k2);
    } else this.handF.lerp(_a.set(pose.f[0] * sR, pose.f[1], pose.f[2]), k2);
    this.handP.lerp(_b.set(pose.p[0] * sR, pose.p[1], pose.p[2]), k2);
    this.curlR = lerp(this.curlR, pose.curl, k2);
    this.orientHand('R', D(this.handF.x, this.handF.y, this.handF.z), D(this.handP.x, this.handP.y, this.handP.z));
    this.curl('R', this.curlR);

    // head: follow whoever is acting, glance down at the cards, nod, twitch
    let wantYaw, wantPitch, pitchGain = 0.55;
    if (this.angles) {
      // the shoulders already took part of the turn
      wantYaw = THREE.MathUtils.clamp(this.angles.yaw - this.twist, -1.15, 1.15);
      wantPitch = THREE.MathUtils.clamp(-this.angles.pitch, -0.6, 0.85);
      pitchGain = 1;
    } else {
      const local = this.group.worldToLocal(this.look.clone());
      const headL = this.group.worldToLocal(wpos(b.head));
      wantYaw = THREE.MathUtils.clamp(Math.atan2(local.x, local.z), -1.0, 1.0);
      const flat = Math.hypot(local.x - headL.x, local.z - headL.z);
      wantPitch = THREE.MathUtils.clamp(Math.atan2(headL.y + 0.1 - local.y, Math.max(flat, 0.05)), -0.3, 0.75);
    }
    const rate = this.firstPerson ? 30 : this.angles ? 9 : 5;
    this.yaw = lerp(this.yaw, wantYaw, damp(rate, dt));
    this.pitch = lerp(this.pitch, wantPitch, damp(rate * 0.8, dt));
    const jitter = t < this.nervousUntil ? Math.sin(t * 34) * 0.035 : 0;
    const nod = t < this.nodUntil ? Math.sin((this.nodUntil - t) * 12) * 0.12 : 0;
    const idle = this.angles ? 0 : Math.sin(t * 0.8 + this.phase) * 0.02;
    spin(b.head, _q.setFromAxisAngle(D(0, 1, 0), this.yaw + jitter));
    // pitch about the head's own sideways axis after the turn
    const sideAxis = D(1, 0, 0).applyAxisAngle(D(0, 1, 0), this.yaw + this.twist);
    spin(b.head, _q.setFromAxisAngle(sideAxis, this.pitch * pitchGain + nod + idle));

    // the fan sits in the left hand, backs to the table
    const hq = b.L.hand.getWorldQuaternion(new Q());
    const F = b.L.fLocal.clone().applyQuaternion(hq), Pm = b.L.pLocal.clone().applyQuaternion(hq);
    const at = wpos(b.L.hand).addScaledVector(F, 0.05).addScaledVector(Pm, 0.03);
    this.fan.position.copy(this.group.worldToLocal(at));
    const gInv = gq.clone().invert();
    const upL = F.clone().applyQuaternion(gInv).lerp(new V3(0, 1, 0), 0.55).normalize();
    const zL = Pm.clone().applyQuaternion(gInv).negate().lerp(new V3(0, 0.25, 1), 0.5);
    zL.addScaledVector(upL, -zL.dot(upL)).normalize();
    this.fan.quaternion.setFromRotationMatrix(_m.makeBasis(new V3().crossVectors(upL, zL), upL, zL));
  }

  /** Turn a hand so its fingers point along `f` and its palm faces `p` (world). */
  orientHand(k, f, p) {
    const hand = this.b[k].hand, hq = hand.getWorldQuaternion(new Q());
    const now = frameQuat(this.b[k].fLocal.clone().applyQuaternion(hq), this.b[k].pLocal.clone().applyQuaternion(hq));
    spin(hand, frameQuat(f, p).multiply(now.invert()));
  }

  curl(k, amount) {
    for (const f of this.fingers[k]) f.bone.quaternion.multiply(_q.setFromAxisAngle(f.axis, amount * f.amount));
  }
}
