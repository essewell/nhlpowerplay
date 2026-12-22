/**
 * Every sound in the game, synthesised from scratch: no samples, no WebAudio, no DOM. A cue is a pure function
 * (sampleRate, rng) => mono PCM, so node tests and the worker run the same code and the same seed gives the same
 * samples. Everything is O(samples x layers). The toy is tuned to D: grades, organ and horn agree when they overlap.
 */
import { mulberry32 } from "@powerplay/engine/modes.ts";

export type Rng = () => number;
export type Render = (sr: number, rng: Rng) => Float32Array;
export interface CueSpec {
  make: Render;
  /** Default playback gain. Buffers are all peak-normalised, so this is where the mix is balanced. */
  gain: number;
  /** Render at half the context rate: the cue has nothing worth hearing above ~10 kHz. */
  half?: true;
  /** Pitched material: never detune it per play. */
  tuned?: true;
  /** Diffuse crowd material: the board plays two offset copies left and right. */
  wide?: true;
}

const TAU = Math.PI * 2;
const PEAK = 0.9;
/** Decay time constant for a -60 dB time. */
const T60 = Math.log(1000);

// ---- building blocks ---------------------------------------------------------------------------------------

const buf = (sr: number, seconds: number): Float32Array => new Float32Array(Math.round(sr * seconds));
const lerp = (a: number, b: number, u: number): number => a + (b - a) * u;
const clamp01 = (u: number): number => (u < 0 ? 0 : u > 1 ? 1 : u);
const smooth = (a: number, b: number, t: number): number => { const u = clamp01((t - a) / (b - a)); return u * u * (3 - 2 * u); };
/** Linear attack over `a` seconds, then exponential decay reaching -60 dB `t60` later. */
const pluck = (t: number, a: number, t60: number): number => (t < 0 ? 0 : t < a ? t / a : Math.exp((-T60 * (t - a)) / t60));

/** White noise in [-1, 1). xorshift32 seeded from `rng`, because millions of samples are needed. */
function white(n: number, rng: Rng): Float32Array {
  const out = new Float32Array(n);
  let s = (rng() * 0xffffffff) | 1;
  for (let i = 0; i < n; i++) {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    out[i] = s / 0x80000000;
  }
  return out;
}

type Param = number | ((t: number) => number);
/** Zero-delay state-variable filter, in place. Moving cutoffs are updated every 16 samples. "bp" has unity peak gain. */
function filt(x: Float32Array, sr: number, type: "lp" | "hp" | "bp", fc: Param, q = Math.SQRT1_2): Float32Array {
  const k = 1 / q;
  let ic1 = 0, ic2 = 0, a1 = 0, a2 = 0, a3 = 0;
  for (let i = 0; i < x.length; i++) {
    if (i === 0 || (typeof fc !== "number" && (i & 15) === 0)) {
      const f = typeof fc === "number" ? fc : fc(i / sr);
      const g = Math.tan(Math.PI * Math.min(0.45, Math.max(0.0005, f / sr)));
      a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
    }
    const v0 = x[i]!;
    const v3 = v0 - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    x[i] = type === "lp" ? v2 : type === "bp" ? v1 * k : v0 - k * v1 - v2;
  }
  return x;
}

function shape(x: Float32Array, sr: number, env: (t: number) => number): Float32Array {
  for (let i = 0; i < x.length; i++) x[i] = x[i]! * env(i / sr);
  return x;
}

function add(out: Float32Array, src: Float32Array, gain = 1, at = 0): Float32Array {
  const n = Math.min(src.length, out.length - at);
  for (let i = 0; i < n; i++) out[at + i] = out[at + i]! + src[i]! * gain;
  return out;
}

const drive = (x: Float32Array, k: number): Float32Array => {
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i]! * k);
  return x;
};

/** [frequency Hz, amplitude, -60 dB time s] */
type Mode = readonly [number, number, number];
/**
 * Strike a body: a bank of decaying sines. `contactMs` is how long the two objects touch: soft contact (rubber,
 * felt) both rounds the attack and starves the high modes, which is most of what "hard" and "soft" sound like.
 */
function ring(out: Float32Array, sr: number, at: number, modes: readonly Mode[], gain = 1, contactMs = 0.3): void {
  const start = Math.round(at * sr);
  const contact = contactMs / 1000;
  for (const [f, a, t60] of modes) {
    if (f > sr * 0.45) continue;
    const w = (TAU * f) / sr;
    const r = Math.exp(-T60 / (t60 * sr));
    const c = 2 * r * Math.cos(w), r2 = r * r;
    const amp = (gain * a) / (1 + (f * contact * 0.9) ** 2);
    let y1 = 0, y2 = -Math.sin(w) / r;
    const n = Math.min(out.length - start, Math.round(t60 * 1.2 * sr));
    const attack = contact * sr;
    for (let i = 0; i < n; i++) {
      out[start + i] = out[start + i]! + y1 * amp * (i < attack ? i / attack : 1);
      const y = c * y1 - r2 * y2;
      y2 = y1; y1 = y;
    }
  }
}

/** A short filtered noise burst: the transient layer of nearly every contact sound. */
function burst(
  out: Float32Array, sr: number, rng: Rng, at: number,
  o: { t60: number; f: Param; q?: number; type?: "lp" | "hp" | "bp"; a?: number; gain: number },
): void {
  const a = o.a ?? 0.0005;
  const x = filt(white(Math.round((a + o.t60 * 1.1) * sr), rng), sr, o.type ?? "bp", o.f, o.q ?? 0.8);
  add(out, shape(x, sr, (t) => pluck(t, a, o.t60)), o.gain, Math.round(at * sr));
}

/** Low body hit: a sine falling from f0 to f1, lightly saturated so small speakers still get its harmonics. */
function thump(out: Float32Array, sr: number, at: number, f0: number, f1: number, t60: number, gain: number, sat = 1.8): void {
  const start = Math.round(at * sr);
  const n = Math.min(out.length - start, Math.round(t60 * 1.1 * sr));
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += (TAU * (f1 + (f0 - f1) * Math.exp(-t / 0.025))) / sr;
    out[start + i] = out[start + i]! + (Math.tanh(Math.sin(ph) * sat * pluck(t, 0.002, t60)) * gain) / Math.tanh(sat);
  }
}

