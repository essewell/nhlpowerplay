/**
 * The key test of the grader: play its own continuation policy through the real applyCall and compare the
 * mean net goals with the value it claimed. A gap means the recursion in grader.ts and the simulation in sim.ts
 * no longer describe the same game.
 *
 * SYNTHETIC data only. Seeded, so a failure reproduces. MC_RUNS raises the sample (the default takes
 * about 90 s). With this many comparisons one near 3 sigma is expected; the limit is 4.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluatePause, soundPolicy, type ValuedCall } from "./grader.ts";
import { fnv1a, mulberry32 } from "./modes.ts";
import type { Result } from "./result.ts";
import { doubleMinor, fiveOnFour, regOtFourOnThree, sixOnFourGoaliePulled, staggeredFiveOnThree } from "./sim-fixtures.ts";
import { posOf } from "./formation.ts";
import { tidyLine } from "./path.ts";
import type { Call, RunInput, RunState } from "./sim-types.ts";
import { applyCall, initRun, legalCalls, priceCalls } from "./sim.ts";

const RUNS = Number(process.env.MC_RUNS ?? 600);
const MAX_SIGMA = 4;
const UINT32_RANGE = 2 ** 32;

function val<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`expected ok, got error: ${r.error}`);
  return r.value;
}
const net = (s: RunState, from: RunState): number => s.score.pp - from.score.pp - (s.score.pk - from.score.pk);

/** One pause of each kind reached by sound play: the opening draw, settled, off a pass, off a rebound, an entry. */
function pauses(input: RunInput): [string, RunState][] {
  const play = soundPolicy(input), s0 = val(initRun(input)), out = new Map<string, RunState>([["draw", s0]]);
  for (let k = 1; k <= 200 && out.size < 5; k++) {
    let s: RunState = { ...s0, rng: fnv1a(`mc-${k}`) };
    for (let i = 0; i < 6 && s.phase.kind !== "ended"; i++) {
      const name = s.phase.kind === "decision" ? s.arrival?.how ?? "settled" : s.phase.kind === "zone_entry" ? "entry" : "draw";
      if (!out.has(name)) out.set(name, s);
      s = val(applyCall(s, input, val(play(s)).call, s.callCount));
    }
  }
  return [...out];
}

/** Drawn plays, one ending in each preset action: the carrier walks in, a teammate cuts to the slot. A back door last. */
function drawn(s: RunState): Call[] {
  const me = s.carrier.kind === "pp" ? s.ppSpots.find((x) => x.id === (s.carrier as { id: number }).id) : undefined;
  const cutter = s.ppSpots.filter((x) => x !== me).sort((a, b) => posOf(a).x - posOf(b).x)[0];
  if (me === undefined || cutter === undefined) return [];
  const from = posOf(me), side = from.y >= 0 ? 1 : -1;
  const lines = [{ id: me.id, path: tidyLine(from, [{ x: Math.min(80, from.x + 14), y: side * 16 }], 40) },
    { id: cutter.id, path: tidyLine(posOf(cutter), [{ x: 70, y: -side * 8 }], 60) }].filter((l) => l.path.length > 0);
  if (lines.length < 2) return [];
  const plays: Call[] = [{ type: "move", lines }, { type: "move", lines: lines.slice(1), then: { type: "pass", to: cutter.id } },
    { type: "move", lines, then: { type: "one_timer", to: cutter.id, corner: "top_left" } }, { type: "move", lines, then: { type: "shoot", option: "snap", corner: "five_hole" } },
    { type: "move", lines, then: { type: "give_and_go", to: cutter.id, corner: "top_left" } }];
  const door = tidyLine(posOf(cutter), [{ x: 84, y: -side * 8 }], 64);
  if (door.length > 0) plays.push({ type: "move", lines: [{ id: cutter.id, path: door }], then: { type: "one_timer", to: cutter.id, corner: "bottom_right" } });
  // Several steps: over to the cutter, who shoots; over, a skate and back for a shot; and one that leaves the last touch open.
  const over = { lines, then: { type: "pass", to: cutter.id } } as const, at = lines[1]?.path.at(-1);
  if (at === undefined) return plays;
  const across = tidyLine({ x: at[0], y: at[1] }, [{ x: at[0] - 8, y: side * 6 }], 40);
  plays.push({ type: "move", ...over, more: [{ lines: [], then: { type: "shoot", option: "snap", corner: "five_hole" } }] });
  if (across.length > 0) plays.push(
    { type: "move", ...over, more: [{ lines: [{ id: cutter.id, path: across }], then: { type: "pass", to: me.id } }, { lines: [], then: { type: "shoot", option: "wrist", corner: "top_right" } }] },
    { type: "move", ...over, more: [{ lines: [{ id: cutter.id, path: across }] }] });
  return plays;
}

