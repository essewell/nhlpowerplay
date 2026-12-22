import { test } from "node:test";
import assert from "node:assert/strict";
import { GRADE_GLYPH, GRADES, paintGrade } from "./grade-art.ts";
import { paintCard } from "./card.ts";
import { callStrokes, endingScene, filmCamera, filmScene, isUpIce, paintFilm, posterCamera, posterScene, type Roster } from "./scenes.ts";
import { paintWordmark, WORDMARK, wordmarkPath } from "./wordmark.ts";
import { makeView, project } from "../stage/camera.ts";
import type { Ctx } from "../stage/paint.ts";
import { layoutOf, spotFeet } from "../stage/layout.ts";
import { paintScene, type Scene, type SceneMan } from "../stage/scene.ts";
import { fixtureSource, SCENARIO_A } from "../testing/fixtures.ts";
import { reviewedRun } from "../testing/report-fixture.ts";
import type { PauseStill } from "../contracts.ts";
import { toScenarioView } from "../view.ts";
import type { SpotName } from "@powerplay/engine/constants.ts";
import { fitOf, placePp, spotPos } from "@powerplay/engine/formation.ts";
import { legalCalls } from "@powerplay/engine/sim.ts";

/** A 2D context that draws nothing, records the text, and fails on a non-finite number. */
function fakeCtx(): { ctx: Ctx; texts: string[]; depth: () => number } {
  const texts: string[] = [];
  const store: Record<string, unknown> = { font: "" };
  let depth = 0;
  const ctx = new Proxy(store, {
    get: (o, k) => {
      const key = String(k);
      if (key in o) return o[key];
      return (...args: unknown[]) => {
        for (const a of args) if (typeof a === "number") assert.ok(Number.isFinite(a), `${key}(${args.join(", ")})`);
        if (key === "save") depth += 1;
        if (key === "restore") depth -= 1;
        if (key === "fillText") texts.push(String(args[0]));
        if (key === "measureText") return { width: String(args[0]).length * 20 };
        if (key.startsWith("create")) return { addColorStop: () => undefined };
        return undefined;
      };
    },
  });
  return { ctx: ctx as unknown as Ctx, texts, depth: () => depth };
}

const BLANK = { scenario: { players: {} }, input: { pk: { goalie: { catchesLeft: true } } } } as unknown as Roster;
const FRAMES = [{ w: 320, h: 250 }, { w: 390, h: 300 }, { w: 720, h: 480 }, { w: 1440, h: 560 }, { w: 300, h: 600 }];

const daily = async (): Promise<Roster> => {
  const r = await fixtureSource().runInput(SCENARIO_A);
  if (!r.ok) throw new Error(r.error);
  return { scenario: toScenarioView(r.value.scenario), input: r.value.loaded.input };
};
const yours = (s: Scene): SceneMan[] => s.men.filter((m) => m.kit === "you");

test("posterScene: every man stands where the engine's own line-up puts him, wearing his number", async () => {
  const run = await daily();
  const ids = run.input.pp.skaters.slice(0, run.scenario.strength.pp).map((s) => s.id);
  const placed = placePp(ids, "one_three_one", ids[0] ?? 0, "left", fitOf(run.input));
  assert.ok(placed.ok);
  const s = posterScene(run);
  assert.equal(yours(s).length, ids.length);
  for (const { id, spot } of placed.value) {
    const m = yours(s).find((x) => x.id === id);
    assert.deepEqual({ x: m?.x, y: m?.y }, spotFeet(spot), spot);
    assert.equal(m?.number, String(run.scenario.players[id]?.number));
  }
  assert.equal(s.men.length - ids.length, run.scenario.strength.pk, "the whole kill is out there");
  assert.equal(new Set(s.men.map((m) => m.id)).size, s.men.length);
});

test("posterScene edge: still loading is a full table with blank shirts; an odd roster never throws", async () => {
  const blank = posterScene(null);
  assert.equal(blank.men.length, 9);
  assert.ok(blank.men.every((m) => m.number === ""));
  const run = await daily();
  const none = posterScene({ ...run, input: { ...run.input, pp: { skaters: [] } } });
  assert.equal(yours(none).length, 0);
});

