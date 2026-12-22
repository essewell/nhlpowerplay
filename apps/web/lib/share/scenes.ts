/**
 * Still pictures of the table: the home poster, the end of a run, a saved pause for the film room, and a call
 * painted on the ice. Pure: builds Scene data for lib/stage and draws with it; no clock, no state, no randomness.
 * Who stands where is never decided here: the engine places the men (placePp with their role fit), lib/stage/layout
 * turns spots into feet and choreo's stillScene poses them, so a still always matches the live table.
 * Complexity: O(skaters! x skaters) once for a poster's line-up (skaters <= 6), O(skaters) per scene, O(segments) per call.
 */
import { fitOf, formationSpots, pkPositions, placePp, spotPos, type PpSpot } from "@powerplay/engine/formation.ts";
import type { Vec2 } from "@powerplay/engine/likelihood.ts";
import { entryLanding } from "@powerplay/engine/sim.ts";
import type { Call, FaceoffDot, Phase, RunInput } from "@powerplay/engine/sim-types.ts";
import { goalieFor, setPlayTarget } from "@powerplay/engine/tempo.ts";
import type { PauseStill, RunSnapshot, ScenarioView } from "../contracts.ts";
import { DEFAULT_FORMATION } from "../play/formations.ts";
import { makeView, project, type Camera, type View, type Viewport } from "../stage/camera.ts";
import { stillScene, type StageState } from "../stage/choreo.ts";
import { kitsFor } from "../stage/kits.ts";
import { GOALIE_X, spotFeet } from "../stage/layout.ts";
import { GOAL } from "../stage/net-art.ts";
import type { Ctx } from "../stage/paint.ts";
import { PAINT } from "../stage/paint.ts";
import { paintAction, paintTable, type Scene } from "../stage/scene.ts";
import { GRADE_FACE } from "./grade-art.ts";

/** What has to be in the picture: from the near peg to the top of the farthest thing, feet. `maxTilt` in radians. */
interface Shot { nearX: number; top: { x: number; z: number }; maxTilt: number }
const SHOTS = {
  /** The point man to the goal lamp, with the crowd behind it. */
  poster: { nearX: 29, top: { x: 103, z: 15 }, maxTilt: 0.64 },
  /** No crowd: higher, so the calls read like a diagram. */
  film: { nearX: 28, top: { x: 91, z: 12 }, maxTilt: 0.9 },
  /** The last man back to the far net. */
  rush: { nearX: -27, top: { x: 91, z: 9 }, maxTilt: 0.7 },
} as const satisfies Record<string, Shot>;

/** Set by eye at 390, 768 and 1440 px. Half-widths are feet of ice at the half walls (HALF_WALL_X), tilt is radians. */
const LENS = {
  HALF_WALL_X: 58, HALF_W: 41, HALF_W_MAX: 58, WIDEN: 10, FROM_ASPECT: 1.3, MARGIN: 0.95, MIN_TILT: 0.27,
  MIN_DIST: 320, MAX_DIST: 700, CROWD_X: 104, CROWD_HALF_W: 61,
} as const;

/**
 * Stills are shot from far back through a long lens, so the net and the men behind it stand as tall as the men in front.
 * The camera tilts down until the shot fills the height, and backs off until the printed crowd reaches both edges. O(1).
 */
function longLens(shot: Shot, vp: Viewport): Camera {
  const L = LENS, aspect = vp.w / Math.max(1, vp.h);
  const halfW = Math.min(L.HALF_W_MAX, L.HALF_W + L.WIDEN * Math.max(0, aspect - L.FROM_ASPECT));
  const run = shot.top.x - shot.nearX, height = ((2 * halfW) / aspect) * L.MARGIN;
  // height = run sin(tilt) + top.z cos(tilt), solved for tilt.
  const tilt = Math.max(L.MIN_TILT, Math.min(shot.maxTilt, Math.asin(Math.min(1, height / Math.hypot(run, shot.top.z))) - Math.atan2(shot.top.z, run)));
  const sin = Math.sin(tilt), cos = Math.cos(tilt);
  const dist = Math.max(L.MIN_DIST, Math.min(L.MAX_DIST, ((L.CROWD_X - L.HALF_WALL_X) * cos) / Math.max(0.01, L.CROWD_HALF_W / halfW - 1)));
  const x = (shot.nearX + shot.top.x + shot.top.z / Math.tan(tilt)) / 2;
  const cam: Camera = { pos: { x: x - cos * dist, y: 0, z: sin * dist }, look: { x, y: 0, z: 0 }, fov: 1 };
  const view = makeView(cam, vp);
  const focal = (vp.w / 2 / halfW) * (view.focal / project(view, L.HALF_WALL_X, 0).s);
  return { ...cam, fov: (2 * Math.atan(vp.h / 2 / focal) * 180) / Math.PI };
}
export const posterCamera = (vp: Viewport): Camera => longLens(SHOTS.poster, vp);

