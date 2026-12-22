/**
 * Every finished run on this device, for the week strip, the streak and your power-play percentage.
 *   powerplay.v1.history  { v: 1, runs: HistoryEntry[] }  oldest first, newest MAX_RUNS kept
 * Dates are Vancouver dates (lib/daily.ts), the same day the Daily uses.
 *
 * Reading never throws: unreadable JSON is an Err, a single bad row is dropped, and a file written by a newer
 * version is an Err that is never overwritten. Main thread only. O(n) per call, n <= MAX_RUNS.
 */
import { err, ok, type Result } from "@powerplay/engine/result.ts";
import { isCalendarDate } from "@powerplay/engine/schema.ts";
import type { GradeReport, GradeWord, Mode, RunSnapshot } from "./contracts.ts";
import { dailyStreak, shiftDate, weekdayIndex } from "./home-logic.ts";
import type { KeyValueStore } from "./run/store.ts";

export const HISTORY_KEY = "powerplay.v1.history";
const VERSION = 1;
const OTHER_VERSION = "unsupported version ";
/** A year of Dailies plus a lot of Endless; about 250 bytes a run, well inside a storage quota. */
export const MAX_RUNS = 1000;

export interface HistoryEntry {
  mode: Mode;
  /** Vancouver date: the Daily's own date, or the day an Endless run was finished. */
  date: string;
  scenarioId: string;
  seed: number;
  teams: { pp: string; pk: string };
  goalsFor: number;
  /** Shorthanded goals against. Net goals = goalsFor - goalsAgainst. */
  goalsAgainst: number;
  percentile: number | null;
  grades: Record<GradeWord, number>;
}

/** One run = one key. A Daily is keyed by its date; an Endless run by its seed, whatever day it is opened again. */
export const runKey = (e: Pick<HistoryEntry, "mode" | "date" | "scenarioId" | "seed">): string =>
  e.mode === "daily" ? `daily:${e.date}` : `endless:${e.scenarioId}:${e.seed}`;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isCount = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0;
const GRADE_WORDS = ["best", "close", "costly", "miss"] as const;

function parseEntry(raw: unknown): HistoryEntry | null {
  if (!isRecord(raw) || !isRecord(raw.teams) || !isRecord(raw.grades)) return null;
  const { mode, date, scenarioId, seed, goalsFor, goalsAgainst, percentile } = raw;
  const { pp, pk } = raw.teams;
  const grades = raw.grades;
  if (mode !== "daily" && mode !== "endless") return null;
  if (typeof date !== "string" || !isCalendarDate(date) || typeof scenarioId !== "string" || !isCount(seed)) return null;
  if (typeof pp !== "string" || typeof pk !== "string" || !isCount(goalsFor) || !isCount(goalsAgainst)) return null;
  if (percentile !== null && !(typeof percentile === "number" && percentile >= 0 && percentile <= 100)) return null;
  if (!GRADE_WORDS.every((w) => isCount(grades[w]))) return null;
  return {
    mode, date, scenarioId, seed, teams: { pp, pk }, goalsFor, goalsAgainst, percentile,
    grades: { best: grades.best as number, close: grades.close as number, costly: grades.costly as number, miss: grades.miss as number },
  };
}

