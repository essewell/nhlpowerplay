/**
 * Positions for the discrete-event power-play simulation: PP skaters on named OZ spots, PK
 * defenders from templates shifted toward the puck.
 * Stateless and pure: safe in Web Workers and on the server. Fully deterministic, no randomness
 * here (same inputs => same outputs, bit for bit). Expected bad input returns Result, never throws.
 * Coordinates: feet, attacking +x, net at NET, y > 0 = attacking team's left (see constants.ts).
 */
import { KILL, NET, OZ_BOUNDS, OZ_SPOTS, PK, PK_TEMPLATES, PP_FORMATIONS } from "./constants.ts";
import type { KillStyle, PkTemplateName, PpSkaterCount, SpotName } from "./constants.ts";
import { dist, validPos } from "./likelihood.ts";
import type { Vec2 } from "./likelihood.ts";
import { err, ok } from "./result.ts";
import type { Result } from "./result.ts";
import type { PpFormationName, PpRole, RunInput, RunState } from "./sim-types.ts";

export type PpSpot = RunState["ppSpots"][number];
export type FormationSide = "left" | "right";

/** Compile-time check that the constants table covers exactly the formation names in sim-types. */
const FORMATIONS: Record<PpFormationName, Record<PpSkaterCount, readonly SpotName[]>> = PP_FORMATIONS;

/** PK skater count -> template. 5 PK only happens against a 6-skater PP (goalie pulled); 4 PK depends on the kill style. */
const templateFor = (pkCount: number, style: KillStyle): PkTemplateName | undefined =>
  pkCount === 3 ? "triangle" : pkCount === 4 ? KILL[style].SHAPE_4 : pkCount === 5 ? "five" : undefined;

/** O(1). True for the PP skater counts the formation tables cover. */
export function isSkaterCount(n: number): n is PpSkaterCount {
  return n === 4 || n === 5 || n === 6;
}

function isSpotName(s: string): s is SpotName {
  return Object.hasOwn(OZ_SPOTS, s);
}

/** O(1). Coordinates of a named spot, as a fresh object. */
export function spotPos(spot: SpotName): Vec2 {
  const p = OZ_SPOTS[spot];
  return { x: p.x, y: p.y };
}

/** O(1). Where a man actually stands: where his line left him, else his named spot. A fresh object. */
export const posOf = (x: PpSpot): Vec2 => (x.at === undefined ? spotPos(x.spot) : { x: x.at.x, y: x.at.y });

/** O(1). Mirror a spot across the rink's long axis ("half_wall_left" <-> "half_wall_right"); centre spots map to themselves. */
export function mirrorSpot(spot: SpotName): SpotName {
  const flipped = spot.endsWith("_left") ? spot.replace(/_left$/, "_right")
    : spot.endsWith("_right") ? spot.replace(/_right$/, "_left") : spot;
  return isSpotName(flipped) ? flipped : spot;
}

/**
 * O(n). The ordered spot list of a formation for `n` skaters; only "overload" depends on `side`
 * (its table is written for the left, the right side is the mirror image).
 */
export function formationSpots(formation: PpFormationName, n: number, side: FormationSide = "left"): Result<SpotName[]> {
  if (!Object.hasOwn(FORMATIONS, formation)) return err(`unknown PP formation ${String(formation)}`);
  if (side !== "left" && side !== "right") return err(`unknown formation side ${String(side)}`);
  if (!isSkaterCount(n)) return err(`PP formation needs 4, 5 or 6 skaters, got ${n}`);
  const spots = [...FORMATIONS[formation][n]];
  return ok(formation === "overload" && side === "right" ? spots.map(mirrorSpot) : spots);
}

/** Suitability of a skater for a spot; larger is better. */
export type SpotFit = (id: number, spot: SpotName) => number;

/** O(1). The job done from a spot. */
export function roleOf(spot: SpotName): PpRole {
  if (spot.startsWith("point_")) return "point";
  if (spot === "bumper_slot" || spot === "slot") return "bumper";
  return spot === "net_front" || spot.startsWith("goal_line_") ? "net" : "flank"; // behind the net is a passer's office
}

/** O(S). Fit function from the roster, or undefined when no skater carries one (then input order decides). */
export function fitOf(input: RunInput): SpotFit | undefined {
  const by = new Map(input.pp.skaters.map((s) => [s.id, s.fit]));
  return input.pp.skaters.some((s) => s.fit !== undefined) ? (id, spot) => by.get(id)?.[roleOf(spot)] ?? 0 : undefined;
}

/**
 * Order `ids` so that ids[i] on spots[i] maximises total fit; ties keep the earlier order (deterministic).
 * O(n! x n) for n <= 6 (720 orders at most).
 */
