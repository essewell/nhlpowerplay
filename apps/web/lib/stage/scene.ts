/**
 * What the stage can show at one instant, and how to paint it. A Scene is plain data: the choreographer makes one
 * per frame, the home screen and share card make one by hand, the film room makes one from a saved pause.
 * `paintScene` is pure drawing (no clock, no state): same scene + camera = same picture. O(men + markings).
 */
import { depthOf, makeView, type Camera, type View, type Viewport } from "./camera.ts";
import { drawGoalie, drawMan, drawShadow, type TinGoalie, type TinMan } from "./figure-art.ts";
import { drawLamp, drawNetBack, drawNetFrame, drawPuck, GOAL } from "./net-art.ts";
import { PAINT, type Ctx } from "./paint.ts";
import { drawTable } from "./rink-art.ts";

export interface SceneMan extends TinMan { id: number }
export interface Scene {
  men: SceneMan[];
  goalie: TinGoalie;
  /** null while it is in someone's glove or out of play. */
  puck: { x: number; y: number; z: number; trail?: [number, number, number][] } | null;
  /** Goal lamp 0..1. */
  lamp: number;
  /** House lights 0..1 (up on a goal). */
  house: number;
  /** Crowd hop amplitude in feet and its phase. */
  cheer: number;
  cheerPhase: number;
  /** Twine pushed out by a goal: 0..1 at (y, z). */
  bulge: { amount: number; y: number; z: number };
  /** Pause light: 0 = play, 1 = table dimmed except the carrier's spotlight at (x, y). */
  hush: number;
  spot: { x: number; y: number };
  /** 0..1: aiming. Men who are not in front of the net fade out so the shooter can see it. */
  aim?: number;
  /** Paint a yellow ring on the ice at `spot`: the man the call is for. */
  ring?: boolean;
}

/** Camera stations. `bench` is where the game is played; the others are visited. */
export const CAMERAS = {
  bench: { pos: { x: -44, y: 0, z: 92 }, look: { x: 60, y: 0, z: 0 }, fov: 43 },
  /** Wide desktop stage: lower and longer, the whole width of the ice. */
  benchWide: { pos: { x: -46, y: 0, z: 62 }, look: { x: 62, y: 0, z: 2 }, fov: 34 },
  entry: { pos: { x: -92, y: 0, z: 86 }, look: { x: 14, y: 0, z: 0 }, fov: 43 },
} as const satisfies Record<string, Camera>;

export const EMPTY_SCENE: Omit<Scene, "men" | "goalie" | "puck"> = {
  lamp: 0, house: 0, cheer: 0, cheerPhase: 0, bulge: { amount: 0, y: 0, z: 2 }, hush: 0, spot: { x: 60, y: 0 },
};

/** Anyone this close to the net is a screen worth seeing. */
const SCREEN_FT = 13;

const hop = (s: Scene) => (i: number): number => (s.cheer <= 0 ? 0 : s.cheer * Math.max(0, Math.sin(s.cheerPhase * 9 + i * 1.7)));

/** The parts that only change with the camera (and the crowd's hop). Cache this layer while both are still. */
export function paintTable(ctx: Ctx, view: View, scene: Scene): void {
  drawTable(ctx, view, hop(scene), scene.house);
}

export function paintAction(ctx: Ctx, view: View, scene: Scene): void {
  const { vp } = view;
  drawLamp(ctx, view, scene.lamp);
  if (scene.hush > 0.01) paintHush(ctx, view, scene);
  if (scene.hush > 0.01 && scene.ring === true) paintRing(ctx, view, scene);
  drawNetBack(ctx, view, scene.bulge.amount, scene.bulge.y, scene.bulge.z);
  drawNetFrame(ctx, view);
  const aim = scene.aim ?? 0;
  const shown = (m: SceneMan): number => (aim <= 0 ? 1 : 1 - aim * (Math.hypot(GOAL.x - m.x, m.y) < SCREEN_FT ? 0.35 : 1));
  const men = scene.men.filter((m) => shown(m) > 0.02);
  const faded = (m: SceneMan, f: () => void) => (): void => { ctx.save(); ctx.globalAlpha = shown(m); f(); ctx.restore(); };
  for (const m of men) faded(m, () => drawShadow(ctx, view, m.x, m.y, m.z ?? 0))();
  const items: { d: number; f: () => void }[] = men.map((m) => ({ d: depthOf(view, m.x, m.y), f: faded(m, () => drawMan(ctx, view, m)) }));
  items.push({ d: depthOf(view, scene.goalie.x, scene.goalie.y), f: () => drawGoalie(ctx, view, scene.goalie) });
  const puck = scene.puck;
  if (puck !== null) items.push({ d: depthOf(view, puck.x, puck.y) - 0.5, f: () => drawPuck(ctx, view, puck.x, puck.y, puck.z, puck.trail) });
  items.filter((i) => i.d > 2.5).sort((a, b) => b.d - a.d).forEach((i) => i.f());
  if (scene.lamp > 0.05) {
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = `rgba(255,30,50,${0.5 * scene.lamp})`;
    ctx.fillRect(0, 0, vp.w, vp.h);
    ctx.restore();
  }
}

/** Lamp down over the table, one pool of light left on the man with the puck. Men are drawn after, at full colour. */
function paintRing(ctx: Ctx, view: View, scene: Scene): void {
  const c = projectSpot(view, scene.spot), q = projectSpot(view, { x: scene.spot.x + 4, y: scene.spot.y });
  const rx = c.s * 4.1, ry = Math.max(3, Math.abs(c.y - q.y) * 1.02);
  ctx.save();
  ctx.globalAlpha = scene.hush * (1 - (scene.aim ?? 0));
  ctx.beginPath(); ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(5, c.s * 1.1); ctx.strokeStyle = PAINT.ink; ctx.stroke();
  ctx.lineWidth = Math.max(2.6, c.s * 0.62); ctx.strokeStyle = PAINT.kick; ctx.stroke();
  ctx.restore();
}

function paintHush(ctx: Ctx, view: View, scene: Scene): void {
  const { vp } = view;
  const c = view.focal === 0 ? null : projectSpot(view, scene.spot);
  if (c === null) return;
  const g = ctx.createRadialGradient(c.x, c.y, c.s * 5, c.x, c.y, Math.max(vp.w, vp.h) * 0.95);
  g.addColorStop(0, "rgba(9,22,84,0)");
  g.addColorStop(0.28, `rgba(9,22,84,${0.3 * scene.hush})`);
  g.addColorStop(1, `rgba(9,22,84,${0.62 * scene.hush})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, vp.w, vp.h);
}
function projectSpot(view: View, p: { x: number; y: number }): { x: number; y: number; s: number } {
  const d = depthOf(view, p.x, p.y);
  const s = view.focal / Math.max(1, d);
  const dx = p.x - view.cam.pos.x, dy = p.y - view.cam.pos.y, dz = -view.cam.pos.z;
  return {
    x: view.vp.w / 2 + (dx * view.right.x + dy * view.right.y + dz * view.right.z) * s,
    y: view.vp.h / 2 - (dx * view.up.x + dy * view.up.y + dz * view.up.z) * s,
    s,
  };
}

/** One-shot paint, for posters, the share card and the film room. */
export function paintScene(ctx: Ctx, cam: Camera, vp: Viewport, scene: Scene): View {
  const view = makeView(cam, vp);
  paintTable(ctx, view, scene);
  paintAction(ctx, view, scene);
  return view;
}
