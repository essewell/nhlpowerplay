import { test } from "node:test";
import assert from "node:assert/strict";
import type { CallReview, GradeReport, RunSnapshot } from "./contracts.ts";
import {
  HISTORY_KEY, historyEntry, historyStats, historyStreak, MAX_RUNS, parseHistory, readHistory, recordRun, runKey, weekStrip,
  type HistoryEntry,
} from "./history.ts";
import { createMemoryStore, createStore } from "./run/store.ts";

const entry = (patch: Partial<HistoryEntry> = {}): HistoryEntry => ({
  mode: "daily", date: "2024-05-08", scenarioId: "s", seed: 1, teams: { pp: "AAA", pk: "BBB" }, goalsFor: 0, goalsAgainst: 0,
  percentile: 60, grades: { best: 2, close: 1, costly: 0, miss: 0 }, ...patch,
});
const read = (store = createMemoryStore()) => {
  const r = readHistory(store);
  assert.ok(r.ok);
  return r.value;
};

test("recordRun: writes and reads back a run", () => {
  const store = createMemoryStore();
  recordRun(store, entry());
  assert.deepEqual(read(store), [entry()]);
});

test("recordRun edge: the same run twice is one row, and later grades refresh it", () => {
  const store = createMemoryStore();
  recordRun(store, entry({ percentile: null, grades: { best: 0, close: 0, costly: 0, miss: 0 } }));
  recordRun(store, entry({ percentile: 71 }));
  recordRun(store, entry({ percentile: 71 }));
  assert.equal(read(store).length, 1);
  assert.equal(read(store)[0]?.percentile, 71);
  recordRun(store, entry({ percentile: null, grades: { best: 0, close: 0, costly: 0, miss: 0 } }));
  assert.equal(read(store)[0]?.percentile, 71, "a failed regrade does not wipe good grades");
  assert.equal(read(store)[0]?.grades.best, 2);
});

test("recordRun edge: an Endless run opened again tomorrow keeps its day; another seed is another run", () => {
  const store = createMemoryStore();
  recordRun(store, entry({ mode: "endless", seed: 5 }));
  recordRun(store, entry({ mode: "endless", seed: 5, date: "2024-05-09" }));
  recordRun(store, entry({ mode: "endless", seed: 6 }));
  assert.deepEqual(read(store).map((r) => [r.seed, r.date]), [[5, "2024-05-08"], [6, "2024-05-08"]]);
  assert.notEqual(runKey(entry()), runKey(entry({ mode: "endless" })));
});

test("recordRun edge: capped, oldest dropped first", () => {
  const store = createMemoryStore();
  const runs = Array.from({ length: MAX_RUNS }, (_, seed) => entry({ mode: "endless", seed }));
  store.set(HISTORY_KEY, JSON.stringify({ v: 1, runs }));
  recordRun(store, entry({ mode: "endless", seed: MAX_RUNS }));
  const after = read(store);
  assert.equal(after.length, MAX_RUNS);
  assert.equal(after[0]?.seed, 1);
  assert.equal(after.at(-1)?.seed, MAX_RUNS);
});

test("parseHistory edge: bad JSON and wrong shapes are errors, one bad row is dropped", () => {
  assert.deepEqual(parseHistory(null), { ok: true, value: [] });
  for (const bad of ["{", "[]", "null", "3", '{"v":1}', '{"v":2,"runs":[]}']) assert.equal(parseHistory(bad).ok, false, bad);
  const rows = [entry(), { ...entry(), date: "2024-13-40" }, { ...entry(), percentile: 140 }, { ...entry(), goalsFor: -1 }, null, 4,
    { ...entry(), grades: { best: 1 } }, { ...entry(), mode: "weekly" }];
  const r = parseHistory(JSON.stringify({ v: 1, runs: rows }));
  assert.ok(r.ok);
  assert.deepEqual(r.value, [entry()]);
});

test("recordRun edge: corrupt text is replaced, a newer version's file is never overwritten", () => {
  const store = createMemoryStore();
  store.set(HISTORY_KEY, "{oops");
  recordRun(store, entry());
  assert.deepEqual(read(store), [entry()]);
  const newer = '{"v":2,"runs":[]}';
  store.set(HISTORY_KEY, newer);
  assert.equal(recordRun(store, entry()), false);
  assert.equal(store.get(HISTORY_KEY), newer);
});

