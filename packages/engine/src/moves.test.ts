/** Rims, play behind the net, build-up and drawn plays: geometry, odds, the simulation and what it refuses. SYNTHETIC data only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BACK_DOOR, COVER, GIVE_AND_GO, MOVE, NET, OZ_SPOTS, RINK, TEMPO, type SpotName } from "./constants.ts";
import { posOf, spotPos } from "./formation.ts";
import { evaluatePause, gradeCall } from "./grader.ts";
import { dist, rateAt, type Vec2 } from "./likelihood.ts";
import { fnv1a, mulberry32 } from "./modes.ts";
import { lineProblem, onIce, pathLength, pointAlong, rimPath, rimRoute, throughNet, tidyLine, toIce } from "./path.ts";
import type { Result } from "./result.ts";
import { ALL_FIXTURES, fiveOnFour, synthRates } from "./sim-fixtures.ts";
import type { Arrival, Call, Pt, RunInput, RunState, Step } from "./sim-types.ts";
import { applyCall, drawnOptions, initRun, legalCalls, priceCalls, readLines, replay } from "./sim.ts";
import { backDoor, boxLag, followed, goalieFor, pkShape, setPlayTarget } from "./tempo.ts";

function val<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`expected ok, got error: ${r.error}`);
  return r.value;
}
const SPOTS = Object.keys(OZ_SPOTS) as SpotName[];
const pass = (from: SpotName, n = 1): Arrival => ({ from: spotPos(from), how: "pass", n });
/** An overload that opens on the left, where somebody stands on the goal line. */
function overload(kill: "box" | "press"): RunInput {
  for (let seed = 1; seed < 50; seed++) { const i = fiveOnFour({ kill, formation: "overload", seed }); if (val(initRun(i)).formationSide === "left") return i; }
  return assert.fail("never opened on the left");
}
/** A pause in the zone with the man on `spot` in possession and the kill set. */
function holding(input: RunInput, spot: SpotName, patch: Partial<RunState> = {}): RunState {
  const s = val(initRun(input)), id = s.ppSpots.find((x) => x.spot === spot)?.id ?? assert.fail(`nobody on ${spot}`);
  const puck = spotPos(spot), arrival = patch.arrival ?? null;
  return { ...s, phase: { kind: "decision" }, carrier: { kind: "pp", id }, puck, arrival, pkPos: val(pkShape(puck, arrival, s.pkPos.length, input.settings.kill ?? "box")),
    goalie: goalieFor(puck, arrival), ...patch };
}
const idOn = (s: RunState, spot: SpotName): number => s.ppSpots.find((x) => x.spot === spot)?.id ?? assert.fail(`nobody on ${spot}`);
const me = (s: RunState): number => (s.carrier.kind === "pp" ? s.carrier.id : assert.fail("no carrier"));
/** First seed where the call ends as wanted. */
function until(s: RunState, input: RunInput, call: Call, want: (x: RunState) => boolean): RunState {
  for (let k = 1; k < 800; k++) { const x = val(applyCall({ ...s, rng: fnv1a(`until-${k}`) }, input, call, s.callCount)); if (want(x)) return x; }
  return assert.fail("never happened");
}
const price = (s: RunState, input: RunInput, call: Call) => val(priceCalls(s, input, [call])).priced[0]?.option ?? assert.fail("no price");
const refused = (s: RunState, input: RunInput, call: unknown, why: RegExp): void => {
  const r = applyCall(s, input, call as Call, s.callCount);
  assert.ok(!r.ok && why.test(r.error), r.ok ? "accepted" : r.error);
};

