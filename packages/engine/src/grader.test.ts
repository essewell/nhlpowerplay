/** Exact grader: structure, edge cases, speed. The check against real play is in grader.mc.test.ts. SYNTHETIC data only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { absS } from "./clock.ts";
import { GRADE_MAX_LOSS_PTS, MAX_CALLS_PER_RUN, POINTS_PER_GOAL } from "./constants.ts";
import { evaluatePause, gradeCall, soundPolicy, type PauseEval } from "./grader.ts";
import { fnv1a, mulberry32 } from "./modes.ts";
import type { Result } from "./result.ts";
import { ALL_FIXTURES, fiveOnFour, major, sixOnFourGoaliePulled, staggeredFiveOnThree } from "./sim-fixtures.ts";
import type { Call, RunInput, RunState } from "./sim-types.ts";
import { applyCall, initRun, legalCalls } from "./sim.ts";

function val<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`expected ok, got error: ${r.error}`);
  return r.value;
}
function isErr<T>(r: Result<T>, re?: RegExp): void {
  assert.equal(r.ok, false, "expected an error");
  if (re && !r.ok) assert.match(r.error, re);
}
const bestValue = (ev: PauseEval): number => ev.options[ev.best]?.value ?? assert.fail("no best option");

/** Random legal walk; calls `visit` at every pause. */
function walk(input: RunInput, seed: number, visit: (s: RunState) => void): void {
  const rand = mulberry32(seed);
  let s = val(initRun(input));
  while (s.phase.kind !== "ended" && s.callCount < MAX_CALLS_PER_RUN) {
    visit(s);
    const o = val(legalCalls(s, input));
    s = val(applyCall(s, input, o[Math.floor(rand() * o.length)]?.call ?? assert.fail("no call"), s.callCount));
  }
}
/** First pause of the wanted phase on random walks. */
function pauseOf(input: RunInput, kind: RunState["phase"]["kind"], where: (s: RunState) => boolean = () => true): RunState {
  for (let seed = 1; seed < 200; seed++) {
    let hit: RunState | null = null;
    walk({ ...input, seed }, seed, (s) => { if (hit === null && s.phase.kind === kind && where(s)) hit = s; });
    if (hit !== null) return hit;
  }
  return assert.fail(`no ${kind} pause found`);
}