test("recordRun edge: blocked storage never throws and still works in-session; an invalid entry is refused", () => {
  const store = createStore(() => {
    throw new Error("blocked");
  });
  assert.equal(recordRun(store, entry()), false);
  assert.deepEqual(read(store as ReturnType<typeof createMemoryStore>), [entry()]);
  assert.equal(recordRun(createMemoryStore(), entry({ percentile: Number.NaN })), false);
});

test("historyStats: PP% counts power plays scored on, not goals; percentiles skip unranked runs", () => {
  const s = historyStats([
    entry({ goalsFor: 2, percentile: 80 }), entry({ goalsFor: 0, goalsAgainst: 1, percentile: 40 }), entry({ goalsFor: 1, percentile: null }),
    entry({ goalsFor: 0, percentile: 60 }),
  ]);
  assert.deepEqual(s, { chances: 4, converted: 2, ppPct: 50, goalsFor: 3, goalsAgainst: 1, averagePercentile: 60, bestPercentile: 80 });
});

test("historyStats edge: 3 for 11 is 27.3%, and nothing played is null, not 0%", () => {
  const runs = Array.from({ length: 11 }, (_, i) => entry({ seed: i, goalsFor: i < 3 ? 1 : 0 }));
  assert.equal(historyStats(runs).ppPct?.toFixed(1), "27.3");
  const none = historyStats([]);
  assert.equal(none.ppPct, null);
  assert.equal(none.averagePercentile, null);
  assert.equal(none.bestPercentile, null);
});

test("historyStreak: Dailies only, joined with dates the run store knows", () => {
  const runs = [entry({ date: "2024-05-07" }), entry({ mode: "endless", date: "2024-05-06", seed: 9 })];
  assert.equal(historyStreak(runs, ["2024-05-08"], "2024-05-08"), 2);
  assert.equal(historyStreak(runs, [], "2024-05-08"), 1);
  assert.equal(historyStreak([], [], "2024-05-08"), 0);
});

test("weekStrip: Monday to Sunday, each day in its own state", () => {
  // 2024-05-08 is a Wednesday.
  const days = weekStrip([entry({ date: "2024-05-06", goalsFor: 1, percentile: 91 }), entry({ mode: "endless", date: "2024-05-08" })], ["2024-05-07"], "2024-05-08");
  assert.deepEqual(days.map((d) => d.state), ["scored", "played", "today", "ahead", "ahead", "ahead", "ahead"]);
  assert.equal(days[0]?.percentile, 91);
  assert.equal(days[0]?.date, "2024-05-06");
  assert.equal(days[6]?.date, "2024-05-12");
});

test("weekStrip edge: Sunday belongs to the week that started on Monday; missed days show; bad dates give nothing", () => {
  const days = weekStrip([entry({ date: "2024-05-12" })], [], "2024-05-12");
  assert.deepEqual(days.map((d) => d.state), ["missed", "missed", "missed", "missed", "missed", "missed", "held"]);
  assert.deepEqual(weekStrip([], [], "nope"), []);
});

test("weekStrip edge: a week across New Year", () =>
  assert.deepEqual([0, 6].map((i) => weekStrip([], [], "2025-01-01")[i]?.date), ["2024-12-30", "2025-01-05"]));

test("historyEntry: net goals from the scoreboard, grades counted, Endless dated today", () => {
  const run = {
    mode: "endless", date: null, scenario: { id: "s", teams: { pp: "AAA", pk: "BBB" }, score: { pp: 1, pk: 2 } },
    input: { seed: 7 }, state: { score: { pp: 2, pk: 3 } },
  } as unknown as RunSnapshot;
  const report: GradeReport = {
    status: "ready", percentile: 55, yourLossPts: 0, typicalLossPts: 0, benches: 1,
    reviews: [{ grade: "best" }, { grade: "miss" }, { grade: "best" }] as CallReview[],
  };
  assert.deepEqual(historyEntry(run, report, "2024-05-08"), entry({
    mode: "endless", seed: 7, goalsFor: 1, goalsAgainst: 1, percentile: 55, grades: { best: 2, close: 0, costly: 0, miss: 1 },
  }));
  assert.equal(historyEntry({ ...run, mode: "daily", date: "2024-05-01" }, report, "2024-05-08").date, "2024-05-01");
});