/** Band-limited (polyBLEP) saw added into `out`; `f` is read every 16 samples, `env` every sample. */
function saw(out: Float32Array, sr: number, at: number, seconds: number, phase: number, f: (t: number) => number, env: (t: number) => number): void {
  const start = Math.round(at * sr);
  const n = Math.min(out.length - start, Math.round(seconds * sr));
  let ph = phase, dt = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 15) === 0) dt = f(i / sr) / sr;
    ph += dt;
    if (ph >= 1) ph -= 1;
    let y = 2 * ph - 1;
    if (ph < dt) { const u = ph / dt; y -= u + u - u * u - 1; }
    else if (ph > 1 - dt) { const u = (ph - 1) / dt; y -= u * u + u + u + 1; }
    out[start + i] = out[start + i]! + y * env(i / sr);
  }
}

/** Smooth random movement in [-1, 1], about `hz` new targets per second. */
function wander(rng: Rng, hz: number, seconds: number): (t: number) => number {
  const pts = Array.from({ length: Math.ceil(seconds * hz) + 2 }, () => rng() * 2 - 1);
  return (t) => {
    const p = Math.max(0, t * hz), i = Math.min(pts.length - 2, Math.floor(p));
    const u = clamp01(p - i);
    return lerp(pts[i]!, pts[i + 1]!, u * u * (3 - 2 * u));
  };
}

/**
 * Arena tail: an 8-line feedback delay network with a lossy Householder mix. Adds the wet signal to `x` in place,
 * so the caller leaves room for the tail at the end of the buffer.
 */
const HALL_MS = [29.7, 37.1, 41.9, 47.3, 53.9, 61.1, 67.7, 79.3] as const;
function hall(x: Float32Array, sr: number, wet: number, t60: number, dampHz = 3200, size = 1): Float32Array {
  const lens = HALL_MS.map((ms) => Math.round((ms / 1000) * sr * size));
  const lines = lens.map((l) => new Float32Array(l));
  const fb = lens.map((l) => Math.exp((-T60 * l) / (t60 * sr)));
  const lp = new Float64Array(8), tap = new Float64Array(8), pos = new Int32Array(8);
  const d = 1 - Math.exp((-TAU * dampHz) / sr);
  for (let i = 0; i < x.length; i++) {
    let sum = 0, out = 0;
    for (let j = 0; j < 8; j++) {
      const v = lines[j]![pos[j]!]!;
      lp[j] = lp[j]! + d * (v - lp[j]!);
      tap[j] = lp[j]! * fb[j]!;
      sum += tap[j]!;
      out += (j & 1) === 0 ? v : -v;
    }
    sum *= 0.25;
    const dry = x[i]!;
    for (let j = 0; j < 8; j++) {
      lines[j]![pos[j]!] = dry + tap[j]! - sum;
      const p = pos[j]! + 1;
      pos[j] = p === lens[j]! ? 0 : p;
    }
    x[i] = dry + out * 0.35 * wet;
  }
  return x;
}

/** Sum of parallel band-passes: [frequency, Q, gain]. */
function bands(x: Float32Array, sr: number, fs: readonly (readonly [Param, number, number])[]): Float32Array {
  const out = new Float32Array(x.length);
  for (const [f, q, g] of fs) add(out, filt(x.slice(), sr, "bp", f, q), g);
  return out;
}

/** Remove DC, fade the ends, normalise the peak. Every cue ends here. */
function finish(x: Float32Array, sr: number, fadeOut = 0.015): Float32Array {
  filt(x, sr, "hp", 28);
  const a = Math.max(1, Math.round(sr * 0.0006)), b = Math.round(sr * fadeOut), n = x.length;
  for (let i = 0; i < a; i++) x[i] = x[i]! * (i / a);
  for (let i = 0; i < b; i++) x[n - 1 - i] = x[n - 1 - i]! * (0.5 - 0.5 * Math.cos((Math.PI * i) / b));
  return normalise(x);
}
function normalise(x: Float32Array): Float32Array {
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const k = PEAK / (peak || 1);
  for (let i = 0; i < x.length; i++) x[i] = x[i]! * k;
  return x;
}

// ---- materials ---------------------------------------------------------------------------------------------

/** Wooden stick blade: short, dry, a little hollow. */
const WOOD: readonly Mode[] = [[415, 1, 0.075], [962, 0.75, 0.055], [1690, 0.5, 0.04], [2740, 0.3, 0.028], [4120, 0.16, 0.018]];
/** Stamped tin: many close inharmonic partials, thin and quick. */
const TIN: readonly Mode[] = [[1240, 0.7, 0.16], [2065, 1, 0.2], [2610, 0.55, 0.13], [3390, 0.6, 0.15], [4720, 0.4, 0.09], [6350, 0.25, 0.06]];
/** Hollow dasher board. */
const BOARD: readonly Mode[] = [[92, 1, 0.24], [148, 0.9, 0.2], [231, 0.8, 0.16], [362, 0.6, 0.12], [540, 0.45, 0.09], [830, 0.28, 0.06]];
/** A free steel tube rings at 1 : 2.756 : 5.404 : 8.933; each mode is split a few Hz so the ring shimmers. */
const PIPE: readonly Mode[] = [
  [781, 0.5, 1.9], [785.5, 0.14, 1.6], [2152, 1, 2.3], [2158, 0.3, 2.0], [4220, 0.65, 1.4], [4231, 0.25, 1.2], [6977, 0.45, 0.8], [10150, 0.22, 0.4],
];
/** Glockenspiel-ish tin tongue at pitch f. */
const chime = (f: number, t60: number, bright: number): Mode[] =>
  [[f, 1, t60], [f * 1.003, 0.35, t60 * 0.9], [f * 2.76, 0.42 * bright, t60 * 0.45], [f * 5.4, 0.2 * bright, t60 * 0.2], [f * 0.5, 0.12, t60 * 0.6]];

// ---- on the ice --------------------------------------------------------------------------------------------

const puckDrop: Render = (sr, rng) => {
  const out = buf(sr, 0.62);
  // Rubber on ice: a flat slap, then two quickening bounces, then the draw: two blades.
  for (const [at, g] of [[0.002, 1], [0.115, 0.42], [0.178, 0.2]] as const) {
    thump(out, sr, at, 260, 150, 0.09, 0.7 * g);
    ring(out, sr, at, [[610, 0.6, 0.05], [1330, 0.5, 0.035], [2480, 0.3, 0.02]], g, 0.35);
    burst(out, sr, rng, at, { t60: 0.035, f: 3400, q: 0.6, gain: 0.5 * g });
  }
  ring(out, sr, 0.235, WOOD, 0.55); ring(out, sr, 0.272, WOOD.map(([f, a, t]) => [f * 1.13, a, t]), 0.7);
  burst(out, sr, rng, 0.268, { t60: 0.13, a: 0.012, f: 4200, q: 0.7, gain: 0.22 });
  return finish(hall(out, sr, 0.3, 0.45, 3500, 0.5), sr, 0.06);
};

