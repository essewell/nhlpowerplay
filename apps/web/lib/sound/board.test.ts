import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { MAX_VOICES, SoundBoard } from "./board.ts";
import { sound } from "./index.ts";
import { BEDS, CUES, type Cue, type SoundId } from "./synth.ts";
import type { RenderReply, RenderRequest } from "./worker.ts";

/** Just enough Web Audio to see what the board asks for. Params jump straight to their target. */
class FakeParam { value = 0; setTargetAtTime(v: number): void { assert.ok(Number.isFinite(v)); this.value = v; } }
class FakeNode { connect(): void {} }
class FakeSource extends FakeNode {
  buffer: { length: number } | null = null; loop = false; playbackRate = new FakeParam();
  startedAt: number | null = null; stopped = false; onended: (() => void) | null = null;
  start(at: number): void { this.startedAt = at; }
  stop(): void { this.stopped = true; }
}
class FakeContext {
  state = "suspended"; currentTime = 0; sampleRate = 44100; destination = new FakeNode(); closed = false;
  gains: { gain: FakeParam }[] = []; filters: { frequency: FakeParam }[] = []; sources: FakeSource[] = []; pans: { pan: FakeParam }[] = [];
  createGain() { const n = Object.assign(new FakeNode(), { gain: new FakeParam() }); this.gains.push(n); return n; }
  createBiquadFilter() { const n = Object.assign(new FakeNode(), { type: "", frequency: new FakeParam() }); this.filters.push(n); return n; }
  createStereoPanner() { const n = Object.assign(new FakeNode(), { pan: new FakeParam() }); this.pans.push(n); return n; }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode(), { threshold: new FakeParam(), knee: new FakeParam(), ratio: new FakeParam(), attack: new FakeParam(), release: new FakeParam() });
  }
  createBufferSource() { const s = new FakeSource(); this.sources.push(s); return s; }
  createBuffer(_c: number, length: number, rate: number) { return { length, duration: length / rate, copyToChannel() {} }; }
  async resume() { this.state = "running"; }
  async suspend() { this.state = "suspended"; }
  async close() { this.closed = true; }
}
/** Hands renders back only when told to, so tests control what is ready. Sends empty PCM: synthesis has its own tests. */
class FakeWorker {
  onmessage: ((e: { data: RenderReply }) => void) | null = null; onerror: (() => void) | null = null;
  asked: SoundId[] = []; terminated = false;
  postMessage(r: RenderRequest): void { this.asked.push(r.id); }
  terminate(): void { this.terminated = true; }
  /** Answer the render in flight. */
  step(): void { const id = this.asked.at(-1)!; this.onmessage?.({ data: { id, pcm: new Float32Array(8000), rate: 22050 } }); }
  finish(): void { for (let i = 0; i < 100 && !this.terminated; i++) this.step(); }
}
function rig(opts: { muted?: boolean } = {}) {
  const ctx = new FakeContext(), worker = new FakeWorker();
  let made = 0;
  const saved: boolean[] = [];
  const board = new SoundBoard({
    ...opts, createContext: () => { made++; return ctx as unknown as AudioContext; },
    createWorker: () => worker as unknown as Worker, onMuted: (m) => saved.push(m),
  });
  return { ctx, worker, board, saved, made: () => made };
}
async function ready(opts?: { muted?: boolean }) { const r = rig(opts); await r.board.unlock(); r.worker.finish(); return r; }
const playing = (c: FakeContext): FakeSource[] => c.sources.filter((s) => !s.loop && !s.stopped);

test("with no AudioContext, or one that throws, every method is a quiet no-op", async () => {
  const warn = mock.method(console, "warn", () => {});
  for (const createContext of [() => null, () => { throw new Error("blocked"); }]) {
    const b = new SoundBoard({ createContext, createWorker: () => null });
    await b.unlock();
    b.play("goalHorn", { pan: 9, gain: NaN }); b.crowd(1, "tense"); b.hush(true); b.tension(1); b.tension(0);
    b.setMuted(true); b.suspend(); b.resume(); b.dispose(); b.play("tap"); await b.unlock();
  }
  assert.equal(warn.mock.callCount(), 1); // the thrown one is reported once, the missing one is not an error
  warn.mock.restore();
});

test("on the server sound() is a shared silent board", async () => {
  await sound().unlock(); sound().play("tap");
  assert.equal(sound(), sound());
  assert.equal(sound().muted, false);
});

test("nothing is created before unlock, and unlocking twice keeps one context", async () => {
  const { board, made, ctx } = rig();
  board.play("tap"); board.crowd(0.5);
  assert.equal(made(), 0);
  await board.unlock(); await board.unlock();
  assert.equal(made(), 1);
  assert.equal(ctx.state, "running");
});

test("every cue and bed is rendered once, then the worker is let go", async () => {
  const { worker, board } = await ready();
  assert.equal(worker.asked.length, Object.keys(CUES).length + Object.keys(BEDS).length);
  assert.equal(new Set(worker.asked).size, worker.asked.length);
  assert.ok(worker.terminated);
  board.dispose();
});

