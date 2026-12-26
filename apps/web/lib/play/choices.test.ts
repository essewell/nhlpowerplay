/** The boards over fuzzed SYNTHETIC runs: what is offered is legal, priced, named and somewhere you can tap. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { GRADE_MAX_LOSS_PTS, POINTS_PER_GOAL } from "@powerplay/engine/constants.ts";
import { evaluatePause } from "@powerplay/engine/grader.ts";
import { applyCall } from "@powerplay/engine/sim.ts";
import type { Call } from "@powerplay/engine/sim-types.ts";
import type { RunSnapshot } from "../contracts.ts";
import { hasCopy } from "../copy.ts";
import { makeView, project, type View, type Viewport } from "../stage/camera.ts";
import { stationFor } from "../stage/choreo.ts";
import { layoutOf } from "../stage/layout.ts";
import { cameraFor } from "../stage/stations.ts";
import { pauses } from "../testing/pauses.ts";
import { benchRead, boardFor, chance, FRESH_SETUP, freshSetup, goodLook, lastShot, modeCounts, MODES4, spreadTags, type Board, type Box, type Setup } from "./choices.ts";
import { choiceAt, placeTags, TAG } from "./ice-tags.ts";

/** The rink on a phone, a big phone, a phone held sideways and a desktop. */
const FRAMES: Viewport[] = [{ w: 366, h: 380 }, { w: 500, h: 430 }, { w: 464, h: 334 }, { w: 1040, h: 760 }];
const HALF_WIDTH_FT = 42.5;
const HALF_LENGTH_FT = 100;

const ALL = [...pauses()];
const setups = (s: RunSnapshot): Setup[] => (s.state.phase.kind === "decision" ? MODES4.map((mode) => ({ ...FRESH_SETUP, mode })) : [FRESH_SETUP]);

function board(s: RunSnapshot, setup: Setup, label: string): Board {
  const b = boardFor(s, setup);
  assert.ok(b !== null, label);
  return b;
}
const one = (kind: RunSnapshot["state"]["phase"]["kind"]): RunSnapshot => {
  const found = ALL.find((p) => p.snap.state.phase.kind === kind);
  assert.ok(found !== undefined, `no ${kind} in the fuzzed runs`);
  return found.snap;
};

/** The camera the play screen uses at this pause. */
function viewOf(s: RunSnapshot, setup: Setup, vp: Viewport): View {
  const l = layoutOf(s.state);
  const man = l.carrier === null ? undefined : l.men.get(l.carrier);
  const aiming = setup.mode === "shoot" && s.state.phase.kind === "decision" && man !== undefined;
  return makeView(cameraFor(aiming ? { at: "shooter", on: man } : stationFor(s.state, man ?? l.puck), vp), vp);
}

function assertApart(at: readonly Box[], frame: Viewport, label: string): void {
  at.forEach((a, i) => {
    assert.ok(a.x >= TAG.w / 2 && a.x <= frame.w - TAG.w / 2 && a.y >= TAG.h / 2 && a.y <= frame.h - TAG.h / 2, `${label}: tag ${i} leaves the frame at ${a.x},${a.y}`);
    for (const b of at.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= TAG.w || Math.abs(a.y - b.y) >= TAG.h, `${label}: tag ${i} overlaps another`);
  });
}

test("boardFor: the fuzzed runs reach every kind of board, in all four modes", () => {
  const seen = new Set(ALL.flatMap(({ snap, label }) => setups(snap).map((s) => `${board(snap, s, label).kind}/${s.mode}`)));
  assert.deepEqual([...seen].sort(), ["breakout/pass", "decision/pass", "decision/set_play", "decision/shoot", "decision/skate", "faceoff/pass", "zone_entry/pass"]);
});

