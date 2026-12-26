/**
 * A saved run is only its calls (persistence.ts), so any change to the engine's odds or clock turns a saved run into a
 * different one. This locks what a fixed set of runs comes to. If it fails and the change is meant: raise RUN_VERSION
 * in persistence.ts, then put the new version and fingerprint in LOCK. The fixtures are synthetic, so a change to the
 * published ratings or base rates is not caught here and needs the same bump.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_CALLS_PER_RUN } from "@powerplay/engine/constants.ts";
import { fnv1a, mulberry32 } from "@powerplay/engine/modes.ts";
import { ALL_FIXTURES } from "@powerplay/engine/sim-fixtures.ts";
import { autoPlay, initRun, type Policy } from "@powerplay/engine/sim.ts";
import { drawnPlay } from "../testing/pauses.ts";
import { RUN_VERSION } from "./persistence.ts";

const SEEDS = 12;
/** Node versions differ in the last digit of Math.exp. The engine rounds before every draw, so that changes no run. */
const DIGITS = 12;
const steady = (_key: string, v: unknown): unknown => (typeof v === "number" ? Number(v.toPrecision(DIGITS)) : v);
/** `long`: the same with plays of several steps in them, which came later and changed no run without one. */
const LOCK = { version: 6, fingerprint: 1019231758, long: 1311059249 };

function fingerprint(long: boolean): number {
  const ends: unknown[] = [];
  for (const [name, make] of Object.entries(ALL_FIXTURES)) {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const input = make({ seed });
      const rng = mulberry32(fnv1a(`${name}:${seed}`));
      const pick: Policy = (options, state) => {
        const drawn = state.callCount % 3 === 1 ? drawnPlay(state, input, rng, long) : null;
        if (drawn !== null) return drawn;
        const option = options[Math.floor(rng() * options.length)];
        assert.ok(option);
        return option.call;
      };
      const first = initRun(input);
      assert.ok(first.ok);
      const end = autoPlay(first.value, input, pick, MAX_CALLS_PER_RUN);
      assert.ok(end.ok, `${name} ${seed}`);
      ends.push([name, seed, end.value.log]);
    }
  }
  return fnv1a(JSON.stringify(ends, steady));
}

test("the engine replays saved runs the same way, or RUN_VERSION was raised", () => {
  assert.deepEqual({ version: RUN_VERSION, fingerprint: fingerprint(false), long: fingerprint(true) }, LOCK);
});
