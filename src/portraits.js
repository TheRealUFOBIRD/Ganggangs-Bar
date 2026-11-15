// Developer tool: renders a profile picture of every character in
// src/roster.js and saves it to assets/portraits/<id>.png.
// Run the server with GG_DEV=1 and open index.html?portraits=1 (or
// ?portraits=<id> for one character). Normal players never load this path.
import * as THREE from 'three';
import { ROSTER } from './roster.js';

export async function makePortraits(world, only = null, log = console.log) {
  const SIZE = 256;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  scene.environment = world.scene.environment;
  scene.environmentIntensity = 0.5;
  scene.add(new THREE.HemisphereLight(0xfff1e0, 0x2a1820, 1.2));
  const key = new THREE.DirectionalLight(0xffe2c0, 2.6); key.position.set(1.2, 2.4, 2.5); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9fd8ff, 1.4); rim.position.set(-2, 1.8, -1.5); scene.add(rim);
  const cam = new THREE.PerspectiveCamera(28, 1, 0.02, 20);

  const done = [];
  for (let i = 0; i < ROSTER.length; i++) {
    const e = ROSTER[i];
    if (only && e.id !== only) continue;
    const c = world.getChar(i);
    await c.loaded;
    if (!c.ready) { log(`skip ${e.id}: not loaded`); continue; }
    const parent = c.group.parent;
    const pos = c.group.position.clone(), rot = c.group.rotation.clone();
    c.group.removeFromParent();
    c.group.position.set(0, 0, 0); c.group.rotation.set(0, 0, 0);
    c.reset(); c.setCount(0); c.setFirstPerson(false);
    c.look.set(0, 1.25, 3);
    c.holdOverride = new THREE.Vector3(0.15, 0.72, 0.22); // hands low, out of the shot
    c.setAngles(0, (e.portrait && e.portrait.pitch) || 0); // face the camera (pitch > 0 lifts the chin)
    scene.add(c.group);
    for (let k = 0; k < 40; k++) c.update(k * 0.05, 0.05); // settle into the seated pose
    scene.updateMatrixWorld(true);

    // frame the face (rigged) or the top of the model (static)
    const head = c.getHead(new THREE.Vector3());
    let dist = 0.62, target = head.clone().add(new THREE.Vector3(0, -0.06, 0));
    if (c.static && c.static.pose === 'sit') {
      // seated human shape: the head is far below 84% of the standing height
      dist = THREE.MathUtils.clamp(c.static.h * 0.42, 0.6, 1.8);
      target = head.clone().add(new THREE.Vector3(0, -0.04, 0));
    } else if (c.static) {
      const h = c.static.h;
      dist = THREE.MathUtils.clamp(h * (c.static.pose === 'seat' ? 1.5 : 0.42), 0.6, 1.8);
      target = c.group.localToWorld(new THREE.Vector3(0, c.static.baseY + h * (c.static.pose === 'seat' ? 0.55 : 0.84), 0));
    }
    let up = 0.08;
    if (e.portrait) { target.y += e.portrait.y || 0; dist = e.portrait.dist || dist; if (e.portrait.up != null) up = e.portrait.up; }
    cam.position.copy(target).add(new THREE.Vector3(0.12 * dist, up * dist, dist));
    cam.lookAt(target);
    renderer.render(scene, cam);
    const data = renderer.domElement.toDataURL('image/png');
    const r = await fetch(`api/dev/portrait?id=${e.id}`, { method: 'POST', body: data });
    log(`${e.id}: ${r.ok ? 'saved' : 'FAILED ' + r.status}`);
    done.push(e.id);

    c.holdOverride = null;
    c.angles = null;
    scene.remove(c.group);
    c.group.position.copy(pos); c.group.rotation.copy(rot);
    if (parent) parent.add(c.group);
  }
  renderer.dispose();
  return done;
}
