/** The live table on a fake clock and a canvas that draws nothing: what is told to the play screen, and when. */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { RunState } from "@powerplay/engine/sim-types.ts";
import { applyCall } from "@powerplay/engine/sim.ts";
import { pauses } from "../testing/pauses.ts";
import { killStyleOf } from "@powerplay/engine/tempo.ts";
import { choreograph, stillScene, type StillOpts, type Timeline } from "./choreo.ts";
import { kitsFor, PLAIN } from "./kits.ts";
import { StagePlayer } from "./player.ts";

const FRAME_MS = 16;
const OPTS: StillOpts = { numberOf: String, gloveRight: true, kits: PLAIN };
const real = new Map<string, unknown>();
let queue: FrameRequestCallback[] = [];
let now = 0;

/** Every method exists and does nothing; a method's result is another one (a gradient takes stops, a text has a width). */
const brush: unknown = new Proxy(() => brush, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 1 : brush), set: () => true });
const canvas = (ctx: unknown): HTMLCanvasElement => ({ clientWidth: 366, clientHeight: 380, width: 0, height: 0, getContext: () => ctx }) as unknown as HTMLCanvasElement;

beforeEach(() => {
  queue = [];
  now = 1000;
  const fakes: Record<string, unknown> = {
    document: { createElement: () => canvas(brush) },
    window: { devicePixelRatio: 2 },
    ResizeObserver: class { observe(): void {} disconnect(): void {} },
    requestAnimationFrame: (f: FrameRequestCallback) => queue.push(f),
    cancelAnimationFrame: () => { queue = []; },
  };
  for (const [k, v] of Object.entries(fakes)) { real.set(k, Reflect.get(globalThis, k)); Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); }
});
afterEach(() => { for (const [k, v] of real) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); });

function frames(ms: number): void {
  for (let t = 0; t < ms; t += FRAME_MS) { now += FRAME_MS; const due = queue; queue = []; for (const f of due) f(now); }
}

/** One call of the fuzzed runs that ends in a goal, and one that does not. */
function timeline(goal: boolean): { tl: Timeline; prev: RunState } {
  for (const { snap } of pauses()) for (const o of snap.options) {
    if (goal !== (o.call.type === "shoot")) continue;
    const r = applyCall(snap.state, snap.input, o.call, snap.state.callCount);
    if (!r.ok || (r.value.score.pp > snap.state.score.pp) !== goal) continue;
    return { prev: snap.state, tl: choreograph(snap.state, r.value, r.value.log.slice(snap.state.log.length), { ...OPTS, kill: killStyleOf(snap.input) }) };
  }
  return assert.fail("no such call in the fuzzed runs");
}

function setUp(goal: boolean, reduced = false) {
  const { tl, prev } = timeline(goal);
  const told = { result: 0, replay: [] as boolean[], progress: [] as number[], done: false };
  const p = new StagePlayer(canvas(brush), {
    result: () => { told.result++; }, replay: (on) => { told.replay.push(on); }, progress: (k) => { told.progress.push(k); },
  });
  p.setReduced(reduced);
  p.hold(stillScene(prev, OPTS, 1), { at: "bench" }, null);
  frames(FRAME_MS * 2);
  void p.play(tl).then(() => { told.done = true; });
  return { p, tl, told };
}
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

test("play: progress climbs to 1, the outcome is told once and on time, then the table is at rest", async () => {
  const { p, tl, told } = setUp(false);
  assert.equal(p.playing, true);
  frames(tl.result - FRAME_MS * 2);
  assert.equal(told.result, 0, "not before it happens");
  frames(tl.duration * 2);
  await settle();
  assert.deepEqual([told.result, told.done, p.playing, told.replay], [1, true, false, []]);
  assert.equal(told.progress[told.progress.length - 1], 1);
  assert.ok(told.progress.every((k, i) => k >= (told.progress[i - 1] ?? 0)), "clocks only run one way");
});

test("skip: first to the outcome, then to the end; the outcome is still told exactly once", async () => {
  const { p, told } = setUp(false);
  p.skip();
  frames(FRAME_MS);
  assert.deepEqual([told.result, p.playing], [1, true]);
  p.skip();
  frames(FRAME_MS);
  await settle();
  assert.deepEqual([told.result, told.done, p.playing], [1, true, false]);
  p.skip();
});

test("a goal is replayed from behind the net, and a skip ends the replay", async () => {
  const { p, tl, told } = setUp(true);
  assert.ok(tl.replay !== null);
  p.skip(); frames(FRAME_MS);
  p.skip(); frames(FRAME_MS);
  assert.deepEqual([told.replay, p.playing], [[true], true]);
  p.skip();
  await settle();
  assert.deepEqual([told.replay, told.result, told.done], [[true, false], 1, true]);
});

test("reduced motion: the outcome shows at once, holds long enough to read, and nothing is replayed", async () => {
  const { p, told } = setUp(true, true);
  frames(FRAME_MS);
  assert.equal(told.result, 1);
  frames(300);
  assert.equal(p.playing, true, "still on screen");
  frames(1000);
  await settle();
  assert.deepEqual([told.done, told.replay, told.result], [true, [], 1]);
});

