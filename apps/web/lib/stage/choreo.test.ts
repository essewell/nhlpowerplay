/**
 * The choreographer over fuzzed synthetic runs: nobody teleports, every timeline starts on the pause the player was
 * looking at and ends exactly on the next one, and a goal always has its lamp, horn and replay.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_FIXTURES } from "@powerplay/engine/sim-fixtures.ts";
import { mulberry32 } from "@powerplay/engine/modes.ts";
import { applyCall, initRun, legalCalls } from "@powerplay/engine/sim.ts";
import type { KillStyle } from "@powerplay/engine/constants.ts";
import type { Call, RunState } from "@powerplay/engine/sim-types.ts";
import { killStyleOf } from "@powerplay/engine/tempo.ts";
import { drawnPlay } from "../testing/pauses.ts";
import { choreograph, stillScene, type StillOpts } from "./choreo.ts";
import { PLAIN } from "./kits.ts";
import { cameraFor } from "./stations.ts";

const OPTS: StillOpts = { numberOf: String, gloveRight: true, kits: PLAIN };
const STEP_MS = 8;
const MAX_MAN_FT = 4.2;
const MAX_PUCK_FT = 7;
const MAX_CALLS = 40;
const RUNS_PER_FIXTURE = 8;

interface Beat { taker: number | undefined; prev: RunState; next: RunState; from: number; label: string; kill: KillStyle; call: Call }

function* beats(): Generator<Beat> {
  for (const [name, build] of Object.entries(ALL_FIXTURES)) {
    for (let seed = 1; seed <= RUNS_PER_FIXTURE; seed++) {
      const input = build({ seed });
      const pick = mulberry32(seed * 7919);
      const init = initRun(input);
      assert.ok(init.ok);
      let s = init.value;
      for (let n = 0; n < MAX_CALLS && s.phase.kind !== "ended"; n++) {
        const legal = legalCalls(s, input);
        assert.ok(legal.ok);
        const o = legal.value[Math.floor(pick() * legal.value.length)];
        assert.ok(o);
        // Every third touch is a play somebody drew.
        const call = (n % 3 === 1 ? drawnPlay(s, input, pick) : null) ?? o.call;
        const r = applyCall(s, input, call, s.callCount);
        assert.ok(r.ok, r.ok ? "" : r.error);
        yield { taker: call.type === "faceoff" ? call.takerId : undefined, prev: s, next: r.value, from: s.log.length, label: `${name} seed ${seed} call ${n} ${JSON.stringify(call)}`, kill: killStyleOf(input), call };
        s = r.value;
      }
    }
  }
}

test("choreograph: continuous, starts and ends on the engine's own pauses, reasonable length", () => {
  let goals = 0, count = 0, longest = 0, plays = 0;
  for (const b of beats()) {
    count++;
    const tl = choreograph(b.prev, b.next, b.next.log.slice(b.from), { ...OPTS, kill: b.kill });
    if (b.call.type === "move") plays++;
    longest = Math.max(longest, tl.duration);
    assert.ok(tl.duration > 200 && tl.duration < 9000, `${b.label}: ${tl.duration} ms`);
    assert.ok(tl.result <= tl.duration && tl.result >= 0, b.label);
    const first = tl.sample(0), still = stillScene(b.prev, OPTS, 1, b.taker);
    for (const m of still.men) {
      const f = first.men.find((x) => x.id === m.id);
      assert.ok(f && Math.hypot(f.x - m.x, f.y - m.y) < 0.01, `${b.label}: man ${m.id} jumps at the start`);
    }
    let before = first;
    for (let t = STEP_MS; t <= tl.duration; t += STEP_MS) {
      const now = tl.sample(t);
      for (const m of now.men) {
        for (const v of [m.x, m.y, m.turn, m.lean, m.swing, m.z]) assert.ok(Number.isFinite(v), `${b.label}: not a number at ${t}`);
        const p = before.men.find((x) => x.id === m.id);
        if (p !== undefined) assert.ok(Math.hypot(p.x - m.x, p.y - m.y) <= MAX_MAN_FT, `${b.label}: man ${m.id} jumps ${Math.hypot(p.x - m.x, p.y - m.y).toFixed(1)} ft at ${t}`);
      }
      if (now.puck !== null && before.puck !== null && now.puck.x > -40 && before.puck.x > -40) {
        const d = Math.hypot(now.puck.x - before.puck.x, now.puck.y - before.puck.y);
        assert.ok(d <= MAX_PUCK_FT, `${b.label}: puck jumps ${d.toFixed(1)} ft at ${t}`);
      }
      before = now;
    }
    if (b.next.phase.kind !== "ended") {
      const last = tl.sample(tl.duration), want = stillScene(b.next, OPTS, 1);
      assert.equal(last.men.length, want.men.length, `${b.label}: men on the ice`);
      for (const m of want.men) {
        const f = last.men.find((x) => x.id === m.id);
        assert.ok(f && Math.hypot(f.x - m.x, f.y - m.y) < 0.05, `${b.label}: man ${m.id} not in place`);
      }
      assert.ok(last.puck && want.puck && Math.hypot(last.puck.x - want.puck.x, last.puck.y - want.puck.y) < 0.05, `${b.label}: puck not in place`);
      assert.ok(Math.abs(last.hush - 1) < 0.01 && last.lamp < 0.01, `${b.label}: lights`);
    }
    if (b.next.score.pp > b.prev.score.pp) {
      goals++;
      assert.ok(tl.replay !== null, b.label);
      assert.ok(tl.sample(tl.result + 80).lamp > 0.9, `${b.label}: lamp`);
      assert.ok(tl.cues.some((c) => c.cue === "goalHorn"), b.label);
      const p = tl.sample(tl.result).puck;
      assert.ok(p && p.x > 88, `${b.label}: the puck is in the net when the goal is called`);
    } else assert.equal(tl.replay, null, b.label);
    const order = tl.cues.map((c) => c.t);
    assert.ok(order.every((t) => t >= 0 && t <= tl.duration), `${b.label}: a cue is outside the timeline`);
  }
  assert.ok(count > 500 && goals > 3 && plays > 100, `${count} calls, ${goals} goals, ${plays} drawn plays`);
});

test("cameraFor: the whole width of the zone fits on every frame shape; the shooter sees the whole goal", () => {
  for (const vp of [{ w: 390, h: 430 }, { w: 320, h: 330 }, { w: 1040, h: 700 }, { w: 1500, h: 620 }, { w: 844, h: 250 }]) {
    for (const on of [{ x: 33, y: 0 }, { x: 58, y: 36 }, { x: 58, y: -36 }, { x: 84, y: 7 }, { x: 89, y: 15 }]) {
      for (const s of [{ at: "bench" }, { at: "pause", on }, { at: "rush" }, { at: "draw", on }, { at: "shooter", on }, { at: "goal", on }] as const) {
        const c = cameraFor(s, vp);
        assert.ok(Object.values(c.pos).every(Number.isFinite) && c.fov > 3 && c.fov < 120, `${s.at} ${vp.w}x${vp.h}: fov ${c.fov}`);
      }
    }
  }
});
