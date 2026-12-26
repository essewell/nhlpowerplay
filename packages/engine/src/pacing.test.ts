/**
 * Pacing and balance harness: is there a game in it? SYNTHETIC data only (sim-fixtures.ts), so none of these
 * numbers say anything about real hockey. Single-threaded test module; all state is local to each call. Every
 * random choice comes from modes.ts PRNGs seeded from the run index, so a failure reproduces from the fixture
 * name, kill style and run index alone.
 *
 * DESIGN GOALS (targets we chose, not facts), full 2:00 minor (fiveOnFour), under each of the three kills:
 *   PP goals per run   sharp (always the grader's best call) 0.58-0.80; typical bench (softmax at the median
 *                      skill of bench.ts) 0.34-0.55; random legal calls <= 0.25. Easier than the NHL on purpose (17-22% a
 *                      season since 2010-11, hockey-reference.com/leagues/stats.html). Until 2026-12-26 this aimed at real
 *                      rates, and hockey players trying the game could not score at all. On the real export somebody who does
 *                      not know hockey and taps what looks sensible now scores on about 1 power play in 3 (was 1 in 7),
 *                      and random calls on fewer than 1 in 5
 *   shorthanded goals  <= 3% of runs for sharp and typical, <= 6% for random
 *   calls per run      8-17 for a typical bench
 *   no dominant script no call type is best at more than 70% of in-zone pauses, yet every type and every set
 *                      play is best sometimes, and the mix differs between kills
 *   pace (typical)     >= 6 in-zone decisions and <= 3.5 entries per run, >= 30% of the clock in the zone
 * The pace goals replace ">= 60% in the zone, <= 2 entries" from before losing the puck cost anything: a
 * turnover is now a full clear, regroup and entry, most of it auto-played clock.
 *
 * Variance: goals are rare, so with few runs the raw count is useless. Expected net goals of a policy equal
 * the value of sound play at the first pause plus the sum over pauses of (value of the call made - value of
 * sound play there). That needs ~100x fewer runs. It leans on the grader's values, which
 * grader.mc.test.ts checks against raw play. Raw goals are printed next to it; PACING_RUNS raises the sample.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { benchTemperature, softPick } from "./bench.ts";
import { KILL_STYLES, MAX_CALLS_PER_RUN, PK, SET_PLAYS, type KillStyle } from "./constants.ts";
import { evaluatePause, soundPolicy } from "./grader.ts";
import { fnv1a, mulberry32 } from "./modes.ts";
import type { Result } from "./result.ts";
import { ALL_FIXTURES, fiveOnFour } from "./sim-fixtures.ts";
import type { Call, CallOption, RunInput, RunState } from "./sim-types.ts";
import { applyCall, initRun, legalCalls, type Policy } from "./sim.ts";

/** Runs per fixture x policy for the ungraded tables. */
const ASSERT_RUNS = 400;
const POLICY_SEED_XOR = 0x9e3779b9;
/** Greedy policy: share of in-zone decisions that pass to the best-odds receiver. */
const GREEDY_PASS_SHARE = 0.6;
/** Greedy policy: shoot instead of skating only if the best shot's goal odds reach this. */
const GREEDY_SHOOT_MIN_P = 0.08;

/** DESIGN GOALS, see the header. */
const TARGET = {
  goals: { sharp: [0.58, 0.8], typical: [0.34, 0.55], random: [0, 0.25] },
  maxSh: { sharp: 0.03, typical: 0.03, random: 0.06 },
  // 17, not 14: the shot at the horn gives most runs one more call, and a puck that is lost less often another.
  typicalCalls: [8, 17], maxTypeShare: 0.7,
  minDecisions: 6, maxEntries: 3.5, minInZoneShare: 0.3,
} as const;
/** Graded runs per kill style and policy (each costs ~12 evaluatePause calls). */
const GRADED_RUNS = Number(process.env.PACING_RUNS ?? 24);
const RANDOM_RUNS = 3000;

type Bucket = "inzone" | "faceoff" | "entry" | "regroup" | "pk" | "loose";
const BUCKETS: readonly Bucket[] = ["inzone", "faceoff", "entry", "regroup", "pk", "loose"];
type PolicyName = "greedy" | "random";
const FORMATIONS = ["umbrella", "one_three_one", "overload", "spread"] as const;

function val<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`expected ok, got error: ${r.error}`);
  return r.value;
}

const bestBy = (os: CallOption[], type: Call["type"]): CallOption | undefined =>
  os.filter((o) => o.call.type === type).reduce<CallOption | undefined>((b, o) => (b === undefined || o.p > b.p ? o : b), undefined);

