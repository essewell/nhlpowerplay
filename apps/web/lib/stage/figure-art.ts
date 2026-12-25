/**
 * Tin men. Each figure is one flat lithographed sheet standing on a peg: art in a 100-unit-tall box (x right,
 * y down, feet at y = 0), painted through an affine transform that stands it up on the ice and turns it about
 * its peg. Turning past edge-on flips between the printed back and the printed front, as on a real table game.
 * Pure drawing, O(1) paths per figure.
 */
import { project, type View } from "./camera.ts";
import { fillDigits } from "./digits.ts";
import type { Coat } from "./kits.ts";
import { PAINT, type Ctx } from "./paint.ts";

export type Kit = "you" | "kill";
export interface TinMan {
  x: number;
  y: number;
  /** Feet off the ice (hops, celebration). */
  z?: number;
  /** Radians about the peg. 0 = square to the camera, showing the printed back (you) or front (kill). */
  turn: number;
  /** Lean from the ankles, radians, + = to screen right. */
  lean?: number;
  /** Stick swing, -1 (wound up) .. 0 .. 1 (follow-through). */
  swing?: number;
  kit: Kit;
  number: string;
  /** Blade on the screen-left side when seen from behind. */
  left: boolean;
  /** 0..1: how much the lamp picks this man out during a pause. */
  lit?: number;
}
export interface TinGoalie { x: number; y: number; turn: number; /** Glove on the viewer's right when he faces us. */ gloveRight: boolean; /** -1..1 slide of pads/arms toward viewer's right */ reach?: number; /** 0 standing .. 1 butterfly */ drop?: number; high?: number }

/** Height of a man in feet: toy scale, bigger than life so numbers read on a phone. */
export const MAN_FT = 12.5;
export const WOOD = "#E9B872";
const GOALIE_FT = 10.5;
/** Radians he tips over at full reach. */
const LEAN = 0.22;
const EDGE = 0.16; // a sheet of tin never quite vanishes edge-on

type Pt = readonly [number, number];
function poly(ctx: Ctx, pts: readonly Pt[]): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}
function inked(ctx: Ctx, fill: string, w = 2.2): void {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = w;
  ctx.strokeStyle = PAINT.ink;
  ctx.stroke();
}

function leg(ctx: Ctx, k: Coat, s: 1 | -1, spread: number): void {
  const a = 15 + spread;
  // Skate: boot and a steel runner.
  poly(ctx, [[s * (a - 7), -2], [s * (a + 9), -2], [s * (a + 9), -8], [s * (a + 3), -13], [s * (a - 6), -13]]);
  inked(ctx, PAINT.ink, 1);
  ctx.fillStyle = PAINT.steel;
  ctx.fillRect(Math.min(s * (a - 9), s * (a + 11)), -2.4, 20, 2.6);
  // Sock with two stripes.
  poly(ctx, [[s * (a - 6), -12], [s * (a + 4), -12], [s * (a + 5), -26], [s * (a - 1), -38], [s * 3, -38], [s * (a - 9), -24]]);
  inked(ctx, k.sock);
  ctx.save();
  ctx.clip();
  ctx.fillStyle = k.sockStripe;
  ctx.fillRect(-40, -27, 80, 3.4);
  ctx.fillRect(-40, -21, 80, 3.4);
  ctx.restore();
}

function stick(ctx: Ctx, s: 1 | -1, swing: number, fromX: number, fromY: number): void {
  ctx.save();
  ctx.translate(fromX, fromY);
  ctx.rotate(s * (swing < 0 ? swing * 1.9 : swing * 0.9));
  // Shaft then blade; blade tape in white.
  ctx.lineCap = "round";
  ctx.strokeStyle = PAINT.ink;
  ctx.lineWidth = 5.4;
  ctx.beginPath(); ctx.moveTo(-s * 14, -20); ctx.lineTo(s * 27, 43); ctx.lineTo(s * 40, 45); ctx.stroke();
  ctx.strokeStyle = WOOD;
  ctx.lineWidth = 2.8;
  ctx.beginPath(); ctx.moveTo(-s * 14, -20); ctx.lineTo(s * 27, 43); ctx.stroke();
  ctx.strokeStyle = PAINT.board;
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(s * 28, 43.4); ctx.lineTo(s * 39.5, 45); ctx.stroke();
  ctx.restore();
}

function glove(ctx: Ctx, x: number, y: number, c: string): void {
  ctx.beginPath();
  ctx.ellipse(x, y, 6, 5.2, 0.4, 0, Math.PI * 2);
  inked(ctx, c, 2);
}