test("every choice is a call the engine accepts, at the chance the engine gave it, with a key, words and a place on the ice", () => {
  for (const { snap, label } of ALL) for (const setup of setups(snap)) {
    const b = board(snap, setup, label);
    assert.equal(new Set(b.choices.map((c) => c.key)).size, b.choices.length, `${label}: keys`);
    assert.ok(b.meaning.length > 0, `${label}: the percentage is explained`);
    for (const c of b.choices) {
      const why = `${label} ${setup.mode} ${c.key}`;
      const r = applyCall(snap.state, snap.input, c.call, snap.state.callCount);
      assert.ok(r.ok, r.ok ? "" : `${why}: ${r.error}`);
      const bare = (call: Call): string => JSON.stringify({ ...call, formation: undefined });
      const offered = snap.options.find((o) => bare(o.call) === bare(c.call));
      assert.equal(c.p, offered?.p, `${why}: its own chance`);
      assert.equal(c.cut, offered?.cutByClock, `${why}: its own clock`);
      assert.ok(Number.isFinite(c.p) && c.p >= 0 && c.p <= 1, `${why}: p ${c.p}`);
      assert.ok(c.label.length > 0 && c.spoken.length > 0 && !/[{}]|undefined/.test(c.label + c.spoken + (c.sub ?? "")), `${why}: "${c.label}" "${c.spoken}"`);
      assert.ok(Math.abs(c.at.y) <= HALF_WIDTH_FT && Math.abs(c.at.x) <= HALF_LENGTH_FT && Number.isFinite(c.at.z), `${why}: ${JSON.stringify(c.at)}`);
    }
  }
});

test("only a decision can have an empty mode, and never all four", () => {
  for (const { snap, label } of ALL) {
    const n = setups(snap).map((s) => board(snap, s, label).choices.length);
    assert.ok(n.some((x) => x > 0), label);
    if (snap.state.phase.kind !== "decision") assert.ok(n.every((x) => x > 0), label);
  }
});

test("modeCounts agrees with the boards: a mode is empty on one exactly when it is on the other", () => {
  for (const { snap, label } of ALL) {
    const counts = modeCounts(snap);
    if (snap.state.phase.kind !== "decision") { assert.deepEqual(counts, { pass: 0, skate: 0, shoot: 0, set_play: 0 }, label); continue; }
    for (const mode of MODES4) {
      const n = board(snap, { ...FRESH_SETUP, mode }, label).choices.length;
      // Shoot shows the corners of one shot type; every other mode shows all it has.
      if (mode === "shoot") assert.equal(n > 0, counts.shoot > 0, label);
      else assert.equal(n, counts[mode], `${label} ${mode}`);
    }
  }
});

test("segments: one pick is on, and choosing another changes the calls to it and stays legal", () => {
  for (const { snap, label } of ALL) for (const setup of setups(snap)) {
    for (const row of board(snap, setup, label).segments) {
      assert.equal(row.items.filter((i) => i.on).length, 1, `${label} ${row.label}`);
      for (const item of row.items) {
        const next = board(snap, { ...setup, ...item.patch }, label);
        const on = next.segments.find((r) => r.label === row.label)?.items.find((i) => i.on);
        assert.equal(on?.id, item.id, `${label} ${row.label}`);
        assert.ok(next.choices.length > 0, `${label} ${row.label} ${item.id}: nothing to tap`);
        for (const c of next.choices) {
          const said = Object.values(c.call).map(String);
          assert.ok(said.includes(item.id), `${label}: ${item.id} is not in ${JSON.stringify(c.call)}`);
          assert.ok(applyCall(snap.state, snap.input, c.call, snap.state.callCount).ok, `${label} ${item.id} ${c.key}`);
        }
      }
    }
  }
});

test("a pick that is not on offer falls back to the best one", () => {
  const draw = one("faceoff"), entry = one("zone_entry"), shot = one("decision");
  assert.deepEqual(boardFor(draw, { ...FRESH_SETUP, taker: -1 }), boardFor(draw, FRESH_SETUP));
  assert.deepEqual(boardFor({ ...entry, options: entry.options.filter((o) => o.call.type === "zone_entry" && o.call.method !== "drop") }, { ...FRESH_SETUP, method: "drop" })?.choices.length, 3);
  const noSlap = { ...shot, options: shot.options.filter((o) => o.call.type !== "shoot" || o.call.option !== "slap") };
  assert.deepEqual(boardFor(noSlap, { ...FRESH_SETUP, mode: "shoot", shot: "slap" }), boardFor(noSlap, { ...FRESH_SETUP, mode: "shoot" }));
});