test("evaluatePause: options follow legalCalls (same calls, same odds), best is the argmax", () => {
  for (const kill of ["box", "diamond", "press"] as const) {
    const input = fiveOnFour({ kill, seed: 3 });
    walk(input, 5, (s) => {
      const ev = val(evaluatePause(s, input)), legal = val(legalCalls(s, input));
      assert.equal(ev.callIndex, s.callCount);
      legal.forEach((o, i) => {
        assert.deepEqual(ev.options[i]?.call, o.call);
        assert.equal(ev.options[i]?.p, o.p);
      });
      assert.equal(bestValue(ev), Math.max(...ev.options.map((o) => o.value)));
      if (s.phase.kind === "decision") assert.equal(ev.options.length, legal.length);
      else assert.equal(ev.options.length, legal.length * 4, "three other formations follow");
    });
  }
});
test("evaluatePause: every fixture, kill and phase gives finite values within what a power play can yield", () => {
  let n = 0;
  for (const [name, build] of Object.entries(ALL_FIXTURES)) for (const kill of ["box", "diamond", "press"] as const) {
    const seed = fnv1a(`${name}-${kill}`), input = build({ seed, kill, askEveryTouch: seed % 2 === 0, formation: (["umbrella", "spread"] as const)[seed % 2] });
    walk(input, seed, (s) => {
      for (const o of val(evaluatePause(s, input)).options) {
        n++;
        assert.ok(Number.isFinite(o.value) && o.value > -1 && o.value < 4, `${name}/${kill} ${JSON.stringify(o)}`);
      }
    });
  }
  assert.ok(n > 5000);
});
test("evaluatePause: with one second left there is still time to shoot, and only to shoot", () => {
  const input = fiveOnFour();
  const s = pauseOf(input, "decision");
  const now = val(absS(s.clock, input.gameType));
  const left = (sec: number): ReturnType<typeof evaluatePause> => evaluatePause({ ...s, penalties: s.penalties.map((p) => ({ ...p, expiresAtS: now + sec })) }, input);
  const one = val(left(1));
  assert.equal(one.options[one.best]?.call.type, "shoot");
  for (const o of one.options) {
    if (o.call.type === "shoot") assert.ok(o.value > 0);
    if (o.call.type === "pass" || o.call.type === "set_play") assert.equal(o.value, 0, o.call.type);
  }
  assert.ok(bestValue(val(left(5))) >= bestValue(one));
});
test("evaluatePause: more time is worth more; a major and a 5-on-3 are worth more than a minor", () => {
  const start = (input: RunInput): number => bestValue(val(evaluatePause(val(initRun(input)), input)));
  const minor = start(fiveOnFour({ kill: "box" }));
  assert.ok(start(major({ kill: "box" })) > minor * 1.5);
  assert.ok(start(staggeredFiveOnThree({ kill: "box" })) > minor);
  assert.ok(start(sixOnFourGoaliePulled({ kill: "box" })) < minor, "an empty net costs");
  const input = fiveOnFour({ kill: "box" }), s = val(initRun(input)), now = val(absS(s.clock, input.gameType));
  let last = -1;
  for (const left of [5, 20, 60, 120]) {
    const v = bestValue(val(evaluatePause({ ...s, penalties: s.penalties.map((p) => ({ ...p, expiresAtS: now + left })) }, input)));
    assert.ok(v >= last, `${left} s: ${v} < ${last}`);
    last = v;
  }
});
test("evaluatePause: a man who is not sent in for draws does not make a later draw worth more", () => {
  const input = fiveOnFour();
  const pause = pauseOf(input, "decision");
  const withRate = (faceoffWinRate: number, takesDraws: boolean): number[] => {
    const skaters = input.pp.skaters.map((s, i) => (i === 0 ? { ...s, faceoffWinRate, takesDraws } : s));
    const run = { ...input, pp: { skaters } };
    return val(evaluatePause(pause, run)).options.map((o) => o.value);
  };
  assert.deepEqual(withRate(0.95, false), withRate(0.05, false));
  assert.notDeepEqual(withRate(0.95, true), withRate(0.05, true), "and he does when he can be");
});

test("evaluatePause: pure and deterministic, survives JSON", () => {
  const input = fiveOnFour({ seed: 9 }), s = pauseOf(input, "decision"), before = JSON.stringify(s);
  const a = val(evaluatePause(s, input));
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(val(evaluatePause(JSON.parse(before) as RunState, input)), a);
});
test("evaluatePause edge: ended run, broken state, broken input are errors", () => {
  const input = fiveOnFour(), s = val(initRun(input));
  isErr(evaluatePause({ ...s, phase: { kind: "ended", reason: "pp_expired", detail: null } }, input), /ended/);
  isErr(evaluatePause(null as unknown as RunState, input));
  isErr(evaluatePause({ ...s, ppSpots: [] }, input));
  isErr(evaluatePause(s, { ...input, rates: [] }));
  isErr(evaluatePause(s, null as unknown as RunInput));
  isErr(evaluatePause({ ...pauseOf(input, "decision"), carrier: { kind: "pk" } }, input), /carrier/);
});
test("evaluatePause: fast enough to grade a run between two screens", () => {
  const worst: Record<string, number> = {};
  for (const [name, build] of Object.entries(ALL_FIXTURES)) {
    const input = build({ seed: 2 }), ms: number[] = [];
    walk(input, 2, (s) => { const t = process.hrtime.bigint(); val(evaluatePause(s, input)); ms.push(Number(process.hrtime.bigint() - t) / 1e6); });
    worst[name] = ms.sort((a, b) => a - b)[Math.floor(ms.length / 2)] ?? 0;
  }
  console.log("evaluatePause median ms:", Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, Number(v.toFixed(1))])));
  // Loose on purpose: CI machines are shared. The figure to watch is the printed one.
  for (const [k, v] of Object.entries(worst)) assert.ok(v < 150, `${k}: median ${v.toFixed(0)} ms`);
});

