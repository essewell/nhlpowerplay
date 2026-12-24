/**
 * Turns the engine's CallOption[] into what the play screens show. Pure; no DOM, no clock, no
 * randomness; every number is copied from an option (the UI computes no probability).
 * Complexity: each function is O(C) or O(C log C) for C options (C is about 80 in a decision).
 */
import type { SpotName } from "@powerplay/engine/constants.ts";
import type { Call, CallOption, EntryLane, EntryMethod } from "@powerplay/engine/sim-types.ts";
import type { RunSnapshot } from "../contracts.ts";

export type OptionOf<T extends Call["type"]> = CallOption & { call: Extract<Call, { type: T }> };

export interface GroupedOptions {
  pass: OptionOf<"pass">[];
  skate: OptionOf<"skate">[];
  shoot: OptionOf<"shoot">[];
  setPlay: OptionOf<"set_play">[];
  faceoff: OptionOf<"faceoff">[];
  zoneEntry: OptionOf<"zone_entry">[];
  breakout: OptionOf<"breakout">[];
}

/** Split options by call type, keeping the engine's order. Drawn plays are never listed: draw.ts prices them as they are drawn. O(C). */
export function groupOptions(options: readonly CallOption[]): GroupedOptions {
  const g: GroupedOptions = { pass: [], skate: [], shoot: [], setPlay: [], faceoff: [], zoneEntry: [], breakout: [] };
  for (const o of options) {
    switch (o.call.type) {
      case "pass": g.pass.push(o as OptionOf<"pass">); break;
      case "skate": g.skate.push(o as OptionOf<"skate">); break;
      case "shoot": g.shoot.push(o as OptionOf<"shoot">); break;
      case "set_play": g.setPlay.push(o as OptionOf<"set_play">); break;
      case "faceoff": g.faceoff.push(o as OptionOf<"faceoff">); break;
      case "zone_entry": g.zoneEntry.push(o as OptionOf<"zone_entry">); break;
      case "breakout": g.breakout.push(o as OptionOf<"breakout">); break;
    }
  }
  return g;
}

/** Highest probability first; ties keep the engine's order (Array.sort is stable). Does not mutate. O(n log n). */
export function sortByChance<T extends { p: number }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => b.p - a.p);
}

export interface PlayerLabel { number: number | null; lastName: string }

/** Jersey number and last name from the scenario; falls back to the engine skater's name, then "#id". O(S). */
export function playerLabel(s: Pick<RunSnapshot, "scenario" | "input">, id: number): PlayerLabel {
  const p = s.scenario.players[id];
  if (p !== undefined) return { number: p.number, lastName: p.last };
  const skater = s.input.pp.skaters.find((k) => k.id === id);
  const words = skater?.name.trim().split(/\s+/) ?? [];
  const last = words[words.length - 1];
  return { number: null, lastName: last !== undefined && last.length > 0 ? last : `#${id}` };
}

/** The PP skater holding the puck in a decision phase, with the spot they stand on. null if not a PP carry. */
export function carrierOf(s: Pick<RunSnapshot, "state">): { id: number; spot: SpotName } | null {
  const c = s.state.carrier;
  if (c.kind !== "pp") return null;
  const spot = s.state.ppSpots.find((x) => x.id === c.id)?.spot;
  return spot === undefined ? null : { id: c.id, spot };
}

/** One row per taker: the chance to win the draw. It depends on the taker, not the target, so any target's option prices it. */
export function faceoffTakers(faceoff: readonly OptionOf<"faceoff">[]): { takerId: number; p: number; cutByClock: boolean }[] {
  const seen = new Map<number, { takerId: number; p: number; cutByClock: boolean }>();
  for (const o of faceoff) {
    if (!seen.has(o.call.takerId)) seen.set(o.call.takerId, { takerId: o.call.takerId, p: o.p, cutByClock: o.cutByClock });
  }
  return [...seen.values()];
}

/** Display order, attacker's left first. */
export const ENTRY_LANES = ["left", "middle", "right"] as const satisfies readonly EntryLane[];

/** Methods offered, first-seen order (the engine's order). O(C). */
export function entryMethods(entry: readonly OptionOf<"zone_entry">[]): EntryMethod[] {
  const seen: EntryMethod[] = [];
  for (const o of entry) if (!seen.includes(o.call.method)) seen.push(o.call.method);
  return seen;
}
