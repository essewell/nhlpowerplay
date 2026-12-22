/**
 * The PowerPlay wordmark: a jersey name bar in cut felt block letters (same construction as lib/stage/digits.ts),
 * with the O as an empty peg: the yellow base every one of your men stands on. The app icon is the man on that peg.
 * Data plus one canvas painter; components/ui/Wordmark.tsx draws the same data as SVG. O(vertices).
 */
import { PAINT, type Ctx } from "../stage/paint.ts";

type Poly = readonly (readonly [number, number])[];
interface Letter { w: number; polys: readonly Poly[] }

export const LETTER_H = 10;
const GAP = 1.1;
/** Room around the letters for the keyline and the hard shadow, in letter units. */
const PAD = 1.1;
const PEG_R = 5.3;
/** The slot a man's tab drops into. */
const PEG_SLOT_R = 1.7;
const KEYLINE = 1.5;
const DROP = 1;

const COUNTER: Poly = [[2.6, 2.2], [2.6, 4.7], [5.4, 4.7], [5.4, 2.2]];
const L: Readonly<Record<string, Letter>> = {
  P: { w: 8, polys: [[[0, 0], [6.8, 0], [8, 1.2], [8, 5.7], [6.8, 6.9], [2.6, 6.9], [2.6, 10], [0, 10]], COUNTER] },
  W: { w: 11, polys: [[[0, 0], [2.6, 0], [3.3, 5.8], [4.6, 2.4], [6.4, 2.4], [7.7, 5.8], [8.4, 0], [11, 0], [9.6, 10], [6.9, 10], [5.5, 6.3], [4.1, 10], [1.4, 10]]] },
  E: { w: 7.2, polys: [[[0, 0], [7.2, 0], [7.2, 2.2], [2.6, 2.2], [2.6, 3.9], [6.3, 3.9], [6.3, 6.1], [2.6, 6.1], [2.6, 7.8], [7.2, 7.8], [7.2, 10], [0, 10]]] },
  R: { w: 8.1, polys: [[[0, 0], [6.8, 0], [8, 1.2], [8, 5.2], [6.9, 6.4], [8.1, 10], [5.4, 10], [4.4, 6.9], [2.6, 6.9], [2.6, 10], [0, 10]], COUNTER] },
  L: { w: 7, polys: [[[0, 0], [2.6, 0], [2.6, 7.8], [7, 7.8], [7, 10], [0, 10]]] },
  A: { w: 8, polys: [[[1.2, 0], [6.8, 0], [8, 1.2], [8, 10], [5.4, 10], [5.4, 7], [2.6, 7], [2.6, 10], [0, 10], [0, 1.2]], COUNTER] },
  Y: { w: 8.6, polys: [[[0, 0], [2.8, 0], [4.3, 3.5], [5.8, 0], [8.6, 0], [5.6, 6.1], [5.6, 10], [3, 10], [3, 6.1]]] },
};
const WORD = "POWERPLAY";

export interface WordmarkArt {
  w: number;
  h: number;
  letters: { x: number; polys: readonly Poly[] }[];
  peg: { cx: number; cy: number; r: number; slot: number };
  y: number;
}

/** Laid out once: letter positions, the peg and the full box. */
export const WORDMARK: WordmarkArt = (() => {
  const letters: WordmarkArt["letters"] = [];
  const peg = { cx: 0, cy: PAD + LETTER_H / 2, r: PEG_R, slot: PEG_SLOT_R };
  let x = PAD;
  for (const ch of WORD) {
    const letter = L[ch];
    if (letter === undefined) {
      peg.cx = x + PEG_R;
      x += PEG_R * 2 + GAP;
      continue;
    }
    letters.push({ x, polys: letter.polys });
    x += letter.w + GAP;
  }
  return { w: x - GAP + PAD, h: LETTER_H + PAD * 2 + DROP, letters, peg, y: PAD };
})();

export const WORDMARK_STROKE = KEYLINE;
export const WORDMARK_DROP = DROP;

/** SVG path data of the letters (even-odd), in WORDMARK units. */
export const wordmarkPath = (): string =>
  WORDMARK.letters.flatMap(({ x, polys }) =>
    polys.map((p) => `M${p.map(([px, py]) => `${+(x + px).toFixed(2)} ${+(WORDMARK.y + py).toFixed(2)}`).join("L")}Z`)).join("");

function traceLetters(ctx: Ctx): void {
  ctx.beginPath();
  for (const { x, polys } of WORDMARK.letters) {
    for (const p of polys) {
      p.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(x + px, WORDMARK.y + py) : ctx.lineTo(x + px, WORDMARK.y + py)));
      ctx.closePath();
    }
  }
}

/** Paint the wordmark with its top-left corner at (x, y), `h` pixels tall. Returns its width. */
export function paintWordmark(ctx: Ctx, x: number, y: number, h: number): number {
  const k = h / WORDMARK.h;
  const { peg } = WORDMARK;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.lineJoin = "round";
  ctx.lineWidth = KEYLINE;
  for (const dy of [DROP, 0]) {
    ctx.save();
    ctx.translate(0, dy);
    ctx.fillStyle = PAINT.ink;
    ctx.strokeStyle = PAINT.ink;
    traceLetters(ctx);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(peg.cx, peg.cy, peg.r + KEYLINE / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = PAINT.board;
  traceLetters(ctx);
  ctx.fill("evenodd");
  ctx.fillStyle = PAINT.kick;
  ctx.beginPath();
  ctx.arc(peg.cx, peg.cy, peg.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = PAINT.ink;
  ctx.beginPath();
  ctx.arc(peg.cx, peg.cy, peg.slot, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  return WORDMARK.w * k;
}
