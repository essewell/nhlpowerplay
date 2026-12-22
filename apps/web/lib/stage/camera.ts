/**
 * Perspective camera for the tin rink. World = engine feet: +x toward the attacking net, +y the attacking
 * team's left, +z up. The camera looks up-ice, so +y is screen left and the net is at the top.
 * Pure maths, no DOM, no state: runs in node tests and in the browser. Every function is O(1).
 */
export interface Vec3 { x: number; y: number; z: number }
export interface Camera {
  pos: Vec3;
  look: Vec3;
  /** Vertical field of view in degrees. */
  fov: number;
}
export interface Viewport { w: number; h: number }
/** Screen point; `s` is pixels per foot at that depth (<= 0: behind the camera). */
export interface Projected { x: number; y: number; s: number }

/** Precomputed basis for one camera + viewport. */
export interface View {
  cam: Camera;
  vp: Viewport;
  right: Vec3;
  up: Vec3;
  fwd: Vec3;
  focal: number;
}

const DEG = Math.PI / 180;
/** Points closer than this (ft) are clamped to the near plane so lines never flip through the lens. */
export const NEAR_FT = 1;

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x,
});
const norm = (a: Vec3): Vec3 => {
  const l = Math.sqrt(dot(a, a)) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

export function makeView(cam: Camera, vp: Viewport): View {
  const fwd = norm(sub(cam.look, cam.pos));
  const right = norm(cross(fwd, { x: 0, y: 0, z: 1 }));
  const up = cross(right, fwd);
  return { cam, vp, right, up, fwd, focal: vp.h / 2 / Math.tan((cam.fov * DEG) / 2) };
}

export function project(v: View, x: number, y: number, z = 0): Projected {
  const d = { x: x - v.cam.pos.x, y: y - v.cam.pos.y, z: z - v.cam.pos.z };
  const depth = Math.max(NEAR_FT, dot(d, v.fwd));
  const s = v.focal / depth;
  return { x: v.vp.w / 2 + dot(d, v.right) * s, y: v.vp.h / 2 - dot(d, v.up) * s, s };
}

/** Depth along the view direction (ft); larger is farther. Painter's order for sprites. */
export const depthOf = (v: View, x: number, y: number, z = 0): number =>
  dot({ x: x - v.cam.pos.x, y: y - v.cam.pos.y, z: z - v.cam.pos.z }, v.fwd);

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });
export const mixCamera = (a: Camera, b: Camera, t: number): Camera =>
  ({ pos: lerp3(a.pos, b.pos, t), look: lerp3(a.look, b.look, t), fov: lerp(a.fov, b.fov, t) });