function bestOrder(ids: readonly number[], spots: readonly SpotName[], fit: SpotFit): number[] {
  let best: number[] = [...ids], bestScore = -Infinity;
  const walk = (head: number[], rest: readonly number[], score: number): void => {
    if (rest.length === 0) {
      if (score > bestScore) { best = head; bestScore = score; }
      return;
    }
    const spot = spots[head.length];
    for (const id of rest) {
      walk([...head, id], rest.filter((x) => x !== id), score + (spot === undefined ? 0 : Math.round(fit(id, spot) * FIT_QUANTUM)));
    }
  };
  walk([], ids, 0);
  return best;
}
/** Fits are compared as integers so every JS engine picks the same line-up. */
const FIT_QUANTUM = 1000;

function checkIds(skaterIds: readonly number[]): Result<Set<number>> {
  const seen = new Set<number>();
  for (const id of skaterIds) {
    if (!Number.isInteger(id)) return err(`invalid skater id ${id}`);
    if (seen.has(id)) return err(`duplicate skater id ${id}`);
    seen.add(id);
  }
  return ok(seen);
}

/**
 * O(n) for n skaters. Assign the formation's spot list for that skater count: the carrier gets the
 * first (default puck-carrier) spot, the others take the remaining spots in input order.
 * `side` only matters for "overload" (default "left"). With `fit`, everyone (the carrier included) goes where he
 * suits the formation best instead.
 */
export function placePp(skaterIds: number[], formation: PpFormationName, carrierId: number,
  side: FormationSide = "left", fit?: SpotFit): Result<PpSpot[]> {
  const n = skaterIds.length;
  const spots = formationSpots(formation, n, side);
  if (!spots.ok) return spots;
  const seen = checkIds(skaterIds);
  if (!seen.ok) return seen;
  if (!seen.value.has(carrierId)) return err(`carrier ${carrierId} is not among the PP skaters`);
  const order = fit !== undefined ? bestOrder(skaterIds, spots.value, fit)
    : [carrierId, ...skaterIds.filter((id) => id !== carrierId)];
  const out: PpSpot[] = [];
  for (let i = 0; i < n; i++) {
    const id = order[i], spot = spots.value[i];
    if (id === undefined || spot === undefined) return err(`formation ${formation} has no spot ${i} for ${n} skaters`);
    out.push({ id, spot });
  }
  return ok(out);
}

/**
 * O(n^2) for n <= 6. Like placePp, but some skaters are pinned to exact spots (zone-entry landings).
 * A pin on a spot the formation uses simply takes that spot; a pin elsewhere takes the place of the
 * formation spot nearest to it. Everyone else fills the remaining formation spots in input order.
 * Pins need distinct skaters (all on the ice) and distinct spots.
 */
export function placePpPinned(skaterIds: number[], formation: PpFormationName, side: FormationSide,
  pins: readonly PpSpot[], fit?: SpotFit): Result<PpSpot[]> {
  const spots = formationSpots(formation, skaterIds.length, side);
  if (!spots.ok) return spots;
  const seen = checkIds(skaterIds);
  if (!seen.ok) return seen;
  const pinIds = new Set<number>(), pinSpots = new Set<SpotName>();
  for (const p of pins) {
    if (!seen.value.has(p.id)) return err(`pinned skater ${p.id} is not among the PP skaters`);
    if (!isSpotName(p.spot)) return err(`unknown spot ${String(p.spot)}`);
    if (pinIds.has(p.id)) return err(`skater ${p.id} pinned twice`);
    if (pinSpots.has(p.spot)) return err(`spot ${p.spot} pinned twice`);
    pinIds.add(p.id);
    pinSpots.add(p.spot);
  }
  const free = spots.value.filter((sp) => !pinSpots.has(sp));
  for (const p of pins) {
    if (spots.value.includes(p.spot)) continue;
    // Pinned outside the formation: the nearest unclaimed formation spot is vacated for it.
    let best = -1, bestD = Infinity;
    free.forEach((sp, i) => {
      const d = dist(spotPos(sp), spotPos(p.spot));
      if (d < bestD) { best = i; bestD = d; }
    });
    if (best < 0) return err("no formation spot left to vacate for a pinned skater");
    free.splice(best, 1);
  }
  const loose = skaterIds.filter((id) => !pinIds.has(id));
  const order = fit === undefined ? loose : bestOrder(loose, free, fit);
  const out: PpSpot[] = [];
  for (const id of skaterIds) {
    const pin = pins.find((p) => p.id === id);
    const spot = pin !== undefined ? pin.spot : free[order.indexOf(id)];
    if (spot === undefined) return err("formation has fewer free spots than unpinned skaters");
    out.push({ id, spot });
  }
  return ok(out);
}

/**
 * O(n). Put the carrier on `spot`. If a teammate already holds it, the teammate swaps to the
 * carrier's old spot. Returns a new array in the same order; the input is not mutated.
 */