function torso(ctx: Ctx, k: Coat): void {
  // Jersey: wide at the shoulder, cut square at the hem.
  poly(ctx, [[-17, -44], [-20, -58], [-25, -70], [-20, -83], [-9, -89], [9, -89], [20, -83], [25, -70], [20, -58], [17, -44]]);
  inked(ctx, k.base);
  ctx.save();
  ctx.clip();
  // One hard litho shadow down the side away from the lamp, one hem stripe, a shoulder yoke.
  ctx.fillStyle = k.deep;
  poly(ctx, [[10, -90], [30, -90], [30, -40], [12, -40], [15, -60]]);
  ctx.fill();
  ctx.fillStyle = k.trim;
  ctx.fillRect(-30, -51, 60, 4.2);
  ctx.beginPath();
  ctx.moveTo(-26, -90); ctx.lineTo(26, -90); ctx.lineTo(22, -80.5); ctx.quadraticCurveTo(0, -85.5, -22, -80.5); ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function arm(ctx: Ctx, k: Coat, s: 1 | -1, hx: number, hy: number): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const path = (): void => { ctx.beginPath(); ctx.moveTo(s * 20, -77); ctx.lineTo(s * 30, -62); ctx.lineTo(hx, hy); };
  ctx.strokeStyle = PAINT.ink; ctx.lineWidth = 13.4; path(); ctx.stroke();
  ctx.strokeStyle = s > 0 ? k.deep : k.base; ctx.lineWidth = 9.4; path(); ctx.stroke();
  // Sleeve stripe just above the cuff.
  const ex = s * 30, ey = -62, tx = hx - ex, ty = hy - ey, l = Math.hypot(tx, ty) || 1;
  const mx = ex + tx * 0.55, my = ey + ty * 0.55;
  ctx.strokeStyle = k.trim; ctx.lineWidth = 3.4; ctx.lineCap = "butt";
  ctx.beginPath(); ctx.moveTo(mx - (ty / l) * 4.7, my + (tx / l) * 4.7); ctx.lineTo(mx + (ty / l) * 4.7, my - (tx / l) * 4.7); ctx.stroke();
}

function pants(ctx: Ctx, k: Coat): void {
  poly(ctx, [[-20, -34], [-2, -34], [0, -39], [2, -34], [20, -34], [18, -52], [-18, -52]]);
  inked(ctx, k.pants, 1.6);
}

function helmetBack(ctx: Ctx, k: Coat): void {
  ctx.beginPath();
  ctx.moveTo(-9.5, -89); ctx.bezierCurveTo(-12.5, -108, 12.5, -108, 9.5, -89); ctx.quadraticCurveTo(0, -85.5, -9.5, -89); ctx.closePath();
  inked(ctx, k.helmet);
  ctx.strokeStyle = k.helmet === k.trim ? k.base : k.trim; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-3.4, -102); ctx.lineTo(-3, -90); ctx.moveTo(3.4, -102); ctx.lineTo(3, -90); ctx.stroke();
}

function headFront(ctx: Ctx, k: Coat): void {
  ctx.beginPath(); ctx.ellipse(0, -94, 7.6, 8.4, 0, 0, Math.PI * 2);
  inked(ctx, PAINT.enamelFace);
  ctx.fillStyle = PAINT.ink;
  ctx.fillRect(-4.4, -96, 2.6, 2.6); ctx.fillRect(1.8, -96, 2.6, 2.6);
  ctx.fillRect(-2.6, -89.6, 5.2, 1.5);
  ctx.beginPath();
  ctx.moveTo(-9.6, -95); ctx.bezierCurveTo(-12, -109, 12, -109, 9.6, -95); ctx.lineTo(7, -98.6); ctx.lineTo(-7, -98.6); ctx.closePath();
  inked(ctx, k.helmet);
}

/** Printed back: what you see of your own bench. */
function manBack(ctx: Ctx, m: TinMan, k: Coat): void {
  const s: 1 | -1 = m.left ? -1 : 1;
  const swing = m.swing ?? 0;
  stick(ctx, s, swing, s * 14, -48);
  leg(ctx, k, -1, 2); leg(ctx, k, 1, 2);
  pants(ctx, k);
  torso(ctx, k);
  arm(ctx, k, s, s * 25, -44); arm(ctx, k, s === 1 ? -1 : 1, -s * 20, -50);
  glove(ctx, s * 24, -42, k.pants); glove(ctx, -s * 18, -49, k.pants);
  helmetBack(ctx, k);
  ctx.fillStyle = k.number;
  fillDigits(ctx, m.number, 0, -66, 21);
}

