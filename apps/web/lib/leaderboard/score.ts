/**
 * The official score. The browser sends the calls and nothing else that counts: the server looks up what that day's
 * power play was, plays the run again on the same engine and grades it with the same grader. Server only.
 *
 * What this proves: the run is legal, finished, on the right power play with the right luck, and scored right.
 * What it cannot prove: that a person made the calls. The game runs on the player's device with a known seed, so someone
 * who reads the code can work out the best ones.
 */
import { replay } from "@powerplay/engine/sim.ts";
import { MAX_CALLS_PER_RUN } from "@powerplay/engine/constants.ts";
import { daysBetween, pickDaily, vancouverDate } from "../daily.ts";
import { V1_LOAD_OPTS, type DataSource } from "../data.ts";
import { reportFor } from "../grade/review.ts";
import { parseStoredRun, RUN_VERSION, type StoredRun } from "../run/persistence.ts";
import { LATE_DAYS, type Reply } from "./types.ts";

export interface Official { run: StoredRun; date: string; percentile: number; lossPts: number; scored: boolean }

/** British Columbia stopped changing its clocks in 2026, and a phone or a server with older time zone data turns the day an hour off. */
const EARLY_MS = 3_600_000;
/** The board shows and ranks chance given up to a tenth of a point, so ties on screen are ties. */
export const roundLoss = (pts: number): number => Math.round(pts * 10) / 10;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

/** About 20 ms per call on a laptop. Rejects only if the grader throws; a bad run is a value. */
export async function officialScore(raw: unknown, source: DataSource, now: Date): Promise<Reply<Official>> {
  const no = (problem: "run" | "closed" | "version" | "unreachable", why: string): Reply<Official> => {
    console.warn(`leaderboard: ${problem}: ${why}`);
    return { ok: false, problem };
  };
  if (isObject(raw) && typeof raw.v === "number" && raw.v !== RUN_VERSION) return no("version", `run version ${raw.v}`);
  const parsed = parseStoredRun(raw, "daily");
  if (!parsed.ok) return no("run", parsed.error);
  const run = parsed.value, date = run.date;
  if (date === null || run.calls.length === 0 || run.calls.length > MAX_CALLS_PER_RUN) return no("run", "no date or no calls");
  const early = daysBetween(date, vancouverDate(new Date(now.getTime() + EARLY_MS))), late = daysBetween(date, vancouverDate(now));
  if (early === null || late === null || early < 0 || late > LATE_DAYS) return no("closed", date);

  const bundle = await source.bundle();
  if (!bundle.ok) return no("unreachable", bundle.error);
  const pick = pickDaily(date, bundle.value.schedule, bundle.value.endlessIndex);
  if (!pick.ok) return no("unreachable", pick.error);
  if (pick.value.scenarioId !== run.scenarioId) return no("run", `${run.scenarioId} is not the Daily of ${date}`);
  const loaded = await source.runInput(run.scenarioId, { ...V1_LOAD_OPTS, formation: run.formation });
  if (!loaded.ok) return no("unreachable", loaded.error);
  const { input } = loaded.value.loaded;
  if (input.seed !== run.seed) return no("run", "not the Daily's seed");

  const end = replay(input, run.calls);
  if (!end.ok) return no("run", end.error);
  if (end.value.phase.kind !== "ended") return no("run", "the run is not over");
  const report = reportFor(input, run.calls);
  if (!report.ok || report.value.percentile === null) return no("run", report.ok ? "nothing to grade" : report.error);
  return {
    ok: true,
    value: {
      run, date, percentile: report.value.percentile, lossPts: roundLoss(report.value.yourLossPts),
      scored: end.value.score.pp > loaded.value.scenario.state.score.pp,
    },
  };
}
