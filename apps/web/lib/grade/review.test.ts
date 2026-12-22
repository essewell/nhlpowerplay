/** Reports over the engine's synthetic fixtures (sim-fixtures.ts: invented players and rates). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluatePause } from "@powerplay/engine/grader.ts";
import type { Result } from "@powerplay/engine/result.ts";
import { fiveOnFour, staggeredFiveOnThree } from "@powerplay/engine/sim-fixtures.ts";
import { applyCall, initRun, legalCalls } from "@powerplay/engine/sim.ts";
import type { Call, RunInput, RunState } from "@powerplay/engine/sim-types.ts";
import type { GradeReport } from "../contracts.ts";
import { NO_REPORT, reportFor, reviewCall } from "./review.ts";

const val = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

type Pick = (state: RunState, input: RunInput) => Call;
/** Plays to the end; returns the calls and the state each was made at. */
function play(input: RunInput, pick: Pick): { calls: Call[]; pauses: RunState[] } {
  let state = val(initRun(input));
  const calls: Call[] = [], pauses: RunState[] = [];
  while (state.phase.kind !== "ended") {
    const call = pick(state, input);
    calls.push(call);
    pauses.push(state);
    state = val(applyCall(state, input, call, state.callCount));
  }
  return { calls, pauses };
}
const nth = (k: number): Pick => (s, input) => {
  const o = val(legalCalls(s, input));
  const c = o[(s.callCount * 5 + k) % o.length];
  if (c === undefined) throw new Error("no options");
  return c.call;
};
const best: Pick = (s, input) => {
  const ev = val(evaluatePause(s, input)), o = ev.options[ev.best];
  if (o === undefined) throw new Error("no best");
  return o.call;
};

test("reportFor: one review per call, in order, each showing the pause it was made at", () => {
  const input = fiveOnFour({ seed: 3, formation: "one_three_one" });
  const { calls, pauses } = play(input, nth(1));
  const r = val(reportFor(input, calls));
  assert.equal(r.status, "ready");
  assert.deepEqual(r.reviews.map((x) => x.call), calls);
  assert.deepEqual(r.reviews.map((x) => x.callIndex), calls.map((_, i) => i));
  r.reviews.forEach((x, i) => {
    const s = pauses[i];
    assert.ok(s);
    assert.deepEqual(x.clock, s.clock);
    assert.deepEqual(x.still, {
      phase: s.phase.kind, ppSpots: s.ppSpots, pkPos: s.pkPos, puck: s.puck, goalie: s.goalie, carrierId: s.carrier.kind === "pp" ? s.carrier.id : null,
    });
    assert.ok(x.lossPts >= 0 && Math.abs(x.bestPts - x.valuePts - x.lossPts) < 1e-9);
    assert.ok(x.p >= 0 && x.p <= 1);
  });
  assert.ok(Math.abs(r.yourLossPts - r.reviews.reduce((n, x) => n + x.lossPts, 0)) < 1e-9);
});

test("reportFor: perfect calls lose nothing and out-rank careless ones", () => {
  const input = fiveOnFour({ seed: 11 });
  const good = val(reportFor(input, play(input, best).calls));
  assert.ok(good.reviews.every((x) => x.grade === "best" && x.lossPts === 0));
  const bad = val(reportFor(input, play(input, nth(2)).calls));
  assert.ok(bad.yourLossPts > 0);
  assert.ok((good.percentile ?? 0) > (bad.percentile ?? 100), `${good.percentile} vs ${bad.percentile}`);
});

test("reportFor: the percentile stays in 0..100, over a stagger too", () => {
  for (const build of [fiveOnFour, staggeredFiveOnThree]) {
    for (let seed = 1; seed <= 4; seed++) {
      const input = build({ seed });
      const r = val(reportFor(input, play(input, nth(seed)).calls));
      assert.ok(r.percentile !== null && r.percentile >= 0 && r.percentile <= 100, String(r.percentile));
      assert.ok(r.benches > 0 && r.typicalLossPts > 0);
    }
  }
});

test("reportFor: same input and calls, same report; the input is left alone", () => {
  const input = fiveOnFour({ seed: 5 });
  const { calls } = play(input, nth(0));
  const before = JSON.stringify(input);
  const a: GradeReport = val(reportFor(input, calls));
  assert.deepEqual(val(reportFor(input, calls)), a);
  assert.equal(JSON.stringify(input), before);
});

test("reportFor edge: no calls is an empty report, not an error", () => {
  assert.deepEqual(val(reportFor(fiveOnFour(), [])), NO_REPORT);
});

test("reportFor edge: a run that is not over yet is graded as far as it goes", () => {
  const input = fiveOnFour({ seed: 3 });
  const { calls } = play(input, nth(1));
  assert.ok(calls.length > 1);
  assert.equal(val(reportFor(input, calls.slice(0, 1))).reviews.length, 1);
});

test("reportFor edge: calls past the end, and calls that were never on offer, are errors", () => {
  const input = fiveOnFour({ seed: 3 });
  const { calls } = play(input, nth(1));
  const past = reportFor(input, [...calls, { type: "pass", to: 101 }]);
  assert.ok(!past.ok);
  assert.match(past.error, /after the end/);
  const never = reportFor(input, [{ type: "pass", to: 424242 }, ...calls.slice(1)]);
  assert.ok(!never.ok);
  assert.match(never.error, /not an option/);
});

test("reviewCall: the still is a copy, so later changes to the run cannot redraw the film", () => {
  const input = fiveOnFour({ seed: 3 }), state = val(initRun(input)), ev = val(evaluatePause(state, input));
  const { review, grade } = val(reviewCall(ev, state, nth(1)(state, input)));
  assert.equal(review.grade, grade.grade);
  const spots = structuredClone(state.ppSpots), clock = { ...state.clock };
  state.ppSpots.pop();
  state.puck.x += 40;
  state.clock.elapsedS += 9;
  assert.deepEqual(review.still.ppSpots, spots);
  assert.deepEqual(review.clock, clock);
  assert.notEqual(review.still.puck.x, state.puck.x);
});

test("reviewCall edge: a call that was not on offer is an error", () => {
  const input = fiveOnFour(), state = val(initRun(input));
  assert.equal(reviewCall(val(evaluatePause(state, input)), state, { type: "breakout", method: "rim" }).ok, false);
});