// ---------------------------------------------------------------- lines
test("tidyLine: whatever a thumb draws comes back as a line the engine takes, or as nothing", () => {
  const rand = mulberry32(7);
  let kept = 0;
  for (let i = 0; i < 4000; i++) {
    const from = toIce({ x: 20 + rand() * 90, y: -50 + rand() * 100 }), start = { x: Math.round(from.x), y: Math.round(from.y) };
    if (!onIce(start)) continue;
    let p = { ...start };
    const wild = 2 + rand() * 25, drawn: Vec2[] = Array.from({ length: 1 + Math.floor(rand() * 60) }, () => (p = { x: p.x + (rand() - 0.5) * wild, y: p.y + (rand() - 0.5) * wild }));
    const max = rand() < 0.5 ? MOVE.CARRY_MAX_FT : MOVE.FREE_MAX_FT, line = tidyLine(start, drawn, max);
    if (line.length === 0) continue;
    kept++;
    assert.equal(lineProblem(start, line, max), null, JSON.stringify({ start, line }));
    assert.deepEqual(tidyLine(start, drawn, max), line, "same thumb, same line");
  }
  assert.ok(kept > 2500, `${kept} kept`);
});
test("tidyLine: goes round the net, keeps corners, stops where he runs out of ice time", () => {
  const front = { x: 84, y: 0 }, back = tidyLine(front, [{ x: 96, y: 0 }], 45);
  assert.ok(back.length >= 3 && !back.some((p, i) => throughNet(i === 0 ? front : { x: back[i - 1]?.[0] ?? 0, y: back[i - 1]?.[1] ?? 0 }, { x: p[0], y: p[1] })));
  assert.deepEqual(back.at(-1), [96, 0]);
  const bent = tidyLine({ x: 40, y: 0 }, [{ x: 50, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 10 }, { x: 60, y: 20 }], 60);
  assert.deepEqual(bent, [[60, 0], [60, 20]]);
  assert.ok(pathLength({ x: 30, y: 0 }, tidyLine({ x: 30, y: 0 }, [{ x: 84, y: 20 }], 45)) <= 45);
  assert.deepEqual(tidyLine({ x: 40, y: 0 }, [], 45), []);
  assert.deepEqual(tidyLine({ x: 40, y: 0 }, [{ x: 41, y: 1 }], 45), [], "a wobble is not a line");
  assert.deepEqual(tidyLine({ x: 40, y: 0 }, [{ x: NaN, y: 1 }], 45), []);
});
test("lineProblem edge: says no to anything that is not whole feet on open ice", () => {
  const at = { x: 60, y: 0 };
  const bad: unknown[] = [null, [], "x", [[70]], [[70, 0, 1]], [[70.5, 0]], [[NaN, 0]], [["70", 0]], [[99, 38]], [[20, 0]], [[90, 1]], [[61, 0]], Array.from({ length: MOVE.MAX_POINTS + 1 }, (_, i) => [60 + i, 5])];
  for (const b of bad) assert.notEqual(lineProblem(at, b, 45), null, JSON.stringify(b));
  assert.match(lineProblem({ x: 84, y: 0 }, [[96, 0]], 45) ?? "", /net/);
  assert.match(lineProblem(at, [[60, 35], [60, -35]], 45) ?? "", /over 45/);
  assert.equal(lineProblem(at, [[75, 0]], 45), null);
});
test("pointAlong: starts at the start, ends at the end, never leaves the line", () => {
  const from = { x: 30, y: 0 }, path: Pt[] = [[40, 0], [40, 10]];
  assert.deepEqual(pointAlong(from, path, 0), from);
  assert.deepEqual(pointAlong(from, path, 15), { x: 40, y: 5 });
  assert.deepEqual(pointAlong(from, path, 99), { x: 40, y: 10 });
  assert.deepEqual(pointAlong(from, [], 5), from);
  assert.equal(pathLength(from, path), 20);
});
test("every named spot is on the ice", () => { for (const s of SPOTS) assert.ok(onIce(spotPos(s)), s); });

// ---------------------------------------------------------------- behind the net, rims
test("behind the net: the box packs in front, only a press sends a man, and the way out beats the goalie", () => {
  const back = spotPos("behind_net");
  for (const kill of ["box", "diamond"] as const) assert.ok(val(pkShape(back, null, 4, kill)).every((p) => p.x < NET.x), `${kill} stays in front`);
  assert.equal(val(pkShape(back, null, 4, "press")).filter((p) => p.x > NET.x).length, 1);
  assert.ok(goalieFor(spotPos("bumper_slot"), pass("behind_net")).late >= TEMPO.BEHIND_LATE);
  assert.ok(goalieFor(spotPos("bumper_slot"), pass("point_middle")).late < TEMPO.BEHIND_LATE);
  assert.equal(setPlayTarget("low_feed", back)?.spot, "slot");
  for (const s of SPOTS.filter((x) => x !== "behind_net")) assert.equal(setPlayTarget("low_feed", spotPos(s)), null, s);
});
test("behind the net: you can skate there from the goal line, not through the net, and only wrap it from there", () => {
  const input = overload("box"), s = holding(input, "goal_line_left");
  const there = until(s, input, { type: "skate", to: "behind_net" }, (x) => x.phase.kind === "decision" && x.arrival?.how === "carry");
  assert.deepEqual(there.puck, spotPos("behind_net"));
  const calls = val(legalCalls(there, input)).map((o) => o.call);
  assert.deepEqual([...new Set(calls.flatMap((c) => (c.type === "shoot" ? [c.option] : [])))], ["wrap_around"]);
  assert.ok(calls.some((c) => c.type === "set_play" && c.id === "low_feed"));
  refused(holding(input, "net_front"), input, { type: "skate", to: "behind_net" }, /net/);
});
test("a pass from behind the net goes round a post, never through it", () => {
  const input = overload("box"), s0 = holding(input, "goal_line_left");
  const s = until(s0, input, { type: "skate", to: "behind_net" }, (x) => x.arrival?.how === "carry");
  for (const o of val(priceCalls(s, input)).priced) if (o.plan.kind === "pass") assert.ok(Math.abs(o.plan.mid.y) > 0 && o.option.p > 0.02, JSON.stringify(o.option));
});
test("rim: round the boards to the far side, past a press that chokes the pass, and nobody's puck when it fails", () => {
  assert.equal(rimRoute(spotPos("half_wall_left"), spotPos("goal_line_left")), null, "same side");
  assert.equal(rimRoute(spotPos("bumper_slot"), spotPos("half_wall_left")), null, "not on the wall");
  assert.equal(rimRoute(spotPos("half_wall_left"), spotPos("point_middle")), null, "too far to come");
  assert.ok((rimRoute(spotPos("half_wall_left"), spotPos("half_wall_right"))?.arcFt ?? 0) > 120);
  const input = fiveOnFour({ kill: "press" }), s = holding(input, "half_wall_left"), to = idOn(s, "half_wall_right");
  const rim: Call = { type: "pass", to, rim: true };
  assert.ok(price(s, input, rim).p > price(s, input, { type: "pass", to }).p);
  const won = until(s, input, rim, (x) => x.carrier.kind === "pp" && x.carrier.id === to && x.arrival?.how === "rim");
  assert.equal(won.goalie.late, TEMPO.RIM_LATE);
  const lost = until(s, input, rim, (x) => x.log.some((e) => e.kind === "draw:pass" && e.detail?.hit === false));
  const after = lost.log.slice(lost.log.findIndex((e) => e.kind === "draw:pass") + 1);
  assert.equal(after[0]?.kind, "draw:loose");
  refused(s, input, { type: "pass", to: idOn(s, "bumper_slot"), rim: true }, /no rim/);
  refused(s, input, { type: "pass", to, rim: false }, /rim/);
});