/** Anything that has a scenario and its engine input: a loaded Daily or a run. */
export interface Roster { scenario: ScenarioView; input: RunInput }

export const numberText = (n: number | null): string => (n === null ? "" : String(n));
const poser = (run: Roster | null) => ({
  numberOf: (id: number): string => numberText(run?.scenario.players[id]?.number ?? null),
  gloveRight: run?.input.pk.goalie.catchesLeft ?? true,
  kits: kitsFor(run?.scenario ?? null),
});

const BLANK_IDS = [1, 2, 3, 4, 5];
const BLANK_PK = 4;

/** The starting line-up the engine would send out for the draw, once it is set up. Nobody (an empty table) if it cannot. */
function lineUp(run: Roster | null): PpSpot[] {
  if (run === null) {
    const spots = formationSpots(DEFAULT_FORMATION, BLANK_IDS.length);
    return spots.ok ? spots.value.map((spot, i) => ({ id: BLANK_IDS[i] ?? i, spot })) : [];
  }
  const { input, scenario } = run;
  const ids = input.pp.skaters.slice(0, scenario.strength.pp).map((s) => s.id);
  const placed = placePp(ids, input.settings.formation, ids[0] ?? 0, "left", fitOf(input));
  return placed.ok ? placed.value : [];
}

/** In a still, men turn half as far toward the puck as on the live table: nobody stands edge-on, so numbers can be read. */
const STILL_TURN = 0.5;
const squared = (s: Scene): Scene =>
  ({ ...s, men: s.men.map((m) => ({ ...m, turn: m.turn * STILL_TURN })), goalie: { ...s.goalie, turn: s.goalie.turn * STILL_TURN } });

/**
 * The home poster: the men set up in their power play with the numbers they wore, the puck with the man who runs it,
 * the kill pressing his way, whatever its real style: that shape leaves the net and every number in view. `run` null (still loading) is the same table with blank shirts. O(skaters) after the line-up.
 */
export function posterScene(run: Roster | null): Scene {
  const ppSpots = lineUp(run), lead = ppSpots[0];
  const puck = lead === undefined ? { x: 0, y: 0 } : spotPos(lead.spot);
  const pk = pkPositions(puck, run?.scenario.strength.pk ?? BLANK_PK, "press");
  return squared(stillScene({
    phase: { kind: "decision" }, ppSpots, pkPos: pk.ok ? pk.value : [], puck, goalie: goalieFor(puck, null),
    carrier: lead === undefined ? { kind: "loose" } : { kind: "pp", id: lead.id },
  }, poser(run)));
}

/** Is this pause up ice (centre draw, rush, breakout)? Those are seen from further back. O(1). */
export const isUpIce = (still: PauseStill): boolean =>
  still.phase === "zone_entry" || still.phase === "breakout" || (still.phase === "faceoff" && still.puck.x < 25);

/** Camera for a saved pause in this frame. */
export const filmCamera = (still: PauseStill, vp: Viewport): Camera => longLens(isUpIce(still) ? SHOTS.rush : SHOTS.film, vp);

/** The dot a draw is on: the puck is lying on it. */
const dotAt = (p: Vec2): FaceoffDot => (p.x < 25 ? "centre" : p.y > 0 ? "oz_left" : "oz_right");
const phaseOf = (still: PauseStill): Phase =>
  still.phase === "faceoff" ? { kind: "faceoff", dot: dotAt(still.puck) }
    : still.phase === "ended" ? { kind: "decision" } : { kind: still.phase };

/** A saved pause as a scene, everybody where the table had him; `taker` puts that man on the dot. O(skaters). */
export function filmScene(still: PauseStill, run: Roster, taker: number | null = null): Scene {
  const s: StageState = {
    phase: phaseOf(still), pkPos: still.pkPos, puck: still.puck, goalie: still.goalie,
    ppSpots: [...still.ppSpots].sort((a, b) => Number(b.id === taker) - Number(a.id === taker)),
    carrier: still.carrierId === null ? { kind: "loose" } : { kind: "pp", id: still.carrierId },
  };
  return squared(stillScene(s, poser(run)));
}

export type Ending = "scored" | "held" | "shorthanded";

