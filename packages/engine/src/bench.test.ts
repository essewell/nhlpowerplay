/** Simulated benches. SYNTHETIC pauses and fixtures only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { benchPercentile, benchTemperature, softPick, type BenchReport } from "./bench.ts";
import { BENCH } from "./constants.ts";
import { evaluatePause, gradeCall, type CallGrade, type PauseEval } from "./grader.ts";
import { mulberry32 } from "./modes.ts";
import type { Result } from "./result.ts";
import { fiveOnFour } from "./sim-fixtures.ts";
import type { Call } from "./sim-types.ts";
import { applyCall, initRun, legalCalls } from "./sim.ts";

function val<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`expected ok, got error: ${r.error}`);
  return r.value;
}
const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
/** A pause with the given values (goals); calls are placeholders. */
const pause = (callIndex: number, values: number[]): PauseEval => ({ callIndex,
  options: values.map((value, to): { call: Call; p: number; value: number } => ({ call: { type: "pass", to }, p: 0.5, value })),
  best: values.indexOf(Math.max(...values)) });
const pick = (ev: PauseEval, i: number): CallGrade => val(gradeCall(ev, ev.options[i]?.call ?? assert.fail("no option")));
const PAUSES = Array.from({ length: 10 }, (_, i) => pause(i, [0.2, 0.19, 0.17, 0.14, 0.1, 0.05]));

/** Graded full runs of at least 8 pauses under a policy: `pickAt(ev, rand)` returns an option index, null = random legal call. */
function runs(n: number, pickAt: ((ev: PauseEval, rand: () => number) => number) | null): { noGoal: number[]; goal: number[]; all: number[] } {
  const out = { noGoal: [] as number[], goal: [] as number[], all: [] as number[] };
  for (let seed = 1; out.all.length < n; seed++) {
    const input = fiveOnFour({ seed, kill: (["box", "diamond", "press"] as const)[seed % 3] ?? "box" }), rand = mulberry32(seed);
    let s = val(initRun(input));
    const evals: PauseEval[] = [], grades: CallGrade[] = [];
    while (s.phase.kind !== "ended") {
      const ev = val(evaluatePause(s, input)), legal = val(legalCalls(s, input));
      const call = (pickAt === null ? legal[Math.floor(rand() * legal.length)] : ev.options[pickAt(ev, rand)])?.call ?? assert.fail("no call");
      evals.push(ev);
      grades.push(val(gradeCall(ev, call)));
      s = val(applyCall(s, input, call, s.callCount));
    }
    if (evals.length < 8) continue;
    const net = s.score.pp - input.score.pp - (s.score.pk - input.score.pk);
    const { percentile } = val(benchPercentile(evals, grades, net, seed));
    out.all.push(percentile);
    // The same calls with each result: what the scoreboard alone is worth.
    out.goal.push(val(benchPercentile(evals, grades, 1, seed)).percentile);
    out.noGoal.push(val(benchPercentile(evals, grades, 0, seed)).percentile);
  }
  return out;
}

test("benchPercentile: sharp runs land high, middling ones in the middle, random ones at the bottom (real pauses)", () => {
  const sharp = runs(10, (ev) => ev.best), mid = runs(16, (ev, r) => softPick(ev.options.map((o) => o.value), benchTemperature(0.5), r()));
  const random = runs(16, null);
  console.log(`percentiles: sharp ${mean(sharp.noGoal).toFixed(0)} / ${mean(sharp.goal).toFixed(0)} (no goal / goal), middling ${mean(mid.all).toFixed(0)}, `
    + `random ${mean(random.all).toFixed(0)}; a goal is worth ${(mean(mid.goal) - mean(mid.noGoal)).toFixed(0)} in the middle`);
  assert.ok(mean(sharp.goal) >= 95 && mean(sharp.noGoal) >= 80);
  assert.ok(Math.abs(mean(mid.all) - 50) <= 15);
  assert.ok(mean(random.all) < 10);
  const worth = mean(mid.goal) - mean(mid.noGoal);
  assert.ok(worth >= 10 && worth <= 25, `a goal is worth ${worth} points`);
});
test("benchPercentile: report fields, monotone in lost points and in the result", () => {
  const at = (i: number, net: number): BenchReport => val(benchPercentile(PAUSES, PAUSES.map((p) => pick(p, i)), net, 7));
  assert.equal(at(0, 0).yourLossPts, 0);
  assert.ok(Math.abs(at(1, 0).yourLossPts - 10) < 1e-9);
  assert.equal(at(0, 0).benches, BENCH.COUNT);
  assert.ok(at(0, 0).typicalLossPts > 0);
  for (let i = 1; i < 6; i++) assert.ok(at(i, 0).percentile <= at(i - 1, 0).percentile);
  assert.ok(at(1, 1).percentile > at(1, 0).percentile && at(1, 0).percentile > at(1, -1).percentile);
  assert.equal(at(1, 5).percentile, at(1, 1).percentile, "one goal is as far as the scoreboard counts");
});
test("benchPercentile: deterministic in the seed", () => {
  const g = PAUSES.map((p) => pick(p, 2));
  assert.deepEqual(benchPercentile(PAUSES, g, 0, 3), benchPercentile(PAUSES, g, 0, 3));
  assert.notDeepEqual(benchPercentile(PAUSES, g, 0, 3), benchPercentile(PAUSES, g, 0, 4));
});
test("benchPercentile edge: empty, mismatched, broken pauses and numbers are errors", () => {
  const p0 = pause(0, [0.1, 0.2]), g = [pick(p0, 0)];
  assert.equal(benchPercentile([], [], 0, 1).ok, false);
  assert.equal(benchPercentile([p0], [], 0, 1).ok, false);
  assert.equal(benchPercentile([p0], g, NaN, 1).ok, false);
  assert.equal(benchPercentile([p0], g, 0, 1.5).ok, false);
  assert.equal(benchPercentile([{ ...p0, best: 9 }], g, 0, 1).ok, false);
  assert.equal(benchPercentile([{ ...p0, options: [] }], g, 0, 1).ok, false);
  assert.equal(benchPercentile([pause(0, [0.1, NaN])], g, 0, 1).ok, false);
});
test("benchPercentile edge: a pause with nothing to choose is a tie near the middle", () => {
  const only = pause(0, [0]);
  const r = val(benchPercentile([only], [pick(only, 0)], 0, 1));
  assert.deepEqual([r.percentile, r.yourLossPts, r.typicalLossPts], [50, 0, 0]);
});
test("softPick / benchTemperature: sharp takes the best, loose spreads out, ends of the draw stay in range", () => {
  assert.ok(Math.abs(benchTemperature(0) - BENCH.T_SHARP) < 1e-12 && Math.abs(benchTemperature(1) - BENCH.T_LOOSE) < 1e-12);
  const v = [0.1, 0.3, 0.2];
  for (const u of [0, 0.5, 0.999999]) assert.equal(softPick(v, 1e-6, u), 1);
  assert.deepEqual([softPick(v, 1e9, 0), softPick(v, 1e9, 0.5), softPick(v, 1e9, 0.99)], [0, 1, 2]);
  assert.equal(softPick([0.4], 0.01, 0.7), 0);
  assert.equal(softPick(v, 0.01, 1), 1, "rounding past the end falls back to the best");
  assert.equal(softPick([-5, -5], 0.01, 0.75), 1);
});
