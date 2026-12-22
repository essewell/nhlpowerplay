import { test } from "node:test";
import assert from "node:assert/strict";
import { OZ_SPOTS, SET_PLAYS } from "@powerplay/engine/constants.ts";
import { applyCall, legalCalls } from "@powerplay/engine/sim.ts";
import { fiveOnFour, fiveSecondsLeft } from "@powerplay/engine/sim-fixtures.ts";
import type { CallOption, RunInput, RunState } from "@powerplay/engine/sim-types.ts";
import { mustState, snapshotOf } from "../testing/pauses.ts";
import {
  carrierOf, entryMethods, faceoffTakers, groupOptions, playerLabel, sortByChance,
} from "./options.ts";
import { formatClock, periodClockLeftS, ppRemainingS } from "./scoreboard.ts";
import { fillCopy, PLAY_COPY } from "./strings.ts";
import { hasCopy } from "../copy.ts";

// ---------------------------------------------------------------- engine helpers (real engine, synthetic input)

/** Play the opening faceoff (first legal option) until the run pauses for a decision. */
function decisionState(input: RunInput): { state: RunState; options: CallOption[] } {
  let state = mustState(input);
  for (let i = 0; i < 20; i++) {
    const opts = legalCalls(state, input);
    assert.ok(opts.ok, opts.ok ? "" : opts.error);
    if (state.phase.kind === "decision") return { state, options: opts.value };
    const first = opts.value[0];
    assert.ok(first !== undefined, "no legal calls");
    const next = applyCall(state, input, first.call, state.callCount);
    assert.ok(next.ok, next.ok ? "" : next.error);
    state = next.value;
  }
  assert.fail("never reached a decision");
}

// ---------------------------------------------------------------- clock and scoreboard

test("formatClock: m:ss, pads seconds, floors fractions", () => {
  assert.equal(formatClock(0), "0:00");
  assert.equal(formatClock(59), "0:59");
  assert.equal(formatClock(60), "1:00");
  assert.equal(formatClock(125), "2:05");
  assert.equal(formatClock(1200), "20:00");
  assert.equal(formatClock(61.9), "1:01");
});

test("formatClock: negatives clamp, non-finite gives a visible placeholder", () => {
  assert.equal(formatClock(-5), "0:00");
  assert.equal(formatClock(Number.NaN), "--:--");
  assert.equal(formatClock(Infinity), "--:--");
});

test("ppRemainingS: PP clock never exceeds the penalty length and never goes negative", () => {
  const input = fiveSecondsLeft();
  const state = mustState(input);
  const pp = ppRemainingS(state.penalties, state.clock, input.gameType);
  assert.ok(pp.ok);
  assert.ok(pp.value !== null && pp.value >= 0 && pp.value <= 120);
});

test("ppRemainingS: no advantage running is null", () => {
  const input = fiveOnFour();
  assert.deepEqual(ppRemainingS([], mustState(input).clock, input.gameType), { ok: true, value: null });
});

test("periodClockLeftS: regular-season overtime counts down five minutes, playoff overtime twenty", () => {
  assert.deepEqual(periodClockLeftS({ period: 4, elapsedS: 60 }, 2), { ok: true, value: 240 });
  assert.deepEqual(periodClockLeftS({ period: 4, elapsedS: 60 }, 3), { ok: true, value: 1140 });
});

test("periodClockLeftS: out-of-range elapsed time is an error", () => {
  assert.equal(periodClockLeftS({ period: 1, elapsedS: 1201 }, 2).ok, false);
  assert.equal(periodClockLeftS({ period: 1, elapsedS: -1 }, 2).ok, false);
  assert.equal(periodClockLeftS({ period: 9, elapsedS: 0 }, 2).ok, false);
  const r = periodClockLeftS({ period: 1, elapsedS: 0 }, 2);
  assert.ok(r.ok);
  assert.equal(r.value, 1200);
});

// ---------------------------------------------------------------- option grouping (real engine)

test("groupOptions: a real decision yields pass, skate, shoot and set-play groups and nothing else", () => {
  const { options, state } = decisionState(fiveOnFour());
  const g = groupOptions(options);
  assert.equal(state.phase.kind, "decision");
  assert.ok(g.pass.length >= 1);
  assert.ok(g.skate.length >= 1);
  assert.ok(g.shoot.length >= 1);
  assert.ok(g.setPlay.length <= Object.keys(SET_PLAYS).length);
  assert.equal(g.faceoff.length + g.zoneEntry.length + g.breakout.length, 0);
  assert.equal(g.pass.length + g.skate.length + g.shoot.length + g.setPlay.length, options.length);
});

