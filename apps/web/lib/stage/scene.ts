/**
 * What the stage can show at one instant, and how to paint it. A Scene is plain data: the choreographer makes one
 * per frame, the home screen and share card make one by hand, the film room makes one from a saved pause.
 * `paintScene` is pure drawing (no clock, no state): same scene + camera = same picture. O(men + markings).
 */
import { depthOf, makeView, project, type Camera, type View, type Viewport } from "./camera.ts";
import { drawGoalie, drawMan, drawShadow, WOOD, type TinGoalie, type TinMan } from "./figure-art.ts";
import { PLAIN, type Kits } from "./kits.ts";
import { drawLamp, drawNetBack, drawNetFrame, drawPuck, GOAL, paintDisc, puckRadius } from "./net-art.ts";
import { PAINT, type Ctx } from "./paint.ts";
import { drawTable } from "./rink-art.ts";
import { paintCall, type CallStroke } from "./strokes.ts";

/** `name` is printed on the ice under him, so the words in a play find their man. */
export interface SceneMan extends TinMan { id: number; name?: string }
/** A shot on its way: `k` 0..1 of the flight, and where it is going. */
export interface ShotFlight { k: number; to: { x: number; y: number; z: number } }
export interface Scene {
  /** What each side is wearing. */
  kits: Kits;
  men: SceneMan[];
  goalie: TinGoalie;
  /** null while it is in someone's glove or out of play. */
  puck: { x: number; y: number; z: number; trail?: [number, number, number][]; shot?: ShotFlight } | null;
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
  /** 0..1: aiming, from `aimFrom`. Only men on the line to the net stay, see-through, so the shooter can pick a corner. */
  aim?: number;
  aimFrom?: { x: number; y: number };
  /** Paint a yellow ring on the ice at `spot`: the man the call is for. */
  ring?: boolean;
  /** A drawn play, painted on the ice under the men. */
  play?: DrawnPlay;
  /** How to draw one: a line that draws itself out of a man, `k` 0..1 of the way. */
  coach?: { from: { x: number; y: number }; to: { x: number; y: number }; k: number };
}
/** The man with the puck in yellow, everybody else in white, and dashed what he does when he is there. `past`: the steps before this one, faint. */
export interface DrawnPlay { puck: readonly CallStroke[]; others: readonly CallStroke[]; then: readonly CallStroke[]; past?: readonly CallStroke[] }

/** Camera stations. `bench` is where the game is played; the others are visited. */
export const CAMERAS = {
  bench: { pos: { x: -44, y: 0, z: 92 }, look: { x: 60, y: 0, z: 0 }, fov: 43 },
  /** Wide desktop stage: lower and longer, the whole width of the ice. */
  benchWide: { pos: { x: -46, y: 0, z: 62 }, look: { x: 62, y: 0, z: 2 }, fov: 34 },
  entry: { pos: { x: -92, y: 0, z: 86 }, look: { x: 14, y: 0, z: 0 }, fov: 43 },
} as const satisfies Record<string, Camera>;

export const EMPTY_SCENE: Omit<Scene, "men" | "goalie" | "puck"> = {
  kits: PLAIN, lamp: 0, house: 0, cheer: 0, cheerPhase: 0, bulge: { amount: 0, y: 0, z: 2 }, hush: 0, spot: { x: 60, y: 0 },
};

/** A man this close to the line from the shooter to the net is a screen worth seeing, this solid. */
const SCREEN_FT = 4;
/** ...and this close to the net. Anyone nearer the camera would be a wall of colour. */
const SCREEN_DEEP_FT = 13;
const SCREEN_SOLID = 0.35;
/** The shooter himself, and anyone standing on his toes, is behind the camera. */
const SHOOTER_FT = 7;

