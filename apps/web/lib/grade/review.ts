/**
 * Grading a run. `reviewCall` turns one evaluated pause and the call made there into what the player sees;
 * `reportFor` replays a finished run from its seed and calls and grades every pause of it.
 * Pure, no DOM; runs in the run worker and the grade worker. reportFor costs one evaluatePause per call
 * (tens of milliseconds each), so it never belongs on the main thread.
 */
import { benchPercentile } from "@powerplay/engine/bench.ts";
import { evaluatePause, gradeCall, type CallGrade, type PauseEval } from "@powerplay/engine/grader.ts";
import { err, ok, type Result } from "@powerplay/engine/result.ts";
import { applyCall, initRun } from "@powerplay/engine/sim.ts";
import type { Call, RunInput, RunState } from "@powerplay/engine/sim-types.ts";
import type { CallReview, GradeReport } from "../contracts.ts";

export const NO_REPORT: GradeReport = { status: "empty", reviews: [], percentile: null, yourLossPts: 0, typicalLossPts: 0, benches: 0 };

/** O(options). The still is a copy of the pause, for the film room. */
export function reviewCall(ev: PauseEval, state: RunState, call: Call): Result<{ review: CallReview; grade: CallGrade }> {
  const g = gradeCall(ev, call);
  if (!g.ok) return g;
  const { callIndex, grade, best, valuePts, bestPts, lossPts, p } = g.value;
  return ok({
    grade: g.value,
    review: {
      callIndex, grade, call, best, valuePts, bestPts, lossPts, p, clock: { ...state.clock },
      still: {
        phase: state.phase.kind, ppSpots: structuredClone(state.ppSpots), pkPos: structuredClone(state.pkPos), puck: { ...state.puck }, goalie: { ...state.goalie },
        carrierId: state.carrier.kind === "pp" ? state.carrier.id : null,
      },
    },
  });
}

/** The full report of a run: replays it call by call. Errors when the calls do not belong to the input. */
export function reportFor(input: RunInput, calls: readonly Call[]): Result<GradeReport> {
  if (calls.length === 0) return ok(NO_REPORT);
  const init = initRun(input);
  if (!init.ok) return init;
  let state = init.value;
  const startNet = state.score.pp - state.score.pk;
  const evals: PauseEval[] = [], grades: CallGrade[] = [], reviews: CallReview[] = [];
  for (const [i, call] of calls.entries()) {
    if (state.phase.kind === "ended") return err(`call ${i} comes after the end of the run`);
    const ev = evaluatePause(state, input, call);
    if (!ev.ok) return ev;
    const r = reviewCall(ev.value, state, call);
    if (!r.ok) return r;
    evals.push(ev.value);
    grades.push(r.value.grade);
    reviews.push(r.value.review);
    const next = applyCall(state, input, call, state.callCount);
    if (!next.ok) return next;
    state = next.value;
  }
  const bench = benchPercentile(evals, grades, state.score.pp - state.score.pk - startNet, input.seed);
  if (!bench.ok) return bench;
  return ok({ status: "ready", reviews, ...bench.value });
}
