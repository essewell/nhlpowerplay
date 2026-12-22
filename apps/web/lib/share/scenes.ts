/**
 * Still pictures of the table: the home poster, the end of a run, a saved pause for the film room, and a call
 * painted on the ice. Pure: builds Scene data for lib/stage and draws with it; no clock, no state, no randomness.
 * Between pauses the engine only names zones, so the line-ups for a draw or a rush are illustrative (LINEUPS).
 * Complexity: O(skaters) per scene, O(segments) per call.
 */
import { OZ_SPOTS, PK_TEMPLATES, SET_PLAYS, type SpotName } from "@powerplay/engine/constants.ts";
import { formationSpots, isSkaterCount } from "@powerplay/engine/formation.ts";
import type { Vec2 } from "@powerplay/engine/likelihood.ts";
import type { Call, EntryLane } from "@powerplay/engine/sim-types.ts";
import type { PauseStill, RunSnapshot } from "../contracts.ts";
import { makeView, project, type Camera, type View, type Viewport } from "../stage/camera.ts";
import { GOAL } from "../stage/net-art.ts";
import type { Ctx } from "../stage/paint.ts";
import { PAINT } from "../stage/paint.ts";
import { EMPTY_SCENE, paintAction, paintTable, type Scene, type SceneMan } from "../stage/scene.ts";
import { GRADE_FACE } from "./grade-art.ts";

/** Stations for still pictures: low and close in wide frames, the bench in tall ones, higher for reading a pause. */
const STATIONS = {
  wide: { pos: { x: -30, y: 0, z: 47 }, look: { x: 62, y: 0, z: 5 }, fov: 27 },
  tall: { pos: { x: -44, y: 0, z: 92 }, look: { x: 62, y: 0, z: 3 }, fov: 30 },
  film: { pos: { x: -22, y: 0, z: 104 }, look: { x: 65, y: 0, z: 0 }, fov: 32 },
  rush: { pos: { x: -92, y: 0, z: 100 }, look: { x: 22, y: 0, z: 0 }, fov: 32 },
} as const satisfies Record<string, Camera>;
const WIDE_ASPECT = 1.2;
/** What must stay inside the frame: the half-wall men and their sticks. */
const FIT = { x: 58, halfW: 45 } as const;

/** Open the lens just enough that both half walls fit across the frame; never tighter than the station's own. O(1). */
function fitted(cam: Camera, vp: Viewport, at: { x: number; halfW: number } = FIT): Camera {
  const view = makeView(cam, vp);
  const focal = (vp.w / 2 / at.halfW) * (view.focal / project(view, at.x, 0).s);
  const fov = (2 * Math.atan(vp.h / 2 / focal) * 180) / Math.PI;
  return { ...cam, fov: Math.max(cam.fov, fov) };
}
/** Frame shape -> camera. O(1). */
export const posterCamera = (vp: Viewport): Camera =>
  fitted(vp.w / Math.max(1, vp.h) >= WIDE_ASPECT ? STATIONS.wide : STATIONS.tall, vp);

/** The net-front man stands beside the goalie, not inside him. */
const NET_FRONT_SIDE_FT = 6;
/** Where the puck sits off a man's peg when it is on his blade. */
const BLADE: Vec2 = { x: 1, y: 6.5 };
const GOALIE_X = 85.5;
/** Bench id offset so kill men never share an id with real players. */
const KILL_ID = -1;

const ozPos = (spot: SpotName): Vec2 => {
  const p = OZ_SPOTS[spot];
  return spot === "net_front" ? { x: p.x, y: p.y + NET_FRONT_SIDE_FT } : { x: p.x, y: p.y };
};

/** The kill at rest, squared up and a little wide so the numbers behind it can be read. */
const POSTER_BOX = { x: 67, spread: 1.15 } as const;

/** Shoulders open toward the net and the middle of the ice. */
const facing = (p: Vec2): number => Math.max(-0.6, Math.min(0.6, p.y / 70));
const you = (id: number, p: Vec2, number: string): SceneMan =>
  ({ id, x: p.x, y: p.y, turn: facing(p), kit: "you", number, left: p.y > 1 });
const killer = (i: number, p: Vec2): SceneMan =>
  ({ id: KILL_ID - i, x: p.x, y: p.y, turn: facing(p) / 2, kit: "kill", number: "", left: p.y < 0 });