// ---------------------------------------------------------------- build-up
test("build-up: every move in a row leaves the box and the goalie later, up to a limit", () => {
  const at = spotPos("circle_top_right");
  const late = [1, 2, 3].map((n) => goalieFor(at, pass("point_middle", n)).late), lag = [1, 2, 3].map((n) => boxLag(pass("point_middle", n), "box"));
  assert.ok((late[0] ?? 1) < (late[1] ?? 0) && (late[1] ?? 1) < (late[2] ?? 0));
  assert.ok((lag[0] ?? 1) < (lag[1] ?? 0) && (lag[1] ?? 1) < (lag[2] ?? 0) && (lag[2] ?? 1) <= TEMPO.LAG_MAX);
  assert.equal(boxLag(null, "box"), 0);
});
test("build-up: counted by passes, kept by a carry, gone when play stops", () => {
  const input = fiveOnFour({ kill: "box" }), s = holding(input, "point_middle"), to = idOn(s, "half_wall_left");
  const connected = (x: RunState): boolean => x.phase.kind === "decision" && x.log.at(-1)?.detail?.hit === true && x.arrival !== null;
  const one = until(s, input, { type: "pass", to }, connected);
  assert.equal(one.arrival?.n, 1);
  const two = until(one, input, { type: "pass", to: me(s) }, connected);
  assert.equal(two.arrival?.n, 2);
  const carried = until(two, input, { type: "skate", to: "circle_top_left" }, connected);
  assert.deepEqual([carried.arrival?.how, carried.arrival?.n], ["carry", 2]);
  const again = until(until(carried, input, { type: "pass", to }, connected), input, { type: "pass", to: me(s) }, connected);
  assert.equal(again.arrival?.n, TEMPO.BUILD_MAX);
  const whistle = until(again, input, { type: "shoot", option: "wrist", corner: "five_hole" }, (x) => x.phase.kind === "faceoff");
  assert.equal(whistle.arrival, null);
});