const pass: Render = (sr, rng) => {
  const out = buf(sr, 0.24);
  ring(out, sr, 0.002, WOOD, 1, 0.25);
  burst(out, sr, rng, 0.001, { t60: 0.02, f: 2600, gain: 0.6 });
  burst(out, sr, rng, 0.006, { t60: 0.16, a: 0.015, f: (t) => 3600 - 9000 * t, q: 0.9, gain: 0.22 });
  return finish(out, sr, 0.03);
};

const receive: Render = (sr, rng) => {
  const out = buf(sr, 0.2);
  // Taped blade giving with the puck: softer contact, lower, and a small second touch.
  const taped = WOOD.map(([f, a, t]) => [f * 0.82, a, t * 0.8] as const);
  ring(out, sr, 0.002, taped, 1, 0.8);
  thump(out, sr, 0.001, 240, 170, 0.06, 0.4);
  burst(out, sr, rng, 0.001, { t60: 0.03, f: 1500, gain: 0.45 });
  ring(out, sr, 0.052, taped, 0.22, 0.8);
  return finish(out, sr, 0.03);
};

const skate: Render = (sr, rng) => {
  // One carve: an edge biting in and letting go. Silent at both ends, so repeats read as strides.
  const x = white(Math.round(0.42 * sr), rng);
  const grit = wander(rng, 70, 0.42);
  const env = (t: number): number => smooth(0, 0.1, t) * (1 - smooth(0.16, 0.41, t)) * (0.62 + 0.38 * grit(t));
  const out = bands(x, sr, [[(t) => 1300 + 2700 * smooth(0, 0.3, t), 1.3, 1], [(t) => 3400 + 2400 * t, 1.1, 0.4], [640, 1.4, 0.5]]);
  return finish(shape(out, sr, env), sr, 0.03);
};

/** Ice scrape into release into the lie of the building: every shot is this with different weights. */
function shot(sr: number, rng: Rng, o: { sec: number; windup: number; crack: number; low: number; hiss: number; hard: number; room: number }): Float32Array {
  const out = buf(sr, o.sec);
  const at = 0.003 + o.windup;
  if (o.windup > 0) burst(out, sr, rng, 0, { t60: 0.09, a: o.windup, f: (t) => 1800 + 26000 * t, q: 0.8, gain: 0.5 });
  thump(out, sr, at, 210, 78, 0.2, o.low);
  ring(out, sr, at, [[355, 1, 0.09], [790, 0.9, 0.07], [1480, 0.8, 0.05], [2310, 0.65, 0.04], [3650, 0.45, 0.025]], o.crack, 1 - o.hard);
  burst(out, sr, rng, at, { t60: 0.045, f: 2900, q: 0.5, a: 0.0003, gain: o.crack * 1.1 });
  burst(out, sr, rng, at + 0.004, { t60: 0.24, a: 0.01, f: (t) => 5200 * Math.exp(-6 * t) + 500, q: 0.8, gain: o.hiss });
  return finish(hall(out, sr, o.room, 0.55, 2600, 0.6), sr, 0.08);
}
const shotWrist: Render = (sr, rng) => shot(sr, rng, { sec: 0.42, windup: 0.045, crack: 0.9, low: 0.26, hiss: 0.4, hard: 0.6, room: 0.25 });
const shotSlap: Render = (sr, rng) => shot(sr, rng, { sec: 0.7, windup: 0, crack: 1.3, low: 0.75, hiss: 0.6, hard: 0.85, room: 0.55 });
const oneTimer: Render = (sr, rng) => {
  // Shorter, higher and harder than the slapshot, with a second stick flexing just behind the first crack.
  const out = shot(sr, rng, { sec: 0.62, windup: 0, crack: 1.7, low: 0.5, hiss: 0.8, hard: 0.95, room: 0.5 });
  ring(out, sr, 0.014, WOOD.map(([f, a, t]) => [f * 1.35, a, t]), 0.5, 0.1);
  return finish(drive(out, 1.4), sr, 0.08);
};

const tip: Render = (sr, rng) => {
  const out = buf(sr, 0.2);
  ring(out, sr, 0.002, WOOD.map(([f, a, t]) => [f * 1.7, a, t * 0.8]), 1, 0.12);
  ring(out, sr, 0.002, TIN, 0.16, 0.1);
  burst(out, sr, rng, 0.008, { t60: 0.12, a: 0.01, f: (t) => 3800 + 16000 * t, q: 1.4, gain: 0.3 });
  return finish(out, sr, 0.03);
};

const block: Render = (sr, rng) => {
  const out = buf(sr, 0.34);
  thump(out, sr, 0.001, 230, 110, 0.15, 0.7);
  ring(out, sr, 0.002, [[310, 0.9, 0.08], [505, 1, 0.075], [890, 0.8, 0.055], [1420, 0.5, 0.035]], 1.1, 0.5);
  burst(out, sr, rng, 0.001, { t60: 0.06, f: 1300, q: 0.7, gain: 0.9 });
  ring(out, sr, 0.085, [[340, 0.8, 0.06], [720, 0.5, 0.04]], 0.25, 0.8);
  return finish(out, sr, 0.04);
};

const save: Render = (sr, rng) => {
  // Leg pad: a wide leather slap over a deep foam whump.
  const out = buf(sr, 0.5);
  thump(out, sr, 0.001, 190, 78, 0.22, 0.75);
  burst(out, sr, rng, 0.001, { t60: 0.09, a: 0.0015, f: 680, q: 0.6, gain: 2 });
  burst(out, sr, rng, 0.001, { t60: 0.04, f: 2100, q: 0.7, gain: 0.9 });
  ring(out, sr, 0.003, [[196, 0.7, 0.13], [287, 0.5, 0.1], [455, 0.35, 0.07]], 0.8, 1);
  return finish(hall(out, sr, 0.3, 0.4, 1800, 0.5), sr, 0.06);
};