test("posterScene: nobody hides anybody's number, the goalie or the puck at the sizes the pages use", async () => {
  const s = posterScene(await daily());
  for (const vp of [{ w: 390, h: 300 }, { w: 768, h: 420 }, { w: 1440, h: 540 }]) {
    const v = makeView(posterCamera(vp), vp);
    // Chest of each of yours against the body of anyone nearer the camera.
    for (const m of yours(s)) {
      const c = project(v, m.x, m.y, 8);
      for (const o of s.men.filter((k) => k.x < m.x - 0.5)) {
        const feet = project(v, o.x, o.y), head = project(v, o.x, o.y, 12.5);
        const over = Math.abs(c.x - feet.x) < feet.s * 2.2 && c.y > head.y && c.y < feet.y;
        assert.ok(!over, `${vp.w}: ${o.kit} at ${o.x},${o.y} covers the number at ${m.x},${m.y}`);
      }
    }
    for (const p of [project(v, 33, 0), project(v, 103, 0, 14)]) assert.ok(p.y > 0 && p.y < vp.h, `${vp.w}: point man to lamp in frame`);
  }
});

test("posterCamera: the half-wall men stay in frame, elbows and all, at every size", () => {
  for (const vp of FRAMES) {
    const v = makeView(posterCamera(vp), vp);
    for (const y of [39, -39]) {
      const p = project(v, 58, y);
      assert.ok(p.x >= 0 && p.x <= vp.w, `${vp.w}x${vp.h}: ${p.x}`);
    }
  }
});

test("film: every pause of real runs draws, with everyone inside the boards and finite geometry", async () => {
  for (const seed of [1, 2, 3, 4]) {
    const { run, report } = await reviewedRun(seed, (i) => i * 5 + seed);
    assert.ok(report.reviews.length > 0);
    for (const r of report.reviews) {
      const scene = filmScene(r.still, run);
      assert.equal(scene.men.filter((m) => m.kit === "you").length, r.still.ppSpots.length);
      for (const m of scene.men) assert.ok(Math.abs(m.y) <= 42.5 && m.x <= 100, `${m.x},${m.y}`);
      for (const vp of FRAMES) {
        const f = fakeCtx();
        paintFilm(f.ctx, vp, r.still, run, r.call, r.best);
        assert.equal(f.depth(), 0, "save and restore balance");
      }
    }
  }
});

test("callStrokes: every legal call from the opening draw has a line on the ice", async () => {
  const { run, report } = await reviewedRun(7, () => 0);
  const first = report.reviews[0];
  assert.ok(first);
  const opening = legalCalls({ ...run.state, phase: { kind: "zone_entry" }, carrier: { kind: "pp", id: run.input.pp.skaters[0]?.id ?? 0 } }, run.input);
  const calls = [first.call, ...(opening.ok ? opening.value.map((o) => o.call) : [])];
  const scene = filmScene(first.still, run);
  for (const c of calls) assert.ok(callStrokes(c, first.still, scene).length > 0, JSON.stringify(c));
});

test("callStrokes edge: a pass to somebody who is not on the ice draws nothing; a set play is a pass and a shot", async () => {
  const { run, report } = await reviewedRun(2, (i) => i);
  const r = report.reviews.find((x) => x.still.phase === "decision");
  assert.ok(r);
  const scene = filmScene(r.still, run);
  assert.deepEqual(callStrokes({ type: "pass", to: 424242 }, r.still, scene), []);
  assert.deepEqual(callStrokes({ type: "set_play", id: "net_front_tip" }, r.still, scene).map((s) => s.shot), [false, true]);
});

test("filmScene: in the zone, positions are exactly the live table's", async () => {
  const { run, report } = await reviewedRun(5, (i) => i * 3);
  const r = report.reviews.find((x) => x.still.phase === "decision");
  assert.ok(r);
  const still = r.still, id = still.carrierId ?? 0;
  const table = layoutOf({ phase: { kind: "decision" }, ppSpots: still.ppSpots, pkPos: still.pkPos, puck: still.puck, goalie: still.goalie, carrier: { kind: "pp", id } });
  const s = filmScene(still, run);
  for (const m of yours(s)) assert.deepEqual({ x: m.x, y: m.y }, table.men.get(m.id));
  assert.deepEqual(s.men.filter((m) => m.kit === "kill").map((m) => ({ x: m.x, y: m.y })), table.kill);
  assert.deepEqual({ x: s.puck?.x, y: s.puck?.y }, table.puck);
});

