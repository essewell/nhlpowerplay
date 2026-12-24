/** Drawing a play by thumb, over fuzzed SYNTHETIC pauses at phone size: what is picked up, what comes out, what it is worth. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOVE } from "@powerplay/engine/constants.ts";
import { posOf } from "@powerplay/engine/formation.ts";
import { lineProblem } from "@powerplay/engine/path.ts";
import { applyCall, priceCalls } from "@powerplay/engine/sim.ts";
import type { RunSnapshot } from "../contracts.ts";
import { makeView, project, unproject, type View } from "../stage/camera.ts";
import { stationFor } from "../stage/choreo.ts";
import { layoutOf } from "../stage/layout.ts";
import { cameraFor } from "../stage/stations.ts";
import { pauses } from "../testing/pauses.ts";
import { boardFor, FRESH_SETUP, pressureOf, shotRead, type Setup } from "./choices.ts";
import { drawingOf, grabAt, withLine } from "./draw.ts";

const VP = { w: 366, h: 380 };
const DECISIONS = [...pauses()].filter((p) => p.snap.state.phase.kind === "decision");
const viewOf = (s: RunSnapshot): View => { const l = layoutOf(s.state); return makeView(cameraFor(stationFor(s.state, l.puck), VP), VP); };
const carrier = (s: RunSnapshot): number => (s.state.carrier.kind === "pp" ? s.state.carrier.id : assert.fail("no carrier"));

test("unproject is the way back from the screen to the ice, and null in the sky", () => {
  const v = viewOf((DECISIONS[0] ?? assert.fail("no pause")).snap);
  for (const p of [{ x: 33, y: 0 }, { x: 58, y: -36 }, { x: 96, y: 5 }]) {
    const s = project(v, p.x, p.y), back = unproject(v, s.x, s.y);
    assert.ok(back !== null && Math.hypot(back.x - p.x, back.y - p.y) < 1e-6);
  }
  const low = makeView({ pos: { x: 0, y: 0, z: 5 }, look: { x: 50, y: 0, z: 5 }, fov: 40 }, VP);
  assert.equal(unproject(low, 100, 10), null);
});

test("a thumb on any man picks him up; open ice picks up nobody; the end of a line is carried on", () => {
  for (const { snap, label } of DECISIONS) {
    const v = viewOf(snap), { men } = layoutOf(snap.state);
    for (const [id, m] of men) { const p = project(v, m.x, m.y); assert.equal(grabAt(snap, [], v, p.x, p.y)?.id, id, label); }
    assert.equal(grabAt(snap, [], v, -200, -200), null, label);
    const id = carrier(snap), from = posOf(snap.state.ppSpots.find((x) => x.id === id) ?? assert.fail());
    const lines = withLine(snap, [], { id, from, base: [] }, [{ x: 62, y: 14 }]), end = lines[0]?.path.at(-1);
    if (end === undefined) continue;
    const p = project(v, end[0], end[1]), g = grabAt(snap, lines, v, p.x, p.y);
    assert.ok(g?.id === id && g.base.length > 0, label);
  }
});

test("withLine: whatever a thumb scribbles is a line the engine takes, one per man, newest last", () => {
  const scribbles = [[{ x: 200, y: 300 }], [{ x: 89, y: 0 }, { x: 96, y: 0 }], [{ x: Number.NaN, y: 0 }, { x: 60, y: 0 }], [{ x: -50, y: 0 }], Array.from({ length: 300 }, (_, i) => ({ x: 60 + 20 * Math.sin(i / 9), y: 25 * Math.cos(i / 7) }))];
  for (const { snap, label } of DECISIONS.slice(0, 120)) for (const drawn of scribbles) {
    let lines: ReturnType<typeof withLine> = [];
    for (const x of snap.state.ppSpots) {
      lines = withLine(snap, lines, { id: x.id, from: posOf(x), base: [] }, drawn);
      const mine = lines.find((l) => l.id === x.id);
      if (mine !== undefined) assert.equal(lineProblem(posOf(x), mine.path, x.id === carrier(snap) ? MOVE.CARRY_MAX_FT : MOVE.FREE_MAX_FT), null, label);
    }
    assert.equal(new Set(lines.map((l) => l.id)).size, lines.length, label);
    assert.equal(lines.length === 0, drawingOf(snap, lines, null) === null, label);
    const first = lines[0];
    if (first === undefined) continue;
    const from = posOf(snap.state.ppSpots.find((x) => x.id === first.id) ?? assert.fail());
    assert.equal(withLine(snap, lines, { id: first.id, from, base: [] }, [{ x: from.x, y: from.y }]).length, lines.length - 1, `${label}: a wobble takes his line away`);
  }
});

test("the board of a drawn play: one call the engine accepts at its own chance, and every preset action on offer", () => {
  let shots = 0;
  for (const { snap, label } of DECISIONS) {
    let lines: ReturnType<typeof withLine> = [];
    for (const x of snap.state.ppSpots.slice(0, 3)) lines = withLine(snap, lines, { id: x.id, from: posOf(x), base: [] }, [{ x: 70, y: posOf(x).y * 0.5 }]);
    if (lines.length === 0) continue;
    const setup: Setup = { ...FRESH_SETUP, mode: "skate", lines };
    const b = boardFor(snap, setup);
    assert.ok(b?.drawn !== undefined && b.choices.length === 1, label);
    const acts = b.segments[0]?.items ?? [];
    assert.deepEqual(acts.filter((i) => i.on).map((i) => i.id), ["keep"], label);
    for (const act of acts) {
      const next = boardFor(snap, { ...setup, ...act.patch }), c = next?.choices[0];
      assert.ok(next?.drawn !== undefined && c !== undefined, label);
      const priced = priceCalls(snap.state, snap.input, [c.call]);
      assert.ok(priced.ok && priced.value.priced[0]?.option.p === c.p && c.p === act.p, `${label} ${act.id}`);
      assert.ok(applyCall(snap.state, snap.input, c.call, snap.state.callCount).ok, `${label} ${act.id}`);
      assert.equal(next.segments.length, act.id === "pass" || act.id === "one_timer" ? 2 : 1, label);
      for (const to of next.segments[1]?.items ?? []) assert.equal(boardFor(snap, { ...setup, ...to.patch })?.segments[1]?.items.find((i) => i.on)?.id, to.id, label);
      assert.ok(!/[{}]|undefined/.test(JSON.stringify([c.label, c.sub, next.meaning, next.drawn.read])), label);
      if (act.id === "shoot") { shots++; assert.ok(next.drawn.play.then.at(-1)?.shot, label); }
    }
    assert.deepEqual(boardFor(snap, { ...setup, next: { act: "pass", to: -1 } }), b, `${label}: a pass to nobody is no pass`);
  }
  assert.ok(shots > 20, `${shots} preset shots`);
});

test("the lamps and the reason for a shot say what the engine modelled", () => {
  const seen = new Set<number>();
  for (const { snap, label } of DECISIONS) {
    const n = pressureOf(snap);
    assert.ok(n !== null && n >= 0 && n <= 3, label);
    seen.add(n);
    const why = shotRead(snap, null);
    if (n === 0 && why !== null) assert.match(why, /goalie's set/, label);
    if (why !== null) assert.ok(!/[{}]/.test(why), label);
  }
  assert.ok(seen.size >= 3, [...seen].join());
});