test("the set-up picked is the one sent with a draw and an entry", () => {
  for (const kind of ["faceoff", "zone_entry"] as const) {
    const calls = board(one(kind), { ...FRESH_SETUP, formation: "spread" }, kind).choices.map((c) => c.call);
    assert.ok(calls.every((c) => "formation" in c && c.formation === "spread"), kind);
  }
});

test("pass, skate and set play list the likeliest first; shoot keeps the net's own order", () => {
  for (const { snap, label } of ALL) if (snap.state.phase.kind === "decision") for (const mode of MODES4) {
    const b = board(snap, { ...FRESH_SETUP, mode }, label);
    if (mode === "shoot") assert.deepEqual(b.choices.map((c) => c.key), ["top_left", "top_right", "bottom_left", "five_hole", "bottom_right"], label);
    else for (let i = 1; i < b.choices.length; i++) assert.ok((b.choices[i - 1]?.p ?? 0) >= (b.choices[i]?.p ?? 1), `${label} ${mode}`);
  }
});

test("boardFor: nothing on offer means no board", () => {
  assert.equal(boardFor({ ...one("decision"), options: [] }, FRESH_SETUP), null);
  assert.deepEqual(modeCounts({ ...one("decision"), options: [] }), { pass: 0, skate: 0, shoot: 0, set_play: 0 });
});

test("same snapshot and setup, same board; the snapshot is not touched", () => {
  const again = [...pauses()];
  assert.equal(again.length, ALL.length);
  ALL.forEach(({ snap, label }, i) => {
    const before = JSON.stringify(snap);
    for (const s of setups(snap)) assert.deepEqual(boardFor(snap, s), boardFor((again[i] as typeof again[number]).snap, s), label);
    assert.equal(JSON.stringify(snap), before, label);
  });
});

test("the last second opens on the shot, and only the last second does", () => {
  const snap = one("decision");
  const cutTo = (fits: (type: string) => boolean): typeof snap => ({ ...snap, options: snap.options.map((o) => ({ ...o, cutByClock: !fits(o.call.type) })) });
  const horn = cutTo((x) => x === "shoot");
  assert.equal(lastShot(horn), true);
  assert.equal(freshSetup(horn).mode, "shoot");
  assert.match(benchRead(horn), /one more shot/);
  for (const other of [cutTo(() => true), cutTo(() => false), cutTo((x) => x !== "shoot"), { ...horn, options: [] }, one("faceoff")]) {
    assert.equal(lastShot(other), false);
    assert.equal(freshSetup(other), FRESH_SETUP);
  }
});

test("benchRead has a filled-in line for every pause", () => {
  for (const { snap, label } of ALL) {
    const line = benchRead(snap);
    assert.ok(line.length > 0 && !/[{}]/.test(line) && !hasCopy(line), label);
  }
});

test("tags never overlap and never leave the frame, on every pause and every rink size", () => {
  for (const { snap, label } of ALL) for (const setup of setups(snap)) for (const vp of FRAMES) {
    assertApart(placeTags(board(snap, setup, label).choices, viewOf(snap, setup, vp)), vp, `${label} ${setup.mode} ${vp.w}x${vp.h}`);
  }
});

test("spreadTags: apart already stays put; piled up, in a corner or off the ice comes back apart", () => {
  const frame = { w: 366, h: 380 };
  const apart = [{ x: 60, y: 60 }, { x: 200, y: 60 }, { x: 60, y: 200 }];
  assert.deepEqual(spreadTags(apart, TAG, frame), apart);
  assert.deepEqual(spreadTags([], TAG, frame), []);
  assertApart(spreadTags([{ x: 180, y: 180 }, { x: 180, y: 180 }, { x: 180, y: 180 }], TAG, frame), frame, "three on one spot");
  assertApart(spreadTags([{ x: 0, y: 0 }, { x: 5, y: 5 }], TAG, frame), frame, "corner");
  assertApart(spreadTags([{ x: -500, y: 900 }, { x: 900, y: -500 }], TAG, frame), frame, "off the ice");
  const pile = [{ x: 10, y: 10 }, { x: 12, y: 10 }];
  spreadTags(pile, TAG, frame);
  assert.deepEqual(pile, [{ x: 10, y: 10 }, { x: 12, y: 10 }], "input untouched");
});