// ---------------------------------------------------------------- drawn plays
const LINES = (s: RunState) => {
  const cutter = idOn(s, "half_wall_right");
  return { cutter, lines: [{ id: me(s), path: [[66, 22]] as Pt[] }, { id: cutter, path: [[72, -10]] as Pt[] }] };
};
test("drawn play: everybody with a line is where he drew it, the kill has come along, the rest stay", () => {
  const input = fiveOnFour({ kill: "box" }), s = holding(input, "half_wall_left"), { cutter, lines } = LINES(s);
  const x = until(s, input, { type: "move", lines }, (y) => y.arrival?.how === "carry");
  const at = (id: number): Vec2 => posOf(x.ppSpots.find((p) => p.id === id) ?? assert.fail("gone"));
  assert.deepEqual(at(me(s)), { x: 66, y: 22 });
  assert.deepEqual(at(cutter), { x: 72, y: -10 });
  for (const p of s.ppSpots) if (p.id !== cutter && p.id !== me(s)) assert.deepEqual(at(p.id), posOf(p));
  assert.equal(new Set(x.ppSpots.map((p) => p.spot)).size, x.ppSpots.length, "nobody shares a name");
  assert.deepEqual(x.puck, { x: 66, y: 22 });
  assert.notDeepEqual(x.pkPos, s.pkPos);
  assert.equal((x.log.at(-1)?.atS ?? 0) - (s.log.at(-1)?.atS ?? 0), 2, "16 ft with the puck is two seconds");
});
test("drawn play: the kill picks up the man who cut to the slot, and that opens where he left", () => {
  const cut = { x: 74, y: -6 }, puck = spotPos("half_wall_left");
  const near = (ps: readonly Vec2[]): number => Math.min(...ps.map((p) => dist(p, cut)));
  assert.ok(near(val(pkShape(puck, null, 4, "box", false, [cut]))) < near(val(pkShape(puck, null, 4, "box"))));
  assert.ok(near(val(pkShape(puck, null, 4, "box", false, [cut]))) >= COVER.GOAL_SIDE_FT / 2, "goal side, not on top of him");
});
test("drawn play: teammates run out of time, and a man skated into takes the ice you left", () => {
  const input = fiveOnFour({ kill: "box" }), s = holding(input, "half_wall_left"), far = idOn(s, "half_wall_right"), qb = idOn(s, "point_middle");
  const short = until(s, input, { type: "move", lines: [{ id: me(s), path: [[62, 32]] }, { id: far, path: [[58, 20]] }] }, (y) => y.arrival?.how === "carry");
  assert.deepEqual(posOf(short.ppSpots.find((p) => p.id === far) ?? assert.fail("gone")), { x: 58, y: -36 + MOVE.FREE_SPEED_FPS });
  const swap = until(s, input, { type: "move", lines: [{ id: me(s), path: [[35, 2]] }] }, (y) => y.arrival?.how === "carry");
  assert.equal(swap.ppSpots.find((p) => p.id === qb)?.spot, "half_wall_left");
});
test("drawn play: the preset action is priced as keep x action, and happens at once", () => {
  const input = fiveOnFour({ kill: "box" }), s = holding(input, "half_wall_left"), { cutter, lines } = LINES(s);
  const bare = price(s, input, { type: "move", lines });
  for (const then of [{ type: "pass", to: cutter }, { type: "one_timer", to: cutter, corner: "top_left" }, { type: "shoot", option: "snap", corner: "five_hole" }] as const) {
    const call: Call = { type: "move", lines, then }, o = price(s, input, call), { keepP = NaN, thenP = NaN } = o.breakdown;
    assert.ok(Math.abs(o.p - keepP * thenP) < 1e-12);
    assert.equal(keepP, bare.p);
    assert.ok(o.durationS > bare.durationS);
    const done = until(s, input, call, (x) => x.log.some((e) => e.kind === (then.type === "pass" ? "draw:pass" : "draw:shot")));
    assert.equal(done.callCount, s.callCount + 1);
  }
});
test("drawn play: pricing is what is sampled", () => {
  const input = fiveOnFour({ kill: "diamond" }), s = holding(input, "half_wall_left"), { cutter, lines } = LINES(s), RUNS = 6000;
  const call: Call = { type: "move", lines, then: { type: "one_timer", to: cutter, corner: "top_left" } }, { p } = price(s, input, call);
  let goals = 0;
  for (let k = 0; k < RUNS; k++) goals += val(applyCall({ ...s, rng: fnv1a(`sampled-${k}`) }, input, call, s.callCount)).score.pp - s.score.pp;
  assert.ok(Math.abs(goals / RUNS - p) < 4 * Math.sqrt((p * (1 - p)) / RUNS), `${goals / RUNS} vs ${p}`);
});
test("drawn play edge: what is refused", () => {
  const input = fiveOnFour(), s = holding(input, "half_wall_left"), { cutter, lines } = LINES(s), id = me(s);
  const bad: [unknown, RegExp][] = [
    [{ type: "move", lines: [] }, /needs a line/], [{ type: "move", lines: null }, /needs a line/], [{ type: "move", lines: [null] }, /object/],
    [{ type: "move", lines: [{ id: 9999, path: [[60, 0]] }] }, /no skater/], [{ type: "move", lines: [lines[0], lines[0]] }, /two lines/],
    [{ type: "move", lines: [{ id, path: [[60.5, 0]] }] }, /whole feet/], [{ type: "move", lines: [{ id, path: [[58, -36]] }] }, /over/],
    [{ type: "move", lines, then: null }, /preset/], [{ type: "move", lines, then: { type: "dance" } }, /preset/],
    [{ type: "move", lines, then: { type: "pass", to: id } }, /target/], [{ type: "move", lines, then: { type: "shoot", option: "one_timer", corner: "top_left" } }, /not available/],
    [{ type: "move", lines, then: { type: "one_timer", to: cutter, corner: "nowhere" } }, /corner/],
  ];
  for (const [call, why] of bad) refused(s, input, call, why);
  refused(val(initRun(input)), input, { type: "move", lines }, /phase/);
});
test("drawn play: the log remembers the lines, a run with them replays to the same state, JSON and all", () => {
  for (const [name, build] of Object.entries(ALL_FIXTURES)) {
    const input = build({ seed: fnv1a(name) }), rand = mulberry32(fnv1a(`moves-${name}`)), calls: Call[] = [];
    let s = val(initRun(input));
    while (s.phase.kind !== "ended") {
      let call: Call | undefined;
      if (s.phase.kind === "decision") {
        const lines = s.ppSpots.filter(() => rand() < 0.6).map((x) => ({ id: x.id, path: tidyLine(posOf(x), [{ x: 30 + rand() * 67, y: -38 + rand() * 76 }], x.id === me(s) ? MOVE.CARRY_MAX_FT : MOVE.FREE_MAX_FT) })).filter((l) => l.path.length > 0);
        const to = s.ppSpots.find((x) => x.id !== me(s))?.id ?? 0;
        const roll = rand(), step: Step = roll < 0.6 ? { lines, then: { type: "pass", to } } : { lines };
        // Now and then there is more to it: the next man gives it straight back.
        const drawn: Call = { type: "move", ...step, ...(roll < 0.25 ? { more: [{ lines: [], then: { type: "pass", to: me(s) } }] } : {}) };
        if (lines.length > 0 && priceCalls(s, input, [drawn]).ok) call = drawn;
      }
      const all = val(legalCalls(s, input));
      call ??= all[Math.floor(rand() * all.length)]?.call ?? assert.fail("no call");
      const next = val(applyCall(s, input, JSON.parse(JSON.stringify(call)) as Call, s.callCount));
      if (call.type === "move") assert.deepEqual(readLines(String(next.log[s.log.length]?.detail?.lines)), call.lines);
      calls.push(call);
      s = JSON.parse(JSON.stringify(next)) as RunState;
    }
    assert.deepEqual(JSON.parse(JSON.stringify(val(replay(input, calls)))), s, name);
  }
});
test("drawn play: graded beside the listed calls, and a bad one costs", () => {
  const input = fiveOnFour({ kill: "box" }), s = holding(input, "half_wall_left"), { lines } = LINES(s);
  const call: Call = { type: "move", lines }, away: Call = { type: "move", lines: [{ id: me(s), path: [[30, 38]] }], then: { type: "shoot", option: "slap", corner: "top_left" } };
  const good = val(gradeCall(val(evaluatePause(s, input, call)), call)), poor = val(gradeCall(val(evaluatePause(s, input, away)), away));
  assert.ok(good.valuePts > poor.valuePts);
  assert.equal(gradeCall(val(evaluatePause(s, input)), call).ok, false, "not on the list unless it was drawn");
});

