/**
 * Test-only: snapshots of the real engine on SYNTHETIC inputs (packages/engine sim-fixtures), as the run worker would
 * post them. Never imported by app code.
 */
import assert from "node:assert/strict";
import { mulberry32 } from "@powerplay/engine/modes.ts";
import { applyCall, drawnOptions, initRun, legalCalls } from "@powerplay/engine/sim.ts";
import { ALL_FIXTURES, FORMATION_FIXTURES } from "@powerplay/engine/sim-fixtures.ts";
import { MOVE } from "@powerplay/engine/constants.ts";
import { posOf } from "@powerplay/engine/formation.ts";
import { tidyLine } from "@powerplay/engine/path.ts";
import type { Call, CallOption, MoveLine, RunInput, RunState } from "@powerplay/engine/sim-types.ts";
import type { RunSnapshot } from "../contracts.ts";

const MACHINE_STATE = {
  faceoff: "faceoffCall", decision: "decision", zone_entry: "zoneEntryCall", breakout: "breakoutCall", ended: "ended",
} as const satisfies Record<RunState["phase"]["kind"], RunSnapshot["machineState"]>;

export function mustState(input: RunInput): RunState {
  const r = initRun(input);
  assert.ok(r.ok, r.ok ? "" : r.error);
  return r.value;
}

export function snapshotOf(input: RunInput, state: RunState, options: CallOption[], over: Partial<RunSnapshot> = {}): RunSnapshot {
  const players: RunSnapshot["scenario"]["players"] = {};
  for (const s of input.pp.skaters) players[s.id] = { number: s.id, first: "Synth", last: `Skater${s.id}`, pos: "C" };
  return {
    mode: "daily", date: null,
    scenario: {
      id: "synthetic", teams: { pp: "AAA", pk: "BBB" }, score: { pp: 0, pk: 0 }, period: 1, clockElapsedS: 0,
      strength: { pp: 5, pk: 4 }, stageText: null, gameNumber: null, stakes: null, players,
    },
    input, state, phase: state.phase, machineState: MACHINE_STATE[state.phase.kind], options, calls: [], flags: [], error: null,
    review: null, busy: false,
    ...over,
  };
}

/** A play somebody might draw at this pause: one to all of the men, bent lines, half the time with something to do at the end. `long`: half of those that end in a pass go on. null outside the zone. */
export function drawnPlay(state: RunState, input: RunInput, rng: () => number, long = false): Call | null {
  const c = state.carrier;
  if (state.phase.kind !== "decision" || c.kind !== "pp") return null;
  const lines: MoveLine[] = [];
  for (const x of state.ppSpots) {
    if (rng() < 0.4 && lines.length > 0) continue;
    const from = posOf(x), turn = { x: from.x + (rng() - 0.4) * 40, y: from.y + (rng() - 0.5) * 50 };
    const path = tidyLine(from, [turn, { x: turn.x + (rng() - 0.3) * 40, y: turn.y + (rng() - 0.5) * 60 }], x.id === c.id ? MOVE.CARRY_MAX_FT : MOVE.FREE_MAX_FT);
    if (path.length > 0) lines.push({ id: x.id, path });
  }
  if (lines.length === 0) return null;
  const d = drawnOptions(state, input, lines);
  assert.ok(d.ok && d.value.keep !== null, d.ok ? "" : d.error);
  const { keep, then } = d.value, all = [keep, ...then];
  let call = (rng() < 0.5 ? keep : all[Math.floor(rng() * all.length)] ?? keep).call;
  while (long && call.type === "move" && rng() < 0.5) {
    const more = drawnOptions(state, input, [], [{ lines: call.lines, ...(call.then === undefined ? {} : { then: call.then }) }, ...(call.more ?? [])]);
    const next = more.ok ? more.value.then[Math.floor(rng() * more.value.then.length)] : undefined;
    if (next === undefined) break;
    call = next.call;
  }
  return call;
}

const RUNS_PER_FIXTURE = 4;
const MAX_CALLS = 40;

/** Every pause of seeded random runs over every engine fixture, breakouts included. Same pauses every time. */
export function* pauses(): Generator<{ snap: RunSnapshot; label: string }> {
  for (const [name, build] of Object.entries({ ...ALL_FIXTURES, ...FORMATION_FIXTURES })) {
    for (let seed = 1; seed <= RUNS_PER_FIXTURE; seed++) {
      const input = build({ seed, askEveryTouch: seed % 2 === 0 });
      const pick = mulberry32(seed);
      let state = mustState(input);
      for (let n = 0; n < MAX_CALLS && state.phase.kind !== "ended"; n++) {
        const legal = legalCalls(state, input);
        assert.ok(legal.ok, legal.ok ? "" : legal.error);
        yield { snap: snapshotOf(input, state, legal.value), label: `${name} seed ${seed} call ${n} (${state.phase.kind})` };
        const o = legal.value[Math.floor(pick() * legal.value.length)];
        assert.ok(o !== undefined, "no legal calls");
        const next = applyCall(state, input, o.call, state.callCount);
        assert.ok(next.ok, next.ok ? "" : next.error);
        state = next.value;
      }
    }
  }
}
