// Sound effects: synthesised with WebAudio, plus a few recorded clips in assets/sfx.

// Voice lines for whoever has to drink after a liar call:
// CAUGHT_LINES when the liar was caught (assets/sfx/caught/*.mp3),
// WRONG_LINES when the caller accused someone who told the truth (assets/sfx/wrong/*.mp3).
export const CAUGHT_LINES = [
  'next-time-you-are-dead', 'i-hate-you', 'damn-i-was-wrong', 'i-should-not-have-lied', 'man-this-is-fucked-up',
  'well-i-better-dont-die', 'marquis-is-black', 'why-am-i-so-bad', 'man-fuck-this-shit', 'i-hate-this-game',
  'ah-shit-here-we-go-again', 'guess-ill-die', 'i-dont-wanna-feed-it-no-more', 'man-for-fucks-sake', 'man-i-dont-wanna-die',
  'oh-fuck-im-cooked', 'this-is-all-olis-fault', 'well-see-you-in-hell-guys', 'what-a-snitch',
];
export const WRONG_LINES = [
  'man-fuck-this-shit', 'i-hate-this-game', 'next-time-you-are-dead', 'why-you-decieve-me-man',
  'wait-he-didnt-lie', 'man-this-is-fucked-up', 'well-i-better-dont-die', 'guess-im-not-a-besser-wisser',
  'damn-guess-he-never-lies', 'damn-i-missjudged', 'i-messed-up-big-time', 'what-i-tought-he-lied',
];
// Said by whoever drank a shot and survived (assets/sfx/survived/*.mp3).
export const SURVIVED_LINES = ['damn-that-tastes-good', 'haha-im-alive', 'haha-im-to-good-at-this', 'i-will-never-die'];
// Said by another living player when someone dies from the spiked shot (assets/sfx/died/*.mp3).
export const DIED_LINES = ['imagine-dying', 'see-you-in-heaven-brother', 'serves-you-right', 'thats-what-you-get', 'well-he-is-gone'];
// Said by whoever just laid 3 cards at once, right after their claim (assets/sfx/three/*.mp3).
export const THREE_LINES = [
  'aint-no-way', 'are-you-insane', 'crazy', 'man-you-better-call-him-out', 'now-thats-risky',
  'someone-in-here-is-lying', 'someone-is-sweating', 'three-cards-insane', 'you-are-trying-to-hard', 'you-have-a-death-wish',
];

// Loudness of all recorded voice clips (LIAR, claims, drink lines) relative to
// the sound-effects volume. Was 1.2-1.3, which was far too loud.
const VOICE = 0.4;

export class Sfx {
  constructor() { this.on = true; this.ctx = null; this.vol = 0.7; }