test("choiceAt: a tap on a call's own spot is that call; a man counts from his skates to his helmet; empty ice is nothing", () => {
  const vp = { w: 366, h: 380 };
  for (const { snap, label } of ALL) for (const setup of setups(snap)) {
    if (snap.state.phase.kind === "breakout") continue; // all three breakouts start from the same man
    const view = viewOf(snap, setup, vp);
    const { choices } = board(snap, setup, label);
    for (const c of choices) {
      const foot = project(view, c.at.x, c.at.y, c.at.z);
      assert.equal(choiceAt(choices, view, foot.x, foot.y)?.key, c.key, `${label} ${setup.mode} ${c.key}`);
    }
  }
  const pass = one("decision"), view = viewOf(pass, FRESH_SETUP, vp), { choices } = board(pass, FRESH_SETUP, "pass");
  const lone = choices.slice(0, 1), man = lone[0];
  assert.ok(man?.at.head !== undefined);
  const head = project(view, man.at.x, man.at.y, man.at.head);
  assert.equal(choiceAt(lone, view, head.x, head.y)?.key, man.key);
  assert.equal(choiceAt(lone, view, head.x + 120, head.y), null);
  assert.equal(choiceAt([], view, head.x, head.y), null);
});

test("chance: whole numbers from ten percent up, one decimal below so different shots read differently", () => {
  assert.deepEqual([0, 0.001, 0.0424, 0.0994, 0.0995, 0.1, 0.456, 0.999, 1].map(chance), ["0.0%", "0.1%", "4.2%", "9.9%", "10%", "10%", "46%", "100%", "100%"]);
});
test("the bench says shoot when the grader would: a newcomer can trust it", () => {
  const MOST = 0.8, EVERY = 4;
  let said = 0, right = 0, waited = 0, missed = 0;
  for (const [i, { snap }] of ALL.entries()) {
    if (i % EVERY !== 0 || snap.state.phase.kind !== "decision" || lastShot(snap)) continue;
    const ev = evaluatePause(snap.state, snap.input);
    assert.ok(ev.ok);
    const top = (shots: boolean): number => Math.max(...ev.value.options.filter((o) => (o.call.type === "shoot") === shots).map((o) => o.value));
    const lost = (top(false) - top(true)) * POINTS_PER_GOAL;
    if (goodLook(snap)) { said++; if (lost <= GRADE_MAX_LOSS_PTS.CLOSE) right++; } else { waited++; if (lost < -GRADE_MAX_LOSS_PTS.CLOSE) missed++; }
  }
  assert.ok(said > 5 && waited > 5, `${said} said, ${waited} waited`);
  assert.ok(right / said >= MOST, `right ${right} of ${said}`);
  assert.ok(missed / waited <= 1 - MOST, `missed ${missed} of ${waited}`);
});
test("goodLook edge: nothing on the board, no shot, and shots the clock cuts off are no look", () => {
  const s = one("decision"), shot = s.options.find((o) => o.call.type === "shoot"), pass = s.options.find((o) => o.call.type === "pass");
  assert.ok(shot !== undefined && pass !== undefined);
  const at = (...options: RunSnapshot["options"]): boolean => goodLook({ ...s, options });
  assert.equal(at(), false);
  assert.equal(at(pass), false);
  assert.equal(at({ ...shot, cutByClock: true }), false);
  assert.equal(at(shot), true);
  assert.equal(at({ ...shot, p: 0.1 }, { ...pass, p: 0.5, breakdown: { nextShot: 0.2 } }), true, "a tie is a shot");
  assert.equal(at({ ...shot, p: 0.1 }, { ...pass, p: 0.5, breakdown: { nextShot: 0.21 } }), false);
});
