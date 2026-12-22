/**
 * Block jersey numerals, drawn as polygons so the numbers on the tin men need no web font and look the same in
 * the browser, the share card and tests. Each glyph lives in a 6 x 10 box, y down. O(vertices).
 */
import type { Ctx } from "./paint.ts";

type Poly = readonly (readonly [number, number])[];
const T = 2; // stroke weight in glyph units
/** Outer shape then holes (even-odd). Chamfered corners, like cut felt. */
const GLYPHS: Readonly<Record<string, readonly Poly[]>> = {
  "0": [[[1, 0], [5, 0], [6, 1], [6, 9], [5, 10], [1, 10], [0, 9], [0, 1]], [[T, T], [T, 8], [4, 8], [4, T]]],
  "1": [[[1, 0], [4, 0], [4, 8], [5.5, 8], [5.5, 10], [0.5, 10], [0.5, 8], [2, 8], [2, 2], [0.6, 2]]],
  "2": [[[1, 0], [5, 0], [6, 1], [6, 5], [5, 6], [2, 6], [2, 8], [6, 8], [6, 10], [0, 10], [0, 5], [1, 4], [4, 4], [4, 2], [2, 2], [2, 3], [0, 3], [0, 1]]],
  "3": [[[1, 0], [5, 0], [6, 1], [6, 4], [5.2, 5], [6, 6], [6, 9], [5, 10], [1, 10], [0, 9], [0, 7], [2, 7], [2, 8], [4, 8], [4, 6], [1.6, 6], [1.6, 4], [4, 4], [4, 2], [2, 2], [2, 3], [0, 3], [0, 1]]],
  "4": [[[0, 0], [2, 0], [2, 4], [4, 4], [4, 0], [6, 0], [6, 10], [4, 10], [4, 6], [0, 6]]],
  "5": [[[0, 0], [6, 0], [6, 2], [2, 2], [2, 4], [5, 4], [6, 5], [6, 9], [5, 10], [1, 10], [0, 9], [0, 7], [2, 7], [2, 8], [4, 8], [4, 6], [0, 6]]],
  "6": [[[1, 0], [5, 0], [6, 1], [6, 3], [4, 3], [4, 2], [2, 2], [2, 4], [5, 4], [6, 5], [6, 9], [5, 10], [1, 10], [0, 9], [0, 1]], [[T, 6], [T, 8], [4, 8], [4, 6]]],
  "7": [[[0, 0], [6, 0], [6, 2.4], [3.6, 10], [1.4, 10], [3.8, 2], [0, 2]]],
  "8": [[[1, 0], [5, 0], [6, 1], [6, 4], [5.2, 5], [6, 6], [6, 9], [5, 10], [1, 10], [0, 9], [0, 6], [0.8, 5], [0, 4], [0, 1]], [[T, T], [T, 4], [4, 4], [4, T]], [[T, 6], [T, 8], [4, 8], [4, 6]]],
  "9": [[[5, 10], [1, 10], [0, 9], [0, 7], [2, 7], [2, 8], [4, 8], [4, 6], [1, 6], [0, 5], [0, 1], [1, 0], [5, 0], [6, 1], [6, 9]], [[4, 4], [4, 2], [2, 2], [2, 4]]],
};
const GLYPH_W = 6;
const GLYPH_H = 10;
const GAP = 1;

/** Fill `text` (digits only; anything else is skipped) centred on (cx, cy) with cap height `h`. y grows down. */
export function fillDigits(ctx: Ctx, text: string, cx: number, cy: number, h: number): void {
  const k = h / GLYPH_H;
  const glyphs = [...text].map((c) => GLYPHS[c]).filter((g): g is readonly Poly[] => g !== undefined);
  const w = glyphs.length * GLYPH_W + Math.max(0, glyphs.length - 1) * GAP;
  let x = cx - (w * k) / 2;
  const y = cy - h / 2;
  for (const g of glyphs) {
    ctx.beginPath();
    for (const poly of g) {
      poly.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(x + px * k, y + py * k) : ctx.lineTo(x + px * k, y + py * k)));
      ctx.closePath();
    }
    ctx.fill("evenodd");
    x += (GLYPH_W + GAP) * k;
  }
}