/** Parse the stored text. null (nothing stored) is an empty history. O(n). */
export function parseHistory(raw: string | null): Result<HistoryEntry[]> {
  if (raw === null) return ok([]);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return err(`${HISTORY_KEY}: invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isRecord(json) || !Array.isArray(json.runs)) return err(`${HISTORY_KEY}: not a history`);
  if (json.v !== VERSION) return err(`${HISTORY_KEY}: ${OTHER_VERSION}${String(json.v)}`);
  return ok(json.runs.map(parseEntry).filter((e): e is HistoryEntry => e !== null));
}

export const readHistory = (store: KeyValueStore): Result<HistoryEntry[]> => parseHistory(store.get(HISTORY_KEY));

/**
 * Add a finished run, or refresh the one already there (its grades may have arrived later; its date never moves).
 * Unreadable text is replaced by just this run; another version's file is left alone.
 * false when nothing was saved. O(n).
 */
export function recordRun(store: KeyValueStore, entry: HistoryEntry): boolean {
  const clean = parseEntry(entry);
  if (clean === null) return false;
  const prior = readHistory(store);
  if (!prior.ok && prior.error.includes(OTHER_VERSION)) return false;
  const runs = prior.ok ? prior.value : [];
  const at = runs.findIndex((r) => runKey(r) === runKey(clean));
  const old = runs[at];
  if (old === undefined) runs.push(clean);
  else runs[at] = { ...clean, date: old.date, ...(clean.percentile === null ? { percentile: old.percentile, grades: old.grades } : {}) };
  return store.set(HISTORY_KEY, JSON.stringify({ v: VERSION, runs: runs.slice(-MAX_RUNS) }));
}

/** The entry for a finished run and its report. `today` is used for Endless, which has no date of its own. O(reviews). */
export function historyEntry(run: Pick<RunSnapshot, "mode" | "date" | "scenario" | "input" | "state">, report: GradeReport, today: string): HistoryEntry {
  const grades = { best: 0, close: 0, costly: 0, miss: 0 };
  for (const r of report.reviews) grades[r.grade] += 1;
  return {
    mode: run.mode, date: run.date ?? today, scenarioId: run.scenario.id, seed: run.input.seed,
    teams: { pp: run.scenario.teams.pp, pk: run.scenario.teams.pk },
    goalsFor: Math.max(0, run.state.score.pp - run.scenario.score.pp),
    goalsAgainst: Math.max(0, run.state.score.pk - run.scenario.score.pk),
    percentile: report.percentile, grades,
  };
}

export interface HistoryStats {
  /** Power plays coached. */
  chances: number;
  /** Power plays you scored on. A second goal on the same one does not count twice. */
  converted: number;
  /** 0..100 with one decimal's worth of precision left to the caller; null before the first run. */
  ppPct: number | null;
  goalsFor: number;
  goalsAgainst: number;
  averagePercentile: number | null;
  bestPercentile: number | null;
}

/** Totals over every run. O(n). */
export function historyStats(runs: readonly HistoryEntry[]): HistoryStats {
  const ranked = runs.flatMap((r) => (r.percentile === null ? [] : [r.percentile]));
  const converted = runs.filter((r) => r.goalsFor > 0).length;
  return {
    chances: runs.length,
    converted,
    ppPct: runs.length === 0 ? null : (converted / runs.length) * 100,
    goalsFor: runs.reduce((n, r) => n + r.goalsFor, 0),
    goalsAgainst: runs.reduce((n, r) => n + r.goalsAgainst, 0),
    averagePercentile: ranked.length === 0 ? null : ranked.reduce((a, b) => a + b, 0) / ranked.length,
    bestPercentile: ranked.length === 0 ? null : Math.max(...ranked),
  };
}

/**
 * Daily streak ending today (or yesterday, while today's is still open). `finished` are dates known from the run
 * store (persistence.ts readDailyHistory), which also has Dailies whose result was never opened. O(n).
 */
export function historyStreak(runs: readonly HistoryEntry[], finished: readonly string[], today: string): number {
  return dailyStreak([...finished, ...runs.filter((r) => r.mode === "daily").map((r) => r.date)], today);
}

export type DayState = "scored" | "held" | "played" | "missed" | "today" | "ahead";
export interface WeekDay { date: string; state: DayState; percentile: number | null }

const DAYS_IN_WEEK = 7;
/** Monday to Sunday of the week `today` is in. Empty when `today` is malformed. O(n). */
export function weekStrip(runs: readonly HistoryEntry[], finished: readonly string[], today: string): WeekDay[] {
  const index = weekdayIndex(today);
  if (index === null) return [];
  const byDate = new Map(runs.filter((r) => r.mode === "daily").map((r) => [r.date, r]));
  const done = new Set(finished);
  return Array.from({ length: DAYS_IN_WEEK }, (_, i) => {
    const date = shiftDate(today, i - index) ?? today;
    const run = byDate.get(date);
    if (run !== undefined) return { date, state: run.goalsFor > 0 ? "scored" : "held", percentile: run.percentile };
    const state: DayState = done.has(date) ? "played" : i === index ? "today" : i > index ? "ahead" : "missed";
    return { date, state, percentile: null };
  });
}
