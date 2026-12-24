/** Tempo model: kill styles, the late box and goalie, shot quality, legal shots, set-play targets. SYNTHETIC data only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { KILL, KILL_STYLES, NET, OZ_SPOTS, QUALITY, TEMPO, type SpotName } from "./constants.ts";
import { pkPositions, spotPos } from "./formation.ts";
import { dist, type Vec2 } from "./likelihood.ts";
import type { Result } from "./result.ts";
import { fiveOnFour, synthPp } from "./sim-fixtures.ts";
import type { Arrival } from "./sim-types.ts";
import {
  bestPkTaker, boxLag, entryOdds, faceoffOdds, goalieFor, isScreened, killStyleOf, legalShots, passOdds, pkShape, setPlayOdds,
  setPlayReceiver, setPlayTarget, shotOdds, shotQuality, shotSplit, skateTo, sweep,
} from "./tempo.ts";

function val<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`expected ok, got error: ${r.error}`);
  return r.value;
}
const SPOTS = Object.keys(OZ_SPOTS) as SpotName[];
const pass = (from: SpotName): Arrival => ({ from: spotPos(from), how: "pass" });
const REBOUND: Arrival = { from: { ...NET }, how: "rebound" };
const ARRIVALS: readonly Arrival[] = [null, pass("point_left"), REBOUND];
const skater = (i: number, spot: SpotName) => {
  const s = synthPp(6)[i];
  if (s === undefined) assert.fail("no skater");
  return { ...s, pos: spotPos(spot) };
};
const near = (a: number, b: number, eps = 1e-12): void => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

// ---------------------------------------------------------------- kill style
test("killStyleOf: the setting wins; without it the scenario id decides, the same for every seed", () => {
  for (const kill of KILL_STYLES) assert.equal(killStyleOf(fiveOnFour({ kill })), kill);
  assert.equal(killStyleOf(fiveOnFour({ seed: 1 })), killStyleOf(fiveOnFour({ seed: 99, formation: "spread" })));
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) seen.add(killStyleOf({ ...fiveOnFour(), scenarioId: `s${i}` }));
  assert.deepEqual([...seen].sort(), [...KILL_STYLES].sort());
  assert.ok(KILL_STYLES.includes(killStyleOf({ ...fiveOnFour(), scenarioId: "" })));
});

// ---------------------------------------------------------------- sweep, goalie
test("sweep: 0 straight up the middle, symmetric, wide passes move him most, finite on the net", () => {
  assert.equal(sweep(spotPos("point_middle"), spotPos("bumper_slot")), 0);
  assert.ok(sweep(spotPos("half_wall_left"), spotPos("half_wall_right")) > sweep(spotPos("point_middle"), spotPos("half_wall_right")));
  for (const a of SPOTS) for (const b of SPOTS) {
    const s = sweep(spotPos(a), spotPos(b));
    assert.ok(s >= 0 && s <= 1);
    near(s, sweep(spotPos(b), spotPos(a)));
  }
  assert.ok(Number.isFinite(sweep({ ...NET }, spotPos("slot"))));
});
test("goalieFor: set without an arrival, later the wider the pass, latest on a set play", () => {
  const wall = spotPos("half_wall_right");
  assert.equal(goalieFor(wall, null).late, 0);
  assert.ok(goalieFor(wall, null).y < 0, "shades to the puck's side");
  const short = goalieFor(wall, pass("point_right")).late, mid = goalieFor(wall, pass("point_middle")).late, far = goalieFor(wall, pass("half_wall_left")).late;
  assert.ok(0 < short && short < mid && mid < far);
  assert.equal(far, 1);
  assert.ok(goalieFor(wall, pass("point_middle"), true).late > mid);
  assert.ok(goalieFor(wall, pass("half_wall_left"), true).late <= 1);
  assert.equal(goalieFor(spotPos("net_front"), REBOUND).late, TEMPO.REBOUND_LATE);
});
test("goalieFor edge: he stays inside the crease and a fully late goalie is still at the old side", () => {
  for (const a of SPOTS) for (const b of SPOTS) for (const sp of [false, true]) {
    const g = goalieFor(spotPos(b), pass(a), sp);
    assert.ok(Math.abs(g.y) <= TEMPO.CREASE_HALF_FT + 1e-12 && g.late >= 0 && g.late <= 1);
  }
  near(goalieFor(spotPos("half_wall_right"), pass("half_wall_left")).y, goalieFor(spotPos("half_wall_left"), null).y, 1e-9);
  assert.equal(goalieFor({ ...NET }, null).y, 0);
});

// ---------------------------------------------------------------- the late box
test("pkShape: settled = pkPositions; after a pass each defender is LAG of the way back to the old shape", () => {
  const puck = spotPos("half_wall_right"), from = spotPos("point_middle");
  for (const style of KILL_STYLES) {
    const now = val(pkPositions(puck, 4, style)), old = val(pkPositions(from, 4, style));
    assert.deepEqual(val(pkShape(puck, null, 4, style)), now);
    val(pkShape(puck, pass("point_middle"), 4, style)).forEach((p, i) => {
      const a = now[i], b = old[i];
      assert.ok(a !== undefined && b !== undefined);
      near(p.x, a.x + KILL[style].LAG * (b.x - a.x), 1e-9);
      near(p.y, a.y + KILL[style].LAG * (b.y - a.y), 1e-9);
    });
  }
});
test("boxLag: 0 when set, more on a set play, never above the cap; press recovers last", () => {
  for (const style of KILL_STYLES) {
    assert.equal(boxLag(null, style), 0);
    assert.equal(boxLag(null, style, true), 0);
    assert.ok(boxLag(pass("point_left"), style, true) > boxLag(pass("point_left"), style));
    assert.ok(boxLag(pass("point_left"), style, true) <= TEMPO.LAG_MAX);
  }
  assert.ok(KILL.press.LAG > KILL.box.LAG && KILL.press.LAG > KILL.diamond.LAG);
});
test("pkShape edge: bad counts, styles and points are errors", () => {
  assert.equal(pkShape(spotPos("slot"), null, 2, "box").ok, false);
  assert.equal(pkShape({ x: NaN, y: 0 }, null, 4, "box").ok, false);
  assert.equal(pkShape(spotPos("slot"), { from: { x: 0, y: Infinity }, how: "pass" }, 4, "box").ok, false);
  assert.equal(pkShape(spotPos("slot"), null, 4, "trap" as "box").ok, false);
  assert.equal(val(pkShape(spotPos("slot"), pass("point_left"), 5, "press")).length, 5);
});

// ---------------------------------------------------------------- shot quality
const OPEN: Vec2[] = [];
test("shotQuality: set and unscreened = QUALITY.SET; a full cross-seam one-timer about triples it", () => {
  const at = spotPos("circle_top_right");
  near(shotQuality("wrist", at, goalieFor(at, null), false, OPEN).total, QUALITY.SET);
  near(shotQuality("one_timer", at, { y: 0, late: 1 }, false, OPEN).total, QUALITY.LATE);
  assert.ok(QUALITY.LATE / QUALITY.SET > 2.5 && QUALITY.LATE / QUALITY.SET < 3.5);
  // Everything at once: caught, screened, open corner. Bounded so no single look runs away with the game.
  assert.ok(shotQuality("one_timer", at, { y: 0, late: 1 }, true, OPEN, "top_right").total <= 4);
});
test("shotQuality: grows with lateness, most for the quick releases", () => {
  const at = spotPos("half_wall_left"), late = goalieFor(at, pass("half_wall_right"));
  const q = (o: "one_timer" | "snap" | "wrist" | "slap"): number => shotQuality(o, at, late, false, OPEN).total;
  assert.ok(q("one_timer") > q("snap") && q("snap") > q("wrist") && q("wrist") > q("slap") && q("slap") > QUALITY.SET * 0.8);
});
test("shotQuality: screen only from distance, crowding and bad angles cost, the open side pays", () => {
  const point = spotPos("point_middle"), slot = spotPos("slot"), set = { y: 0, late: 0 };
  near(shotQuality("slap", point, set, true, OPEN).total, QUALITY.SET * QUALITY.SCREEN);
  assert.equal(shotQuality("wrist", slot, set, true, OPEN).total, shotQuality("wrist", slot, set, false, OPEN).total);
  assert.ok(shotQuality("wrist", slot, set, false, [slot]).total < shotQuality("wrist", slot, set, false, OPEN).total);
  const line = spotPos("goal_line_left");
  near(shotQuality("wrist", line, goalieFor(line, null), false, OPEN).total, QUALITY.SET * QUALITY.ANGLE_MIN);
  near(shotQuality("wrap_around", line, goalieFor(line, null), false, OPEN).total, QUALITY.SET);
  // Puck came from the left: he is still there, so the shooter on the right finds the near (right) side open.
  const at = spotPos("half_wall_right"), late = goalieFor(at, pass("half_wall_left"));
  const c = (corner: "top_right" | "top_left" | "five_hole"): number => shotQuality("one_timer", at, late, false, OPEN, corner).total;
  assert.ok(c("top_right") > c("five_hole") && c("five_hole") > c("top_left"));
});
test("shotQuality edge: always positive and finite, on the net, crowded, any corner", () => {
  for (const spot of SPOTS) for (const from of SPOTS) {
    const at = spotPos(spot), q = shotQuality("one_timer", at, goalieFor(at, pass(from)), true, [at, at, at, at], "bottom_left").total;
    assert.ok(q > 0 && Number.isFinite(q));
  }
  assert.ok(shotQuality("tip", { ...NET }, { y: 0, late: 0 }, false, OPEN).total > 0);
});

// ---------------------------------------------------------------- legal shots
const FRONT = SPOTS.filter((x) => x !== "behind_net");
test("legalShots: 3 or 4 types in front, wrist and snap always; behind the net only the wrap-around", () => {
  for (const a of ARRIVALS) assert.deepEqual(legalShots(spotPos("behind_net"), a), ["wrap_around"]);
  assert.deepEqual(legalShots({ x: 95, y: 30 }, null), [], "nothing from the corner behind the goal line");
  for (const spot of FRONT) for (const a of ARRIVALS) {
    const o = legalShots(spotPos(spot), a);
    assert.ok(o.length >= 3 && o.length <= 4, `${spot}: ${o.join()}`);
    assert.equal(new Set(o).size, o.length);
    assert.ok(o.includes("wrist") && o.includes("snap"));
  }
});
test("legalShots: each special shot only from where and when it makes sense", () => {
  for (const spot of FRONT) for (const a of ARRIVALS) {
    const o = legalShots(spotPos(spot), a), d = dist(spotPos(spot), NET), off = a?.how === "pass";
    assert.equal(o.includes("one_timer"), off);
    assert.equal(o.includes("tip"), off && (spot === "net_front" || spot === "slot"));
    assert.equal(o.includes("slap"), d >= 20);
    if (o.includes("backhand")) assert.ok(d <= 25);
    if (o.includes("wrap_around")) assert.ok(spot === "net_front" || spot.startsWith("goal_line"));
  }
});

// ---------------------------------------------------------------- odds
test("passOdds / skateTo: a press costs the carrier it has settled on, less right after a pass", () => {
  const from = skater(0, "half_wall_left"), to = skater(1, "point_middle"), pk: Vec2[] = [];
  const p = (style: "box" | "press", a: Arrival): number => val(passOdds(from, to, pk, style, a)).p;
  assert.ok(p("press", null) < p("press", pass("point_left")) && p("press", pass("point_left")) < p("box", null));
  assert.equal(p("box", null), p("box", pass("point_left")));
  const carry = (spot: SpotName, to2: SpotName, style: "box" | "press"): number =>
    val(skateTo([{ id: skater(0, spot).id, spot }], skater(0, spot), to2, val(pkShape(spotPos(spot), null, 4, style)), style, null)).p;
  assert.ok(carry("half_wall_left", "circle_top_left", "press") < carry("half_wall_left", "circle_top_left", "box"));
  assert.ok(carry("slot", "net_front", "box") < carry("slot", "bumper_slot", "box"), "going to the net is the risky carry");
});
test("passOdds edge: self pass, bad multiplier, bad positions, bounds, feedLogit", () => {
  const a = skater(0, "point_left"), b = skater(1, "net_front");
  assert.equal(passOdds(a, a, [], "box", null).ok, false);
  assert.equal(passOdds({ ...a, playmakingMult: 0 }, b, [], "box", null).ok, false);
  assert.equal(passOdds(a, b, [{ x: NaN, y: 0 }], "box", null).ok, false);
  const wall = Array<Vec2>(6).fill({ x: 60, y: 10 });
  for (const f of [-50, 0, 50]) {
    const p = val(passOdds(a, b, wall, "press", null, f)).p;
    assert.ok(p >= 0.02 && p <= 0.98);
  }
  assert.ok(val(passOdds(a, b, [], "box", null, 1)).p > val(passOdds(a, b, [], "box", null)).p);
});
test("shotOdds / shotSplit: goal, save and miss are a split; errors pass through", () => {
  const input = fiveOnFour();
  for (const spot of SPOTS) {
    const s = val(shotOdds(input, skater(1, spot), "snap", "top_left", [], { y: 0, late: 0.5 }, false));
    const { pGU, saveCut } = shotSplit(s);
    assert.ok(0 <= pGU && pGU <= saveCut && saveCut <= 1);
    near((1 - s.pBlocked) * pGU, s.pGoal);
  }
  assert.equal(shotOdds({ ...input, rates: [] }, skater(1, "slot"), "snap", "top_left", [], { y: 0, late: 0 }, false).ok, false);
  assert.equal(shotSplit({ pGoal: 0, pBlocked: 1, pOnNet: 0.5, distanceFt: 1, zone: "five_hole" }).pGU, 0);
});
test("set plays: committing beats pass, pause, shoot on quality; the cross-seam mirrors with the carrier", () => {
  const input = fiveOnFour({ kill: "box" });
  const from = skater(0, "point_middle"), recv = skater(1, "bumper_slot"), pk = val(pkShape(from.pos, null, 4, "box"));
  const o = val(setPlayOdds(input, "bumper_one_timer", from, recv, "top_right", pk, "box", null, []));
  const paused = goalieFor(recv.pos, { from: from.pos, how: "pass" });
  assert.ok(o.shot.late > paused.late);
  assert.deepEqual(setPlayTarget("cross_seam_one_timer", spotPos("half_wall_left")), { spot: "circle_top_right", corner: "top_right" });
  assert.deepEqual(setPlayTarget("cross_seam_one_timer", spotPos("half_wall_right")), { spot: "circle_top_left", corner: "top_left" });
  assert.equal(setPlayTarget("cross_seam_one_timer", spotPos("point_middle")), null);
  assert.equal(setPlayTarget("net_front_tip", spotPos("point_middle"))?.spot, "net_front");
  assert.equal(setPlayOdds(input, "net_front_tip", from, from, "top_right", pk, "box", null, []).ok, false);
});
test("setPlayReceiver: the man on the spot, else the nearest in reach, never the carrier", () => {
  const spots = [{ id: 1, spot: "half_wall_right" }, { id: 2, spot: "point_middle" }, { id: 3, spot: "slot" }] as const;
  assert.equal(setPlayReceiver(spots, 2, "circle_top_right"), 1);
  assert.equal(setPlayReceiver(spots, 1, "circle_top_right"), null);
  assert.equal(setPlayReceiver(spots, 1, "point_middle"), 2);
  assert.equal(setPlayReceiver(spots, 1, "net_front"), 3);
  assert.equal(setPlayReceiver([], 1, "net_front"), null);
});
test("isScreened: a teammate at the net front, not the shooter himself", () => {
  const spots = [{ id: 1, spot: "net_front" }, { id: 2, spot: "point_middle" }] as const;
  assert.equal(isScreened(spots, 2), true);
  assert.equal(isScreened(spots, 1), false);
  assert.equal(isScreened([], 1), false);
});
test("faceoffOdds / bestPkTaker / entryOdds: log5 against the best taker; lanes order the entry", () => {
  const input = fiveOnFour(), even = { ...skater(0, "slot"), faceoffWinRate: 0.53 };
  assert.deepEqual(bestPkTaker(input), { id: 203, rate: 0.53 });
  near(val(faceoffOdds(input, even)).p, 0.5);
  assert.equal(faceoffOdds({ ...input, pk: { ...input.pk, skaters: [] } }, even).ok, false);
  const e = (lane: "left" | "middle" | "right"): number => entryOdds(even, "carry", lane, "left").p;
  assert.ok(e("right") > e("middle") && e("middle") > e("left"));
  assert.ok(entryOdds({ ...even, puckControlMult: 1e9 }, "carry", "middle", "left").p <= 0.95);
});
test("determinism: the tempo functions give the same bits every time", () => {
  const run = (): string => JSON.stringify(SPOTS.flatMap((a) => SPOTS.map((b) => {
    const p = spotPos(b), g = goalieFor(p, pass(a));
    return [sweep(spotPos(a), p), g, pkShape(p, pass(a), 4, "press"), shotQuality("snap", p, g, true, [p], "top_left")];
  })));
  assert.equal(run(), run());
});