// ---------------------------------------------------------------- give-and-go, back door
/** The puck on the left wall `n` moves into the chase, the last of them from the point. */
const chased = (input: RunInput, n: number): RunState => holding(input, "half_wall_left", n === 0 ? {} : { arrival: pass("point_middle", n) });
const N = [0, 1, 2, 3] as const;
const rises = (xs: readonly number[]): boolean => xs.every((x, i) => i === 0 || x > (xs[i - 1] ?? Infinity));

test("back door: only a man who runs in from elsewhere to the post the puck is not on, and only as open as the kill is lost", () => {
  const puck = { x: 58, y: 36 }, from = { x: 54, y: -22 }, post = { x: 84, y: -8 };
  assert.deepEqual(N.map((n) => backDoor(puck, from, post, n)), [...BACK_DOOR.OPEN]);
  assert.ok(rises(BACK_DOOR.OPEN) && BACK_DOOR.OPEN[0] === 0 && BACK_DOOR.OPEN.length === TEMPO.BUILD_MAX + 1);
  const no: [string, Vec2, Vec2, Vec2][] = [
    ["the near post", puck, from, { x: 84, y: 8 }], ["the middle", puck, from, { x: 84, y: 0 }], ["standing there already", puck, { x: 84, y: 0 }, post],
    ["too far out", puck, from, { x: 70, y: -8 }], ["too wide", puck, from, { x: 84, y: -20 }], ["behind the goal line", puck, from, { x: 92, y: -8 }],
    ["puck in the middle", { x: 33, y: 0 }, from, post], ["puck behind the net", { x: 96, y: 9 }, from, post],
  ];
  for (const [why, p, a, b] of no) assert.equal(backDoor(p, a, b, 3), null, why);
});
test("back door: next to nothing against a set kill, better with every move first, never a sure thing", () => {
  for (const kill of ["box", "diamond", "press"] as const) {
    const input = fiveOnFour({ kill, formation: "umbrella" });
    const at = N.map((n) => {
      const s = chased(input, n), id = idOn(s, "half_wall_right"), lines = [{ id, path: tidyLine(spotPos("half_wall_right"), [{ x: 84, y: -8 }], MOVE.FREE_MAX_FT) }];
      const feed = price(s, input, { type: "move", lines, then: { type: "pass", to: id } }), tap = price(s, input, { type: "move", lines, then: { type: "one_timer", to: id, corner: "top_right" } });
      assert.equal(tap.breakdown.passP, feed.breakdown.passP, "the same feed, whatever he does with it");
      assert.equal(tap.breakdown.backDoor, BACK_DOOR.OPEN[n]);
      return tap.p;
    });
    assert.ok(rises(at), `${kill}: ${at.join()}`);
    assert.ok((at[0] ?? 1) < 0.06 && (at[3] ?? 1) < 0.3, `${kill}: ${at.join()}`);
  }
});
const GIVE = (s: RunState): { to: number; lines: { id: number; path: Pt[] }[] } =>
  ({ to: idOn(s, "point_middle"), lines: [{ id: me(s), path: [[74, 8]] }, { id: idOn(s, "half_wall_right"), path: [[60, -20]] }] });
