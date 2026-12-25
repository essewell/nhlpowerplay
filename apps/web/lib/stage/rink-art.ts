/**
 * The table: ice, painted markings, boards, printed crowd. Drawn in perspective from world geometry, so the
 * camera can go anywhere. Pure drawing, O(markings) per call; Stage caches the result while the camera is still.
 */
import { depthOf, project, type View } from "./camera.ts";
import { PAINT, type Ctx } from "./paint.ts";

export const RINK = { endX: 100, halfW: 42.5, cornerR: 28, nearX: -34, blueX: 25, goalX: 89, boardH: 4.6 } as const;
const DOT = { x: 69, y: 22, r: 15 } as const;
const NEUTRAL_DOT = { x: 20, y: 22 } as const;
const SEG = 40;

type P2 = readonly [number, number];

/** Outline of the ice from the near left, round the far corners, to the near right. */
export function boardLine(inset = 0): P2[] {
  const { endX, halfW, cornerR, nearX } = RINK;
  const out: P2[] = [[nearX, halfW - inset]];
  const cx = endX - cornerR, cy = halfW - cornerR, r = cornerR - inset;
  const n = 14;
  for (let i = 0; i <= n; i++) {
    const a = (Math.PI / 2) * (1 - i / n);
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  for (let i = 0; i <= n; i++) {
    const a = (Math.PI / 2) * (i / n);
    out.push([cx + r * Math.cos(a), -cy - r * Math.sin(a)]);
  }
  out.push([nearX, -(halfW - inset)]);
  return out;
}

function trace(ctx: Ctx, v: View, pts: readonly P2[], z = 0, close = false): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => {
    const p = project(v, x, y, z);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  if (close) ctx.closePath();
}

const rect = (x0: number, x1: number, y0: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = SEG): P2[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
  });

/** A painted ring: filled band so its width is in perspective like real paint. */
function ring(ctx: Ctx, v: View, cx: number, cy: number, r: number, w: number): void {
  trace(ctx, v, [...arc(cx, cy, r + w / 2, 0, Math.PI * 2), ...arc(cx, cy, r - w / 2, Math.PI * 2, 0)], 0, true);
  ctx.fill("evenodd");
}

function band(ctx: Ctx, v: View, x0: number, x1: number, y0: number, y1: number): void {
  trace(ctx, v, rect(x0, x1, y0, y1), 0, true);
  ctx.fill();
}

/** Half-width of the ice at depth x (the far corners are rounded). */
export function halfWidthAt(x: number): number {
  const { endX, halfW, cornerR } = RINK;
  const dx = x - (endX - cornerR);
  if (dx <= 0) return halfW;
  if (dx >= cornerR) return halfW - cornerR;
  return halfW - cornerR + Math.sqrt(cornerR * cornerR - dx * dx);
}