test("a page without a canvas context, and one that is torn down mid-call, never leave the run waiting", async () => {
  const { tl } = timeline(false);
  let results = 0;
  await new StagePlayer(canvas(null), { result: () => { results++; } }).play(tl);
  assert.equal(results, 1);
  const { p, told } = setUp(false);
  p.dispose();
  await settle();
  assert.equal(told.done, true);
  assert.equal(queue.length, 0, "no frame left behind");
});

test("starting another call ends the first", async () => {
  const { p, tl, told } = setUp(false);
  void p.play(tl);
  await settle();
  assert.deepEqual([told.done, p.playing], [true, true]);
});

test("the table is drawn at the screen's pixel density from the first frame on, through a goal and its shake", async () => {
  const { tl, prev } = timeline(true);
  const set: number[][] = [];
  const pen = new Proxy(() => brush, { get: (_t, k) => (k === "setTransform" ? (...m: number[]) => { set.push(m); } : Reflect.get(brush as object, k)), set: () => true });
  const p = new StagePlayer(canvas(pen), {});
  p.hold(stillScene(prev, OPTS, 1), { at: "bench" }, null);
  frames(FRAME_MS);
  // see-through men reset the pen to 1:1 for a moment; the frame itself always starts at the density (2 here).
  assert.deepEqual(set[0]?.map((v) => v + 0), [2, 0, 0, 2, 0, 0], "a canvas ignores a transform that holds NaN");
  void p.play(tl);
  frames(tl.duration);
  assert.ok(set.length > 1 && set.flat().every(Number.isFinite), "every transform is one the canvas accepts");
  assert.ok(set.some((m) => m[4] !== 0), "and the goal still shakes the table");
});

test("the next game brings its own crowd, though the camera has not moved, and a table at rest is not repainted", () => {
  const { prev } = timeline(false);
  let fills = new Set<unknown>();
  const pen = new Proxy(() => brush, { get: (_t, k) => Reflect.get(brush as object, k), set: (_t, k, v) => { if (k === "fillStyle") fills.add(v); return true; } });
  Object.defineProperty(globalThis, "document", { value: { createElement: () => canvas(pen) }, configurable: true, writable: true });
  const p = new StagePlayer(canvas(brush), {});
  const seats = (pp: string, pk: string): Set<unknown> => {
    fills = new Set();
    p.hold(stillScene(prev, { ...OPTS, kits: kitsFor({ teams: { pp, pk }, season: 2019, home: "pp" }) }, 1), { at: "bench" }, null);
    frames(FRAME_MS * 3);
    return fills;
  };
  const dallas = seats("DAL", "STL");
  assert.equal(seats("DAL", "STL").size, 0, "nothing changed");
  const philly = seats("PHI", "STL");
  assert.ok(dallas.size > 0 && [...philly].some((c) => !dallas.has(c)), "new coats");
});

/** Where every puck is drawn, frame by frame: it is the only thing painted in this black. */
const PUCK_BLACK = "#05070F";
test("the puck is painted in every frame of a shot, from his own blade to the end of the replay", () => {
  const { tl, prev } = timeline(true);
  let fill = "", shift = { x: 0, y: 0 }, at: { x: number; y: number } | null = null, drawn: { x: number; y: number }[] = [];
  const pen = new Proxy(() => brush, {
    get: (_t, k) => {
      if (k === "translate") return (x: number, y: number) => { shift = { x, y }; };
      if (k === "save" || k === "restore") return () => { shift = { x: 0, y: 0 }; };
      if (k === "ellipse") return (x: number, y: number) => { at = { x: x + shift.x, y: y + shift.y }; };
      if (k === "fill") return () => { if (fill === PUCK_BLACK && at !== null) drawn.push(at); };
      return Reflect.get(brush as object, k);
    },
    set: (_t, k, v) => { if (k === "fillStyle") fill = String(v); return true; },
  });
  const p = new StagePlayer(canvas(pen), {}), on = prev.puck;
  p.hold(stillScene(prev, OPTS, 1), { at: "shooter", on }, prev.carrier.kind === "pp" ? prev.carrier.id : null);
  void p.play(tl);
  let last: { x: number; y: number } | undefined;
  for (let t = 0; t < tl.result + 600; t += FRAME_MS) {
    drawn = [];
    frames(FRAME_MS);
    const puck = drawn[0];
    assert.ok(puck !== undefined, `no puck at ${t} ms`);
    assert.ok(puck.x > 0 && puck.x < 366 && puck.y > 0 && puck.y < 385, `out of the frame at ${t} ms: ${puck.x.toFixed(0)}, ${puck.y.toFixed(0)}`);
    if (last !== undefined) assert.ok(Math.hypot(puck.x - last.x, puck.y - last.y) < 60, `it jumps at ${t} ms`);
    last = puck;
  }
});
