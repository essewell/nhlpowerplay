/**
 * Test-only: a finished SYNTHETIC run played through the real engine, with a hand-made GradeReport over its real
 * pauses. Grades and values are invented to exercise the screen; the calls, clocks and positions are the engine's.
 */
import { applyCall, initRun, legalCalls } from "@powerplay/engine/sim.ts";
import type { Result } from "@powerplay/engine/result.ts";
import type { RunState } from "@powerplay/engine/sim-types.ts";
import type { CallReview, GradeReport, GradeWord, RunSnapshot } from "../contracts.ts";
import { V1_LOAD_OPTS } from "../data.ts";
import { toScenarioView } from "../view.ts";
import { fixtureSource, SCENARIO_A } from "./fixtures.ts";

const must = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const GRADES: readonly GradeWord[] = ["best", "close", "costly", "miss"];
const LOSS: Record<GradeWord, number> = { best: 0, close: 0.8, costly: 3.1, miss: 7.4 };

/** Play scenario A with option `pick(i, n)` at pause i, and review every call. */
export async function reviewedRun(seed: number, pick: (i: number, n: number) => number): Promise<{ run: RunSnapshot; report: GradeReport }> {
  const loaded = must(await fixtureSource().runInput(SCENARIO_A, V1_LOAD_OPTS));
  const input = { ...loaded.loaded.input, seed };
  let state: RunState = must(initRun(input));
  const calls: RunSnapshot["calls"] = [];
  const reviews: CallReview[] = [];
  while (state.phase.kind !== "ended") {
    const options = must(legalCalls(state, input));
    const i = calls.length;
    const taken = options[pick(i, options.length) % options.length];
    const other = options[(i * 7 + 3) % options.length];
    if (taken === undefined || other === undefined) throw new Error("no options");
    const grade = GRADES[(i * 3) % GRADES.length] ?? "best";
    reviews.push({
      callIndex: i, grade, call: taken.call, best: grade === "best" ? taken.call : other.call,
      valuePts: 9 - LOSS[grade], bestPts: 9, lossPts: LOSS[grade], p: taken.p, clock: state.clock,
      still: {
        phase: state.phase.kind, ppSpots: state.ppSpots, pkPos: state.pkPos, puck: state.puck, goalie: state.goalie,
        carrierId: state.carrier.kind === "pp" ? state.carrier.id : null,
      },
    });
    calls.push(taken.call);
    state = must(applyCall(state, input, taken.call, i));
  }
  const run: RunSnapshot = {
    mode: "daily", date: "2099-01-01", scenario: toScenarioView(loaded.scenario), input, state, phase: state.phase,
    machineState: "ended", options: [], calls, flags: [], error: null, review: null, busy: false,
  };
  return { run, report: { status: "ready", reviews, percentile: 78, yourLossPts: 9.2, typicalLossPts: 11.8, benches: 400 } };
}