/** Greedy: faceoff/entry take the best odds; in a decision 60% best pass, else best shot if worthwhile, else best skate. O(C). */
function greedyPolicy(rand: () => number): Policy {
  return (options, state) => {
    const pick = (t: Call["type"]): Call | undefined => bestBy(options, t)?.call;
    const k = state.phase.kind;
    if (k === "decision") {
      const pass = pick("pass");
      if (pass !== undefined && rand() < GREEDY_PASS_SHARE) return pass;
      const shot = bestBy(options, "shoot");
      const setPlay = bestBy(options, "set_play");
      const top = setPlay !== undefined && (shot === undefined || setPlay.p > shot.p) ? setPlay : shot;
      if (top !== undefined && top.p >= GREEDY_SHOOT_MIN_P) return top.call;
      return pick("skate") ?? pass ?? shot?.call ?? options[0]?.call ?? fail();
    }
    const best = options.reduce<CallOption | undefined>((b, o) => (b === undefined || o.p > b.p ? o : b), undefined);
    return best?.call ?? fail();
  };
}

/** Uniformly random legal option. O(1). */
function randomPolicy(rand: () => number): Policy {
  return (options) => options[Math.floor(rand() * options.length)]?.call ?? fail();
}

function fail(): never { throw new Error("policy had no options"); }

interface RunStats {
  seconds: Record<Bucket, number>;
  totalS: number;
  decisions: number;
  entries: number;
  ppGoals: number;
  shGoals: number;
  endReason: string;
  state: RunState;
}

/**
 * Attribute every PP second to a bucket from the log. A mode is set by the event that starts a
 * timed step; the interval to the next event belongs to that mode. O(L) for L log events.
 */
function classify(s: RunState): Pick<RunStats, "seconds" | "totalS"> {
  const seconds = Object.fromEntries(BUCKETS.map((b) => [b, 0])) as Record<Bucket, number>;
  let mode: Bucket | "pause" = "pause";
  const first = s.log[0];
  let last = first?.atS ?? 0;
  const startS = last;
  for (const e of s.log) {
    if (mode !== "pause") seconds[mode] += e.atS - last;
    last = e.atS;
    const hit = e.detail?.hit === true;
    switch (e.kind) {
      case "call": {
        const t = e.detail?.type;
        mode = t === "faceoff" ? "faceoff" : t === "zone_entry" ? "entry" : t === "breakout" ? "regroup" : "inzone";
        break;
      }
      case "draw:pass": mode = !hit && e.detail?.rim === true ? "loose" : "pause"; break;
      case "clear": mode = "regroup"; break;
      case "draw:intercept": mode = hit ? "pk" : "loose"; break;
      case "draw:skate": mode = hit ? "pause" : "loose"; break;
      case "draw:loose":
      case "draw:blocked_recover":
      case "draw:rebound":
      case "draw:miss_recover":
      case "draw:faceoff_loss_clear": mode = hit ? "pause" : "pk"; break;
      case "draw:entry": mode = hit ? "inzone" : "pk"; break; // a clean entry is followed by the set-up
      default: mode = "pause";
    }
  }
  return { seconds, totalS: last - startS };
}

/** One full run to its end under `policy`. O(N x applyCall). */
function playRun(input: RunInput, policy: Policy): RunStats {
  let s = val(initRun(input));
  let decisions = 0, entries = 0, n = 0;
  while (s.phase.kind !== "ended") {
    assert.ok(n++ < MAX_CALLS_PER_RUN, "run did not end");
    const opts = val(legalCalls(s, input));
    const call = policy(opts, s);
    if (call.type === "pass" || call.type === "skate" || call.type === "shoot" || call.type === "set_play") decisions++;
    if (call.type === "zone_entry") entries++;
    s = val(applyCall(s, input, call, s.callCount));
  }
  const ph = s.phase;
  const goals = s.log.filter((e) => e.kind === "goal");
  return {
    ...classify(s), decisions, entries,
    ppGoals: goals.filter((e) => e.detail?.side === "pp").length,
    shGoals: goals.filter((e) => e.detail?.side === "pk").length,
    endReason: ph.kind === "ended" ? ph.reason : "?",
    state: s,
  };
}

interface Summary {
  fixture: string; policy: PolicyName; runs: number;
  share: Record<Bucket, number>;
  decisions: number; entries: number; ppGoals: number; shGoalRate: number;
  ends: Record<string, number>;
  /** Seconds before the first in-zone decision (mean). */
  totalS: number;
}

