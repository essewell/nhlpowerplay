import { test } from "node:test";
import assert from "node:assert/strict";
import { OZ_SPOTS, SET_PLAYS } from "@powerplay/engine/constants.ts";
import { applyCall, legalCalls } from "@powerplay/engine/sim.ts";
import { fiveOnFour, fiveSecondsLeft, regOtFourOnThree, sixOnFourGoaliePulled } from "@powerplay/engine/sim-fixtures.ts";
import type { CallOption, RunInput, RunState } from "@powerplay/engine/sim-types.ts";
import { mustState, snapshotOf } from "../testing/pauses.ts";
import { fromRink, RINK_VIEWBOX, toRink, toRinkPercent } from "./geometry.ts";
import {
  canSendCall, carrierOf, faceoffTakers, findFaceoff, groupOptions, optionDisabled, playerLabel, sortByChance,
} from "./options.ts";
import { formatClock, periodClockLeftS, ppRemainingS, scoreboardModel } from "./scoreboard.ts";
import { fillCopy, labelAfterPct, pctLabel, playPctLabel, PLAY_COPY } from "./strings.ts";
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

// ---------------------------------------------------------------- geometry

test("toRink: net maps to the top goal line, centre line has x = 0", () => {
  const net = toRink({ x: 89, y: 0 });
  assert.ok(net.ok);
  assert.deepEqual(net.value, { x: 0, y: 11 });
  assert.ok(Object.is(net.value.x, 0), "no negative zero");
});

test("toRink: y > 0 (attacker's left) lands on the LEFT of the screen, y < 0 on the right", () => {
  const left = toRink(OZ_SPOTS.point_left);
  const right = toRink(OZ_SPOTS.point_right);
  assert.ok(left.ok && right.ok);
  assert.ok(left.value.x < 0, "point_left is screen-left");
  assert.ok(right.value.x > 0, "point_right is screen-right");
  assert.equal(left.value.x, -right.value.x);
  assert.equal(left.value.y, right.value.y);
});

test("toRink: blue line is the bottom of the art, deeper spots sit higher", () => {
  const blue = toRink({ x: 25, y: 0 });
  const slot = toRink(OZ_SPOTS.slot);
  const point = toRink(OZ_SPOTS.point_middle);
  assert.ok(blue.ok && slot.ok && point.ok);
  assert.equal(blue.value.y, 75);
  assert.ok(slot.value.y < point.value.y);
});

test("toRink / fromRink round-trip every named spot", () => {
  for (const spot of Object.values(OZ_SPOTS)) {
    const there = toRink(spot);
    assert.ok(there.ok);
    const back = fromRink(there.value);
    assert.ok(back.ok);
    assert.deepEqual(back.value, { x: spot.x, y: spot.y + 0 });
  }
});

test("toRink / fromRink: non-finite input is an error, not NaN", () => {
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    assert.equal(toRink({ x: bad, y: 0 }).ok, false);
    assert.equal(toRink({ x: 50, y: bad }).ok, false);
    assert.equal(fromRink({ x: bad, y: 0 }).ok, false);
  }
});

test("toRinkPercent: centre line is 50% across, net is 11/77 down, corners clamp inside the box", () => {
  const net = toRinkPercent({ x: 89, y: 0 });
  assert.ok(net.ok);
  assert.equal(net.value.leftPct, 50);
  assert.ok(Math.abs(net.value.topPct - (11 / RINK_VIEWBOX.height) * 100) < 1e-9);
  const off = toRinkPercent({ x: 500, y: -500 });
  assert.ok(off.ok);
  assert.deepEqual(off.value, { leftPct: 100, topPct: 0 });
  const below = toRinkPercent({ x: -50, y: 500 });
  assert.ok(below.ok);
  assert.deepEqual(below.value, { leftPct: 0, topPct: 100 });
});

test("toRinkPercent: left point is left of 50%, and the board edge y = 42.5 is exactly 0%/100%", () => {
  const lp = toRinkPercent(OZ_SPOTS.point_left);
  assert.ok(lp.ok);
  assert.ok(lp.value.leftPct < 50);
  const edge = toRinkPercent({ x: 60, y: 42.5 });
  assert.ok(edge.ok);
  assert.equal(edge.value.leftPct, 0);
  assert.equal(toRinkPercent({ x: Number.NaN, y: 0 }).ok, false);
});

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

test("scoreboardModel: fresh 5-on-4 shows full period, PP time from the engine and 5-on-4", () => {
  const input = fiveOnFour();
  const state = mustState(input);
  const m = scoreboardModel({ state, input });
  assert.ok(m.ok);
  assert.deepEqual(m.value.strength, { pp: 5, pk: 4 });
  assert.equal(m.value.periodNumber, state.clock.period);
  assert.notEqual(m.value.ppClock, null);
  const left = periodClockLeftS(state.clock, input.gameType);
  assert.ok(left.ok);
  assert.equal(m.value.periodClock, formatClock(left.value));
});