test("groupOptions: a faceoff pause groups only faceoff options; empty input gives empty groups", () => {
  const input = fiveOnFour();
  const state = mustState(input);
  const opts = legalCalls(state, input);
  assert.ok(opts.ok);
  const g = groupOptions(opts.value);
  assert.equal(g.faceoff.length, opts.value.length);
  assert.equal(g.pass.length, 0);
  const empty = groupOptions([]);
  assert.equal(Object.values(empty).flat().length, 0);
});

test("faceoffTakers: one row per taker with the engine's chance", () => {
  const input = fiveOnFour();
  const state = mustState(input);
  const opts = legalCalls(state, input);
  assert.ok(opts.ok);
  const g = groupOptions(opts.value);
  const takers = faceoffTakers(g.faceoff);
  assert.equal(takers.length, state.ppSpots.length);
  assert.equal(new Set(takers.map((x) => x.takerId)).size, takers.length);
  assert.deepEqual(faceoffTakers([]), []);
});

test("entryMethods: unique, in the engine's order", () => {
  const entry = (["carry", "drop", "dump"] as const).flatMap((method) => (["left", "middle"] as const).map((lane) => (
    { call: { type: "zone_entry" as const, method, lane }, p: 0.5, breakdown: {}, durationS: 4, cutByClock: false })));
  assert.deepEqual(entryMethods(entry), ["carry", "drop", "dump"]);
  assert.deepEqual(entryMethods(entry.slice(2)), ["drop", "dump"]);
  assert.deepEqual(entryMethods([]), []);
});

test("sortByChance: highest first, stable on ties, does not mutate", () => {
  const rows = [{ p: 0.2, k: "a" }, { p: 0.5, k: "b" }, { p: 0.2, k: "c" }, { p: 0.9, k: "d" }];
  const before = rows.map((r) => r.k).join("");
  assert.deepEqual(sortByChance(rows).map((r) => r.k), ["d", "b", "a", "c"]);
  assert.equal(rows.map((r) => r.k).join(""), before);
  assert.deepEqual(sortByChance([]), []);
});

// ---------------------------------------------------------------- players and carrier

test("carrierOf: the PP carrier with its spot; none for a PK or loose puck", () => {
  const { state } = decisionState(fiveOnFour());
  const c = carrierOf({ state });
  assert.ok(c !== null);
  assert.ok(c.spot in OZ_SPOTS);
  assert.equal(carrierOf({ state: { ...state, carrier: { kind: "pk" } } }), null);
  assert.equal(carrierOf({ state: { ...state, carrier: { kind: "loose" } } }), null);
  assert.equal(carrierOf({ state: { ...state, carrier: { kind: "pp", id: -99 } } }), null);
});

test("playerLabel: scenario player first, engine name second, id last", () => {
  const input = fiveOnFour();
  const { state, options } = decisionState(input);
  const snap = snapshotOf(input, state, options);
  const id = input.pp.skaters[0]?.id;
  assert.ok(id !== undefined);
  assert.deepEqual(playerLabel(snap, id), { number: id, lastName: `Skater${id}` });
  const noScenario = { ...snap, scenario: { ...snap.scenario, players: {} } };
  const fromEngine = playerLabel(noScenario, id);
  assert.equal(fromEngine.number, null);
  assert.ok(fromEngine.lastName.length > 0 && !fromEngine.lastName.startsWith("#"));
  assert.deepEqual(playerLabel(noScenario, 424242), { number: null, lastName: "#424242" });
});

test("playerLabel: a null jersey number stays null", () => {
  const input = fiveOnFour();
  const { state, options } = decisionState(input);
  const snap = snapshotOf(input, state, options);
  const id = input.pp.skaters[0]?.id;
  assert.ok(id !== undefined);
  const players = { ...snap.scenario.players, [id]: { number: null, first: "A", last: "Lastname", pos: "C" } };
  assert.deepEqual(playerLabel({ ...snap, scenario: { ...snap.scenario, players } }, id), { number: null, lastName: "Lastname" });
});

// ---------------------------------------------------------------- strings

test("fillCopy: fills variables, throws on a missing one", () => {
  assert.equal(fillCopy("bench.goal.by", { name: "Synth" }), "Synth scores");
  assert.equal(fillCopy("bench.better", { call: "Pass", pts: 0 }), "Better: Pass. 0 more goals in 100 tries.");
  assert.throws(() => fillCopy("bench.goal.by"));
  for (const k of Object.keys(PLAY_COPY)) assert.ok(!hasCopy(k), `${k} is not shadowing lib/copy.ts`);
});