/** O(1). Does this man stand between the shooter and the net? */
function screens(m: { x: number; y: number }, from: { x: number; y: number }): boolean {
  const dx = GOAL.x - from.x, dy = -from.y, len = Math.hypot(dx, dy);
  if (len === 0) return false;
  const along = ((m.x - from.x) * dx + (m.y - from.y) * dy) / len;
  return along > SHOOTER_FT && along < len && len - along < SCREEN_DEEP_FT && Math.abs((m.x - from.x) * dy - (m.y - from.y) * dx) / len < SCREEN_FT;
}

/** One sheet of glass to draw a see-through man on, so his arm does not show through his sweater. Made on first use. */
let glass: HTMLCanvasElement | null = null;
/** Paint `f` as one flat picture at `alpha`, inside the box (CSS px). Falls back to plain alpha outside a browser. O(1). */
function seeThrough(ctx: Ctx, alpha: number, box: { x: number; y: number; w: number; h: number }, f: (on: Ctx) => void): void {
  const { width, height } = ctx.canvas ?? { width: 0, height: 0 };
  if (glass === null && typeof document !== "undefined") glass = document.createElement("canvas");
  const on = glass?.getContext("2d") ?? null;
  ctx.save();
  if (glass === null || on === null || width === 0) { ctx.globalAlpha = alpha; f(ctx); ctx.restore(); return; }
  if (glass.width !== width || glass.height !== height) { glass.width = width; glass.height = height; }
  const m = ctx.getTransform();
  const x = Math.max(0, Math.floor(box.x * m.a + m.e)), y = Math.max(0, Math.floor(box.y * m.d + m.f));
  const w = Math.min(width - x, Math.ceil(box.w * m.a)), h = Math.min(height - y, Math.ceil(box.h * m.d));
  if (w > 0 && h > 0) {
    on.setTransform(1, 0, 0, 1, 0, 0);
    on.clearRect(x, y, w, h);
    on.setTransform(m);
    f(on);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.drawImage(glass, x, y, w, h, x, y, w, h);
  }
  ctx.restore();
}
/** Everything a man and his reflection can cover on screen. O(1). */
function boxOf(view: View, m: SceneMan): { x: number; y: number; w: number; h: number } {
  const { x, y, s } = projectSpot(view, m);
  return { x: x - s * MAN_BOX.SIDE_FT, y: y - s * MAN_BOX.UP_FT, w: s * MAN_BOX.SIDE_FT * 2, h: s * (MAN_BOX.UP_FT + MAN_BOX.DOWN_FT) };
}
/** Drawn size with the stick out; the figures are taller than men (MAN_FT). */
const MAN_BOX = { SIDE_FT: 10, UP_FT: 15, DOWN_FT: 11 } as const;

const hop = (s: Scene) => (i: number): number => (s.cheer <= 0 ? 0 : s.cheer * Math.max(0, Math.sin(s.cheerPhase * 9 + i * 1.7)));

/** The parts that only change with the camera (and the crowd's hop). Cache this layer while both are still. */
export function paintTable(ctx: Ctx, view: View, scene: Scene): void {
  drawTable(ctx, view, hop(scene), scene.kits.crowd, scene.house);
}

