/** The net, the goal lamp and the puck. Pure drawing in world feet. */
import { project, type View } from "./camera.ts";
import { PAINT, type Ctx } from "./paint.ts";

/** Toy-scale goal mouth (ft): regulation is 6 x 4; oversized to match the men. */
export const GOAL = { halfW: 4.6, h: 6, depth: 4.6, x: 89 } as const;

type P3 = readonly [number, number, number];
function path(ctx: Ctx, v: View, pts: readonly P3[], close = false): void {
  ctx.beginPath();
  pts.forEach(([x, y, z], i) => {
    const p = project(v, x, y, z);
    if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
  });
  if (close) ctx.closePath();
}

/** Back half: mesh. Drawn before the goalie. `bulge` 0..1 pushes the twine out where a goal went in. */
export function drawNetBack(ctx: Ctx, v: View, bulge = 0, by = 0, bz = 2): void {
  const { halfW: w, h, depth: d, x } = GOAL;
  const back = (y: number, z: number): P3 => {
    const near = Math.exp(-((y - by) ** 2 + (z - bz) ** 2) / 5);
    return [x + d * (0.62 + 0.38 * (1 - z / h)) + bulge * 3.2 * near, y * 0.92, z * 0.94];
  };
  path(ctx, v, [[x, w, 0], [x, w, h], back(w, h), back(-w, h), [x, -w, h], [x, -w, 0], back(-w, 0), back(w, 0)], true);
  ctx.fillStyle = "rgba(233,241,247,0.72)";
  ctx.fill();
  ctx.strokeStyle = "rgba(90,112,140,0.6)";
  ctx.lineWidth = Math.max(0.5, project(v, x, 0).s * 0.07);
  const N = 12, M = 7;
  for (let i = 0; i <= N; i++) {
    const y = -w + (2 * w * i) / N;
    path(ctx, v, [[x, y, h], ...Array.from({ length: M + 1 }, (_, j) => back(y, h - (h * j) / M))]);
    ctx.stroke();
  }
  for (let j = 0; j <= M; j++) {
    const z = (h * j) / M;
    path(ctx, v, [[x, w, z], ...Array.from({ length: N + 1 }, (_, i) => back(w - (2 * w * i) / N, z)), [x, -w, z]]);
    ctx.stroke();
  }
}

/** Posts and crossbar. Drawn after the goalie only for the shooter's view; before him from the bench. */
export function drawNetFrame(ctx: Ctx, v: View): void {
  const { halfW: w, h, x } = GOAL;
  const s = project(v, x, 0).s;
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  path(ctx, v, [[x, w, 0], [x, w, h], [x, -w, h], [x, -w, 0]]);
  ctx.strokeStyle = PAINT.ink; ctx.lineWidth = Math.max(2.6, s * 0.85); ctx.stroke();
  ctx.strokeStyle = PAINT.line; ctx.lineWidth = Math.max(1.6, s * 0.52); ctx.stroke();
}

/** The red lamp on its post behind the glass. `on` 0..1. */
export function drawLamp(ctx: Ctx, v: View, on: number): void {
  const p = project(v, 103, 0, 13);
  const foot = project(v, 103, 0, 4);
  const r = p.s * 1.9;
  ctx.strokeStyle = PAINT.ink; ctx.lineWidth = Math.max(2, p.s * 0.6);
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(foot.x, foot.y); ctx.stroke();
  if (on > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 16);
    g.addColorStop(0, `rgba(255,50,60,${0.95 * on})`);
    g.addColorStop(0.2, `rgba(255,30,50,${0.42 * on})`);
    g.addColorStop(1, "rgba(255,20,40,0)");
    ctx.fillStyle = g;
    ctx.fillRect(p.x - r * 16, p.y - r * 16, r * 32, r * 32);
    ctx.restore();
  }
  ctx.beginPath(); ctx.arc(p.x, p.y, r, Math.PI, Math.PI * 2); ctx.rect(p.x - r, p.y - 0.5, r * 2, r * 0.7);
  ctx.fillStyle = on > 0.5 ? PAINT.lampOn : PAINT.lampOff; ctx.fill();
  ctx.lineWidth = Math.max(1.2, p.s * 0.28); ctx.strokeStyle = PAINT.ink; ctx.stroke();
  ctx.fillStyle = `rgba(255,255,255,${0.35 + on * 0.5})`;
  ctx.beginPath(); ctx.ellipse(p.x - r * 0.38, p.y - r * 0.45, r * 0.2, r * 0.3, 0.5, 0, Math.PI * 2); ctx.fill();
}

/** px. Oversized from the bench so it reads on a phone; nearer its own size up close, where it would fill the net. O(1). */
export const puckRadius = (s: number): number => Math.max(3, s * (0.8 + 0.45 * Math.min(1, Math.max(0, (20 - s) / 12))));

/** Puck with its streak; trail points oldest first. */
export function drawPuck(ctx: Ctx, v: View, x: number, y: number, z: number, trail: readonly P3[] = []): void {
  if (trail.length > 1) {
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1], b = trail[i];
      if (a === undefined || b === undefined) continue;
      const p = project(v, ...a), q = project(v, ...b);
      ctx.strokeStyle = `rgba(10,18,56,${(0.42 * i) / trail.length})`;
      ctx.lineWidth = q.s * 1.5 * (i / trail.length); ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    }
  }
  const g = project(v, x, y, 0);
  const p = project(v, x, y, z + 0.25);
  const q = project(v, x + 4, y, 0);
  const rx = puckRadius(p.s), sq = Math.min(0.9, Math.max(0.3, Math.abs(g.y - q.y) / (4 * g.s)));
  ctx.fillStyle = `rgba(22,52,104,${0.35 / (1 + z)})`;
  ctx.beginPath(); ctx.ellipse(g.x, g.y + 1, rx * 1.15, rx * sq * 1.15, 0, 0, Math.PI * 2); ctx.fill();
  paintDisc(ctx, p.x, p.y, rx, sq);
}

/** The puck itself, `r` px wide each way and seen from above by `sq`. */
export function paintDisc(ctx: Ctx, x: number, y: number, r: number, sq: number): void {
  const th = r * 0.5;
  ctx.fillStyle = "#05070F";
  ctx.beginPath(); ctx.ellipse(x, y, r, r * sq, 0, 0, Math.PI); ctx.ellipse(x, y - th, r, r * sq, 0, Math.PI, Math.PI * 2); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#2A3146";
  ctx.beginPath(); ctx.ellipse(x, y - th, r, r * sq, 0, 0, Math.PI * 2); ctx.fill();
}