const glove: Render = (sr, rng) => {
  // Leather closing on the puck: a tight pop with a pocket of air in it, then the squeeze.
  const out = buf(sr, 0.36);
  burst(out, sr, rng, 0.001, { t60: 0.05, a: 0.0008, f: (t) => 1700 * Math.exp(-14 * t) + 420, q: 1.3, gain: 1.5 });
  burst(out, sr, rng, 0.001, { t60: 0.016, f: 3200, gain: 0.5 });
  thump(out, sr, 0.001, 420, 165, 0.09, 0.75);
  burst(out, sr, rng, 0.07, { t60: 0.12, a: 0.03, f: 760, q: 1.6, gain: 0.16 });
  return finish(hall(out, sr, 0.35, 0.35, 2600, 0.5), sr, 0.05);
};

const post: Render = (sr, rng) => {
  const out = buf(sr, 2.2);
  ring(out, sr, 0.002, PIPE, 1, 0.12);
  ring(out, sr, 0.002, [[352, 0.5, 0.12], [1180, 0.4, 0.07]], 1, 0.3); // the puck itself
  burst(out, sr, rng, 0.001, { t60: 0.02, f: 5200, q: 0.5, gain: 0.8 });
  burst(out, sr, rng, 0.02, { t60: 0.3, a: 0.03, f: 1900, q: 2, gain: 0.05 }); // net frame settling
  return finish(hall(out, sr, 0.3, 1.1, 5200, 0.8), sr, 0.25);
};

/** Plexiglass: a big loose sheet, so a dull boom plus the panel chattering in its channel. */
const miss: Render = (sr, rng) => {
  const out = buf(sr, 0.85);
  const sheet: readonly Mode[] = [[118, 0.6, 0.3], [187, 0.7, 0.28], [271, 0.8, 0.26], [398, 0.85, 0.24], [566, 0.85, 0.2], [835, 0.8, 0.17], [1290, 0.7, 0.13], [2050, 0.55, 0.09]];
  ring(out, sr, 0.002, sheet, 1, 0.25);
  burst(out, sr, rng, 0.001, { t60: 0.03, f: 2400, q: 0.6, gain: 0.8 });
  let at = 0.028, g = 0.8;
  for (let i = 0; i < 9; i++) {
    ring(out, sr, at, [[880 + 160 * rng(), 0.6, 0.05], [1730 + 300 * rng(), 0.7, 0.04], [3050 + 400 * rng(), 0.45, 0.025]], g, 0.2);
    at += 0.022 + 0.012 * rng() + i * 0.0025; g *= 0.8;
  }
  return finish(hall(out, sr, 0.45, 0.7, 2600, 0.7), sr, 0.12);
};

const boards: Render = (sr, rng) => {
  const out = buf(sr, 0.6);
  ring(out, sr, 0.002, BOARD, 1.1, 0.7);
  ring(out, sr, 0.002, WOOD, 0.35, 0.4);
  burst(out, sr, rng, 0.001, { t60: 0.05, f: 900, q: 0.5, gain: 0.7 });
  ring(out, sr, 0.031, BOARD.map(([f, a, t]) => [f * 1.09, a, t * 0.7]), 0.3, 0.9);
  return finish(hall(out, sr, 0.4, 0.55, 2000, 0.6), sr, 0.08);
};

const clear: Render = (sr, rng) => {
  // Rimmed hard and gone: strike, then the puck rolling the boards over panel seams, dulling as it leaves.
  const sec = 1.6;
  const out = buf(sr, sec);
  ring(out, sr, 0.002, WOOD, 0.9, 0.2);
  thump(out, sr, 0.002, 200, 90, 0.16, 0.8);
  burst(out, sr, rng, 0.001, { t60: 0.05, f: 2600, q: 0.5, gain: 0.9 });
  const rumble = wander(rng, 45, sec);
  const roll = bands(white(out.length, rng), sr, [[(t) => 1500 * Math.exp(-1.1 * t) + 250, 1.2, 1], [240, 1.5, 0.9], [(t) => 4200 * Math.exp(-2 * t), 1, 0.35]]);
  add(out, shape(roll, sr, (t) => 1.5 * smooth(0.05, 0.13, t) * Math.exp(-1.9 * t) * (0.65 + 0.35 * rumble(t))));
  for (let at = 0.13, gap = 0.085; at < 1.25; at += gap, gap *= 1.1) {
    ring(out, sr, at, BOARD.map(([f, a, t]) => [f * (1.25 + 0.1 * rng()), a, t * 0.45]), 0.5 * Math.exp(-1.7 * at), 0.5);
  }
  return finish(hall(out, sr, 0.5, 0.9, 2000, 0.8), sr, 0.2);
};

// ---- officials and the building ---------------------------------------------------------------------------

const whistle: Render = (sr, rng) => {
  // Pea whistle: two close chamber tones chopped by the pea, with breath around them.
  const sec = 0.72, n = Math.round(sec * sr);
  const out = new Float32Array(n);
  const wob = wander(rng, 9, sec);
  const env = (t: number): number => smooth(0, 0.018, t) * (1 - smooth(0.46, 0.55, t));
  let a = 0, b = 0, c = 0, pea = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const push = smooth(0, 0.05, t) - 0.5 * smooth(0.42, 0.55, t);
    pea += (TAU * (37 + 5 * wob(t))) / sr;
    const p = Math.sin(pea), f = 2480 + 180 * push + 46 * p;
    a += (TAU * f) / sr; b += (TAU * f * 1.127) / sr; c += (TAU * f * 2) / sr;
    out[i] = env(t) * (0.62 + 0.38 * p) * (Math.sin(a) + 0.6 * Math.sin(b) + 0.14 * Math.sin(c));
  }
  add(out, shape(filt(white(n, rng), sr, "bp", 3100, 1.2), sr, env), 0.35);
  return finish(hall(out, sr, 0.35, 0.8, 5000, 0.8), sr, 0.1);
};

