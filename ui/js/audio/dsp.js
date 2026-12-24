// Noise cancel and voice effects. Runs on the player's own PC, on the audio thread, 128 samples at a time at 48 kHz.
const FRAME = 480;   // RNNoise works on 10 ms at a time
const AHEAD = 448;   // the smallest delay that never leaves a gap between blocks of 128 and frames of 480

/** RNNoise, a small neural network that keeps speech and removes keyboards, fans and hiss. */
export class Denoiser {
  constructor(module) {
    let mem;
    const wasm = new WebAssembly.Instance(module, { a: {
      a: (want) => { try { mem.grow(Math.ceil((want - mem.buffer.byteLength) / 65536)); return 1; } catch { return 0; } },
      b: (to, from, n) => new Uint8Array(mem.buffer).copyWithin(to, from, from + n),
    } }).exports;
    mem = this.mem = wasm.c;
    wasm.d();
    this.run = wasm.j;
    this.state = wasm.f(0);
    this.at = wasm.g(FRAME * 4);
    this.gain = 1;
    this.quiet = 0;
  }

  /** Cleans one frame in place. */
  frame(buf) {
    const io = new Float32Array(this.mem.buffer, this.at, FRAME);
    for (let i = 0; i < FRAME; i++) io[i] = buf[i] * 32768;
    const speech = this.run(this.state, this.at, this.at);
    // Clicks can leave a faint trace, so everything between words is turned down a little further.
    this.quiet = speech > 0.35 ? 0 : this.quiet + 1;
    const want = this.quiet > 25 ? 0.06 : 1, step = (want > this.gain ? 0.25 : 0.04);
    const from = this.gain, to = from + (want - from) * step * 4;
    const clean = new Float32Array(this.mem.buffer, this.at, FRAME);
    for (let i = 0; i < FRAME; i++) buf[i] = (clean[i] / 32768) * (from + (to - from) * i / FRAME);
    this.gain = to;
    return speech;
  }
}

/** One second-order filter. */
function filter(kind, hz, q = 0.707) {
  const w = 2 * Math.PI * hz / 48000, c = Math.cos(w), a = Math.sin(w) / (2 * q), n = 1 + a;
  const b = kind === 'high' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const [b0, b1, b2] = b.map((v) => v / n), a1 = -2 * c / n, a2 = (1 - a) / n;
  return (x) => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
}

/** Moves the pitch with two overlapping reads of a short delay line. */
function pitch(ratio, span = 1800) {
  const buf = new Float32Array(4096); let w = 0, p = 0;
  const read = (d) => { const at = w - d + 8192, i = Math.floor(at), f = at - i; return buf[i & 4095] * (1 - f) + buf[(i + 1) & 4095] * f; };
  return (x) => {
    buf[w & 4095] = x;
    p = (p + (1 - ratio) / span + 1) % 1;
    const q = (p + 0.5) % 1, g = Math.sin(Math.PI * p) ** 2;
    const y = read(2 + p * span) * g + read(2 + q * span) * (1 - g);
    w = (w + 1) & 4095;
    return y;
  };
}

const EFFECTS = {
  radio() {
    const hp1 = filter('high', 420), hp2 = filter('high', 420), lp1 = filter('low', 2700), lp2 = filter('low', 2700), hiss = filter('high', 900);
    let env = 0;
    return (x) => {
      const v = hp2(hp1(x)), a = Math.abs(v);
      env += (a - env) * (a > env ? 0.01 : 0.0003);
      const talk = Math.min(1, Math.max(0, env * 90 - 0.35));
      return lp2(lp1(Math.tanh(v * 7) * 0.42 + hiss(Math.random() * 2 - 1) * 0.022 * talk));
    };
  },
  deep() { const p = pitch(0.74, 2200), lp = filter('low', 5200); return (x) => lp(p(x)) * 1.2; },
  chipmunk() { const p = pitch(1.6, 1300), hp = filter('high', 180); return (x) => hp(p(x)) * 1.05; },
  robot() {
    const buf = new Float32Array(512); let i = 0, t = 0;
    return (x) => {
      t = (t + 58 / 48000) % 1;
      const ring = x * (0.35 + 0.95 * Math.sign(Math.sin(2 * Math.PI * t)) * 0.8);
      const y = ring + buf[(i - 331 + 512) & 511] * 0.55;
      buf[i] = y; i = (i + 1) & 511;
      return Math.tanh(y * 1.1) * 0.85;
    };
  },
};
export const VOICES = ['normal', ...Object.keys(EFFECTS)];

export class VoiceBox {
  constructor() { this.voice = 'normal'; this.clean = null; this.useClean = false; this.fill = 0; this.inp = new Float32Array(FRAME); this.reset(); }
  reset() { this.fill = 0; this.queue = new Float32Array(2048); this.r = 0; this.w = AHEAD; this.queue.fill(0); }

  setClean(on) { if (on !== this.useClean) { this.useClean = on; this.reset(); } }
  setVoice(v) { this.voice = EFFECTS[v] ? v : 'normal'; this.effect = EFFECTS[v]?.() || null; }

  process(input, output) {
    const n = output.length;
    if (this.useClean && this.clean) {
      for (let i = 0; i < n; i++) {
        this.inp[this.fill++] = input ? input[i] : 0;
        if (this.fill === FRAME) {
          this.clean.frame(this.inp);
          for (let k = 0; k < FRAME; k++) this.queue[(this.w + k) & 2047] = this.inp[k];
          this.w = (this.w + FRAME) & 2047; this.fill = 0;
        }
      }
      for (let i = 0; i < n; i++) { output[i] = this.queue[this.r]; this.r = (this.r + 1) & 2047; }
    } else if (input) output.set(input); else output.fill(0);
    if (this.effect) for (let i = 0; i < n; i++) output[i] = this.effect(output[i]);
  }
}