const goalieFor = (puck: Vec2, catchesLeft: boolean): Scene["goalie"] =>
  ({ x: GOALIE_X, y: Math.max(-2, Math.min(2, puck.y / 18)), turn: 0, gloveRight: catchesLeft });
const onBlade = (m: SceneMan): Scene["puck"] => ({ x: m.x + BLADE.x, y: m.y + (m.left ? BLADE.y : -BLADE.y), z: 0 });

/**
 * The home poster: men in their umbrella with the numbers they wore, the kill in its shape, puck up top.
 * `numbers` in on-ice order; missing numbers leave the shirt blank. Counts the engine has no layout for get five and four.
 */
export function posterScene(numbers: readonly (number | null)[], pkSkaters: number): Scene {
  const n = isSkaterCount(numbers.length) ? numbers.length : 5;
  const spots = formationSpots("umbrella", n);
  const men = (spots.ok ? spots.value : []).map((s, i) => you(i, ozPos(s), numberText(numbers[i] ?? null)));
  const carrier = men[0];
  const puck = carrier === undefined ? null : onBlade(carrier);
  const shape = PK_TEMPLATES[pkSkaters === 3 ? "triangle" : pkSkaters === 5 ? "five" : "box"];
  const kill = shape.map((o, i) => killer(i, { x: POSTER_BOX.x + o.x, y: o.y * POSTER_BOX.spread }));
  return { ...EMPTY_SCENE, men: [...men, ...kill], goalie: goalieFor({ x: 33, y: 0 }, true), puck };
}

export const numberText = (n: number | null): string => (n === null ? "" : String(n));

type Roster = Pick<RunSnapshot, "scenario" | "input">;
const shirt = (run: Roster, id: number): string => numberText(run.scenario.players[id]?.number ?? null);

/** Line-ups the engine does not place: a centre-ice or end-zone draw, and the rush at the blue line. Feet, takers first. */
const LINEUPS = {
  draw: [{ x: -6, y: 0 }, { x: -4, y: 15 }, { x: -4, y: -15 }, { x: -24, y: 13 }, { x: -24, y: -13 }, { x: -30, y: 0 }],
  drawKill: [{ x: 6, y: 0 }, { x: 5, y: 12 }, { x: 5, y: -14 }, { x: 16, y: -8 }, { x: 16, y: 6 }],
  rush: [{ x: 6, y: 0 }, { x: 12, y: 25 }, { x: 12, y: -25 }, { x: -10, y: 12 }, { x: -12, y: -14 }, { x: -22, y: 0 }],
  rushKill: [{ x: 31, y: 9 }, { x: 31, y: -9 }, { x: 45, y: 16 }, { x: 45, y: -16 }, { x: 56, y: 0 }],
} as const;
/** An end-zone draw pulls the same line-up to the dot, squeezed so nobody stands outside the boards. */
const dotLineup = (dot: Vec2, line: readonly Vec2[]): Vec2[] =>
  line.map((p) => ({ x: Math.min(86, dot.x + p.x), y: Math.max(-38, Math.min(38, dot.y + p.y)) }));

/** Is this pause up ice (centre draw, rush, breakout)? Those are seen from further back. O(1). */
export const isUpIce = (still: PauseStill): boolean =>
  still.phase === "zone_entry" || still.phase === "breakout" || (still.phase === "faceoff" && still.puck.x < 25);

const RUSH_FIT = { x: 12, halfW: 47 } as const;
/** Camera for a saved pause in this frame. */
export const filmCamera = (still: PauseStill, vp: Viewport): Camera => fitted(isUpIce(still) ? STATIONS.rush : STATIONS.film, vp, isUpIce(still) ? RUSH_FIT : FIT);