/** Printed front: the kill coming at you. A chevron on the chest, no number, no crest. */
function manFront(ctx: Ctx, m: TinMan, k: Coat): void {
  const s: 1 | -1 = m.left ? 1 : -1;
  leg(ctx, k, -1, 3); leg(ctx, k, 1, 3);
  pants(ctx, k);
  torso(ctx, k);
  ctx.fillStyle = k.trim;
  poly(ctx, [[-13, -76], [0, -64], [13, -76], [13, -69], [0, -57], [-13, -69]]);
  ctx.fill();
  headFront(ctx, k);
  stick(ctx, s, m.swing ?? 0, s * 12, -46);
  arm(ctx, k, s, s * 21, -41); arm(ctx, k, s === 1 ? -1 : 1, -s * 6, -58);
  glove(ctx, s * 20, -39, k.pants); glove(ctx, -s * 3, -61, k.pants);
}

/** Stand a sheet up at (x, y): returns false when it is off-camera or edge-thin. Transform: art units -> pixels. */
function stand(ctx: Ctx, v: View, x: number, y: number, z: number, turn: number, lean: number, heightFt: number): void {
  const base = project(v, x, y, z);
  const top = project(v, x, y, z + heightFt);
  const u = heightFt / 100;
  // Width axis: across the ice (screen right = -y), swung toward/away from the camera by `turn`.
  const c = Math.cos(turn), sn = Math.sin(turn);
  const wx = project(v, x + sn * heightFt * 0.5, y - c * heightFt * 0.5, z);
  let ax = ((wx.x - base.x) / 50), ay = ((wx.y - base.y) / 50);
  const minW = EDGE * base.s * u;
  if (Math.abs(ax) < minW) { ax = c >= 0 ? minW : -minW; ay = 0; }
  const bx = (base.x - top.x) / 100, by = (base.y - top.y) / 100;
  ctx.translate(base.x, base.y);
  ctx.transform(ax, ay, bx, by, 0, 0);
  if (lean !== 0) ctx.rotate(lean);
}