/** The table as the horn goes: lamp and house up if you scored, everybody quiet if you did not. */
export function endingScene(run: RunSnapshot, ending: Ending): Scene {
  const base = posterScene(run);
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

const CORNER_Y = { top_left: 3, bottom_left: 3, five_hole: 0, top_right: -3, bottom_right: -3 } as const;
const BLUE_X = 25;
/** layoutOf lists the taker or carrier first, then two wings, then the back men: the first back man trails a rush. */
const BACK_MAN = 3;

/** The path a call sends the puck along, in feet. Empty when the pause has nobody to start it. O(skaters). */
export function callStrokes(call: Call, still: PauseStill, scene: Scene): CallStroke[] {
  const mine = scene.men.filter((m) => m.kit === "you");
  const feet = (m: Vec2 | undefined): Vec2 | null => (m === undefined ? null : { x: m.x, y: m.y });
  const manAt = (id: number | null): Vec2 | null => feet(mine.find((k) => k.id === id));
  const start = manAt(still.carrierId) ?? feet(scene.puck ?? still.puck) ?? still.puck;
  switch (call.type) {
    case "pass": {
      const to = manAt(call.to);
      return to === null ? [] : [{ from: start, to, shot: false, toMan: true }];
    }
    case "skate":
      return [{ from: start, to: spotFeet(call.to), shot: false }];
    case "shoot":
      return [{ from: start, to: { x: GOAL.x, y: CORNER_Y[call.corner] }, shot: true }];
    case "set_play": {
      const spot = still.ppSpots.find((s) => s.id === still.carrierId)?.spot;
      const play = setPlayTarget(call.id, spot === undefined ? still.puck : spotPos(spot));
      if (play === null) return [];
      const via = spotFeet(play.spot);
      return [{ from: start, to: via, shot: false }, { from: via, to: { x: GOAL.x, y: CORNER_Y[play.corner] }, shot: true }];
    }
    case "faceoff": {
      const d = { x: still.puck.x, y: still.puck.y };
      if (call.target === "half_wall") return [{ from: d, to: { x: d.x - 14, y: d.y < 0 ? -36 : 36 }, shot: false }];
      const to = feet(mine[call.target === "point" ? BACK_MAN : BACK_MAN + 1] ?? mine[mine.length - 1]);
      return to === null ? [] : [{ from: d, to, shot: false, toMan: true }];
    }
    case "zone_entry": {
      // Where the engine lands each entry. The side only moves the dropper, who no longer has the puck.
      const land = entryLanding(call.method, call.lane ?? "middle", "left");
      const deep = spotFeet(land.trailer ?? land.carrier);
      if (call.method === "drop") {
        const trailer = feet(mine[BACK_MAN]) ?? start;
        return [{ from: start, to: trailer, shot: false }, { from: trailer, to: deep, shot: false }];
      }
      return [{ from: start, to: { x: BLUE_X, y: deep.y * 0.75 }, shot: false }, { from: { x: BLUE_X, y: deep.y * 0.75 }, to: deep, shot: false }];
    }
    case "breakout":
      return [{ from: start, to: { x: BLUE_X, y: call.method === "rim" ? 36 : call.method === "pass" ? 20 : 0 }, shot: false }];
  }
}

const PEG_CLEAR_FT = 3.4;
/** Coming toward the camera, a stroke stops above the receiver's helmet instead of hiding behind him. */
const HELMET_CLEAR_FT = 8;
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

/**
 * One coat of a stroke, in perspective like the rink's own lines. `grow` widens it for the keyline coat; `first` leaves
 * room for the man it starts from. O(length / dash).
 */
function paintStroke(ctx: Ctx, v: View, s: CallStroke, coat: { grow: number; fill: string }, o: { dashed: boolean; shift: number; first: boolean; head: "none" | "with" | "only" }): void {
  const dx = s.to.x - s.from.x, dy = s.to.y - s.from.y, len = Math.hypot(dx, dy);
  if (len < PEG_CLEAR_FT * 2) return;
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
    fillWorld(ctx, v, [at(a - grow, -w - grow), at(b + grow, -w - grow), at(b + grow, w + grow), at(a - grow, w + grow)], fill);
  }
  if (o.head !== "none") fillWorld(ctx, v, [at(stop - grow, -w * 2.6 - grow * 1.6), at(end + grow * 1.8, 0), at(stop - grow, w * 2.6 + grow * 1.6)], fill);
}

/** Yours is solid yellow, the better one is dashed green: line style and colour both carry it. */
export const CALL_INK = { yours: GRADE_FACE.close, best: GRADE_FACE.best } as const;

/** A whole call: every keyline first, then the paint, so a bend has no seam. `headOnly` repaints just the arrowhead. */
function paintCall(ctx: Ctx, v: View, strokes: readonly CallStroke[], color: string, dashed: boolean, shift: number, headOnly = false): void {
  for (const coat of [{ grow: KEYLINE_FT, fill: PAINT.ink as string }, { grow: 0, fill: color }]) {
    strokes.forEach((s, i) => {
      const last = i === strokes.length - 1;
      if (headOnly && !last) return;
      paintStroke(ctx, v, s, coat, { dashed, shift, first: i === 0, head: headOnly ? "only" : last ? "with" : "none" });
    });
  }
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
  if (best?.type === "skate") paintCall(ctx, view, better, CALL_INK.best, true, apart, true);
  if (call.type === "skate") paintCall(ctx, view, mine, CALL_INK.yours, false, -apart, true);
}