test("a cue asked for early jumps the queue and plays if it is ready in time, not if it is late", async () => {
  const { board, worker, ctx } = rig();
  await board.unlock();
  board.play("goalHorn");
  worker.step(); assert.equal(worker.asked.at(-1), "goalHorn");
  ctx.currentTime = 0.1; worker.step(); assert.equal(playing(ctx).length, 1);
  board.play("whistle"); worker.step(); ctx.currentTime = 2; worker.step();
  assert.equal(playing(ctx).length, 1);
});

test("play: delay, pan and gain reach the nodes; tuned cues are never detuned, foley always varies", async () => {
  const { board, ctx } = await ready();
  ctx.currentTime = 5;
  board.play("gradeBest", { delayS: 0.5, pan: -4 });
  assert.equal(ctx.sources.at(-1)!.startedAt, 5.5);
  assert.equal(ctx.sources.at(-1)!.playbackRate.value, 1);
  assert.equal(ctx.pans.at(-1)!.pan.value, -1);
  board.play("pass"); board.play("pass");
  const [a, b] = ctx.sources.slice(-2);
  assert.notEqual(a!.playbackRate.value, b!.playbackRate.value);
});

test("voice cap: old stick sounds are stolen, the horn survives", async () => {
  const { board, ctx } = await ready();
  board.play("goalHorn");
  for (let i = 0; i < MAX_VOICES * 2; i++) board.play("pass");
  assert.equal(playing(ctx).length, MAX_VOICES);
  assert.equal(ctx.sources[0]!.stopped, false);
  for (const s of playing(ctx)) s.onended?.();
  const before = ctx.sources.filter((s) => s.stopped).length;
  board.play("pass");
  assert.equal(ctx.sources.filter((s) => s.stopped).length, before); // ended voices freed their slots
});

test("mute: silences the master, blocks plays, is reported; muted from the start creates nothing until unmuted", async () => {
  const { board, ctx, saved } = await ready();
  board.setMuted(true); board.setMuted(true); board.play("tap");
  assert.equal(ctx.gains[0]!.gain.value, 0);
  assert.equal(playing(ctx).length, 0);
  board.setMuted(false); board.play("tap");
  assert.ok(ctx.gains[0]!.gain.value > 0);
  assert.equal(playing(ctx).length, 1);
  assert.deepEqual(saved, [true, false]);

  const m = rig({ muted: true });
  await m.board.unlock();
  assert.equal(m.made(), 0);
  m.board.setMuted(false);
  assert.equal(m.made(), 1);
});

test("crowd asked for before unlock starts once rendered; moods cross-fade on their own loops", async () => {
  const { board, ctx, worker } = rig();
  board.crowd(0.8, "calm");
  await board.unlock();
  assert.equal(ctx.sources.length, 0);
  worker.finish();
  assert.equal(ctx.sources.filter((s) => s.loop).length, 2);
  const calm = ctx.gains.at(-1)!;
  board.crowd(1, "tense");
  assert.equal(ctx.sources.filter((s) => s.loop).length, 4);
  assert.equal(calm.gain.value, 0);
  assert.ok(ctx.gains.at(-1)!.gain.value > 0);
  board.crowd(NaN);
  assert.equal(ctx.gains.at(-1)!.gain.value, 0);
});

test("hush closes the filter and ducks the bed, then lets go", async () => {
  const { board, ctx } = await ready();
  const f = ctx.filters[0]!.frequency, open = f.value;
  board.hush(true); assert.ok(f.value < open / 10);
  board.hush(false); assert.equal(f.value, open);
});

test("tension beats faster as it rises and stops at 0", async () => {
  const { board, ctx } = await ready();
  mock.timers.enable({ apis: ["setTimeout"] });
  const beatsIn10s = (level: number): number => { const n = ctx.sources.length; board.tension(level); for (let i = 0; i < 1000; i++) mock.timers.tick(10); return ctx.sources.length - n; };
  const slow = beatsIn10s(0.1), fast = beatsIn10s(1);
  assert.ok(slow > 5 && fast > slow * 1.5, `${slow} then ${fast}`);
  assert.equal(beatsIn10s(0), 0);
  mock.timers.reset();
});

test("a hidden tab goes silent and does not save sounds up for later", async () => {
  const { board, ctx } = await ready();
  board.suspend(); board.play("whistle"); board.resume();
  assert.equal(playing(ctx).length, 0);
  board.play("whistle");
  assert.equal(playing(ctx).length, 1);
});

test("if the worker cannot load, cues are rendered here instead", async () => {
  const { board, ctx, worker } = rig();
  await board.unlock();
  worker.onerror?.();
  board.play("tap" satisfies Cue);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(playing(ctx).length, 1);
  board.dispose();
});

test("dispose closes the context, stops the worker and the heartbeat, and stays closed", async () => {
  const { board, ctx, worker, made } = rig();
  await board.unlock();
  board.tension(1);
  board.dispose(); board.dispose();
  board.tension(1); await board.unlock(); board.play("tap");
  assert.ok(ctx.closed && worker.terminated);
  assert.equal(made(), 1); // a live heartbeat timer would also keep this test file from exiting
});