export function paintAction(ctx: Ctx, view: View, scene: Scene): void {
  const { vp } = view;
  drawLamp(ctx, view, scene.lamp);
  if (scene.hush > 0.01) paintHush(ctx, view, scene);
  if (scene.hush > 0.01 && scene.ring === true) paintRing(ctx, view, scene);
  if (scene.play !== undefined) paintPlay(ctx, view, scene.play);
  const aim = scene.aim ?? 0, from = scene.aimFrom ?? scene.spot;
  // On the way in and out the camera goes through the crowd in front of the net: whoever it is about to walk into is gone first.
  const clear = (m: SceneMan): number => Math.min(1, Math.max(0, (depthOf(view, m.x, m.y) - WALK_FT.GONE) / (WALK_FT.SOLID - WALK_FT.GONE)));
  const shown = (m: SceneMan): number => (aim <= 0 ? 1 : screens(m, from) ? 1 - aim * (1 - SCREEN_SOLID) : (1 - aim) * clear(m));
  const men = scene.men.filter((m) => shown(m) > 0.02);
  const paint = (m: SceneMan, f: (on: Ctx) => void): void => {
    const a = shown(m);
    if (a >= 1) f(ctx);
    else if (screens(m, from)) seeThrough(ctx, a, boxOf(view, m), f);
    // Gone in a moment: not worth a sheet of glass each, which is most of what a moving camera costs.
    else { ctx.save(); ctx.globalAlpha = a; f(ctx); ctx.restore(); }
  };
  for (const m of men) paint(m, (on) => drawShadow(on, view, m.x, m.y, m.z ?? 0));
  const me = aim > 0 ? shooterOf(scene, from) : undefined;
  const mine = me !== undefined && aim > OWN_STICK_AIM && scene.puck !== null && onStick(scene.puck, from);
  const flying = me !== undefined && aim > OWN_STICK_AIM ? scene.puck?.shot : undefined;
  const puck = mine || flying !== undefined ? null : scene.puck;
  const showPuck = (): void => { if (puck !== null) drawPuck(ctx, view, puck.x, puck.y, puck.z, puck.trail); };
  // In the net it is between the twine and the posts, however far round the camera stands.
  const scored = puck !== null && inNet(puck);
  const net = (): void => { drawNetBack(ctx, view, scene.bulge.amount, scene.bulge.y, scene.bulge.z); if (scored) showPuck(); drawNetFrame(ctx, view); };
  const items: { d: number; f: () => void }[] = men.map((m) => ({ d: depthOf(view, m.x, m.y), f: () => paint(m, (on) => drawMan(on, view, m, scene.kits[m.kit])) }));
  // Everybody stands in front of the net but a man behind it, and he is seen through the twine.
  items.push({ d: depthOf(view, GOAL.x + NET_DEEP_FT, 0), f: net });
  items.push({ d: depthOf(view, scene.goalie.x, scene.goalie.y), f: () => drawGoalie(ctx, view, scene.goalie, scene.kits.kill) });
  if (puck !== null && !scored) items.push({ d: depthOf(view, puck.x, puck.y) - 0.5, f: showPuck });
  items.filter((i) => i.d > 2.5).sort((a, b) => b.d - a.d).forEach((i) => i.f());
  // The men stand on their lines, so while one is being drawn it also shows through them.
  if (scene.play !== undefined && scene.hush > 0.5) { ctx.save(); ctx.globalAlpha = LINES_THROUGH; paintPlay(ctx, view, scene.play); ctx.restore(); }
  // Over everybody, so a man in front of him never hides who he is. In the shooter's own eyes there is only the net.
  if (aim < 1) { ctx.save(); ctx.globalAlpha = 1 - aim; for (const m of men) if (m.name !== undefined) paintName(ctx, view, m, m.name); ctx.restore(); }
  if (scene.coach !== undefined && aim === 0) paintCoach(ctx, view, scene.coach);
  if (flying !== undefined && me !== undefined) paintShot(ctx, view, me, flying);
  if (me !== undefined) paintOwnStick(ctx, vp, me, aim, mine, !mine && (flying === undefined || flying.k > FOLLOW_K));
  if (scene.lamp > 0.05) {
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = `rgba(255,30,50,${0.25 * scene.lamp})`;
    ctx.fillRect(0, 0, vp.w, vp.h);
    ctx.restore();
  }
}

/** ft from the camera: a man it is moving through, and one it is still clear of. */
const WALK_FT = { GONE: 16, SOLID: 34 } as const;
/** From here on the picture is the shooter's own, and so is the puck in it. */
const OWN_STICK_AIM = 0.6;
const inNet = (p: { x: number; y: number; z: number }): boolean => p.x > GOAL.x && p.x < GOAL.x + GOAL.depth && Math.abs(p.y) < GOAL.halfW && p.z < GOAL.h;

