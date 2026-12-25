/**
 * Drawing a play on the ice: which man a thumb picked up, his line, and what the whole thing is worth. Pure over a
 * snapshot; every number comes from the engine (sim.drawnOptions). O(men) per question, O(points^2) to tidy a line.
 */
import { MOVE } from "@powerplay/engine/constants.ts";
import { posOf } from "@powerplay/engine/formation.ts";
import type { Vec2 } from "@powerplay/engine/likelihood.ts";
import { tidyLine } from "@powerplay/engine/path.ts";
import { drawnOptions } from "@powerplay/engine/sim.ts";
import type { CallOption, MoveLine, Pt, Step, Then } from "@powerplay/engine/sim-types.ts";
import type { RunSnapshot } from "../contracts.ts";
import { paintedPlay, playStrokes, waysOf } from "../stage/drawn.ts";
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

/** A play on the ice: the steps already drawn, all ending in a pass, and the one being drawn. */
export interface Sketch { before: readonly Step[]; lines: readonly MoveLine[]; next: Next | null }
export const BLANK: Sketch = { before: [], lines: [], next: null };

export interface Drawing {
  /** The pause the step being drawn starts from, everything before it having worked. */
  at: RunSnapshot;
  /** The whole play as drawn so far, ready to call. */
  option: CallOption;
  /** The same with nothing at the end of this step. null: this step would be nothing at all. */
  keep: CallOption | null;
  /** Everything he could do at the end of this step. */
  then: CallOption[];
  /** Where he ends up, for the tag. */
  end: Vec2;
  painted: DrawnPlay;
}
const stepsOf = (o: CallOption): Step[] => (o.call.type === "move" ? [o.call, ...(o.call.more ?? [])] : []);
/** What happens at the end of the last step. */
export const lastThen = (o: CallOption): Then | null => stepsOf(o).at(-1)?.then ?? null;
export const isNext = (o: CallOption, n: Next): boolean => { const t = lastThen(o); return t !== null && t.type === n.act && (t.type === "shoot" || t.to === n.to); };

/** The sketch as a play. null when there is nothing on the ice, or the engine will not have it (never for lines from withLine at this pause). */
export function drawingOf(snap: RunSnapshot, { before, lines, next }: Sketch): Drawing | null {
  const c0 = snap.state.carrier;
  if (c0.kind !== "pp" || snap.state.phase.kind !== "decision" || (lines.length === 0 && next === null && before.length === 0)) return null;
  const holder = [...before].reverse().find((s) => s.then?.type === "pass")?.then, id = holder?.type === "pass" ? holder.to : c0.id;
  // The man with the puck first: that is how the play is named.
  const ordered = [...lines].sort((a, b) => Number(b.id === id) - Number(a.id === id));
  const r = drawnOptions(snap.state, snap.input, ordered, before);
  if (!r.ok) { console.warn(`PowerPlay: this play cannot be skated: ${r.error}`); return null; }
  const { play, give, then, state } = r.value, at = before.length === 0 ? snap : { ...snap, state, options: [] };
  const keep = r.value.keep ?? upTo(snap, before), option = (next === null ? undefined : then.find((o) => isNext(o, next))) ?? keep;
  if (option === null) return null;
  const { men } = layoutOf(at.state), act = option === keep ? null : lastThen(option);
  const ways = waysOf(men, at.state.ppSpots, act?.type === "give_and_go" ? give ?? play : play, ordered, id);
  return { at, option, keep, then, end: ways.get(id)?.at(-1) ?? men.get(id) ?? at.state.puck,
    painted: { ...paintedPlay(men, ways, id, act), past: playStrokes(before, c0.id, layoutOf(snap.state).men) } };
}
/** The steps before this one as a play of their own. */
function upTo(snap: RunSnapshot, before: readonly Step[]): CallOption | null {
  const last = before.at(-1);
  if (last?.then?.type !== "pass") return null;
  const { then } = last, r = drawnOptions(snap.state, snap.input, last.lines, before.slice(0, -1));
  return r.ok ? r.value.then.find((o) => isNext(o, { act: "pass", to: then.to })) ?? null : null;
}

/** The sketch with a new step begun after the pass at the end of this one. null without a pass, or when play would stop first. */
export function another(snap: RunSnapshot, d: Drawing): Sketch | null {
  const before = stepsOf(d.option);
  if (d.option === d.keep || before.at(-1)?.then?.type !== "pass" || before.length >= MOVE.STEPS_MAX) return null;
  const clean = before.map(({ lines, then }): Step => ({ lines, ...(then === undefined ? {} : { then }) }));
  return drawnOptions(snap.state, snap.input, [], clean).ok ? { before: clean, lines: [], next: null } : null;
}

/** One thing less on the ice: the last line, then what he does, then back into the step before. O(1). */
export function undone(s: Sketch): Sketch {
  if (s.lines.length > 0) return { ...s, lines: s.lines.slice(0, -1), next: s.lines.length === 1 ? null : s.next };
  if (s.next !== null) return { ...s, next: null };
  const last = s.before.at(-1);
  if (last?.then?.type !== "pass") return BLANK;
  return { before: s.before.slice(0, -1), lines: last.lines, next: { act: "pass", to: last.then.to } };
}