test("give-and-go: priced as give x return x shot, sampled as priced, and he ends up where he drew it", () => {
  const input = fiveOnFour({ kill: "box" }), s = chased(input, 1), { to, lines } = GIVE(s), id = me(s), RUNS = 6000;
  const call: Call = { type: "move", lines, then: { type: "give_and_go", to, corner: "top_right" } }, o = price(s, input, call);
  const { giveP = NaN, passP = NaN, pGoal = NaN } = o.breakdown;
  assert.ok(Math.abs(o.p - giveP * passP * pGoal) < 1e-12);
  assert.equal(giveP, price(s, input, { type: "pass", to }).p, "the give is the pass he could have made");
  let goals = 0;
  for (let k = 0; k < RUNS; k++) goals += val(applyCall({ ...s, rng: fnv1a(`give-${k}`) }, input, call, s.callCount)).score.pp - s.score.pp;
  assert.ok(Math.abs(goals / RUNS - o.p) < 4 * Math.sqrt((o.p * (1 - o.p)) / RUNS), `${goals / RUNS} vs ${o.p}`);
  const passes = (x: RunState) => x.log.slice(s.log.length).filter((e) => e.kind === "draw:pass");
  const shot = until(s, input, call, (x) => x.phase.kind === "decision" && x.log.some((e) => e.kind === "draw:rebound" && e.detail?.hit === true));
  assert.deepEqual(passes(shot).map((e) => [e.detail?.to, e.detail?.give, e.detail?.back]), [[to, true, undefined], [id, undefined, true]]);
  // Picked off on the way there: everybody has gone all the same, and there is no second pass.
  const lost = until(s, input, call, (x) => x.phase.kind === "decision" && passes(x).length === 1 && passes(x)[0]?.detail?.hit === false && x.log.at(-1)?.kind === "draw:loose");
  for (const x of [shot, lost]) assert.deepEqual(posOf(x.ppSpots.find((p) => p.id === id) ?? assert.fail("gone")), { x: 74, y: 8 });
});
test("give-and-go: the man on him goes along while the kill is set, and is lost once it has been moved", () => {
  for (const [kill, wall] of [["box", "point_middle"], ["diamond", "bumper_slot"], ["press", "net_front"]] as const) {
    const input = fiveOnFour({ kill, formation: "umbrella" });
    const [set = 1, , , lost = 0] = N.map((n) => { const s = chased(input, n); return price(s, input, { type: "move", lines: GIVE(s).lines, then: { type: "give_and_go", to: idOn(s, wall), corner: "top_right" } }).p; });
    assert.ok(lost > set * 1.2 && lost < 0.3, `${kill}: ${set} to ${lost}`);
  }
  const from = { x: 58, y: 36 }, to = { x: 74, y: 8 }, before = [{ x: 62, y: 33 }, { x: 60, y: -10 }], pk = [{ x: 60, y: 25 }, { x: 40, y: -2 }];
  const gap = GIVE_AND_GO.FOLLOW.map((_, n) => dist(followed(pk, before, from, to, { x: 33, y: 0 }, n)[0] ?? from, to));
  assert.ok(rises(gap) && Math.abs((gap[0] ?? 0) - COVER.GOAL_SIDE_FT) < 1e-9, gap.join());
  assert.deepEqual(followed(pk, before, from, to, { x: 60, y: 26 }, 0), pk, "he has the puck to go to");
  assert.deepEqual(followed([], [], from, to, from, 0), []);
});
test("give-and-go edge: what is refused, and when it is offered", () => {
  const input = fiveOnFour({ kill: "box" }), s = holding(input, "half_wall_left"), { to, lines } = GIVE(s), mine = lines.slice(0, 1);
  const then = { type: "give_and_go", to, corner: "top_left" } as const;
  const bad: [unknown, RegExp][] = [
    [{ type: "move", lines: lines.slice(1), then }, /line for the man/], [{ type: "move", lines: [], then }, /needs a line/], [{ type: "move", lines: null, then }, /needs a line/],
    [{ type: "move", lines: mine, then: { ...then, to: me(s) } }, /target/], [{ type: "move", lines: mine, then: { ...then, to: 9999 } }, /target/],
    [{ type: "move", lines: mine, then: { ...then, corner: "nowhere" } }, /corner/], [{ type: "move", lines: [{ id: me(s), path: [[58, -36]] }], then }, /over/],
    [{ type: "move", lines: [{ id: me(s), path: [[76, 28], [94, 14]] }], then }, /no one-timer/],
  ];
  for (const [call, why] of bad) refused(s, input, call, why);
  const offered = (ls: typeof lines): number => val(drawnOptions(s, input, ls)).then.filter((o) => o.call.type === "move" && o.call.then?.type === "give_and_go").length;
  assert.equal(offered(mine), s.ppSpots.length - 1);
  assert.equal(offered(lines.slice(1)), 0, "he has to go himself");
  assert.equal(offered([{ id: me(s), path: [[76, 28], [94, 14]] }]), 0, "no shot from behind the net");
});

// ---------------------------------------------------------------- rates
test("rateAt: equals the bucket in its middle, never jumps, and errors like baseRate", () => {
  const rates = synthRates();
  let last = val(rateAt(rates, "wrist", 0));
  for (let d = 0; d <= 76; d += 0.5) { const r = val(rateAt(rates, "wrist", d)); assert.ok(Math.abs(r - last) < 0.01, `${d} ft`); last = r; }
  assert.equal(rateAt(rates, "wrist", NaN).ok, false);
  assert.equal(rateAt(rates, "wrist", -1).ok, false);
  assert.equal(rateAt([], "wrist", 20).ok, false);
});
test("the rink: corners are round, the net is solid", () => {
  assert.ok(!onIce({ x: 96, y: 36 }) && !onIce({ x: 90, y: 0 }) && onIce({ x: 90, y: 10 }));
  for (const p of [{ x: 500, y: 500 }, { x: -9, y: -99 }, { x: 90, y: 1 }]) assert.ok(onIce(toIce(p)) || toIce(p).x === RINK.NET_X0, JSON.stringify(toIce(p)));
});