  /** 0..1 from the options menu (0.7 = default). */
  set volume(v) {
    this.vol = v;
    if (this.master) this.master.gain.value = v * 0.7;
  }

  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.vol * 0.7;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (!this.samples) this.loadSamples();
    return this.ctx;
  }

  /** Recorded sounds (assets/sfx). Until one has loaded, the synth version plays. */
  sampleFiles() {
    const files = { liar: 'assets/sfx/liar.mp3', outta: 'assets/sfx/outta-cards.mp3' };
    CAUGHT_LINES.forEach((f, i) => { files[`caught${i}`] = `assets/sfx/caught/${f}.mp3`; });
    WRONG_LINES.forEach((f, i) => { files[`wrong${i}`] = `assets/sfx/wrong/${f}.mp3`; });
    DIED_LINES.forEach((f, i) => { files[`died${i}`] = `assets/sfx/died/${f}.mp3`; });
    SURVIVED_LINES.forEach((f, i) => { files[`survived${i}`] = `assets/sfx/survived/${f}.mp3`; });
    THREE_LINES.forEach((f, i) => { files[`three${i}`] = `assets/sfx/three/${f}.mp3`; });
    // spoken claims: "1 King", "2 Queens", "3 Aces" ... (assets/sfx/claim/<count>-<rank>.mp3)
    for (const r of ['A', 'K', 'Q']) for (let n = 1; n <= 3; n++) files[`claim${n}${r}`] = `assets/sfx/claim/${n}-${r}.mp3`;
    // narrator at the start of each round: "Queen's table" (assets/sfx/table/<rank>.mp3)
    for (const r of ['A', 'K', 'Q']) files[`table${r}`] = `assets/sfx/table/${r}.mp3`;
    return files;
  }

  /**
   * Download every clip up front (the loading screen waits for this). They
   * are decoded once audio is allowed, at the first click. onEach(done, total).
   */
  prefetch(onEach = () => {}) {
    this.raw = {};
    const entries = Object.entries(this.sampleFiles());
    let done = 0;
    return Promise.all(entries.map(([name, url]) => fetch(url).then((r) => r.arrayBuffer())
      .then((b) => { this.raw[name] = b; }).catch(() => {})
      .finally(() => onEach(++done, entries.length))));
  }

  loadSamples() {
    this.samples = {};
    for (const [name, url] of Object.entries(this.sampleFiles())) {
      const bytes = this.raw && this.raw[name] ? Promise.resolve(this.raw[name]) : fetch(url).then((r) => r.arrayBuffer());
      bytes.then((b) => this.ctx.decodeAudioData(b))
        .then((buf) => { this.samples[name] = buf; }).catch(() => {});
    }
  }

  /**
   * The spoken claim when someone lays cards, e.g. claim(2, 'Q') says "2 Queens".
   * pos: world position of the speaker's head (null = your own voice, centred).
   */
  claim(count, rank, pos = null) {
    if (!this.on || !this.ensure()) return 0;
    this.sample(`claim${count}${rank}`, VOICE, pos);
    return this.after(`claim${count}${rank}`, 0, 0.8);
  }

  /** Seconds until clip `name`, started at `delay`, has finished (+ a short gap). */
  after(name, delay, fallback = 1.5) {
    const buf = this.samples && this.samples[name];
    return delay + (buf ? buf.duration : fallback) + 0.2;
  }

  /** "Huh, I'm outta cards" from whoever just laid their last cards. Returns when it ends. */
  outOfCards(pos = null, delay = 0) {
    if (!this.on || !this.ensure()) return delay;
    this.sample('outta', VOICE, pos, delay);
    return this.after('outta', delay);
  }

  /**
   * Someone laid 3 cards at once: another player remarks on it (index picked by
   * the server), after `delay` seconds. pos: that player's head (null = you).
   */
  threeCards(index, pos = null, delay = 0) {
    if (!this.on || !this.ensure()) return;
    this.sample(`three${index % THREE_LINES.length}`, VOICE, pos, delay);
  }

  /** Narrator announcing the new table card, e.g. table('Q') says "Queen's table". Not spatial. */
  table(rank) {
    if (!this.on || !this.ensure()) return;
    this.sample(`table${rank}`, VOICE * 1.8);
  }

  /** Comment on someone's death from another player (index from the server), after delay seconds. */
  died(index, pos = null, delay = 0) {
    if (!this.on || !this.ensure()) return;
    this.sample(`died${index % DIED_LINES.length}`, VOICE, pos, delay);
  }

  /** Relief line from whoever drank and survived. pos: their head (null = you). */
  survived(index, pos = null) {
    if (!this.on || !this.ensure()) return;
    this.sample(`survived${index % SURVIVED_LINES.length}`, VOICE, pos);
  }

  /**
   * One voice line for whoever has to drink (index picked by the caller),
   * spoken from their seat. wrongCall: the caller accused someone who told the truth.
   */
  drinker(index, wrongCall, pos = null) {
    if (!this.on || !this.ensure()) return;
    const set = wrongCall ? 'wrong' : 'caught';
    const n = wrongCall ? WRONG_LINES.length : CAUGHT_LINES.length;
    this.sample(`${set}${index % n}`, VOICE, pos);
  }

  /**
   * Play a recorded clip. With pos (a world position {x,y,z}) it comes from
   * that point in the room, heard from the camera (setListener).
   */
  sample(name, gain = 1, pos = null, delay = 0) {
    const buf = this.samples && this.samples[name];
    if (!buf) return false;
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const g = this.ctx.createGain(); g.gain.value = gain;
    if (pos) {
      const p = new PannerNode(this.ctx, {
        panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1.0, rolloffFactor: 0.9, maxDistance: 20,
        positionX: pos.x, positionY: pos.y, positionZ: pos.z,
      });
      // voices across the table are a little quieter than right in your ear; compensate a bit
      g.gain.value = gain * 1.4;
      src.connect(g).connect(p).connect(this.master);
    } else {
      src.connect(g).connect(this.master);
    }
    src.start(this.ctx.currentTime + delay);
    return true;
  }

  /** Every frame: the "ears" are where the camera is, facing where it looks. */
  setListener(camera) {
    if (!this.ctx) return;
    const L = this.ctx.listener, e = camera.matrixWorld.elements;
    const px = e[12], py = e[13], pz = e[14];
    const fx = -e[8], fy = -e[9], fz = -e[10], ux = e[4], uy = e[5], uz = e[6];
    if (L.positionX) {
      const t = this.ctx.currentTime;
      L.positionX.setValueAtTime(px, t); L.positionY.setValueAtTime(py, t); L.positionZ.setValueAtTime(pz, t);
      L.forwardX.setValueAtTime(fx, t); L.forwardY.setValueAtTime(fy, t); L.forwardZ.setValueAtTime(fz, t);
      L.upX.setValueAtTime(ux, t); L.upY.setValueAtTime(uy, t); L.upZ.setValueAtTime(uz, t);
    } else {
      L.setPosition(px, py, pz);
      L.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  tone(freq, dur, { type = 'sine', gain = 0.2, to = null, delay = 0 } = {}) {
    const c = this.ctx, t0 = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  /**
   * Filtered noise burst. attack (s): soft fade-in instead of a hard click;
   * lowpass (Hz): cuts the hiss on top, so it sounds smooth rather than scratchy.
   */
  noise(dur, { gain = 0.2, freq = 2000, q = 1, delay = 0, attack = 0, lowpass = 0 } = {}) {
    const c = this.ctx, t0 = c.currentTime + delay;
    const len = Math.floor(c.sampleRate * dur);
    const a = Math.floor(c.sampleRate * attack);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const fadeIn = a ? Math.min(1, i / a) : 1;
      const fadeOut = a ? Math.pow(1 - i / len, 2) : 1 - i / len;
      d[i] = (Math.random() * 2 - 1) * fadeIn * fadeOut;
    }
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = gain;
    let out = src.connect(f);
    if (lowpass) { const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = lowpass; lp.Q.value = 0.5; out = out.connect(lp); }
    out.connect(g).connect(this.master);
    src.start(t0);
  }

  /** pos: optional world position the sound comes from (used for spoken clips). */
  play(name, pos = null) {
    if (!this.on || !this.ensure()) return;
    switch (name) {
      // soft paper slide: low, gently faded noise (was a loud, hissy 3.2 kHz burst)
      case 'card': this.noise(0.11, { gain: 0.09, freq: 1300, q: 0.6, attack: 0.015, lowpass: 2600 }); break;
      case 'flip': this.noise(0.13, { gain: 0.1, freq: 1000, q: 0.7, attack: 0.02, lowpass: 2200 }); break;
      case 'click': this.tone(660, 0.06, { type: 'triangle', gain: 0.12 }); break;
      case 'select': this.tone(880, 0.05, { type: 'triangle', gain: 0.09 }); break;
      case 'turn': this.tone(587, 0.12, { type: 'triangle', gain: 0.14 }); this.tone(880, 0.2, { type: 'triangle', gain: 0.14, delay: 0.1 }); break;
      case 'liar':
        if (!this.sample('liar', VOICE, pos)) { this.tone(420, 0.5, { type: 'sawtooth', gain: 0.16, to: 90 }); this.noise(0.3, { gain: 0.2, freq: 500 }); }
        break;
      case 'lift': this.tone(300, 0.25, { gain: 0.06, to: 520 }); break;
      case 'gulp': for (let i = 0; i < 3; i++) this.tone(170, 0.12, { gain: 0.2, to: 90, delay: i * 0.2 }); break;
      case 'heart': for (let i = 0; i < 3; i++) { this.tone(62, 0.14, { gain: 0.5, delay: i * 0.36 }); this.tone(52, 0.16, { gain: 0.4, delay: i * 0.36 + 0.13 }); } break;
      case 'out': this.tone(196, 1.1, { type: 'sawtooth', gain: 0.18, to: 40 }); this.noise(0.6, { gain: 0.25, freq: 300 }); break;
      case 'thud': this.tone(90, 0.3, { gain: 0.5, to: 35 }); this.noise(0.12, { gain: 0.3, freq: 250 }); break;
      case 'safe': this.tone(523, 0.16, { type: 'triangle', gain: 0.14 }); this.tone(784, 0.3, { type: 'triangle', gain: 0.14, delay: 0.13 }); break;
      case 'reveal': [392, 523, 659].forEach((f, i) => this.tone(f, 0.9, { type: 'triangle', gain: 0.07, delay: i * 0.09 })); this.noise(0.5, { gain: 0.06, freq: 6000, q: 0.5 }); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', gain: 0.16, delay: i * 0.13 })); break;
      case 'lose': [392, 330, 262].forEach((f, i) => this.tone(f, 0.35, { type: 'triangle', gain: 0.16, delay: i * 0.18 })); break;
    }
  }
}