/** Aggregate `runs` seeded runs of one fixture under one policy. O(runs x playRun). */
export function measure(fixture: string, policy: PolicyName, runs: number): Summary {
  const build = ALL_FIXTURES[fixture];
  if (build === undefined) throw new Error(`no fixture ${fixture}`);
  const sec = Object.fromEntries(BUCKETS.map((b) => [b, 0])) as Record<Bucket, number>;
  const ends: Record<string, number> = {};
  let total = 0, decisions = 0, entries = 0, pp = 0, sh = 0;
  for (let i = 0; i < runs; i++) {
    const seed = fnv1a(`pacing-${fixture}-${i}`);
    const input = build({ seed, askEveryTouch: false, formation: FORMATIONS[i % FORMATIONS.length] });
    const rand = mulberry32((seed ^ POLICY_SEED_XOR) >>> 0);
    const r = playRun(input, policy === "greedy" ? greedyPolicy(rand) : randomPolicy(rand));
    for (const b of BUCKETS) sec[b] += r.seconds[b];
    total += r.totalS; decisions += r.decisions; entries += r.entries; pp += r.ppGoals; sh += r.shGoals > 0 ? 1 : 0;
    ends[r.endReason] = (ends[r.endReason] ?? 0) + 1;
  }
  const share = Object.fromEntries(BUCKETS.map((b) => [b, total > 0 ? sec[b] / total : 0])) as Record<Bucket, number>;
  return { fixture, policy, runs, share, decisions: decisions / runs, entries: entries / runs, ppGoals: pp / runs,
    shGoalRate: sh / runs, ends, totalS: total / runs };
}

const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;

function printTable(title: string, rows: Summary[]): void {
  console.log(`\n${title}`);
  console.table(rows.map((r) => ({
    fixture: r.fixture, policy: r.policy, runs: r.runs, "PP s/run": r.totalS.toFixed(1),
    "in-zone PP": pct(r.share.inzone), faceoff: pct(r.share.faceoff), entry: pct(r.share.entry),
    regroup: pct(r.share.regroup), "PK poss": pct(r.share.pk), loose: pct(r.share.loose),
    "decisions/run": r.decisions.toFixed(2), "entries/run": r.entries.toFixed(2),
    "PP goals/run": r.ppGoals.toFixed(3), "SH goal rate": pct(r.shGoalRate),
    ends: Object.entries(r.ends).map(([k, v]) => `${k}:${pct(v / r.runs)}`).join(" "),
  })));
}

test("pacing report: shares of PP time and outcomes per fixture, greedy and random policy", () => {
  const rows: Summary[] = [];
  for (const f of ["fiveOnFour", "doubleMinor", "major", "staggeredFiveOnThree"]) {
    for (const p of ["greedy", "random"] as const) rows.push(measure(f, p, ASSERT_RUNS));
  }
  printTable(`Pacing (${ASSERT_RUNS} seeded runs per row)`, rows);
});

// ================================================================== balance with the grader

type Skill = "sharp" | "typical";
interface Balance {
  kill: KillStyle; policy: Skill | "random"; runs: number;
  goals: number; rawGoals: number; sh: number; calls: number; decisions: number; entries: number; inZone: number;
  best: Record<string, number>;
}
const RUN_SEED = (kill: string, i: number): number => fnv1a(`balance-${kill}-${i}`);

/** Expected shorthanded goals along a run: the chance at every PK possession that was reached. O(L). */
const expectedSh = (s: RunState): number => s.log.filter((e) => e.kind === "draw:pk_possession").length * PK.SH_CHANCE_P * PK.SH_GOAL_P;

/** Plays graded runs of fiveOnFour under one kill. O(runs x calls x evaluatePause). */
function graded(kill: KillStyle, policy: Skill, runs: number): Balance {
  const sum = { goals: 0, raw: 0, sh: 0, calls: 0, decisions: 0, entries: 0, inZone: 0, total: 0 };
  const best: Record<string, number> = {};
  for (let i = 0; i < runs; i++) {
    const seed = RUN_SEED(kill, i), rand = mulberry32((seed ^ POLICY_SEED_XOR) >>> 0);
    const input = fiveOnFour({ seed, kill, formation: FORMATIONS[i % FORMATIONS.length] });
    const sound = soundPolicy(input);
    let net = 0, last: RunState | null = null;
    const r = playRun(input, (_, state) => {
      const ev = val(evaluatePause(state, input)), values = ev.options.map((o) => o.value);
      const k = policy === "sharp" ? ev.best : softPick(values, benchTemperature(0.5), rand());
      const base = val(sound(state)).value;
      net += (values[k] ?? NaN) - base + (last === null ? base : 0);
      const b = ev.options[ev.best]?.call;
      if (b !== undefined && state.phase.kind === "decision") {
        for (const key of [b.type, ...(b.type === "set_play" ? [b.id] : [])]) best[key] = (best[key] ?? 0) + 1;
      }
      last = state;
      return ev.options[k]?.call ?? fail();
    });
    const sh = expectedSh(r.state);
    sum.goals += net + sh; // PP goals = net + shorthanded
    sum.raw += r.ppGoals; sum.sh += sh; sum.calls += r.state.callCount;
    sum.decisions += r.decisions; sum.entries += r.entries; sum.inZone += r.seconds.inzone; sum.total += r.totalS;
  }
  return { kill, policy, runs, goals: sum.goals / runs, rawGoals: sum.raw / runs, sh: sum.sh / runs, calls: sum.calls / runs,
    decisions: sum.decisions / runs, entries: sum.entries / runs, inZone: sum.inZone / sum.total, best };
}

