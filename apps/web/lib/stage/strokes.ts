/**
 * Lines painted on the ice, in perspective like the rink's own: a call in the film room, a play being drawn.
 * Pure drawing, no state. O(length / dash) per stroke.
 */
import type { Vec2 } from "@powerplay/engine/likelihood.ts";
import { project, type View } from "./camera.ts";
import { PAINT, type Ctx } from "./paint.ts";

/** One straight piece of a line painted on the ice, in feet. */
export interface CallStroke {
  from: Vec2;
  to: Vec2;
  /** A shot is drawn thicker than a pass or a stride. */
  shot: boolean;
  /** Someone is standing at the end: stop short of his peg. */
  toMan?: boolean;
  /** The end of one man's line: it gets its own arrowhead, and the next stroke starts afresh. */
  ends?: boolean;
}

const PEG_CLEAR_FT = 3.4;
/** Coming toward the camera, a stroke stops above the receiver's helmet instead of hiding behind him. */
const HELMET_CLEAR_FT = 8;
export const LINE_FT = 1.5;
const SHOT_LINE_FT = 2.3;
const KEYLINE_FT = 0.55;
const HEAD_FT = 4.2;
const DASH_FT = 4;
const DASH_GAP_FT = 2.6;

type Quad = readonly (readonly [number, number])[];
function fillWorld(ctx: Ctx, v: View, pts: Quad, fill: string): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => {
    const p = project(v, x, y);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/**
 * One coat of a stroke, in perspective like the rink's own lines. `grow` widens it for the keyline coat; `first` leaves
 * room for the man it starts from. O(length / dash).
 */
function paintStroke(ctx: Ctx, v: View, s: CallStroke, coat: { grow: number; fill: string }, o: { dashed: boolean; shift: number; first: boolean; head: "none" | "with" | "only" }): void {
  const dx = s.to.x - s.from.x, dy = s.to.y - s.from.y, len = Math.hypot(dx, dy);
  // A stroke all on its own needs room between two men; a piece of a longer line does not.
  if (len < (o.first && o.head !== "none" ? PEG_CLEAR_FT * 2 : 0.01)) return;
  const { grow, fill } = coat;
  const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
  const at = (d: number, side: number): readonly [number, number] =>
    [s.from.x + ux * d + nx * (side + o.shift), s.from.y + uy * d + ny * (side + o.shift)];
  const w = (s.shot ? SHOT_LINE_FT : LINE_FT) / 2;
  const begin = o.first ? PEG_CLEAR_FT : 0;
  const end = s.toMan === true ? len - Math.min(len / 2, PEG_CLEAR_FT + HELMET_CLEAR_FT * Math.max(0, -ux)) : len;
  const stop = o.head === "none" ? end : end - HEAD_FT;
  const pieces: [number, number][] = [];
  if (o.head !== "only" && !o.dashed) pieces.push([begin, stop]);
  if (o.head !== "only" && o.dashed) for (let d = begin; d < stop; d += DASH_FT + DASH_GAP_FT) pieces.push([d, Math.min(stop, d + DASH_FT)]);
  for (const [a, b] of pieces) {
    if (b <= a) continue;
    fillWorld(ctx, v, [at(a - grow, -w - grow), at(b + grow, -w - grow), at(b + grow, w + grow), at(a - grow, w + grow)], fill);
  }
  if (o.head !== "none") fillWorld(ctx, v, [at(stop - grow, -w * 2.6 - grow * 1.6), at(end + grow * 1.8, 0), at(stop - grow, w * 2.6 + grow * 1.6)], fill);
}

/** A whole call: every keyline first, then the paint, so a bend has no seam. `headOnly` repaints just the arrowhead. */
export function paintCall(ctx: Ctx, v: View, strokes: readonly CallStroke[], color: string, dashed: boolean, shift: number, headOnly = false): void {
  for (const coat of [{ grow: KEYLINE_FT, fill: PAINT.ink as string }, { grow: 0, fill: color }]) {
    strokes.forEach((s, i) => {
      const last = i === strokes.length - 1 || s.ends === true;
      if (headOnly && !last) return;
      paintStroke(ctx, v, s, coat, { dashed, shift, first: i === 0 || strokes[i - 1]?.ends === true, head: headOnly ? "only" : last ? "with" : "none" });
    });
  }
}

/** Straight pieces through `points`. O(points). */
export const strokesThrough = (points: readonly Vec2[], last: Partial<CallStroke> = {}): CallStroke[] =>
  points.slice(1).map((to, i) => ({ from: points[i] ?? to, to, shot: false, ...(i === points.length - 2 ? last : {}) }));
