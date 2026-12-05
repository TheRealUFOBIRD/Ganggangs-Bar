// The bar radio: plays the songs in assets/music in random order, quietly,
// from the radio's position in the room (3D audio), slightly muffled like an
// old speaker. Browsers only allow sound after a click or key press, so
// start() is called from the first user gesture.
import * as THREE from 'three';

const VOLUME = 0.22; // background level

export class Radio {
  constructor(world) {
    this.world = world;
    this.list = [];
    this.order = [];
    this.on = true;
    this.started = false;
    this.onTrack = () => {};
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.crossOrigin = 'anonymous';
    this.audio.addEventListener('ended', () => this.next());
    this.audio.addEventListener('error', () => setTimeout(() => this.next(), 1500));
    this.level = 0;
    // the song list is a static file (works on GitHub Pages): { file, title } per song
    this.load = fetch('assets/music/playlist.json').then((r) => r.json())
      .then((list) => { this.list = list.map((e) => ({ url: `assets/music/${encodeURIComponent(e.file)}`, title: e.title })); })
      .catch(() => {});
  }

  /** Must run inside a user gesture. Shares the AudioContext with the sound effects. */
  async start(ctx) {
    if (this.started || !ctx) return;
    this.started = true;
    await this.load;
    if (!this.list.length) return;
    this.ctx = ctx;
    const src = ctx.createMediaElementSource(this.audio);
    // old speaker: no deep bass, no crisp highs
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 120;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200; lp.Q.value = 0.4;
    this.panner = new PannerNode(ctx, {
      panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1.6, rolloffFactor: 0.8, maxDistance: 20,
    });
    this.gain = ctx.createGain();
    this.gain.gain.value = this.on ? VOLUME * 2 * (this.volume ?? 0.5) : 0;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.bins = new Uint8Array(this.analyser.frequencyBinCount);
    src.connect(hp).connect(lp).connect(this.panner).connect(this.gain).connect(ctx.destination);
    lp.connect(this.analyser);
    const p = world2pos(this.world);
    this.setPos(this.panner, p);
    if (this.active) this.next(); // in the menu it stays silent until a game starts
  }

  /** Music only plays during a game: true when the game screen opens, false back in the menu. */
  setActive(active) {
    this.active = active;
    if (!this.started || !this.list.length || !this.ctx) return;
    if (!active) { this.audio.pause(); return; }
    if (!this.audio.getAttribute('src')) this.next();
    else this.audio.play().catch(() => {});
  }

  setPos(node, p) {
    if (node.positionX) { node.positionX.value = p.x; node.positionY.value = p.y; node.positionZ.value = p.z; } else node.setPosition(p.x, p.y, p.z);
  }

  next() {
    if (!this.list.length) return;
    if (!this.order.length) {
      this.order = this.list.map((_, i) => i);
      for (let i = this.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [this.order[i], this.order[j]] = [this.order[j], this.order[i]]; }
    }
    const song = this.list[this.order.pop()];
    this.audio.src = song.url;
    this.audio.play().then(() => this.onTrack(song.title)).catch(() => {});
  }

  setOn(on) {
    this.on = on;
    this.applyGain();
  }

  /** 0..1 from the options menu; 0.5 is the default background level. */
  setVolume(v) {
    this.volume = v;
    this.applyGain();
  }

  applyGain() {
    if (!this.gain) return;
    const v = this.on ? VOLUME * 2 * (this.volume ?? 0.5) : 0;
    this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.15);
  }

  /** Call every frame: moves the listener with the camera and drives the dial glow. */
  update() {
    if (!this.ctx) return;
    const cam = this.world.camera, L = this.ctx.listener;
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    if (L.positionX) {
      L.positionX.value = cam.position.x; L.positionY.value = cam.position.y; L.positionZ.value = cam.position.z;
      L.forwardX.value = f.x; L.forwardY.value = f.y; L.forwardZ.value = f.z;
      L.upX.value = u.x; L.upY.value = u.y; L.upZ.value = u.z;
    } else {
      L.setPosition(cam.position.x, cam.position.y, cam.position.z);
      L.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z);
    }
    this.analyser.getByteFrequencyData(this.bins);
    let s = 0;
    for (let i = 2; i < 24; i++) s += this.bins[i];
    const lvl = this.on && !this.audio.paused ? s / (22 * 255) : 0;
    this.level += (lvl - this.level) * 0.25;
    this.world.setRadioLevel(this.level);
  }
}

function world2pos(world) { return world.radioPos; }
