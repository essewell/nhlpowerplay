/**
 * Drawing a play on the ice: which man a thumb picked up, his line, and what the whole thing is worth. Pure over a
 * snapshot; every number comes from the engine (sim.drawnOptions). O(men) per question, O(points^2) to tidy a line.
 */
import { MOVE } from "@powerplay/engine/constants.ts";
import { posOf } from "@powerplay/engine/formation.ts";
import type { Vec2 } from "@powerplay/engine/likelihood.ts";
import { tidyLine } from "@powerplay/engine/path.ts";
import { drawnOptions } from "@powerplay/engine/sim.ts";
import type { CallOption, MoveLine, Pt, Then } from "@powerplay/engine/sim-types.ts";
import type { RunSnapshot } from "../contracts.ts";
import { paintedPlay, waysOf } from "../stage/drawn.ts";
import { project, type View } from "../stage/camera.ts";
import { MAN_FT } from "../stage/figure-art.ts";
import { layoutOf } from "../stage/layout.ts";
import type { DrawnPlay } from "../stage/scene.ts";

/** What he does when he is there: which act and to whom. The corner is always the best one on offer. */
export interface Next { act: Then["type"]; to: number | null }

/** px. How near a thumb has to land to pick somebody up, and the end of a line to carry it on. */
const REACH = { MAN: 40, END: 26 } as const;

/** A line being drawn: whose, and the corners it already has when it is carried on from its end. */
export interface Grab { id: number; from: Vec2; base: readonly Pt[] }

/** The man (or the end of his line) under a point on the screen. The end wins: that is the one on top. */
export function grabAt(snap: RunSnapshot, lines: readonly MoveLine[], view: View, x: number, y: number): Grab | null {
  const spots = snap.state.ppSpots, startOf = (id: number): Vec2 | null => { const s = spots.find((k) => k.id === id); return s === undefined ? null : posOf(s); };
  for (const l of lines) {
    const end = l.path[l.path.length - 1], from = startOf(l.id);
    if (end === undefined || from === null) continue;
    const p = project(view, end[0], end[1]);
    if (Math.hypot(p.x - x, p.y - y) <= REACH.END) return { id: l.id, from, base: l.path };
  }
  let found: Grab | null = null, near: number = REACH.MAN;
  for (const [id, m] of layoutOf(snap.state).men) {
    const foot = project(view, m.x, m.y), head = project(view, m.x, m.y, MAN_FT), from = startOf(id);
    const d = Math.hypot(foot.x - x, Math.max(head.y, Math.min(foot.y, y)) - y);
    if (d < near && from !== null) { near = d; found = { id, from, base: [] }; }
  }
  return found;
}

/** The lines with this one in it, last. Drawing over a man's line replaces it; a wobble that is no line takes it away. */
export function withLine(snap: RunSnapshot, lines: readonly MoveLine[], grab: Grab, drawn: readonly Vec2[]): MoveLine[] {
  const c = snap.state.carrier, max = c.kind === "pp" && c.id === grab.id ? MOVE.CARRY_MAX_FT : MOVE.FREE_MAX_FT;
  const path = tidyLine(grab.from, [...grab.base.map(([x, y]) => ({ x, y })), ...drawn], max);
  return [...lines.filter((l) => l.id !== grab.id), ...(path.length === 0 ? [] : [{ id: grab.id, path }])];
}

export interface Drawing {
  /** The play with what he does next, ready to call. */
  option: CallOption;
  /** Without it: the chance that he keeps the puck. */
  keep: CallOption;
  /** Everything he could do next. */
  then: CallOption[];
  /** Where he ends up, for the tag. */
  end: Vec2;
  painted: DrawnPlay;
}
const thenOf = (o: CallOption): Then | null => (o.call.type === "move" ? o.call.then ?? null : null);
export const isNext = (o: CallOption, n: Next): boolean => { const t = thenOf(o); return t !== null && t.type === n.act && (t.type === "shoot" || t.to === n.to); };

/** The lines as a play. null when there are none, or the engine will not have them (never for lines from withLine at this pause). */
export function drawingOf(snap: RunSnapshot, lines: readonly MoveLine[], next: Next | null): Drawing | null {
  const c = snap.state.carrier;
  if (lines.length === 0 || c.kind !== "pp" || snap.state.phase.kind !== "decision") return null;
  // The man with the puck first: that is how the play is named.
  const ordered = [...lines].sort((a, b) => Number(b.id === c.id) - Number(a.id === c.id));
  const r = drawnOptions(snap.state, snap.input, ordered);
  if (!r.ok) { console.warn(`PowerPlay: this play cannot be skated: ${r.error}`); return null; }
  const { play, give, keep, then } = r.value, men = layoutOf(snap.state).men;
  const option = (next === null ? undefined : then.find((o) => isNext(o, next))) ?? keep;
  const ways = waysOf(men, snap.state.ppSpots, thenOf(option)?.type === "give_and_go" ? give ?? play : play, ordered, c.id);
  return { option, keep, then, end: ways.get(c.id)?.at(-1) ?? men.get(c.id) ?? snap.state.puck, painted: paintedPlay(men, ways, c.id, thenOf(option)) };
}