export function moveCarrierTo(spots: readonly PpSpot[], carrierId: number, spot: SpotName): Result<PpSpot[]> {
  if (!isSpotName(spot)) return err(`unknown spot ${String(spot)}`);
  const ids = new Set<number>();
  for (const s of spots) {
    if (ids.has(s.id)) return err(`duplicate skater id ${s.id}`);
    ids.add(s.id);
  }
  const carrier = spots.find((s) => s.id === carrierId);
  if (carrier === undefined) return err(`carrier ${carrierId} is not among the PP skaters`);
  return ok(spots.map((s) => {
    if (s.id === carrierId) return { id: s.id, spot };
    if (s.spot === spot) return { ...carrier, id: s.id };
    return { ...s };
  }));
}

/** O(n). Id of the PP skater whose spot is nearest `point`; exact ties go to the lowest id. */
export function nearestPp(spots: readonly PpSpot[], point: Vec2): Result<number> {
  if (!validPos(point)) return err("non-finite point");
  let best: { id: number; d: number } | null = null;
  for (const s of spots) {
    if (!isSpotName(s.spot)) return err(`unknown spot ${String(s.spot)}`);
    const d = dist(posOf(s), point);
    if (best === null || d < best.d || (d === best.d && s.id < best.id)) best = { id: s.id, d };
  }
  if (best === null) return err("no PP skaters");
  return ok(best.id);
}

/** O(1). Clamp a point into the offensive zone rectangle. */
function clampToZone(p: Vec2): Vec2 {
  return {
    x: Math.min(OZ_BOUNDS.X_MAX, Math.max(OZ_BOUNDS.X_MIN, p.x)),
    y: Math.min(OZ_BOUNDS.Y_ABS_MAX, Math.max(-OZ_BOUNDS.Y_ABS_MAX, p.y)),
  };
}

/** O(k). The template slid toward the puck. */
function shifted(name: PkTemplateName, k: number, puck: Vec2): Vec2[] {
  const shiftX = k * (puck.x - PK.ANCHOR.x), shiftY = k * (puck.y - PK.ANCHOR.y);
  return PK_TEMPLATES[name].map((o) => ({ x: PK.ANCHOR.x + o.x + shiftX, y: PK.ANCHOR.y + o.y + shiftY }));
}

/**
 * O(k). Puck behind the net: nobody leaves the front to chase it, except a press, which sends its nearest man round
 * the post on the puck's side.
 */
function pkBehind(puck: Vec2, pkCount: number, style: KillStyle): Result<Vec2[]> {
  const name = templateFor(pkCount, style);
  if (name === undefined) return err(`PK needs 3, 4 or 5 skaters, got ${pkCount}`);
  const pos = shifted(name, KILL[style].SHIFT_K, { x: PK.BEHIND_X, y: puck.y * PK.BEHIND_Y_SHARE });
  if (style === "press") {
    let nearest = 0;
    pos.forEach((p, i) => { if (dist(p, puck) < dist(pos[nearest] ?? p, puck)) nearest = i; });
    pos[nearest] = { x: puck.x, y: puck.y + (puck.y >= 0 ? 1 : -1) * KILL.press.GAP_FT };
  }
  return ok(pos.map(clampToZone));
}

/**
 * O(k) for k defenders. PK positions for a puck location once the kill has settled:
 *  1. template (3 -> triangle, 4 -> KILL[style].SHAPE_4, 5 -> "five" = box + one on the anchor) placed at
 *     PK.ANCHOR + offset + SHIFT_K * (puck - PK.ANCHOR);
 *  2. the defender nearest the puck (ties: lowest index) moves to GAP_FT from the puck
 *     along the puck->NET line (puck exactly on NET: straight out from the net toward the blue line);
 *  3. everything is clamped into the offensive zone (OZ_BOUNDS).
 * With the puck behind the goal line the box packs in front instead (pkBehind).
 * Output order is the template order, independent of the puck. Pucks outside the zone are allowed.
 */
export function pkPositions(puck: Vec2, pkCount: number, style: KillStyle = "box"): Result<Vec2[]> {
  if (!validPos(puck)) return err("non-finite puck position");
  if (!Object.hasOwn(KILL, style)) return err(`unknown kill style ${String(style)}`);
  const { GAP_FT, SHIFT_K } = KILL[style];
  if (puck.x > NET.x) return pkBehind(puck, pkCount, style);
  const name = templateFor(pkCount, style);
  if (name === undefined) return err(`PK needs 3, 4 or 5 skaters, got ${pkCount}`);
  const pos = shifted(name, SHIFT_K, puck);

  let nearest = -1, nearestD = Infinity;
  pos.forEach((p, i) => {
    const d = dist(p, puck);
    if (d < nearestD) { nearest = i; nearestD = d; }
  });
  const toNet = dist(puck, NET);
  // Unit vector puck -> net; on the net itself, face back out toward the blue line (-x).
  const ux = toNet > 0 ? (NET.x - puck.x) / toNet : -1;
  const uy = toNet > 0 ? (NET.y - puck.y) / toNet : 0;
  const pressured = pos.map((p, i) => (i === nearest
    ? { x: puck.x + GAP_FT * ux, y: puck.y + GAP_FT * uy }
    : p));
  return ok(pressured.map(clampToZone));
}
