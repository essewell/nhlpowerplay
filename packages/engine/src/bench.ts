/**
 * How a run compares with other benches: simulated coaches face the SAME pauses, each with its own skill,
 * and lose points by picking worse options. Judging the calls rather than the scoreboard keeps luck small;
 * the final score still counts for a modest bonus (BENCH.RESULT_SD, worth roughly 10 to 15 percentile
 * points around the middle), because a goal should feel like something.
 *
 * Model (ASSUMPTION, not data about real benches): a bench picks option i with weight exp(value / T), T
 * from sharp to loose. Its own result is one goal or none, sampled with the value it had left: the best
 * value at the first pause minus the points it lost.
 *
 * Stateless and deterministic: all randomness comes from `seed`. O(B x P x C) for B benches, P pauses, C options.
 */
import { BENCH, POINTS_PER_GOAL } from "./constants.ts";
import type { CallGrade, PauseEval } from "./grader.ts";
import { mulberry32 } from "./modes.ts";
import { err, ok, type Result } from "./result.ts";

export interface BenchReport { percentile: number; yourLossPts: number; typicalLossPts: number; benches: number }

/** O(1). Softmax temperature of the bench at skill quantile q (0 = sharpest, 1 = loosest), in goals. */
export const benchTemperature = (q: number): number => BENCH.T_SHARP * (BENCH.T_LOOSE / BENCH.T_SHARP) ** q;

/** O(C). Index of the option a bench with temperature `t` picks, for a uniform draw u in [0, 1). */
export function softPick(values: readonly number[], t: number, u: number): number {
  const top = Math.max(...values);
  const w = values.map((v) => Math.exp((v - top) / t));
  let x = u * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < w.length; i++) {
    x -= w[i] ?? 0;
    if (x < 0) return i;
  }
  return values.indexOf(top); // rounding left a sliver past the last option
}

/** Percentile (0-100, ties count half) of a graded run against simulated benches at the same pauses. Cost: see the header. */
export function benchPercentile(evals: PauseEval[], grades: CallGrade[], netGoals: number, seed: number): Result<BenchReport> {
  if (evals.length === 0) return err("nothing to grade");
  if (grades.length !== evals.length) return err(`${grades.length} grades for ${evals.length} pauses`);
  if (!Number.isFinite(netGoals)) return err(`invalid net goals ${netGoals}`);
  if (!Number.isInteger(seed)) return err(`seed must be an integer, got ${seed}`);
  const pauses: { values: number[]; best: number }[] = [];
  for (const e of evals) {
    const values = e.options.map((o) => o.value), best = values[e.best];
    if (best === undefined || !values.every(Number.isFinite)) return err(`pause ${e.callIndex} has no valid options`);
    pauses.push({ values, best });
  }
  const yourLossPts = grades.reduce((s, g) => s + g.lossPts, 0);
  if (!Number.isFinite(yourLossPts)) return err("invalid lost points");

  const rand = mulberry32(seed), n = BENCH.COUNT, start = pauses[0]?.best ?? 0;
  const benches: { loss: number; goal: number }[] = [];
  for (let b = 0; b < n; b++) {
    const t = benchTemperature((b + 0.5) / n);
    let lost = 0;
    for (const p of pauses) lost += p.best - (p.values[softPick(p.values, t, rand())] ?? p.best);
    const pGoal = Math.min(BENCH.P_GOAL_MAX, Math.max(BENCH.P_GOAL_MIN, start - lost));
    benches.push({ loss: lost * POINTS_PER_GOAL, goal: rand() < pGoal ? 1 : 0 });
  }
  const mean = benches.reduce((s, b) => s + b.loss, 0) / n;
  const bonus = BENCH.RESULT_SD * Math.sqrt(benches.reduce((s, b) => s + (b.loss - mean) ** 2, 0) / n);
  const score = (loss: number, goals: number): number =>
    bonus * Math.min(BENCH.RESULT_CAP, Math.max(-BENCH.RESULT_CAP, goals)) - loss;
  const mine = score(yourLossPts, netGoals);
  let beaten = 0;
  for (const b of benches) {
    const s = score(b.loss, b.goal);
    beaten += s < mine ? 1 : s === mine ? 0.5 : 0;
  }
  const sorted = benches.map((b) => b.loss).sort((a, b) => a - b);
  return ok({ percentile: Math.round((beaten / n) * 100), yourLossPts, typicalLossPts: sorted[Math.floor(n / 2)] ?? 0, benches: n });
}