test("filmScene: the taker you picked is the man on the dot", async () => {
  const { run, report } = await reviewedRun(5, () => 0);
  const still = report.reviews[0]?.still;
  assert.ok(still !== undefined && still.phase === "faceoff");
  for (const { id } of still.ppSpots) {
    const men = yours(filmScene(still, run, id));
    const near = [...men].sort((a, b) => Math.hypot(a.x - still.puck.x, a.y - still.puck.y) - Math.hypot(b.x - still.puck.x, b.y - still.puck.y))[0];
    assert.equal(near?.id, id);
  }
});

test("callStrokes: the cross-seam play goes to the circle across from the carrier, as the engine plays it", () => {
  const still = (spot: SpotName): PauseStill =>
    ({ phase: "decision", ppSpots: [{ id: 1, spot }], pkPos: [], puck: spotPos(spot), goalie: { y: 0, late: 0 }, carrierId: 1 });
  const via = (spot: SpotName) => callStrokes({ type: "set_play", id: "cross_seam_one_timer" }, still(spot), filmScene(still(spot), BLANK)).map((s) => s.to.y);
  const [fromLeft, topRight] = via("half_wall_left"), [fromRight, topLeft] = via("half_wall_right");
  assert.ok((fromLeft ?? 0) < 0 && (topRight ?? 0) < 0);
  assert.ok((fromRight ?? 0) > 0 && (topLeft ?? 0) > 0);
  assert.deepEqual(via("point_middle"), [], "not on from the middle");
});

test("filmCamera edge: draws at centre and rushes are seen from further back than the zone", () => {
  const still = { phase: "faceoff" as const, ppSpots: [], pkPos: [], puck: { x: 0, y: 0 }, goalie: { y: 0, late: 0 }, carrierId: null };
  assert.equal(isUpIce(still), true);
  assert.equal(isUpIce({ ...still, puck: { x: 69, y: 22 } }), false);
  const vp = { w: 390, h: 250 };
  assert.ok(filmCamera(still, vp).pos.x < filmCamera({ ...still, phase: "decision" }, vp).pos.x);
});

test("endingScene: the lamp is lit only when you scored", async () => {
  const { run } = await reviewedRun(3, () => 1);
  assert.equal(endingScene(run, "scored").lamp, 1);
  assert.equal(endingScene(run, "held").lamp, 0);
  assert.equal(endingScene(run, "shorthanded").lamp, 0);
  const f = fakeCtx();
  paintScene(f.ctx, posterCamera({ w: 390, h: 230 }), { w: 390, h: 230 }, endingScene(run, "scored"));
  assert.equal(f.depth(), 0);
});

test("paintCard: says the number, the result, the situation and the percentile, and no team colours or names", () => {
  const f = fakeCtx();
  const scene = posterScene(null);
  paintCard(f.ctx, { scene, number: 12, headline: "Tied 3-3 in overtime", result: "Goal", grades: ["best", "miss"], percentile: 78 }, "Archivo");
  assert.deepEqual(f.texts, ["No. 12", "78th", "Coach percentile", "Goal", "Tied 3-3 in overtime"]);
  assert.equal(f.depth(), 0);
});

test("paintCard edge: no number, no percentile, no grades, and a very long night all draw", () => {
  const scene = posterScene(null);
  const base = { scene, number: null, headline: "Down three, 10:00 left in the third", result: "Shorthanded goal against" };
  const none = fakeCtx();
  paintCard(none.ctx, { ...base, grades: [], percentile: null }, "Archivo");
  assert.deepEqual(none.texts, [base.result, base.headline]);
  const long = fakeCtx();
  paintCard(long.ctx, { ...base, grades: Array.from({ length: 60 }, () => "close" as const), percentile: 0 }, "Archivo");
  assert.ok(long.texts.includes("0th"));
});

test("grade pins: four different shapes", () => {
  assert.equal(new Set(GRADES.map((g) => JSON.stringify({ ...GRADE_GLYPH[g], ink: "" }))).size, 4);
  for (const g of GRADES) paintGrade(fakeCtx().ctx, g, 10, 10, 24);
});

test("wordmark: eight letters and the peg, all inside the box", () => {
  assert.equal(WORDMARK.letters.length, 8);
  const xs = [...wordmarkPath().matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
  assert.ok(xs.every(([x, y]) => x >= 0 && x <= WORDMARK.w && y >= 0 && y <= WORDMARK.h));
  assert.ok(WORDMARK.peg.cx > (WORDMARK.letters[0]?.x ?? 0) && WORDMARK.peg.cx < (WORDMARK.letters[1]?.x ?? 0));
  assert.ok(paintWordmark(fakeCtx().ctx, 0, 0, 30) > 100);
});