/** ft. Past this he is behind the net, not in front of it. */
const NET_DEEP_FT = 2;

/** Names: px a foot of the table is worth, no smaller and no larger than this, and how far under his feet (ft and px). */
const NAME = { PER_FT: 2.5, MIN: 11, MAX: 15, UNDER_FT: 1.5, UNDER_PX: 9, INK: 0.3 } as const;
/** The page's own font, whatever the bundler called it. Asked once. */
let family: string | null = null;
const pageFont = (): string => (family ??= typeof getComputedStyle === "undefined" || typeof document === "undefined" ? "sans-serif" : getComputedStyle(document.body).fontFamily);
/** His name in white with the ink keyline everything on the table has. O(1). */
function paintName(ctx: Ctx, view: View, m: SceneMan, name: string): void {
  const p = projectSpot(view, m);
  if (p.x < 0 || p.x > view.vp.w) return; // out of the picture, name and all
  const size = Math.min(NAME.MAX, Math.max(NAME.MIN, p.s * NAME.PER_FT));
  ctx.font = `800 ${size}px ${pageFont()}`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  const half = ctx.measureText(name).width / 2 + size * NAME.INK, x = Math.max(half, Math.min(view.vp.w - half, p.x)), y = p.y + p.s * NAME.UNDER_FT + NAME.UNDER_PX;
  ctx.strokeStyle = PAINT.ink; ctx.lineWidth = size * NAME.INK; ctx.strokeText(name, x, y);
  ctx.fillStyle = PAINT.board; ctx.fillText(name, x, y);
}