function drawIce(ctx: Ctx, v: View): void {
  const ice = boardLine();
  const top = project(v, RINK.endX, 0).y;
  const g = ctx.createLinearGradient(0, top, 0, v.vp.h);
  g.addColorStop(0, "#E3EEF4");
  g.addColorStop(0.45, PAINT.ice);
  g.addColorStop(1, "#DCE9F0");
  trace(ctx, v, ice, 0, true);
  ctx.fillStyle = g;
  ctx.fill();

  ctx.save();
  trace(ctx, v, ice, 0, true);
  ctx.clip();

  // Lamp over the table: one soft pool of light on the slot.
  const lamp = project(v, 62, 0);
  const rad = Math.max(60, lamp.s * 46);
  const pool = ctx.createRadialGradient(lamp.x, lamp.y, 0, lamp.x, lamp.y, rad);
  pool.addColorStop(0, "rgba(255,255,255,0.95)");
  pool.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = pool;
  ctx.fillRect(0, 0, v.vp.w, v.vp.h);

  // Markings. Widths are oversized like a toy rink's silk-screen, not regulation inches.
  ctx.fillStyle = PAINT.blue;
  band(ctx, v, RINK.blueX - 1.1, RINK.blueX + 1.1, -RINK.halfW, RINK.halfW);
  ctx.fillStyle = PAINT.line;
  band(ctx, v, -1, 1, -RINK.halfW, RINK.halfW);
  const gw = halfWidthAt(RINK.goalX);
  band(ctx, v, RINK.goalX - 0.35, RINK.goalX + 0.35, -gw, gw);
  for (const side of [1, -1] as const) {
    ring(ctx, v, DOT.x, DOT.y * side, DOT.r, 0.7);
    // Restraining marks beside the dot and hash marks on the ring.
    for (const dx of [-1, 1] as const) {
      for (const dy of [-1, 1] as const) {
        const x = DOT.x + dx * 2, y = DOT.y * side + dy * 1.4;
        band(ctx, v, x, x + dx * 3.6, y - 0.22, y + 0.22);
        band(ctx, v, x - 0.22, x + 0.22, y, y + dy * 2.6);
      }
      const hx = DOT.x + dx * 2.8;
      for (const dy of [-1, 1] as const) {
        const y0 = DOT.y * side + dy * (DOT.r - 0.4);
        band(ctx, v, hx - 0.25, hx + 0.25, y0, y0 + dy * 2.4);
      }
    }
    trace(ctx, v, arc(DOT.x, DOT.y * side, 1.5, 0, Math.PI * 2, 18), 0, true);
    ctx.fill();
    trace(ctx, v, arc(NEUTRAL_DOT.x, NEUTRAL_DOT.y * side, 1.5, 0, Math.PI * 2, 18), 0, true);
    ctx.fill();
    // Trapezoid behind the net.
    trace(ctx, v, [[RINK.goalX, 11 * side], [RINK.endX, 14 * side], [RINK.endX, 14.5 * side], [RINK.goalX, 11.5 * side]], 0, true);
    ctx.fill();
  }
  // Crease.
  const crease = [[RINK.goalX, 4.6], ...arc(RINK.goalX, 0, 6.6, Math.PI * 0.75, Math.PI * 1.25, 14), [RINK.goalX, -4.6]] as P2[];
  trace(ctx, v, crease, 0, true);
  ctx.fillStyle = PAINT.crease;
  ctx.fill();
  ctx.strokeStyle = PAINT.line;
  ctx.lineWidth = Math.max(1, project(v, RINK.goalX, 0).s * 0.35);
  ctx.stroke();

  // Skate cuts: a fixed set of faint arcs, so the ice reads as used, not as a gradient.
  ctx.strokeStyle = "rgba(120,155,185,0.16)";
  ctx.lineWidth = 1;
  let h = 7;
  for (let i = 0; i < 46; i++) {
    h = (h * 1103515245 + 12345) % 2147483648;
    const x = 8 + ((h >> 4) % 860) / 10, y = -40 + ((h >> 13) % 800) / 10;
    const r = 5 + ((h >> 7) % 26), a = ((h >> 9) % 628) / 100;
    trace(ctx, v, arc(x, y, r, a, a + 0.7, 8));
    ctx.stroke();
  }
  ctx.restore();
}

/** ft in front of the lens. Boards nearer than this are far out to the side of any picture taken on the ice. */
const BOARDS_CLEAR_FT = 8;