/** Contact shadow plus one cast by the lamp. */
export function drawShadow(ctx: Ctx, v: View, x: number, y: number, z = 0, wide = 1): void {
  const p = project(v, x, y);
  const q = project(v, x + 5, y);
  const ry = Math.max(1, Math.abs(p.y - q.y) * 0.42);
  ctx.save();
  ctx.fillStyle = `rgba(22,52,104,${0.34 / (1 + z * 0.4)})`;
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, p.s * 3.1 * wide, ry * wide, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** The peg base every man slides on. Whatever the sweaters, yours stand on yellow and theirs on dark. */
function drawPeg(ctx: Ctx, v: View, x: number, y: number, kit: Kit): void {
  const p = project(v, x, y, 0.15);
  const q = project(v, x + 5, y, 0.15);
  const ry = Math.max(1, Math.abs(p.y - q.y) * 0.3);
  ctx.beginPath(); ctx.ellipse(p.x, p.y, p.s * 2.15, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = PAINT.ink; ctx.fill();
  ctx.beginPath(); ctx.ellipse(p.x, p.y - Math.max(0.6, p.s * 0.16), p.s * 1.7, ry * 0.78, 0, 0, Math.PI * 2);
  ctx.fillStyle = kit === "you" ? PAINT.kick : PAINT.casing; ctx.fill();
}

export function drawMan(ctx: Ctx, v: View, m: TinMan, k: Coat): void {
  const z = m.z ?? 0;
  // Reflection in the ice: the same sheet, upside down and faint.
  ctx.save();
  ctx.globalAlpha *= 0.13;
  stand(ctx, v, m.x, m.y, -z, m.turn, m.lean ?? 0, -MAN_FT * 0.72);
  ((Math.cos(m.turn) >= 0) === (m.kit === "you") ? manBack : manFront)(ctx, m, k);
  ctx.restore();
  drawPeg(ctx, v, m.x, m.y, m.kit);
  ctx.save();
  ctx.lineJoin = "round";
  stand(ctx, v, m.x, m.y, z + 0.35, m.turn, m.lean ?? 0, MAN_FT);
  ((Math.cos(m.turn) >= 0) === (m.kit === "you") ? manBack : manFront)(ctx, m, k);
  ctx.restore();
}

/** What a goalie stops it with. `gap`: between the pads. */
export type SavePart = "glove" | "blocker" | "pad" | "gap";
/** Where a part of him is on the ice (ft), so the puck can meet it: the same art and transform as drawGoalie. `side`: the pad on the viewer's right is 1. O(1). */
export function partAt(g: TinGoalie, part: SavePart, side: 1 | -1 = 1): { x: number; y: number; z: number } {
  const drop = g.drop ?? 0, reach = g.reach ?? 0, high = g.high ?? 0, s = g.gloveRight ? 1 : -1, splay = 0.08 + drop * 0.95;
  const [px, py] = part === "glove" ? [s * (34 + Math.max(0, s * reach) * 12), -52 - Math.max(0, high) * 26]
    : part === "blocker" ? [-s * (33 + Math.max(0, -s * reach) * 12), -52 - Math.max(0, -high) * 24]
      : part === "pad" ? [side * (13 + Math.sin(splay) * 21), -40 + Math.cos(splay) * 21] : [0, -22];
  const lean = reach * LEAN, y = py + drop * 14, u = GOALIE_FT / 100;
  const across = (px * Math.cos(lean) - y * Math.sin(lean)) * u, up = -(px * Math.sin(lean) + y * Math.cos(lean)) * u;
  return { x: g.x + Math.sin(g.turn) * across, y: g.y - Math.cos(g.turn) * across, z: Math.max(0, up) };
}

export function drawGoalie(ctx: Ctx, v: View, g: TinGoalie, k: Coat): void {
  const drop = g.drop ?? 0, reach = g.reach ?? 0, high = g.high ?? 0;
  drawShadow(ctx, v, g.x, g.y, 0, 1.25);
  drawPeg(ctx, v, g.x, g.y, "kill");
  ctx.save();
  ctx.lineJoin = "round";
  stand(ctx, v, g.x, g.y, 0.3, g.turn, reach * LEAN, GOALIE_FT);
  const s: 1 | -1 = g.gloveRight ? 1 : -1;
  const dy = drop * 14;
  // Pads: two big white slabs, splaying as he drops.
  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.translate(side * 13, -40 + dy);
    ctx.rotate(-side * (0.08 + drop * 0.95));
    ctx.beginPath(); ctx.roundRect(-11, 0, 22, 42, 6);
    inked(ctx, PAINT.board, 2.4);
    ctx.fillStyle = k.mark; ctx.fillRect(-9.5, 7, 19, 5); ctx.fillRect(-9.5, 27, 19, 5);
    ctx.restore();
  }
  ctx.save();
  ctx.translate(0, dy);
  poly(ctx, [[-22, -38], [-27, -62], [-21, -80], [21, -80], [27, -62], [22, -38]]);
  inked(ctx, k.base, 2.4);
  ctx.fillStyle = k.trim; poly(ctx, [[-14, -70], [0, -57], [14, -70], [14, -63], [0, -50], [-14, -63]]); ctx.fill();
  // Trapper.
  const gx = s * (34 + Math.max(0, s * reach) * 12), gy = -52 - Math.max(0, high) * 26;
  ctx.beginPath(); ctx.ellipse(gx, gy, 12.5, 13.5, s * 0.3, 0, Math.PI * 2); inked(ctx, "#8A4B20", 2.4);
  ctx.beginPath(); ctx.ellipse(gx, gy + 1, 7, 8, s * 0.3, 0, Math.PI * 2); ctx.fillStyle = "#5C2F12"; ctx.fill();
  // Blocker and stick.
  const bx = -s * (33 + Math.max(0, -s * reach) * 12), byy = -52 - Math.max(0, -high) * 24;
  ctx.strokeStyle = PAINT.ink; ctx.lineWidth = 6; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(bx, byy - 8); ctx.lineTo(-s * 15, -6 - dy); ctx.lineTo(s * 9, -3.5 - dy); ctx.stroke();
  ctx.strokeStyle = WOOD; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(bx, byy - 8); ctx.lineTo(-s * 15, -6 - dy); ctx.lineTo(s * 9, -3.5 - dy); ctx.stroke();
  ctx.beginPath(); ctx.roundRect(bx - 10, byy - 13, 20, 25, 3); inked(ctx, PAINT.board, 2.4);
  // Mask: the old fibreglass kind.
  ctx.beginPath(); ctx.ellipse(0, -90, 10.5, 12, 0, 0, Math.PI * 2); inked(ctx, PAINT.board, 2.4);
  ctx.fillStyle = PAINT.ink;
  ctx.beginPath(); ctx.ellipse(-4, -92, 2.6, 2, 0, 0, Math.PI * 2); ctx.ellipse(4, -92, 2.6, 2, 0, 0, Math.PI * 2); ctx.fill();
  for (const [x, y] of [[-4, -84.5], [0, -83.6], [4, -84.5], [-2, -80.8], [2, -80.8]] as const) { ctx.fillRect(x - 0.9, y - 0.9, 1.8, 1.8); }
  ctx.restore();
  ctx.restore();
}
