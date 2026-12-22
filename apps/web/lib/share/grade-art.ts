/**
 * Grade pins: an enamel disc with a tick, a dot, a triangle or a cross. One set of shapes for the page (SVG),
 * the share card (canvas) and the film lines. The shape carries the grade, so it reads without colour.
 * Data plus one painter. O(1).
 */
import type { GradeWord } from "../contracts.ts";
import { PAINT, type Ctx } from "../stage/paint.ts";

export const GRADES = ["best", "close", "costly", "miss"] as const satisfies readonly GradeWord[];

/** docs/DIRECTION.md, Paint. globals.css mirrors these as --color-grade-*. */
export const GRADE_FACE = { best: "#1FA971", close: PAINT.kick, costly: "#F07A24", miss: PAINT.line } as const satisfies Record<GradeWord, string>;

/** Pin box is 24 x 24, disc radius 10 plus the keyline. */
export const PIN = { box: 24, r: 10, keyline: 2 } as const;
type Pts = readonly (readonly [number, number])[];
/** Glyph as open strokes, or a filled shape. "dot" is a circle. */
export const GRADE_GLYPH: Record<GradeWord, { ink: string; strokes?: readonly Pts[]; fill?: Pts; dot?: number }> = {
  best: { ink: PAINT.ink, strokes: [[[7.2, 12.4], [10.6, 15.8], [16.8, 8.8]]] },
  close: { ink: PAINT.ink, dot: 3.4 },
  costly: { ink: PAINT.ink, fill: [[12, 6.6], [17.2, 15.8], [6.8, 15.8]] },
  miss: { ink: PAINT.board, strokes: [[[8.2, 8.2], [15.8, 15.8]], [[15.8, 8.2], [8.2, 15.8]]] },
};
export const GLYPH_STROKE = 3;

/** Paint a pin `size` px wide, centred on (cx, cy). */
export function paintGrade(ctx: Ctx, grade: GradeWord, cx: number, cy: number, size: number): void {
  const k = size / PIN.box, g = GRADE_GLYPH[grade];
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(k, k);
  ctx.beginPath();
  ctx.arc(12, 12, PIN.r, 0, Math.PI * 2);
  ctx.fillStyle = GRADE_FACE[grade];
  ctx.fill();
  ctx.lineWidth = PIN.keyline;
  ctx.strokeStyle = PAINT.ink;
  ctx.stroke();
  ctx.fillStyle = g.ink;
  ctx.strokeStyle = g.ink;
  ctx.lineWidth = GLYPH_STROKE;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const line of g.strokes ?? []) {
    ctx.beginPath();
    line.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
  }
  if (g.fill !== undefined || g.dot !== undefined) {
    ctx.beginPath();
    if (g.dot !== undefined) ctx.arc(12, 12, g.dot, 0, Math.PI * 2);
    g.fill?.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.fill();
  }
  ctx.restore();
}