/** The same men with jobs that disagree with their input order, as a real export has. */
function withJobs(input: RunInput): RunInput {
  const jobs = [{ point: 0, flank: 2, bumper: 0, net: 0 }, { point: 0, flank: 0, bumper: 0, net: 2 }, { point: 0, flank: 0, bumper: 2, net: 0 },
    { point: 2, flank: 0, bumper: 0, net: 0 }, { point: 0, flank: 2, bumper: 0, net: 0 }];
  return { ...input, pp: { skaters: input.pp.skaters.map((s, i) => ({ ...s, fit: jobs[i % jobs.length] ?? { point: 0, flank: 0, bumper: 0, net: 0 } })) } };
}

for (const [name, input] of Object.entries({
  fiveOnFourJobs: withJobs(fiveOnFour({ kill: "box", formation: "one_three_one" })),
  fiveOnFourBox: fiveOnFour({ kill: "box" }), fiveOnFourPress: fiveOnFour({ kill: "press" }), fiveOnFourDiamond: fiveOnFour({ kill: "diamond" }),
  staggeredFiveOnThree: staggeredFiveOnThree(), regOtFourOnThree: regOtFourOnThree(), sixOnFourGoaliePulled: sixOnFourGoaliePulled(),
  doubleMinor: doubleMinor(),
})) {
  test(`Monte Carlo matches the grader: ${name}, ${RUNS} runs per value`, () => {
    const play = soundPolicy(input), rand = mulberry32(fnv1a(name)), rows: Record<string, string>[] = [];
    let worst = 0;
    for (const [pause, state] of pauses(input)) {
      const ev = val(evaluatePause(state, input)), legal = val(legalCalls(state, input)).length;
      // The best option of each type in the current formation, so skates, set plays and entries are all checked.
      const byType = new Map<string, ValuedCall>();
      ev.options.slice(0, legal).forEach((o) => {
        const type = o.call.type === "pass" && o.call.rim === true ? "rim" : o.call.type;
        if (o.value > (byType.get(type)?.value ?? -Infinity)) byType.set(type, o);
      });
      if (state.phase.kind === "decision") for (const [i, call] of drawn(state).entries()) {
        // The last seconds have no room for every step.
        if (call.type === "move" && call.more !== undefined && !priceCalls(state, input, [call]).ok) continue;
        const o = val(evaluatePause(state, input, call)).options.at(-1);
        if (o?.call.type === "move") byType.set(`drawn ${i}`, o);
      }
      for (const [type, o] of byType) {
        let sum = 0, sq = 0;
        for (let i = 0; i < RUNS; i++) {
          let s = val(applyCall({ ...state, rng: Math.floor(rand() * UINT32_RANGE) }, input, o.call, state.callCount));
          while (s.phase.kind !== "ended") s = val(applyCall(s, input, val(play(s)).call, s.callCount));
          const g = net(s, state);
          sum += g;
          sq += g * g;
        }
        const mean = sum / RUNS, se = Math.sqrt(Math.max(1e-9, sq / RUNS - mean * mean) / RUNS), z = (mean - o.value) / se;
        worst = Math.max(worst, Math.abs(z));
        rows.push({ pause, call: type, grader: o.value.toFixed(4), "Monte Carlo": mean.toFixed(4), "std error": se.toFixed(4), z: z.toFixed(2) });
      }
    }
    console.log(name);
    console.table(rows);
    assert.ok(rows.length >= 8, "too few kinds of pause compared");
    assert.ok(worst <= MAX_SIGMA, `${name}: off by ${worst.toFixed(1)} standard errors`);
  });
}