const goalHorn: Render = (sr, rng) => {
  // Three air horns on an open D (A D F# a), pressure arriving late: pitch and brightness both climb into the note.
  const sec = 2.9, blow = 1.95;
  const dry = buf(sr, sec);
  const pressure = (t: number): number => smooth(0, 0.055, t) * (1 - smooth(blow - 0.12, blow + 0.1, t));
  for (const [f, g] of [[110, 1], [146.8, 0.85], [185, 0.7], [220, 0.4]] as const) {
    for (const cents of [-10, 9]) {
      const base = f * 2 ** ((cents + (rng() - 0.5) * 3) / 1200);
      const drift = wander(rng, 5, sec);
      saw(dry, sr, 0, blow + 0.15, rng(), (t) => base * (0.94 + 0.06 * Math.min(1, pressure(t) * 1.15) + 0.0014 * drift(t)), (t) => g * pressure(t));
    }
  }
  filt(dry, sr, "lp", (t) => 500 + 7000 * pressure(t), 0.8);
  drive(dry, 0.75);
  // Bell flare: three broad resonances give the "blaaat" its vowel.
  const out = bands(dry, sr, [[290, 0.7, 0.55], [640, 1.6, 1], [1350, 1.6, 1.3], [2700, 1.2, 1.2]]);
  add(out, dry, 0.35);
  add(out, shape(filt(white(out.length, rng), sr, "bp", 2400, 0.6), sr, (t) => 0.1 * pressure(t) + 0.3 * pluck(t, 0.012, 0.1)));
  ring(out, sr, 0.004, TIN, 0.12, 0.1); // the toy's tin bell under the big horn
  return finish(hall(out, sr, 0.9, 2.6, 3400, 1.35), sr, 0.45);
};

const buzzer: Render = (sr, rng) => {
  // Electric interrupter buzzer: a hammer hitting a tin cup 98 times a second, in a big room.
  const sec = 1.75, on = 1.2;
  const x = buf(sr, sec);
  const jitter = wander(rng, 30, sec);
  const gate = (t: number): number => smooth(0, 0.012, t) * (1 - smooth(on - 0.03, on, t));
  saw(x, sr, 0, on, 0, (t) => 98 + 0.7 * jitter(t), gate);
  saw(x, sr, 0, on, 0.37, (t) => 196.9 + 0.7 * jitter(t), (t) => 0.5 * gate(t));
  drive(filt(x, sr, "hp", 140), 2.2);
  const out = bands(x, sr, [[410, 1.6, 0.8], [890, 3, 1.4], [1740, 3.5, 1.5], [2900, 3.5, 1.1], [180, 1, 0.3]]);
  filt(out, sr, "lp", 5200);
  return finish(hall(out, sr, 0.55, 1.1, 2800, 1.1), sr, 0.2);
};

const penaltyOver: Render = (sr, rng) => {
  // Box door: latch, swing, bang. Then two stick taps of welcome.
  const out = buf(sr, 1.0);
  ring(out, sr, 0.002, TIN, 0.5, 0.15); ring(out, sr, 0.03, TIN.map(([f, a, t]) => [f * 0.84, a, t]), 0.55, 0.15);
  burst(out, sr, rng, 0.05, { t60: 0.16, a: 0.06, f: 700, q: 1.5, gain: 0.12 });
  ring(out, sr, 0.23, BOARD, 0.95, 0.6);
  ring(out, sr, 0.232, TIN, 0.22, 0.2);
  burst(out, sr, rng, 0.23, { t60: 0.05, f: 800, q: 0.5, gain: 0.5 });
  for (const at of [0.5, 0.64]) { ring(out, sr, at, WOOD, 0.75, 0.3); ring(out, sr, at, BOARD, 0.25, 0.8); }
  return finish(hall(out, sr, 0.35, 0.6, 2600, 0.6), sr, 0.15);
};

// ---- crowd ------------------------------------------------------------------------------------------------

interface Voices {
  count: number;
  /** Onset, length and pitch of one voice; `contour` maps 0..1 through its life to a pitch ratio. */
  voice: (rng: Rng) => { at: number; sec: number; f0: number; contour: (u: number) => number; gain: number };
}
/** A choir of throats: jittery glottal saws with their own timing and pitch. Unintelligible until `bands` gives it a vowel. */
function throats(sr: number, seconds: number, rng: Rng, o: Voices): Float32Array {
  const out = buf(sr, seconds);
  for (let k = 0; k < o.count; k++) {
    const v = o.voice(rng);
    const jitter = wander(rng, 11, v.sec);
    const rise = Math.min(0.09, v.sec * 0.3);
    saw(out, sr, v.at, v.sec, rng(),
      (t) => v.f0 * v.contour(t / v.sec) * (1 + 0.022 * jitter(t)),
      (t) => v.gain * smooth(0, rise, t) * (1 - smooth(v.sec * 0.55, v.sec, t)) * (0.8 + 0.2 * jitter(t)));
  }
  return out;
}
/** Men and women, roughly: two clusters of speaking pitch, `lift` for how worked up they are. */
const throatPitch = (rng: Rng, lift: number): number => (rng() < 0.58 ? 95 + 75 * rng() : 180 + 100 * rng()) * lift;

/** Thousands of hands, none in time: short noise grains with random spacing and strength. */
function claps(out: Float32Array, sr: number, rng: Rng, count: number, when: (u: number) => number, gain: number): void {
  const grain = white(Math.round(0.011 * sr), rng);
  const x = new Float32Array(out.length);
  shape(grain, sr, (t) => pluck(t, 0.0004, 0.011));
  for (let k = 0; k < count; k++) add(x, grain, 0.25 + 0.75 * rng() ** 3, Math.floor(when(rng()) * sr));
  add(out, bands(x, sr, [[1150, 1.1, 1], [2300, 1.2, 0.6]]), gain);
}

const goalRoar: Render = (sr, rng) => {
  const sec = 5.0;
  const swell = (t: number): number => (0.12 + 0.88 * smooth(0, 0.42, t)) * (1 - 0.35 * smooth(0.9, 2.2, t)) * Math.exp(-0.62 * Math.max(0, t - 1.3)) * smooth(0, 0.02, t);
  const voices = throats(sr, sec, rng, {
    count: 110,
    voice: (r) => {
      const late = r() < 0.4;
      const len = late ? 0.6 + 1.1 * r() : 1.3 + 2.2 * r();
      const at = late ? 0.5 + 2.9 * r() : 0.34 * r() ** 0.7;
      return {
        at, sec: Math.min(len, sec - at - 0.05), f0: throatPitch(r, 1.75), gain: 0.4 + 0.6 * r(),
        contour: (u) => 0.8 + 0.3 * smooth(0, 0.22, u) - 0.28 * smooth(0.45, 1, u),
      };
    },
  });
  const out = bands(voices, sr, [[790, 2.6, 1], [1240, 3.2, 0.8], [2750, 3, 0.4], [330, 1.2, 0.3]]);
  const m1 = wander(rng, 3.2, sec), m2 = wander(rng, 4.3, sec), m3 = wander(rng, 5.1, sec);
  const air = white(out.length, rng);
  for (const [f, q, g, m] of [[620, 0.9, 1.5, m1], [1350, 1, 1.5, m2], [3300, 0.7, 0.75, m3]] as const) {
    add(out, shape(filt(air.slice(), sr, "bp", f, q), sr, (t) => 1 + 0.6 * m(t)), g * 3.4);
  }
  shape(out, sr, swell);
  claps(out, sr, rng, 1500, (u) => 0.55 + 3.9 * u ** 1.5, 5);
  // Three people with two fingers in their mouths.
  for (const [at, f, len] of [[0.75, 2050, 0.5], [1.5, 2350, 0.42], [2.35, 1900, 0.6]] as const) {
    let ph = 0;
    for (let i = 0, s = Math.round(at * sr); i < len * sr; i++) {
      const u = i / (len * sr);
      ph += (TAU * f * (0.86 + 0.3 * Math.sin(Math.PI * u) + (u > 0.6 ? 0.12 * (u - 0.6) : 0))) / sr;
      out[s + i] = out[s + i]! + Math.sin(ph) * 1.1 * Math.sin(Math.PI * u) ** 0.6;
    }
  }
  return finish(hall(out, sr, 0.5, 1.7, 2800, 1.3), sr, 0.7);
};