test("scoreboardModel: PP clock never exceeds the penalty length and never goes negative", () => {
  const input = fiveSecondsLeft();
  const state = mustState(input);
  const pp = ppRemainingS(state.penalties, state.clock, input.gameType);
  assert.ok(pp.ok);
  assert.ok(pp.value !== null && pp.value >= 0 && pp.value <= 120);
});

test("scoreboardModel: goalie pulled shows 6-on-4 (extra attacker)", () => {
  const input = sixOnFourGoaliePulled();
  const state = mustState(input);
  const m = scoreboardModel({ state, input });
  assert.ok(m.ok);
  assert.equal(m.value.strength.pp, 6);
});

test("scoreboardModel: regular-season OT counts down a 5-minute period", () => {
  const input = regOtFourOnThree();
  const state = mustState(input);
  const m = scoreboardModel({ state, input });
  assert.ok(m.ok);
  assert.equal(m.value.periodNumber, 4);
  const [mm] = m.value.periodClock.split(":");
  assert.ok(Number(mm) <= 5);
});

test("scoreboardModel: no advantage running gives a null PP clock", () => {
  const input = fiveOnFour();
  const state = { ...mustState(input), penalties: [] };
  const m = scoreboardModel({ state, input });
  assert.ok(m.ok);
  assert.equal(m.value.ppClock, null);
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

test("faceoffTakers: one row per taker with the engine's chance; findFaceoff needs the exact pair", () => {
  const input = fiveOnFour();
  const state = mustState(input);
  const opts = legalCalls(state, input);
  assert.ok(opts.ok);
  const g = groupOptions(opts.value);
  const takers = faceoffTakers(g.faceoff);
  assert.equal(takers.length, state.ppSpots.length);
  assert.equal(new Set(takers.map((x) => x.takerId)).size, takers.length);
  const first = takers[0];
  assert.ok(first !== undefined);
  assert.equal(findFaceoff(g.faceoff, first.takerId, "point")?.p, first.p);
  assert.equal(findFaceoff(g.faceoff, first.takerId, "nowhere"), null);
  assert.equal(findFaceoff(g.faceoff, -1, "point"), null);
  assert.deepEqual(faceoffTakers([]), []);
});

test("sortByChance: highest first, stable on ties, does not mutate", () => {
  const rows = [{ p: 0.2, k: "a" }, { p: 0.5, k: "b" }, { p: 0.2, k: "c" }, { p: 0.9, k: "d" }];
  const before = rows.map((r) => r.k).join("");
  assert.deepEqual(sortByChance(rows).map((r) => r.k), ["d", "b", "a", "c"]);
  assert.equal(rows.map((r) => r.k).join(""), before);
  assert.deepEqual(sortByChance([]), []);
});

// ---------------------------------------------------------------- busy gating (edge 9)

test("canSendCall: only while paused for a call and nothing is in flight", () => {
  for (const machineState of ["faceoffCall", "zoneEntryCall", "breakoutCall", "decision"] as const) {
    assert.equal(canSendCall({ busy: false, machineState }), true, machineState);
    assert.equal(canSendCall({ busy: true, machineState }), false, `${machineState} busy`);
  }
  for (const machineState of ["intro", "celebrating", "ended", "error"] as const) {
    assert.equal(canSendCall({ busy: false, machineState }), false, machineState);
  }
});

test("optionDisabled: only a call in flight disables; clock-cut options stay playable (no dead end)", () => {
  assert.equal(optionDisabled({ cutByClock: false }, false), false);
  assert.equal(optionDisabled({ cutByClock: false }, true), true);
  assert.equal(optionDisabled({ cutByClock: true }, false), false);
  assert.equal(optionDisabled({ cutByClock: true }, true), true);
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

test("labelAfterPct: strips the percentage from the engine-facing templates", () => {
  assert.equal(labelAfterPct("{pct}% connects"), "connects");
  assert.equal(labelAfterPct("{pct}% keeps puck"), "keeps puck");
  assert.equal(pctLabel("pause.pass.row.pct"), "connects");
  assert.equal(pctLabel("pause.skate.row.pct"), "keeps puck");
  assert.equal(pctLabel("pause.setplay.row.pct"), "goal");
  assert.equal(pctLabel("faceoff.row.pct"), "wins the draw");
  assert.equal(pctLabel("entry.pct"), "gains the zone");
  assert.equal(playPctLabel("breakout.pct"), "gets out");
});

test("labelAfterPct: a template without a leading percentage throws", () => {
  assert.throws(() => labelAfterPct("connects"));
  assert.throws(() => labelAfterPct("{pct}%"));
  assert.throws(() => labelAfterPct(""));
});

test("fillCopy: fills variables, throws on a missing one", () => {
  assert.equal(fillCopy("play.pass.aria", { lastName: "Synth", number: 7 }), "Pass to Synth, 7");
  assert.equal(fillCopy("play.skate.more", { n: 3 }), "Show 3 more spots");
  assert.throws(() => fillCopy("play.skate.more"));
  for (const k of Object.keys(PLAY_COPY)) assert.ok(!hasCopy(k), `${k} is not shadowing lib/copy.ts`);
});
