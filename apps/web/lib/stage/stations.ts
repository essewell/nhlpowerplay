/**
 * Where the camera stands, by name, fitted to whatever frame it is given. The choreographer only names stations, so
 * one timeline plays on a phone and on a wide desktop. Pure, O(1).
 */
import type { Vec2 } from "@powerplay/engine/likelihood.ts";
import { makeView, project, type Camera, type Viewport } from "./camera.ts";
import { GOAL } from "./net-art.ts";

export type Station =
  | { at: "bench" }
  /** Pushed in a touch on the man with the puck. */
  | { at: "pause"; on: Vec2 }
  | { at: "rush" }
  | { at: "draw"; on: Vec2 }
  /** Low, down the shooter's line, the goal mouth filling the frame. */
  | { at: "shooter"; on: Vec2 }
  /** From behind the glass above the net, looking out: the replay. */
  | { at: "goal"; on: Vec2 };

const WIDE = 1.25;
/** The widest thing that must stay in frame at that depth. */
function fit(cam: Camera, vp: Viewport, x: number, halfW: number): Camera {
  const view = makeView(cam, vp);
  const focal = (vp.w / 2 / halfW) * (view.focal / project(view, x, 0).s);
  return { ...cam, fov: Math.max(cam.fov, (2 * Math.atan(vp.h / 2 / focal) * 180) / Math.PI) };
}

/** Every shot is aimed from the same distance on the shooter's own angle, so the five targets never change size. */
const SHOOTER_DIST_FT = 31;
/** Past this angle off the middle the goal mouth is a sliver, so the camera cheats back toward the front. */
const SHOOTER_MAX_ANGLE = 0.72;
/** In tight, a step sideways would swing the camera round the post: aim as if from this far out. */
const SHOOTER_MIN_OUT_FT = 16;
const MOUTH_SHARE = 0.56;
const shooterAngle = (on: Vec2): number =>
  Math.max(-SHOOTER_MAX_ANGLE, Math.min(SHOOTER_MAX_ANGLE, Math.atan2(-on.y, Math.max(SHOOTER_MIN_OUT_FT, GOAL.x - on.x))));
/** Where the eye is on the ice when a shot from `on` is watched from behind it. The same on every frame shape. O(1). */
export function shooterEye(on: Vec2): Vec2 {
  const a = shooterAngle(on);
  return { x: GOAL.x - Math.cos(a) * SHOOTER_DIST_FT, y: -Math.sin(a) * SHOOTER_DIST_FT };
}

export function cameraFor(s: Station, vp: Viewport): Camera {
  const wide = vp.w / Math.max(1, vp.h) >= WIDE;
  switch (s.at) {
    case "bench":
      return wide ? fit({ pos: { x: -40, y: 0, z: 72 }, look: { x: 61, y: 0, z: 2 }, fov: 30 }, vp, 55, 46)
        : fit({ pos: { x: -40, y: 0, z: 100 }, look: { x: 60, y: 0, z: 3 }, fov: 30 }, vp, 54, 43);
    case "pause": {
      const b = cameraFor({ at: "bench" }, vp);
      return { pos: { x: b.pos.x + 3, y: s.on.y * 0.06, z: b.pos.z - 2 }, look: { x: b.look.x, y: s.on.y * 0.06, z: b.look.z }, fov: b.fov };
    }
    case "draw": {
      if (s.on.x > 25) {
        const b = cameraFor({ at: "bench" }, vp);
        return { pos: { x: b.pos.x + 8, y: s.on.y * 0.3, z: b.pos.z - 12 }, look: { x: 62, y: s.on.y * 0.3, z: 2 }, fov: b.fov * 0.95 };
      }
      return cameraFor({ at: "rush" }, vp);
    }
    case "rush":
      return wide ? fit({ pos: { x: -92, y: 0, z: 78 }, look: { x: 24, y: 0, z: 0 }, fov: 30 }, vp, 4, 47)
        : fit({ pos: { x: -84, y: 0, z: 100 }, look: { x: 25, y: 0, z: 0 }, fov: 30 }, vp, 4, 44);
    case "shooter": {
      const angle = shooterAngle(s.on), dist = SHOOTER_DIST_FT;
      const pos = { ...shooterEye(s.on), z: 8.5 };
      const mouth = (vp.w * MOUTH_SHARE) / (2 * GOAL.halfW * Math.cos(angle * 0.8));
      const tall = (vp.h * 0.43) / GOAL.h;
      const fov = (2 * Math.atan(vp.h / 2 / (Math.min(mouth, tall) * dist)) * 180) / Math.PI;
      return { pos, look: { x: GOAL.x, y: 0, z: GOAL.h * 0.78 }, fov };
    }
    case "goal":
      return fit({ pos: { x: 74, y: s.on.y > 0 ? 17 : -17, z: 9 }, look: { x: 87, y: 0, z: 2.6 }, fov: 38 }, vp, 87, 9);
  }
}