/** Falling "ohh" / "aww": the same people, let down. */
function letdown(sr: number, rng: Rng, o: { sec: number; count: number; drop: number; lift: number; hold: number; f1: number; f2: number }): Float32Array {
  const voices = throats(sr, o.sec, rng, {
    count: o.count,
    voice: (r) => {
      const at = 0.02 + 0.16 * r();
      return {
        at, sec: Math.min(o.sec - at - 0.1, o.hold * (0.75 + 0.5 * r())), f0: throatPitch(r, o.lift), gain: 0.5 + 0.5 * r(),
        contour: (u) => 0.93 + 0.09 * smooth(0, 0.14, u) - o.drop * smooth(0.16, 1, u),
      };
    },
  });
  const out = bands(voices, sr, [[(t) => o.f1 * (1 - 0.16 * t), 3.2, 1], [(t) => o.f2 * (1 - 0.16 * t), 4, 0.75], [2500, 3, 0.14], [230, 1, 0.35]]);
  const m = wander(rng, 5, o.sec);
  const breath = bands(white(out.length, rng), sr, [[(t) => o.f1 * 1.1 * (1 - 0.2 * t), 1.1, 1], [1500, 0.8, 0.35]]);
  add(out, shape(breath, sr, (t) => (1 + 0.3 * m(t)) * smooth(0, 0.16, t) * Math.exp((-2.6 * Math.max(0, t - 0.25)) / o.hold)), 5);
  return hall(out, sr, 0.45, 1.3, 2200, 1.2);
}
const ohh: Render = (sr, rng) => finish(letdown(sr, rng, { sec: 1.85, count: 70, drop: 0.3, lift: 1.4, hold: 1.05, f1: 560, f2: 930 }), sr, 0.35);
const against: Render = (sr, rng) => {
  const out = normalise(letdown(sr, rng, { sec: 2.3, count: 55, drop: 0.36, lift: 1.05, hold: 1.4, f1: 480, f2: 800 }));
  // Under it, one low toy horn sagging a tone.
  const low = buf(sr, 2.3);
  for (const c of [0.996, 1.004]) saw(low, sr, 0.08, 1.7, rng(), (t) => 110 * c * (1 - 0.11 * smooth(0.25, 0.8, t)), (t) => smooth(0, 0.07, t) * (1 - smooth(0.7, 1.65, t)));
  return finish(add(out, filt(low, sr, "lp", (t) => 900 - 350 * t, 0.9), 0.3), sr, 0.5);
};

/** Render `seconds` plus a tail, then fold the tail over the head: sample n-1 is followed by what came next anyway. */
function loop(sr: number, seconds: number, make: (total: number) => Float32Array): Float32Array {
  const n = Math.round(sr * seconds), fold = Math.round(sr * 1.0);
  const x = make((n + fold) / sr);
  const out = x.slice(0, n);
  for (let i = 0; i < fold; i++) {
    const u = (i / fold) * (Math.PI / 2);
    out[i] = x[i]! * Math.sin(u) + (x[n + i] ?? 0) * Math.cos(u);
  }
  return normalise(out);
}
function crowdBed(sr: number, rng: Rng, o: { talk: number; lift: number; len: number; bright: number; claps: number }): Float32Array {
  return loop(sr, 8, (total) => {
    const out = new Float32Array(Math.round(total * sr));
    // Three sections of the building, each on its own vowel and its own slow tide.
    for (const [f1, f2] of [[430, 1050], [560, 1500], [690, 1180]] as const) {
      const tide = wander(rng, 0.9, total), flutter = wander(rng, 4.5, total);
      const voices = throats(sr, total, rng, {
        count: o.talk,
        voice: (r) => {
          const len = o.len * (0.5 + r()), bend = 0.25 * (r() - 0.5);
          return { at: r() * (total - len), sec: len, f0: throatPitch(r, o.lift), gain: 0.25 + 0.75 * r() ** 2, contour: (u) => 1 + bend * Math.sin(Math.PI * 1.6 * u) - 0.1 * u };
        },
      });
      const part = bands(voices, sr, [[f1, 2.2, 1], [f2, 2.8, 0.45 * o.bright], [2600, 2, 0.12 * o.bright]]);
      add(part, bands(white(out.length, rng), sr, [[f1 * 0.9, 0.8, 1.0], [f2, 0.9, 0.5 * o.bright], [3000, 0.6, 0.2 * o.bright]]));
      add(out, shape(part, sr, (t) => 1 + 0.3 * tide(t) + 0.14 * flutter(t)));
    }
    if (o.claps > 0) claps(out, sr, rng, o.claps, (u) => u * (total - 0.05), 1.4);
    filt(out, sr, "hp", 90);
    return hall(out, sr, 0.5, 1.6, 2200, 1.3);
  });
}
/** Seamless 8 s beds, both at the same cadence so the board can cross-fade them. */
export const BEDS = {
  calm: { half: true, gain: 0.13, make: (sr, rng) => crowdBed(sr, rng, { talk: 130, lift: 1, len: 0.5, bright: 0.7, claps: 0 }) },
  tense: { half: true, gain: 0.17, make: (sr, rng) => crowdBed(sr, rng, { talk: 110, lift: 1.55, len: 0.95, bright: 1.7, claps: 260 }) },
} as const satisfies Record<string, CueSpec>;
export type Mood = keyof typeof BEDS;

// ---- lamp, keys, pegs --------------------------------------------------------------------------------------