/** Boards as three stacked strips (kickplate, dasher, cap), lit by which way each panel faces. */
function drawBoards(ctx: Ctx, v: View): void {
  // Boards beside and behind the lens would be flung across the picture.
  const line = boardLine().filter(([x, y]) => depthOf(v, x, y) > BOARDS_CLEAR_FT);
  const strips: readonly [number, number, string, string][] = [
    [0, 1.1, PAINT.kick, PAINT.kickDeep],
    [1.1, RINK.boardH, PAINT.board, PAINT.boardShade],
  ];
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    if (a === undefined || b === undefined) continue;
    const facing = Math.abs(b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1]); // 1 = end boards, 0 = side boards
    for (const [z0, z1, lit, shade] of strips) {
      const p = [project(v, a[0], a[1], z0), project(v, b[0], b[1], z0), project(v, b[0], b[1], z1), project(v, a[0], a[1], z1)];
      ctx.beginPath();
      p.forEach((q, k) => (k === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y)));
      ctx.closePath();
      ctx.fillStyle = facing > 0.45 ? lit : shade;
      ctx.fill();
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
  }
  // Cap rail and ice seam.
  trace(ctx, v, line, RINK.boardH);
  ctx.strokeStyle = PAINT.line;
  ctx.lineWidth = Math.max(1.5, project(v, 70, 0).s * 0.55);
  ctx.lineJoin = "round";
  ctx.stroke();
  trace(ctx, v, line, 0);
  ctx.strokeStyle = "rgba(10,18,56,0.35)";
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** Blues, white and a little red: yellow is what you can press, and nothing up there is. */
const CROWD_COATS = [[42, 91, 224], [36, 66, 168], [251, 251, 246], [96, 128, 206], [211, 32, 46], [28, 52, 138], [160, 178, 214]] as const;
const CROWD_FACE = [244, 217, 184] as const;
/** The house lights are down: every row is dimmed toward the room colour. */
const ROOM_RGB = [15, 34, 108] as const;
const dim = (c: readonly [number, number, number], light: number): string =>
  `rgb(${c.map((v, i) => Math.round((ROOM_RGB[i] ?? 0) + (v - (ROOM_RGB[i] ?? 0)) * light)).join(",")})`;
const CROWD_ROWS = 7;
/** Seats either side of centre: enough to fill an ultrawide frame. */
const CROWD_HALF = 34;

/**
 * The printed crowd behind the end boards: one litho sheet standing up behind the glass. `lift(i)` is each
 * spectator's hop in feet (0 when calm); `house` 0..1 brings the house lights up (a goal).
 */
export function drawCrowd(ctx: Ctx, v: View, lift: (i: number) => number, house = 0): void {
  for (let row = CROWD_ROWS - 1; row >= 0; row--) {
    const x = RINK.endX + 4 + row * 3.6, z = RINK.boardH - 1 + row * 3.1;
    const step = 4.4;
    for (let k = -CROWD_HALF; k <= CROWD_HALF; k++) {
      const y = k * step + (row % 2) * (step / 2);
      const h = (row * 73 + (k + 40) * 31) % 97;
      const p = project(v, x, y, z + lift(row * 80 + k + CROWD_HALF));
      if (p.x < -20 || p.x > v.vp.w + 20) continue;
      const s = p.s;
      const light = (0.62 - row * 0.075) * (1 - house) + house * (1 - row * 0.04);
      ctx.fillStyle = dim(CROWD_COATS[h % CROWD_COATS.length] ?? CROWD_FACE, light);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + s * 0.4, s * 2.1, s * 2.6, 0, Math.PI, Math.PI * 2);
      ctx.rect(p.x - s * 2.1, p.y + s * 0.3, s * 4.2, s * 2.4);
      ctx.fill();
      ctx.fillStyle = dim(CROWD_FACE, light);
      ctx.beginPath();
      ctx.arc(p.x, p.y - s * 2.6, s * 1.25, 0, Math.PI * 2);
      ctx.fill();
      if (h % 3 === 0) {
        ctx.fillStyle = dim(CROWD_COATS[(h + 2) % CROWD_COATS.length] ?? CROWD_FACE, light);
        ctx.beginPath();
        ctx.arc(p.x, p.y - s * 2.9, s * 1.3, Math.PI, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

/** The tin tray the game sits in, and the room behind it. */
function drawCasing(ctx: Ctx, v: View): void {
  ctx.fillStyle = PAINT.room;
  ctx.fillRect(0, 0, v.vp.w, v.vp.h);
  const outer = boardLine(-7);
  trace(ctx, v, outer, 0, true);
  ctx.fillStyle = PAINT.casing;
  ctx.fill();
}

export function drawTable(ctx: Ctx, v: View, lift: (i: number) => number, house = 0): void {
  drawCasing(ctx, v);
  drawCrowd(ctx, v, lift, house);
  drawIce(ctx, v);
  drawBoards(ctx, v);
}