/** A saved pause as a scene: your men with their numbers, the kill, the puck on the carrier's blade. O(skaters). */
export function filmScene(still: PauseStill, run: Roster, taker: number | null = null): Scene {
  const catchesLeft = run.input.pk.goalie.catchesLeft;
  const lead = still.carrierId ?? taker;
  const ids = still.ppSpots.map((s) => s.id);
  const ordered = lead === null || !ids.includes(lead) ? ids : [lead, ...ids.filter((id) => id !== lead)];
  if (still.phase === "faceoff" || still.phase === "zone_entry" || still.phase === "breakout") {
    const draw = still.phase === "faceoff";
    const place = (line: readonly Vec2[]): readonly Vec2[] => (draw ? dotLineup(still.puck, line) : line);
    const own = place(draw ? LINEUPS.draw : LINEUPS.rush);
    const men = ordered.flatMap((id, i) => {
      const p = own[i];
      return p === undefined ? [] : [you(id, p, shirt(run, id))];
    });
    const count = still.pkPos.length > 0 ? still.pkPos.length : run.scenario.strength.pk;
    const kill = place(draw ? LINEUPS.drawKill : LINEUPS.rushKill).slice(0, count).map((p, i) => killer(i, p));
    const first = men[0];
    const puck = draw || first === undefined ? { ...still.puck, z: 0 } : onBlade(first);
    return { ...EMPTY_SCENE, men: [...men, ...kill], goalie: goalieFor(still.puck, catchesLeft), puck };
  }
  const men = still.ppSpots.map((s) => you(s.id, ozPos(s.spot), shirt(run, s.id)));
  const holder = men.find((m) => m.id === still.carrierId);
  return {
    ...EMPTY_SCENE,
    men: [...men, ...still.pkPos.map((p, i) => killer(i, p))],
    goalie: goalieFor(still.puck, catchesLeft),
    puck: holder === undefined ? { ...still.puck, z: 0 } : onBlade(holder),
  };
}

export type Ending = "scored" | "held" | "shorthanded";

/** The table as the horn goes: lamp and house up if you scored, everybody quiet if you did not. */
export function endingScene(run: RunSnapshot, ending: Ending): Scene {
  const numbers = run.input.pp.skaters.slice(0, run.scenario.strength.pp).map((s) => run.scenario.players[s.id]?.number ?? null);
  const base = posterScene(numbers, run.scenario.strength.pk);
  if (ending !== "scored") return { ...base, puck: null, hush: 0.75, spot: { x: GOALIE_X, y: 0 } };
  return {
    ...base, puck: { x: 91.5, y: -2.4, z: 1 }, lamp: 1, house: 1, cheer: 3, cheerPhase: 1,
    bulge: { amount: 1, y: -2.4, z: 2 },
  };
}

// ------------------------------------------------------------------------------------ calls on the ice

export interface CallStroke {
  from: Vec2;
  to: Vec2;
  /** A shot is drawn thicker than a pass or a stride. */
  shot: boolean;
  /** Someone is standing at the end: stop short of his peg. */
  toMan?: boolean;
}

const LANE_Y: Record<EntryLane, number> = { left: 24, middle: 0, right: -24 };
const CORNER_Y = { top_left: 3, bottom_left: 3, five_hole: 0, top_right: -3, bottom_right: -3 } as const;
const BLUE_X = 25;
const ENTRY_LANDING_X = 52;

/** The path a call sends the puck along, in feet. Empty when the pause has nobody to start it. O(1). */
export function callStrokes(call: Call, still: PauseStill, scene: Scene): CallStroke[] {
  const manAt = (id: number | null): Vec2 | null => {
    const m = scene.men.find((k) => k.id === id);
    return m === undefined ? null : { x: m.x, y: m.y };
  };
  const from = manAt(still.carrierId) ?? scene.puck ?? still.puck;
  const start = { x: from.x, y: from.y };
  switch (call.type) {
    case "pass": {
      const to = manAt(call.to);
      return to === null ? [] : [{ from: start, to, shot: false, toMan: true }];
    }
    case "skate":
      return [{ from: start, to: ozPos(call.to), shot: false }];
    case "shoot":
      return [{ from: start, to: { x: GOAL.x, y: CORNER_Y[call.corner] }, shot: true }];
    case "set_play": {
      const play = SET_PLAYS[call.id];
      const via = ozPos(play.toSpot);
      return [{ from: start, to: via, shot: false }, { from: via, to: { x: GOAL.x, y: CORNER_Y[play.corner] }, shot: true }];
    }
    case "faceoff": {
      const d = { x: still.puck.x, y: still.puck.y };
      const [, , , strong, weak] = dotLineup(d, LINEUPS.draw);
      const to = call.target === "point" ? strong : call.target === "back" ? weak : { x: d.x - 14, y: d.y < 0 ? -36 : 36 };
      return to === undefined ? [] : [{ from: d, to, shot: false, toMan: call.target !== "half_wall" }];
    }
    case "zone_entry": {
      const y = LANE_Y[call.lane ?? "middle"];
      const line = { x: BLUE_X, y };
      if (call.method === "dump") return [{ from: start, to: line, shot: false }, { from: line, to: { x: 84, y: y === 0 ? 22 : y * 1.2 }, shot: false }];
      const deep = { x: ENTRY_LANDING_X, y };
      if (call.method === "carry") return [{ from: start, to: line, shot: false }, { from: line, to: deep, shot: false }];
      const trailer = { x: LINEUPS.rush[3].x, y: LINEUPS.rush[3].y };
      return [{ from: start, to: trailer, shot: false }, { from: trailer, to: deep, shot: false }];
    }
    case "breakout":
      return [{ from: start, to: { x: BLUE_X, y: call.method === "rim" ? 36 : call.method === "pass" ? 20 : 0 }, shot: false }];
  }
}