/** px of the fingertip that shows how it is done, and the share of the time it rests at each end. */
const TIP = { R: 13, REST: 0.18 } as const;
/** A fingertip pulls a line out of a man, again and again. O(length / dash). */
function paintCoach(ctx: Ctx, view: View, c: NonNullable<Scene["coach"]>): void {
  const w = Math.min(1, Math.max(0, (c.k - TIP.REST) / (1 - 2 * TIP.REST))), at = { x: c.from.x + (c.to.x - c.from.x) * w, y: c.from.y + (c.to.y - c.from.y) * w };
  if (w > 0) paintCall(ctx, view, [{ from: c.from, to: at, shot: false }], PAINT.kick, false, 0);
  const p = projectSpot(view, at);
  ctx.save();
  ctx.beginPath(); ctx.arc(p.x, p.y, TIP.R, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(251,251,246,0.75)"; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = PAINT.ink; ctx.stroke();
  ctx.restore();
}

const LINES_THROUGH = 0.45;
/** Steps already drawn. */
const PAST = 0.4;
function paintPlay(ctx: Ctx, view: View, p: DrawnPlay): void {
  if (p.past !== undefined && p.past.length > 0) { ctx.save(); ctx.globalAlpha *= PAST; paintCall(ctx, view, p.past, PAINT.board, false, 0); ctx.restore(); }
  paintCall(ctx, view, p.others, PAINT.board, false, 0);
  paintCall(ctx, view, p.then, PAINT.kick, true, 0);
  paintCall(ctx, view, p.puck, PAINT.kick, false, 0);
}

/** Puck within this of the shooter, on the ice: still on his blade. */
const ON_STICK_FT = 9;
const onStick = (p: { x: number; y: number; z: number }, from: { x: number; y: number }): boolean => p.z < 1 && Math.hypot(p.x - from.x, p.y - from.y) < ON_STICK_FT;
/** The man the picture is seen through. O(men). */
const shooterOf = (scene: Scene, from: { x: number; y: number }): SceneMan | undefined =>
  scene.men.find((m) => m.kit === "you" && Math.hypot(m.x - from.x, m.y - from.y) < SHOOTER_FT / 2);

/** The puck on his own blade, in the screen units of paintOwnStick: from the middle of the frame, up from its foot, and its size. */
const OWN_PUCK = { X: 4, UP: 8, R: 9, FLAT: 0.42 } as const;
/** Pictures of the puck behind itself, and how far back they reach (share of the flight). */
const STREAK = { N: 5, K: 0.2 } as const;
/**
 * A shot seen from behind it: off his own blade at the foot of the frame, straight to where it is going. The camera
 * stands nearer the net than the shooter does, so the way there on the ice starts behind the lens. O(1).
 */
function paintShot(ctx: Ctx, view: View, me: SceneMan, shot: ShotFlight): void {
  const { vp } = view, u = Math.min(vp.w, vp.h) / 100, end = project(view, shot.to.x, shot.to.y, shot.to.z);
  const a = { x: vp.w / 2 + (me.left ? -1 : 1) * OWN_PUCK.X * u, y: vp.h - OWN_PUCK.UP * u, r: OWN_PUCK.R * u }, r1 = puckRadius(end.s);
  // Same speed all the way, so twice as far is half the size: the share of the way on the screen follows from the sizes.
  const at = (k: number): { x: number; y: number; r: number } => {
    const w = (k * a.r) / (k * a.r + (1 - k) * r1);
    return { x: a.x + (end.x - a.x) * w, y: a.y + (end.y - a.y) * w, r: a.r + (r1 - a.r) * w };
  };
  for (let i = STREAK.N; i > 0; i--) {
    const p = at(Math.max(0, shot.k - (STREAK.K * i) / STREAK.N));
    ctx.fillStyle = `rgba(10,18,56,${0.3 * (1 - i / (STREAK.N + 1))})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.8, 0, Math.PI * 2); ctx.fill();
  }
  const p = at(shot.k);
  paintDisc(ctx, p.x, p.y, p.r, OWN_PUCK.FLAT);
}

/** Radians of his own stick per unit of swing: back out of the frame, then up through the puck. */
const OWN_SWING = 0.5;
/** Share of the flight after which his follow-through comes down out of the picture, off the crease. */
const FOLLOW_K = 0.3;
/** His own blade and the puck on it, in the bottom of the frame, swinging as he does; `done`: the shot is away. Screen units: 1/100 of the short side. O(1). */
function paintOwnStick(ctx: Ctx, vp: Viewport, me: SceneMan, aim: number, puck: boolean, done: boolean): void {
  const u = Math.min(vp.w, vp.h) / 100, s = me.left ? -1 : 1, swing = me.swing ?? 0;
  ctx.save();
  // Turned round the hands, below the frame on his own side.
  ctx.translate(vp.w / 2 - s * 46 * u, vp.h + (34 + (1 - aim + (done ? 1 - Math.min(1, Math.abs(swing)) : 0)) * 50) * u);
  if (puck) {
    // The puck waits for the blade to come back.
    const x = s * (46 + OWN_PUCK.X) * u, y = -(34 + OWN_PUCK.UP) * u, r = OWN_PUCK.R * u;
    ctx.fillStyle = "rgba(22,52,104,0.35)"; ctx.beginPath(); ctx.ellipse(x, y + 1.5 * u, r * 1.15, r * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    paintDisc(ctx, x, y, r, OWN_PUCK.FLAT);
  }
  ctx.rotate(-s * swing * OWN_SWING);
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const heel: [number, number] = [s * 34 * u, -38 * u], toe: [number, number] = [s * 62 * u, -39 * u];
  const path = (): void => { ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(...heel); ctx.lineTo(...toe); };
  path(); ctx.strokeStyle = PAINT.ink; ctx.lineWidth = 8.4 * u; ctx.stroke();
  path(); ctx.strokeStyle = WOOD; ctx.lineWidth = 5 * u; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(heel[0] + s * 6 * u, heel[1]); ctx.lineTo(...toe); ctx.strokeStyle = PAINT.board; ctx.stroke();
  ctx.restore();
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