const hush: Render = (sr, rng) => {
  // Two ratchet ticks, a felt-stopped clunk, and the room's air closing down with it.
  const out = buf(sr, 0.95);
  ring(out, sr, 0.004, TIN, 0.1, 0.25); ring(out, sr, 0.062, TIN, 0.13, 0.25);
  thump(out, sr, 0.13, 170, 82, 0.2, 0.8);
  ring(out, sr, 0.13, [[236, 0.7, 0.12], [418, 0.5, 0.09], [705, 0.3, 0.06]], 0.6, 1);
  burst(out, sr, rng, 0.05, { t60: 0.72, a: 0.1, type: "lp", f: (t) => 2600 * Math.exp(-5.5 * t) + 130, q: 0.9, gain: 0.55 });
  return finish(out, sr, 0.2);
};
const unhush: Render = (sr, rng) => {
  const out = buf(sr, 0.55);
  const air = filt(white(out.length, rng), sr, "lp", (t) => 220 + 5200 * smooth(0, 0.3, t), 0.9);
  add(out, shape(air, sr, (t) => 0.42 * smooth(0, 0.22, t) * (1 - smooth(0.24, 0.5, t))));
  ring(out, sr, 0.24, TIN, 0.16, 0.25);
  thump(out, sr, 0.24, 150, 118, 0.1, 0.5);
  return finish(out, sr, 0.08);
};
const tap: Render = (sr, rng) => {
  // Enamel key: click down on its stop, faint tin skirt.
  const out = buf(sr, 0.12);
  ring(out, sr, 0.001, [[690, 0.9, 0.035], [1510, 0.8, 0.03], [2880, 0.4, 0.02]], 1, 0.3);
  ring(out, sr, 0.001, TIN, 0.14, 0.2);
  burst(out, sr, rng, 0.0005, { t60: 0.008, f: 3600, gain: 0.4 });
  return finish(out, sr, 0.03);
};
const pegHover: Render = (sr) => {
  const out = buf(sr, 0.05);
  ring(out, sr, 0.001, [[1850, 1, 0.022], [3120, 0.5, 0.014]], 1, 0.35);
  return finish(out, sr, 0.015);
};
const rodSlide: Render = (sr, rng) => {
  // Tin man down his rod: friction noise through the rod's own resonances, then he seats.
  const sec = 0.36;
  const chatter = wander(rng, 95, sec);
  const x = bands(white(Math.round(sec * sr), rng), sr, [[(t) => 1650 + 700 * smooth(0, 0.2, t), 7, 1], [(t) => 2900 + 900 * smooth(0, 0.2, t), 9, 0.8], [5100, 5, 0.35], [600, 1.5, 0.3]]);
  shape(x, sr, (t) => smooth(0, 0.035, t) * (1 - smooth(0.06, 0.25, t)) * (0.6 + 0.4 * chatter(t)));
  ring(x, sr, 0.235, TIN, 0.16, 0.3);
  ring(x, sr, 0.235, WOOD, 0.14, 0.5);
  return finish(x, sr, 0.04);
};
const heartbeat: Render = (sr) => {
  const out = buf(sr, 0.4);
  thump(out, sr, 0.002, 118, 54, 0.3, 1, 3);
  thump(out, sr, 0.004, 260, 170, 0.11, 0.35); // the part a phone speaker can actually move
  return finish(filt(out, sr, "lp", 650), sr, 0.08);
};

// ---- grades: four tin figures, best to worst by contour, brightness and length ----------------------------

/** Notes of [time, frequency, gain]; `bright` opens the upper partials, `ringS` is how long the tin sings. */
function figure(sr: number, rng: Rng, sec: number, notes: readonly (readonly [number, number, number])[], ringS: number, bright: number, contactMs: number): Float32Array {
  const out = buf(sr, sec);
  for (const [at, f, g] of notes) {
    ring(out, sr, at + 0.002, chime(f, ringS, bright), g, contactMs);
    burst(out, sr, rng, at + 0.001, { t60: 0.012, f: 4200, gain: 0.12 * bright * g });
  }
  return out;
}
const D5 = 587.33, E5 = 659.26, FS5 = 739.99, A5 = 880, D6 = 1174.66, FS6 = 1479.98, A6 = 1760, A4 = 440;
/** Four quick bells up the D chord and a held top. */
const gradeBest: Render = (sr, rng) =>
  finish(hall(figure(sr, rng, 1.15, [[0, A5, 0.7], [0.075, D6, 0.8], [0.15, FS6, 0.9], [0.24, A6, 1], [0.24, D6, 0.5]], 0.85, 1, 0.12), sr, 0.25, 0.7, 6000, 0.6), sr, 0.2);
/** Two up: right idea, one shelf lower. */
const gradeClose: Render = (sr, rng) =>
  finish(hall(figure(sr, rng, 0.8, [[0, A5, 0.8], [0.11, D6, 1]], 0.55, 0.7, 0.18), sr, 0.2, 0.5, 5000, 0.6), sr, 0.15);
/** Two down, half-damped. */
const gradeCostly: Render = (sr, rng) =>
  finish(figure(sr, rng, 0.62, [[0, FS5, 0.9], [0.13, E5, 1]], 0.3, 0.4, 0.4), sr, 0.12);
/** Two low, felt-muted, falling a fourth onto wood: a shrug, not a scolding. */
const gradeMiss: Render = (sr, rng) => {
  const out = figure(sr, rng, 0.66, [[0, D5, 0.85], [0.16, A4, 1]], 0.2, 0.2, 0.7);
  ring(out, sr, 0.162, WOOD.map(([f, a, t]) => [f * 0.7, a, t * 1.4]), 0.5, 0.8);
  return finish(out, sr, 0.12);
};

// ---- organ ------------------------------------------------------------------------------------------------