// ---------------------------------------------------------------- several steps
/** In from the wall and over to the cutter, he carries it across and gives it back, and the first man shoots. */
function threeSteps(s: RunState): { call: Extract<Call, { type: "move" }>; steps: [Step, Step, Step] } {
  const { cutter, lines } = LINES(s), id = me(s);
  const at = lines.find((l) => l.id === cutter)?.path.at(-1) ?? assert.fail("the cutter has no line");
  const across = tidyLine({ x: at[0], y: at[1] }, [{ x: at[0] - 6, y: at[1] + 8 }], MOVE.CARRY_MAX_FT);
  const steps: [Step, Step, Step] = [{ lines, then: { type: "pass", to: cutter } }, { lines: [{ id: cutter, path: across }], then: { type: "pass", to: id } },
    { lines: [], then: { type: "shoot", option: "snap", corner: "five_hole" } }];
  return { call: { type: "move", ...steps[0], more: [steps[1], steps[2]] }, steps };
}
/** The state without what only counts calls. */
const played = ({ callCount: _c, log, ...rest }: RunState) => ({ ...rest, log: log.filter((e) => e.kind !== "call" && e.kind !== "next").map(({ i: _i, callIndex: _n, ...e }) => e) });

test("several steps: exactly the same calls made one after the other, and it stops where a pass does not get there", () => {
  const input = fiveOnFour({ kill: "box" }), s0 = holding(input, "half_wall_left"), { call, steps } = threeSteps(s0), ran = [0, 0, 0, 0];
  for (let k = 0; k < 400; k++) {
    const s = { ...s0, rng: fnv1a(`steps-${k}`) }, whole = val(applyCall(s, input, call, s.callCount));
    let one = s, n = 0;
    for (const step of steps) {
      const before = one.log.length;
      one = val(applyCall(one, input, { type: "move", ...step }, one.callCount));
      n++;
      const hit = one.log.slice(before).find((e) => e.kind === "draw:pass");
      if (hit?.detail?.hit !== true) break;
    }
    ran[n] = (ran[n] ?? 0) + 1;
    assert.deepEqual(played(whole), played(one));
    assert.equal(whole.callCount, s.callCount + 1);
    assert.equal(whole.log.filter((e) => e.kind === "next").length, n - 1);
  }
  assert.ok(ran.slice(1).every((x) => x > 5), `stopped after 1, 2 and 3 steps: ${ran.join(" ")}`);
});
test("several steps: priced as one chance times the next, sampled as priced, and the screen is told the same", () => {
  const input = fiveOnFour({ kill: "diamond" }), s = holding(input, "half_wall_left"), { call, steps } = threeSteps(s), RUNS = 6000, o = price(s, input, call);
  let goals = 0;
  for (let k = 0; k < RUNS; k++) goals += val(applyCall({ ...s, rng: fnv1a(`chain-${k}`) }, input, call, s.callCount)).score.pp - s.score.pp;
  assert.ok(Math.abs(goals / RUNS - o.p) < 4 * Math.sqrt((o.p * (1 - o.p)) / RUNS), `${goals / RUNS} vs ${o.p}`);
  const last = val(drawnOptions(s, input, [], steps.slice(0, 2)));
  assert.equal(last.keep, null, "nothing drawn, nothing to keep");
  assert.ok(last.state.carrier.kind === "pp" && last.state.carrier.id === me(s), "the puck is back with him");
  for (const x of last.then) assert.deepEqual({ ...price(s, input, x.call), breakdown: {} }, { ...x, breakdown: {} });
  const mid = val(drawnOptions(s, input, steps[1].lines, steps.slice(0, 1))), lead = price(s, input, { type: "move", ...steps[0] });
  assert.ok(mid.keep !== null && mid.keep.p < lead.p && mid.then.every((x) => x.p <= (mid.keep?.p ?? 0) + 1e-12));
  assert.ok(mid.then.some((x) => x.call.type === "move" && x.call.more?.length === 1));
});
test("several steps: a step without lines is the plain pass or shot", () => {
  const input = fiveOnFour({ kill: "press" }), s = holding(input, "half_wall_left"), to = LINES(s).cutter;
  assert.equal(price(s, input, { type: "move", lines: [], then: { type: "pass", to } }).p, price(s, input, { type: "pass", to }).p);
  const shot = { type: "shoot", option: "wrist", corner: "top_left" } as const;
  assert.equal(price(s, input, { type: "move", lines: [], then: shot }).p, price(s, input, shot).p);
  const a = val(applyCall(s, input, { type: "move", lines: [], then: { type: "pass", to } }, s.callCount)), b = val(applyCall(s, input, { type: "pass", to }, s.callCount));
  assert.deepEqual(played(a), played(b));
});
test("several steps: never worth more than choosing again at every touch, and graded like any call", () => {
  const input = fiveOnFour({ kill: "box" }), s = holding(input, "half_wall_left"), { call, steps } = threeSteps(s);
  const value = (c: Call): number => { const ev = val(evaluatePause(s, input, c)); return ev.options.at(-1)?.value ?? NaN; };
  const whole = value(call), first = value({ type: "move", ...steps[0] });
  assert.ok(whole <= first + 1e-9, `${whole} against ${first} with the choice left open`);
  assert.ok(Number.isFinite(val(gradeCall(val(evaluatePause(s, input, call)), call)).lossPts));
});
test("several steps edge: what is refused", () => {
  const input = fiveOnFour(), s = holding(input, "half_wall_left"), { cutter, lines } = LINES(s), pass1 = { type: "pass", to: cutter } as const, back = { lines: [], then: { type: "pass", to: me(s) } } as const;
  const ends = { lines: [], then: { type: "shoot", option: "snap", corner: "five_hole" } } as const;
  const bad: [unknown, RegExp][] = [
    [{ type: "move", lines, then: pass1, more: [] }, /at most/], [{ type: "move", lines, then: pass1, more: "x" }, /at most/],
    [{ type: "move", lines, then: pass1, more: Array(MOVE.STEPS_MAX).fill(back) }, /at most/], [{ type: "move", lines, then: pass1, more: [null] }, /object/],
    [{ type: "move", lines, more: [ends] }, /only a pass/], [{ type: "move", lines, then: { type: "one_timer", to: cutter, corner: "top_left" }, more: [ends] }, /only a pass/],
    [{ type: "move", lines, then: pass1, more: [{ lines: [] }] }, /needs a line/], [{ type: "move", lines, then: pass1, more: [{ lines: [], then: pass1 }] }, /target/],
    [{ type: "move", lines, then: pass1, more: [{ lines: [{ id: 9999, path: [[60, 0]] }], then: back.then }] }, /no skater/],
  ];
  for (const [call, why] of bad) refused(s, input, call, why);
  // Two seconds left on the power play: the pass gets there and the horn goes.
  const late = { ...s, penalties: s.penalties.map((p) => ({ ...p, expiresAtS: s.clock.elapsedS + (s.clock.period - 1) * 1200 + 2 })) };
  refused(late, input, { type: "move", lines, then: pass1, more: [ends] }, /play stops/);
  assert.equal(drawnOptions(late, input, [], [{ lines, then: pass1 }]).ok, false);
});