// ---------------------------------------------------------------- gradeCall
const ev = (values: number[]): PauseEval => ({ callIndex: 4, best: values.indexOf(Math.max(...values)),
  options: values.map((value, to) => ({ call: { type: "pass", to }, p: 0.25, value })) });
test("gradeCall: words follow the thresholds, points are goals x 100", () => {
  const pt = 1 / POINTS_PER_GOAL, { BEST, CLOSE, COSTLY } = GRADE_MAX_LOSS_PTS, eps = 1e-6;
  const at = (loss: number): string => val(gradeCall(ev([0.3, 0.3 - loss * pt]), { type: "pass", to: 1 })).grade;
  assert.deepEqual([at(0), at(BEST - eps), at(BEST + eps), at(CLOSE - eps), at(CLOSE + eps), at(COSTLY - eps), at(COSTLY + eps)],
    ["best", "best", "close", "close", "costly", "costly", "miss"]);
  const g = val(gradeCall(ev([0.3, 0.27]), { type: "pass", to: 1 }));
  assert.deepEqual([g.callIndex, g.call, g.best, g.p], [4, { type: "pass", to: 1 }, { type: "pass", to: 0 }, 0.25]);
  assert.ok(Math.abs(g.valuePts - 27) < 1e-9 && Math.abs(g.bestPts - 30) < 1e-9 && Math.abs(g.lossPts - 3) < 1e-9);
});
test("gradeCall: draws and entries carrying another formation are graded as that option", () => {
  const input = fiveOnFour({ formation: "umbrella", kill: "box" });
  for (const [kind, call] of [["faceoff", { type: "faceoff", takerId: 101, target: "point" }], ["zone_entry", { type: "zone_entry", method: "carry", lane: "left" }]] as [RunState["phase"]["kind"], Call][]) {
    const e = val(evaluatePause(pauseOf(input, kind), input));
    const v = (formation?: string): number => val(gradeCall(e, { ...call, ...(formation === undefined ? {} : { formation }) } as Call)).valuePts;
    assert.equal(v(), v("umbrella"), "no formation = the current one");
    assert.equal(new Set(["umbrella", "one_three_one", "overload", "spread"].map(v)).size, 4);
    isErr(gradeCall(e, { ...call, formation: "box" } as unknown as Call), /not an option/);
  }
  const e = val(evaluatePause(pauseOf(input, "zone_entry"), input));
  assert.deepEqual(val(gradeCall(e, { type: "zone_entry", method: "drop" })).valuePts, val(gradeCall(e, { type: "zone_entry", method: "drop", lane: "middle" })).valuePts);
});
test("gradeCall edge: calls that were not on offer, junk and an empty evaluation are errors", () => {
  const e = ev([0.1, 0.2]);
  isErr(gradeCall(e, { type: "pass", to: 9 }), /not an option/);
  isErr(gradeCall(e, { type: "skate", to: "slot" }), /not an option/);
  isErr(gradeCall(e, null as unknown as Call));
  isErr(gradeCall(e, { type: "teleport" } as unknown as Call), /not an option/);
  isErr(gradeCall({ callIndex: 0, options: [], best: 0 }, { type: "pass", to: 0 }), /best/);
});

// ---------------------------------------------------------------- soundPolicy
test("soundPolicy: agrees with evaluatePause on every option it considers, never skates, ends runs", () => {
  for (const build of [fiveOnFour, staggeredFiveOnThree]) {
    const input = build({ seed: 11 }), play = soundPolicy(input);
    let s = val(initRun(input)), n = 0;
    while (s.phase.kind !== "ended") {
      const { call, value } = val(play(s));
      assert.notEqual(call.type, "skate");
      const o = val(gradeCall(val(evaluatePause(s, input)), call));
      assert.ok(Math.abs(o.valuePts / POINTS_PER_GOAL - value) < 1e-9, `${o.valuePts} vs ${value}`);
      s = val(applyCall(s, input, call, s.callCount));
      assert.ok(n++ < MAX_CALLS_PER_RUN);
    }
    isErr(play(s), /ended/);
  }
});