const PEG_CLEAR_FT = 3.4;
const LINE_FT = 1.5;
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

/** One painted stroke with a keyline and an arrowhead, in perspective like the rink's own lines. O(length / dash). */
function paintStroke(ctx: Ctx, v: View, s: CallStroke, color: string, dashed: boolean, shift: number, head: "none" | "with" | "only"): void {
  const dx = s.to.x - s.from.x, dy = s.to.y - s.from.y, len = Math.hypot(dx, dy);
  if (len < PEG_CLEAR_FT * 2) return;
  const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
  const at = (d: number, side: number): readonly [number, number] =>
    [s.from.x + ux * d + nx * (side + shift), s.from.y + uy * d + ny * (side + shift)];
  const w = (s.shot ? SHOT_LINE_FT : LINE_FT) / 2;
  const end = s.toMan === true ? len - PEG_CLEAR_FT : len;
  const stop = head === "none" ? end : end - HEAD_FT;
  const pieces: [number, number][] = [];
  if (head !== "only" && !dashed) pieces.push([PEG_CLEAR_FT, stop]);
  if (head !== "only" && dashed) for (let d = PEG_CLEAR_FT; d < stop; d += DASH_FT + DASH_GAP_FT) pieces.push([d, Math.min(stop, d + DASH_FT)]);
  for (const [grow, fill] of [[KEYLINE_FT, PAINT.ink], [0, color]] as const) {
    for (const [a, b] of pieces) {
      fillWorld(ctx, v, [at(a - grow, -w - grow), at(b + grow, -w - grow), at(b + grow, w + grow), at(a - grow, w + grow)], fill);
    }
    if (head !== "none") fillWorld(ctx, v, [at(stop - grow, -w * 2.6 - grow * 1.6), at(end + grow * 1.8, 0), at(stop - grow, w * 2.6 + grow * 1.6)], fill);
  }
}

/** Yours is solid yellow, the better one is dashed green: line style and colour both carry it. */
export const CALL_INK = { yours: GRADE_FACE.close, best: GRADE_FACE.best } as const;

function paintCall(ctx: Ctx, v: View, strokes: readonly CallStroke[], color: string, dashed: boolean, shift: number): void {
  strokes.forEach((s, i) => paintStroke(ctx, v, s, color, dashed, shift, i === strokes.length - 1 ? "with" : "none"));
}

const sameEnd = (a: readonly CallStroke[], b: readonly CallStroke[]): boolean => {
  const p = a[0], q = b[0];
  return p !== undefined && q !== undefined && Math.hypot(p.to.x - q.to.x, p.to.y - q.to.y) < 6;
};

/**
 * Film-room frame: the pause, your call and (when it differs) the better one, painted on the ice under the men.
 * `best` null means your call was the best one. Lines that run together are drawn side by side.
 */
export function paintFilm(ctx: Ctx, vp: Viewport, still: PauseStill, run: Roster, call: Call, best: Call | null): void {
  const scene = filmScene(still, run, call.type === "faceoff" ? call.takerId : null);
  const view = makeView(filmCamera(still, vp), vp);
  const mine = callStrokes(call, still, scene);
  const better = best === null ? [] : callStrokes(best, still, scene);
  const apart = sameEnd(mine, better) ? LINE_FT * 1.1 : 0;
  paintTable(ctx, view, scene);
  paintCall(ctx, view, better, CALL_INK.best, true, apart);
  paintCall(ctx, view, mine, CALL_INK.yours, false, -apart);
  paintAction(ctx, view, scene);
  // A skate often ends right behind a defender: its arrowhead goes on top so the call is never hidden.
  if (best?.type === "skate") better.forEach((s) => paintStroke(ctx, view, s, CALL_INK.best, true, apart, "only"));
  if (call.type === "skate") mine.forEach((s) => paintStroke(ctx, view, s, CALL_INK.yours, false, -apart, "only"));
}
