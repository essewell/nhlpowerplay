/** Drawing a play by thumb, over fuzzed SYNTHETIC pauses at phone size: what is picked up, what comes out, what it is worth. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BACK_DOOR, MOVE, NET } from "@powerplay/engine/constants.ts";
import { posOf } from "@powerplay/engine/formation.ts";
import { lineProblem } from "@powerplay/engine/path.ts";
import { applyCall, priceCalls } from "@powerplay/engine/sim.ts";
import type { RunSnapshot } from "../contracts.ts";
import { makeView, project, unproject, type View } from "../stage/camera.ts";
import { stationFor } from "../stage/choreo.ts";
import { layoutOf } from "../stage/layout.ts";
import { cameraFor } from "../stage/stations.ts";
import { pauses } from "../testing/pauses.ts";
import { boardFor, drawRead, FRESH_SETUP, pressureOf, shotRead, type Setup } from "./choices.ts";
import { another, BLANK, drawingOf, grabAt, undone, withLine, type Sketch } from "./draw.ts";
import { fillCopy } from "./strings.ts";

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
    assert.equal(lines.length === 0, drawingOf(snap, { ...BLANK, lines }) === null, label);
    const first = lines[0];
    if (first === undefined) continue;
    const from = posOf(snap.state.ppSpots.find((x) => x.id === first.id) ?? assert.fail());
    assert.equal(withLine(snap, lines, { id: first.id, from, base: [] }, [{ x: from.x, y: from.y }]).length, lines.length - 1, `${label}: a wobble takes his line away`);
  }
});

test("the board of a drawn play: one call the engine accepts at its own chance, and every preset action on offer", () => {
  let shots = 0, gives = 0;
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
      assert.equal(next.segments.length, act.id === "keep" || act.id === "shoot" ? 1 : 2, label);
      for (const to of next.segments[1]?.items ?? []) assert.equal(boardFor(snap, { ...setup, ...to.patch })?.segments[1]?.items.find((i) => i.on)?.id, to.id, label);
      assert.ok(!/[{}]|undefined/.test(JSON.stringify([c.label, c.sub, next.meaning])), label);
      if (act.id === "give_and_go") {
        gives++;
        const c0 = snap.state.carrier, start = c0.kind === "pp" ? layoutOf(snap.state).men.get(c0.id) : undefined, [first, ...rest] = next.drawn.then;
        assert.ok(lines.some((l) => c0.kind === "pp" && l.id === c0.id), `${label}: he has to cut himself`);
        assert.ok(start !== undefined && first !== undefined && Math.hypot(first.from.x - start.x, first.from.y - start.y) < 1e-9, `${label}: the first pass leaves from where he stands now`);
        assert.ok(rest.length >= 2 && rest.at(-1)?.shot === true && next.drawn.puck.length === 0, label);
      }
      if (act.id === "shoot") { shots++; assert.ok(next.drawn.then.at(-1)?.shot, label); }
    }
    assert.deepEqual(boardFor(snap, { ...setup, next: { act: "pass", to: -1 } }), b, `${label}: a pass to nobody is no pass`);
  }
  assert.ok(shots > 20 && gives > 20, `${shots} preset shots, ${gives} give-and-gos`);
});

test("a play of several steps: every step starts where the last one leaves them, at the chance of the whole, and comes apart again step by step", () => {
  let deep = 0, full = 0;
  for (const { snap, label } of DECISIONS.filter((_, i) => i % 3 === 0)) {
    let setup: Setup = { ...FRESH_SETUP, mode: "skate" };
    const trail: Sketch[] = [];
    for (let n = 1; ; n++) {
      const at: RunSnapshot = boardFor(snap, setup)?.sketch?.at ?? snap, id = carrier(at), me = posOf(at.state.ppSpots.find((x) => x.id === id) ?? assert.fail());
      // A line every other step; in between he passes from where he stands.
      const lines = n % 2 === 1 ? withLine(at, [], { id, from: me, base: [] }, [{ x: me.x + 6, y: me.y * 0.6 }]) : [];
      const mate = at.state.ppSpots.find((x) => x.id !== id)?.id ?? assert.fail();
      setup = { ...setup, lines, next: { act: "pass", to: mate } };
      const b = boardFor(snap, setup), c = b?.choices[0];
      assert.ok(b?.sketch !== undefined && c !== undefined, `${label} step ${n}`);
      assert.deepEqual([b.sketch.steps.length, b.sketch.at.state.carrier], [n, { kind: "pp", id }], label);
      const priced = priceCalls(snap.state, snap.input, [c.call]);
      assert.ok(priced.ok && Math.abs((priced.value.priced[0]?.option.p ?? 0) - c.p) < 1e-12, `${label} step ${n}`);
      if (n > 1) assert.ok((b.drawn?.past ?? []).length > 0, `${label}: the steps before stay on the ice`);
      trail.push({ before: setup.before, lines, next: setup.next });
      if (b.sketch.more === null) { assert.ok(n === MOVE.STEPS_MAX ? b.sketch.full : c.cut || !applyCall(snap.state, snap.input, { ...(c.call.type === "move" ? c.call : assert.fail()), more: [...(c.call.type === "move" ? c.call.more ?? [] : []), { lines: [], then: { type: "pass", to: id } }] }, snap.state.callCount).ok, `${label} step ${n}`); full += Number(n === MOVE.STEPS_MAX); break; }
      setup = { ...setup, ...b.sketch.more };
      const open = boardFor(snap, setup);
      assert.equal(open?.choices[0]?.p, c.p, `${label}: a step with nothing in it changes nothing`);
      assert.ok(open?.segments[0]?.items.find((i) => i.on)?.id === "keep", label);
      deep++;
    }
    let back: Sketch = setup;
    for (const was of trail.reverse()) {
      assert.deepEqual({ before: back.before, lines: back.lines, next: back.next }, was, label);
      while (undone(back).before.length === back.before.length && undone(back) !== BLANK) back = undone(back);
      back = undone(back);
    }
    assert.deepEqual(back, BLANK, label);
  }
  assert.ok(deep > 100 && full > 20, `${deep} steps added, ${full} full plays`);
  const { snap } = DECISIONS[0] ?? assert.fail("no pause"), d = drawingOf(snap, { ...BLANK, next: { act: "shoot", to: null } });
  assert.ok(d === null || another(snap, d) === null, "nothing comes after a shot");
  assert.equal(drawingOf(snap, BLANK), null);
});

test("a back door says how far the kill has lost him, and skating says when the far post is open", () => {
  const wide = DECISIONS.filter(({ snap }) => Math.abs(snap.state.puck.y) >= BACK_DOOR.PUCK_FT && snap.state.puck.x < NET.x).slice(0, 40);
  assert.ok(wide.length === 40);
  for (const { snap, label } of wide) for (const [n, word, hint] of [[0, "seen", "draw"], [1, "losing", "draw"], [2, "losing", "draw.door"], [3, "lost", "draw.door"]] as const) {
    const at: RunSnapshot = { ...snap, state: { ...snap.state, arrival: n === 0 ? null : { from: { x: 33, y: 0 }, how: "pass", n } } };
    assert.equal(drawRead(at), fillCopy(`bench.read.${hint}`), `${label}, ${n} moves`);
    const y = -Math.sign(snap.state.puck.y) * 8, x = snap.state.ppSpots.find((k) => k.id !== carrier(snap) && Math.hypot(posOf(k).x - 84, posOf(k).y - y) > 20);
    if (x === undefined) continue;
    const lines = withLine(at, [], { id: x.id, from: posOf(x), base: [] }, [{ x: 84, y }]);
    const b = boardFor(at, { ...FRESH_SETUP, mode: "skate", lines, next: { act: "one_timer", to: x.id } });
    assert.ok(b?.meaning.startsWith(fillCopy(`bench.door.${word}`)), `${label}, ${n} moves: ${b?.meaning}`);
  }
  const middle = DECISIONS.find(({ snap }) => snap.state.puck.y === 0) ?? assert.fail("nobody in the middle");
  assert.equal(drawRead({ ...middle.snap, state: { ...middle.snap.state, arrival: { from: { x: 58, y: 36 }, how: "pass", n: 3 } } }), fillCopy("bench.read.draw"), "from the middle neither post is the far one");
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
