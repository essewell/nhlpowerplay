import { test } from "node:test";
import assert from "node:assert/strict";
import { GRADE_GLYPH, GRADES, paintGrade } from "./grade-art.ts";
import { paintCard } from "./card.ts";
import { callStrokes, endingScene, filmCamera, filmScene, isUpIce, paintFilm, posterCamera, posterScene } from "./scenes.ts";
import { paintWordmark, WORDMARK, wordmarkPath } from "./wordmark.ts";
import { makeView, project } from "../stage/camera.ts";
import type { Ctx } from "../stage/paint.ts";
import { paintScene } from "../stage/scene.ts";
import { reviewedRun } from "../testing/report-fixture.ts";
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

const FRAMES = [{ w: 320, h: 250 }, { w: 390, h: 300 }, { w: 720, h: 480 }, { w: 1440, h: 560 }, { w: 300, h: 600 }];

test("posterScene: your men wear their numbers, the kill has none, and ids never clash", () => {
  const s = posterScene([97, 29, null, 93, 18], 4);
  const yours = s.men.filter((m) => m.kit === "you");
  assert.deepEqual(yours.map((m) => m.number), ["97", "29", "", "93", "18"]);
  assert.equal(s.men.length, 9);
  assert.equal(new Set(yours.map((m) => `${m.x},${m.y}`)).size, 5);
});

test("posterScene edge: 4-on-3, 6-on-5 and counts the engine has no layout for", () => {
  assert.equal(posterScene([1, 2, 3, 4], 3).men.length, 7);
  assert.equal(posterScene([1, 2, 3, 4, 5, 6], 5).men.length, 11);
  assert.equal(posterScene([], 4).men.length, 9, "no data still draws a full table with blank shirts");
  assert.ok(posterScene([], 4).men.every((m) => m.number === ""));
});

test("posterCamera: both half walls stay in frame at every size", () => {
  for (const vp of FRAMES) {
    const v = makeView(posterCamera(vp), vp);
    for (const y of [42, -42]) {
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

test("filmCamera edge: draws at centre and rushes are seen from further back than the zone", () => {
  const still = { phase: "faceoff" as const, ppSpots: [], pkPos: [], puck: { x: 0, y: 0 }, carrierId: null };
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
  const scene = posterScene([97], 4);
  paintCard(f.ctx, { scene, number: 12, headline: "Tied 3-3 in overtime", result: "Goal", grades: ["best", "miss"], percentile: 78 }, "Archivo");
  assert.deepEqual(f.texts, ["No. 12", "78th", "Coach percentile", "Goal", "Tied 3-3 in overtime"]);
  assert.equal(f.depth(), 0);
});

test("paintCard edge: no number, no percentile, no grades, and a very long night all draw", () => {
  const scene = posterScene([], 3);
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