// ------------------------------------------------------------------------------------ what the screen is told

test("nextShot is the best shot of the pause a pass leads to; drawnOptions prices what applyCall samples", () => {
  let passes = 0, plays = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const input = fiveOnFour({ seed });
    const first = initRun(input);
    assert.ok(first.ok);
    let s = first.value;
    const rng = mulberry32(seed);
    for (let n = 0; n < 12 && s.phase.kind !== "ended"; n++) {
      const legal = legalCalls(s, input);
      assert.ok(legal.ok);
      const o = legal.value[Math.floor(rng() * legal.value.length)]!;
      const next = applyCall(s, input, o.call, s.callCount);
      assert.ok(next.ok);
      if (s.phase.kind === "decision" && (o.call.type === "pass" || o.call.type === "skate")) {
        const events = next.value.log.slice(s.log.length);
        const worked = events.some((e) => (e.kind === "draw:pass" || e.kind === "draw:skate") && e.detail?.["hit"] === true);
        if (worked && events.length === 2 && next.value.phase.kind === "decision" && next.value.pkPos.length === s.pkPos.length) {
          const after = legalCalls(next.value, input);
          assert.ok(after.ok);
          const top = Math.max(0, ...after.value.filter((x) => x.call.type === "shoot").map((x) => x.p));
          assert.ok(Math.abs((o.breakdown.nextShot ?? -1) - top) < 1e-12, `${JSON.stringify(o.call)}: ${o.breakdown.nextShot} vs ${top}`);
          passes++;
        }
      }
      if (s.phase.kind === "decision" && s.carrier.kind === "pp") {
        const id = s.carrier.id, me = s.ppSpots.find((x) => x.id === id)!;
        const path = tidyLine(posOf(me), [{ x: posOf(me).x + 8, y: posOf(me).y * 0.6 }], MOVE.CARRY_MAX_FT);
        if (path.length > 0) {
          const d = drawnOptions(s, input, [{ id, path }]);
          assert.ok(d.ok, d.ok ? "" : d.error);
          const { keep } = d.value;
          assert.ok(keep !== null);
          for (const x of [keep, ...d.value.then]) {
            const priced = priceCalls(s, input, [x.call]);
            assert.ok(priced.ok && priced.value.priced[0]?.option.p === x.p);
            assert.ok(x.p <= keep.p + 1e-12, "what comes after can only lose chance");
          }
          plays++;
        }
      }
      s = next.value;
    }
  }
  assert.ok(passes > 20 && plays > 50, `${passes} passes, ${plays} plays`);
  assert.equal(drawnOptions(val(initRun(fiveOnFour())), fiveOnFour(), []).ok, false);
});

test("rimPath runs along the boards behind the net without a jump and never through the net", () => {
  for (const [a, b] of [[{ x: 58, y: 36 }, { x: 58, y: -36 }], [{ x: 89, y: -15 }, { x: 69, y: 30 }], [{ x: 96, y: 2 }, { x: 89, y: -15 }]] as const) {
    const way = rimPath(a, b);
    let at = way[0]!;
    for (const p of way) {
      assert.ok(Math.hypot(p.x - at.x, p.y - at.y) < 12 && p.x <= 100 && Math.abs(p.y) <= 42.5, JSON.stringify(way));
      assert.equal(throughNet(at, p), false);
      at = p;
    }
    assert.ok(Math.sign(at.y) === Math.sign(b.y), "it ends on his side");
  }
});