/** Random legal calls, raw goals (cheap, so a big sample). O(runs x calls x applyCall). */
function randomBalance(kill: KillStyle, runs: number): Balance {
  let goals = 0, sh = 0, calls = 0;
  for (let i = 0; i < runs; i++) {
    const seed = RUN_SEED(kill, i);
    const r = playRun(fiveOnFour({ seed, kill, formation: FORMATIONS[i % FORMATIONS.length] }), randomPolicy(mulberry32((seed ^ POLICY_SEED_XOR) >>> 0)));
    goals += r.ppGoals; sh += r.shGoals; calls += r.state.callCount;
  }
  return { kill, policy: "random", runs, goals: goals / runs, rawGoals: goals / runs, sh: sh / runs, calls: calls / runs, decisions: 0, entries: 0, inZone: 0, best: {} };
}

const within = (x: number, [lo, hi]: readonly [number, number]): boolean => x >= lo && x <= hi;

test("balance (design goals): goals, shorthanded goals, calls and best-call mix under all three kills", () => {
  const rows = KILL_STYLES.flatMap((k) => [graded(k, "sharp", GRADED_RUNS), graded(k, "typical", GRADED_RUNS), randomBalance(k, RANDOM_RUNS)]);
  console.log(`\nBalance, fiveOnFour (${GRADED_RUNS} graded runs per row, ${RANDOM_RUNS} random)`);
  console.table(rows.map((r) => ({ kill: r.kill, policy: r.policy, "PP goals/run": r.goals.toFixed(3), raw: r.rawGoals.toFixed(3),
    SH: pct(r.sh), calls: r.calls.toFixed(1), decisions: r.decisions.toFixed(1), entries: r.entries.toFixed(1), "in zone": pct(r.inZone) })));
  const mix = (r: Balance, k: string): number =>
    (r.best[k] ?? 0) / ["pass", "skate", "shoot", "set_play"].reduce((a, t) => a + (r.best[t] ?? 0), 0);
  const keys = ["pass", "skate", "shoot", "set_play", ...Object.keys(SET_PLAYS)];
  console.log("Best call at in-zone pauses, sharp policy");
  console.table(rows.filter((r) => r.policy === "sharp").map((r) => ({ kill: r.kill, ...Object.fromEntries(keys.map((k) => [k, pct(mix(r, k))])) })));

  for (const r of rows) {
    const label = `${r.kill}/${r.policy}`;
    assert.ok(within(r.goals, TARGET.goals[r.policy]), `${label}: ${r.goals.toFixed(3)} PP goals/run outside ${TARGET.goals[r.policy].join("-")}`);
    assert.ok(r.sh <= TARGET.maxSh[r.policy], `${label}: SH goals ${pct(r.sh)}`);
    if (r.policy !== "typical") continue;
    assert.ok(within(r.calls, TARGET.typicalCalls), `${label}: ${r.calls} calls/run`);
    assert.ok(r.decisions >= TARGET.minDecisions && r.entries <= TARGET.maxEntries && r.inZone >= TARGET.minInZoneShare,
      `${label}: ${r.decisions} decisions, ${r.entries} entries, ${pct(r.inZone)} in the zone`);
  }
  const total: Record<string, number> = {}, everBest = new Set<string>();
  for (const r of rows) for (const [k, n] of Object.entries(r.best)) {
    everBest.add(k);
    if (r.policy === "sharp") total[k] = (total[k] ?? 0) + n;
  }
  const all: Balance = { ...(rows[0] ?? fail()), best: total };
  for (const t of ["pass", "skate", "shoot", "set_play"]) assert.ok(mix(all, t) <= TARGET.maxTypeShare, `${t} is best at ${pct(mix(all, t))} of pauses`);
  for (const k of keys) assert.ok(everBest.has(k), `${k} was never the best call`);
  const favourite = (r: Balance): string => ["skate", "shoot", ...Object.keys(SET_PLAYS)].reduce((a, k) => (mix(r, k) > mix(r, a) ? k : a));
  const sharp = rows.filter((r) => r.policy === "sharp");
  assert.ok(new Set(sharp.map(favourite)).size >= 2, `the same finish is best against every kill: ${sharp.map(favourite).join()}`);
});

test("pacing: time buckets cover the whole run", () => {
  const r = measure("fiveOnFour", "random", ASSERT_RUNS);
  const covered = BUCKETS.reduce((a, b) => a + r.share[b], 0);
  assert.ok(Math.abs(covered - 1) < 1e-9, `buckets cover ${covered} of PP time`);
});