/** Drawbars as [harmonic of the played key, level]: full lower manual with a bright top. */
const DRAWBARS: readonly (readonly [number, number])[] = [[0.5, 0.45], [1.5, 0.4], [1, 1], [2, 0.8], [3, 0.5], [4, 0.5], [6, 0.24], [8, 0.32]];
type Chord = readonly [at: number, sec: number, ...midi: number[]];
/** Tonewheel organ: drawbar sines, key click, second-harmonic percussion, a slow Leslie and a warm preamp. */
function organ(sr: number, rng: Rng, seconds: number, chords: readonly Chord[], tail: number): Float32Array {
  const x = buf(sr, seconds + tail);
  for (const [at, sec, ...midi] of chords) {
    const s = Math.round(at * sr), n = Math.min(x.length - s, Math.round(sec * sr));
    const atk = Math.round(0.004 * sr), rel = Math.round(0.022 * sr);
    for (const m of midi) {
      const key = 440 * 2 ** ((m - 69) / 12);
      for (const [h, level] of DRAWBARS) {
        const f = key * h;
        if (f > 6000) continue;
        const c = 2 * Math.cos((TAU * f) / sr), ph = rng() * TAU;
        let y1 = Math.sin(ph - (TAU * f) / sr), y2 = Math.sin(ph - (2 * TAU * f) / sr);
        for (let i = 0; i < n; i++) {
          const y = c * y1 - y2;
          y2 = y1; y1 = y;
          x[s + i] = x[s + i]! + y * level * 0.16 * Math.min(1, i / atk, (n - i) / rel);
        }
      }
      ring(x, sr, at, [[key * 2, 0.3, 0.28], [key * 3, 0.14, 0.2]], 1, 0.3);
    }
    burst(x, sr, rng, at, { t60: 0.007, f: 2600, q: 0.7, gain: 0.22 });
  }
  drive(x, 0.75);
  // Leslie: the horn turning past you is a small Doppler shift plus a level change, faster toward the end of a hold.
  const out = new Float32Array(x.length);
  let rot = 0;
  const depth = 0.00022 * sr;
  for (let i = 0; i < x.length; i++) {
    rot += (TAU * (5.6 + 0.6 * Math.min(1, i / (sr * 1.5)))) / sr;
    const p = Math.max(0, i - depth * (1.1 + Math.sin(rot))), j = Math.floor(p);
    out[i] = lerp(x[j]!, x[Math.min(j + 1, x.length - 1)]!, p - j) * (0.87 + 0.13 * Math.cos(rot));
  }
  return finish(hall(out, sr, 0.5, 1.2, 3400, 1.1), sr, Math.min(0.3, tail * 0.6));
}
/** Original: a climb in thirds that keeps stepping back (D F# E, G B A, C#) and lands on a big open D. */
const organCharge: Render = (sr, rng) => {
  const e = 0.135;
  const line = [62, 66, 64, 67, 71, 69, 73];
  const when = [0, 1, 2, 3.5, 4.5, 5.5, 7];
  const riff = line.map((m, i): Chord => [when[i]! * e, (i === 2 || i === 5 ? 1.2 : 0.85) * e, m, m + 12]);
  return organ(sr, rng, 8.5 * e + 1.05, [...riff, [0, 3.2 * e, 50], [3.5 * e, 3.2 * e, 55], [7 * e, 1.3 * e, 57], [8.5 * e, 1.0, 50, 57, 62, 66, 69, 74]], 0.55);
};
const organStabA: Render = (sr, rng) => organ(sr, rng, 0.42, [[0, 0.09, 57, 62, 66, 71], [0.17, 0.24, 57, 62, 66, 71]], 0.4);
const organStabB: Render = (sr, rng) => organ(sr, rng, 0.52, [[0, 0.14, 55, 59, 62, 67], [0.2, 0.3, 57, 61, 64, 69]], 0.4);
const organStabC: Render = (sr, rng) => organ(sr, rng, 0.6, [[0, 0.08, 60, 64, 67], [0.1, 0.08, 61, 65, 68], [0.2, 0.38, 62, 66, 69, 74]], 0.4);

// ---- the cue sheet ----------------------------------------------------------------------------------------

export const CUES = {
  puckDrop: { make: puckDrop, gain: 0.54 },
  pass: { make: pass, gain: 0.68 },
  receive: { make: receive, gain: 0.58 },
  skate: { make: skate, gain: 0.09 },
  shotWrist: { make: shotWrist, gain: 0.67 },
  shotSlap: { make: shotSlap, gain: 0.79 },
  oneTimer: { make: oneTimer, gain: 0.73 },
  tip: { make: tip, gain: 0.67 },
  block: { make: block, gain: 0.79 },
  save: { make: save, gain: 0.59 },
  glove: { make: glove, gain: 0.66 },
  post: { make: post, gain: 0.52 },
  miss: { make: miss, gain: 0.68 },
  boards: { make: boards, gain: 0.55 },
  clear: { make: clear, gain: 0.45 },
  whistle: { make: whistle, gain: 0.27 },
  goalHorn: { make: goalHorn, gain: 0.79, tuned: true },
  goalRoar: { make: goalRoar, gain: 0.38, half: true, wide: true },
  ohh: { make: ohh, gain: 0.29, half: true, wide: true },
  against: { make: against, gain: 0.41, half: true },
  buzzer: { make: buzzer, gain: 0.58, tuned: true },
  penaltyOver: { make: penaltyOver, gain: 0.5 },
  hush: { make: hush, gain: 0.4 },
  unhush: { make: unhush, gain: 0.25 },
  tap: { make: tap, gain: 0.48 },
  pegHover: { make: pegHover, gain: 0.25 },
  gradeBest: { make: gradeBest, gain: 0.4, tuned: true },
  gradeClose: { make: gradeClose, gain: 0.38, tuned: true },
  gradeCostly: { make: gradeCostly, gain: 0.39, tuned: true },
  gradeMiss: { make: gradeMiss, gain: 0.45, tuned: true },
  heartbeat: { make: heartbeat, gain: 0.51, tuned: true },
  organCharge: { make: organCharge, gain: 0.51, tuned: true },
  organStabA: { make: organStabA, gain: 0.35, tuned: true },
  organStabB: { make: organStabB, gain: 0.35, tuned: true },
  organStabC: { make: organStabC, gain: 0.34, tuned: true },
  rodSlide: { make: rodSlide, gain: 0.15 },
} as const satisfies Record<string, CueSpec>;
export type Cue = keyof typeof CUES;
export type SoundId = Cue | Mood;

/** Look up any sound as a plain CueSpec. */
export const specOf = (id: SoundId): CueSpec => (id in BEDS ? BEDS[id as Mood] : CUES[id as Cue]);

/** Render one sound for an output running at `ctxRate`. Same id and rate: same samples, always. */
export function render(id: SoundId, ctxRate: number): { pcm: Float32Array<ArrayBuffer>; rate: number } {
  const spec = specOf(id);
  const rate = Math.min(ctxRate, 48000) / (spec.half ? 2 : 1);
  let seed = 7;
  for (const c of id) seed = Math.imul(seed, 31) + c.charCodeAt(0);
  return { pcm: new Float32Array(spec.make(rate, mulberry32(seed))), rate };
}
