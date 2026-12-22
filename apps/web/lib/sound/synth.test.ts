import assert from "node:assert/strict";
import { test } from "node:test";
import { BEDS, CUES, render, type Cue, type Mood, type SoundId } from "./synth.ts";

const RATE = 44100;
const cache = new Map<SoundId, ReturnType<typeof render>>();
const get = (id: SoundId) => { const r = cache.get(id) ?? render(id, RATE); cache.set(id, r); return r; };
const cues = Object.keys(CUES) as Cue[];
const moods = Object.keys(BEDS) as Mood[];
const rms = (x: Float32Array, a = 0, b = x.length): number => { let s = 0; for (let i = a; i < b; i++) s += x[i]! ** 2; return Math.sqrt(s / (b - a)); };
/** Energy at one frequency (Goertzel), relative to the whole buffer. */
function tone(x: Float32Array, rate: number, f: number): number {
  const c = 2 * Math.cos((2 * Math.PI * f) / rate);
  let a = 0, b = 0;
  for (const v of x) { const y = v + c * a - b; b = a; a = y; }
  return Math.sqrt(Math.max(0, a * a + b * b - c * a * b)) / x.length / rms(x);
}

/** [min, max] seconds. A new cue must be given a range here. */
const SECONDS: Record<Cue, readonly [number, number]> = {
  puckDrop: [0.3, 0.8], pass: [0.1, 0.35], receive: [0.1, 0.3], skate: [0.25, 0.6], shotWrist: [0.25, 0.6], shotSlap: [0.4, 0.9],
  oneTimer: [0.4, 0.9], tip: [0.1, 0.3], block: [0.2, 0.5], save: [0.3, 0.7], glove: [0.2, 0.5], post: [1.5, 3], miss: [0.5, 1.2],
  boards: [0.3, 0.9], clear: [1, 2.2], whistle: [0.5, 1.1], goalHorn: [2.5, 3.2], goalRoar: [4.5, 5.5], ohh: [1.5, 2.1], against: [1.5, 2.6],
  buzzer: [1, 2.2], penaltyOver: [0.6, 1.3], hush: [0.5, 1.2], unhush: [0.3, 0.9], tap: [0.04, 0.2], pegHover: [0.02, 0.08],
  gradeBest: [0.6, 1.4], gradeClose: [0.4, 1], gradeCostly: [0.4, 1], gradeMiss: [0.4, 1], heartbeat: [0.2, 0.6], organCharge: [2, 3.5],
  organStabA: [0.4, 1.2], organStabB: [0.4, 1.2], organStabC: [0.4, 1.2], rodSlide: [0.2, 0.5],
};

for (const cue of cues) {
  test(`${cue}: clean, audible, right length`, () => {
    const { pcm, rate } = get(cue);
    let peak = 0, sum = 0;
    for (const v of pcm) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); sum += v; }
    assert.ok(peak <= 1 && peak > 0.1, `peak ${peak}`);
    assert.ok(Math.abs(sum / pcm.length) < 1e-3, "DC offset");
    assert.ok(Math.abs(pcm[0]!) < 0.01 && Math.abs(pcm.at(-1)!) < 0.01, "clicks at an end");
    const [lo, hi] = SECONDS[cue], s = pcm.length / rate;
    assert.ok(s >= lo && s <= hi, `${s}s`);
    assert.ok(CUES[cue].gain > 0 && CUES[cue].gain <= 1);
  });
}

for (const mood of moods) {
  test(`${mood} bed: seamless 8 s loop`, () => {
    const { pcm, rate } = get(mood);
    assert.equal(pcm.length, 8 * rate);
    const n = pcm.length;
    let worst = 0;
    for (let i = 1; i < n; i++) worst = Math.max(worst, Math.abs(pcm[i]! - pcm[i - 1]!));
    assert.ok(Math.abs(pcm[0]! - pcm[n - 1]!) < worst, "seam jumps more than the signal ever does");
    const q = Math.floor(rate / 4), around = (rms(pcm, 0, q) + rms(pcm, n - q, n)) / 2;
    assert.ok(Math.abs(20 * Math.log10(around / rms(pcm))) < 3, "level steps at the seam");
  });
}

test("the two beds sit at the same level, so a cross-fade does not jump", () => {
  assert.ok(Math.abs(20 * Math.log10(rms(get("calm").pcm) / rms(get("tense").pcm))) < 2);
});

test("same id and rate: identical samples", () => {
  for (const id of ["goalRoar", "skate", "organStabA", "calm"] as const) assert.deepEqual(render(id, RATE).pcm, get(id).pcm);
});

test("the four grades are different and rank by brightness", () => {
  const grades = ["gradeBest", "gradeClose", "gradeCostly", "gradeMiss"] as const;
  const crossings = grades.map((g) => { const { pcm } = get(g); let z = 0; for (let i = 1; i < 0.4 * RATE; i++) if (pcm[i]! < 0 !== pcm[i - 1]! < 0) z++; return z; });
  for (let i = 1; i < 4; i++) assert.ok(crossings[i]! < crossings[i - 1]!, crossings.join(" > "));
});

test("the post rings at a steel tube's inharmonic partials, not at octaves", () => {
  const { pcm, rate } = get("post");
  for (const f of [781, 2152, 4220]) assert.ok(tone(pcm, rate, f) > 8 * tone(pcm, rate, f * 1.21), `${f} Hz`);
});

test("any sane context rate works, including a phone on a Bluetooth headset", () => {
  for (const rate of [16000, 48000, 96000]) {
    for (const id of ["post", "goalRoar", "whistle"] as const) {
      const r = render(id, rate);
      assert.ok(r.rate >= 8000 && r.rate <= 48000 && r.pcm.every(Number.isFinite), `${id} at ${rate}`);
    }
  }
});
