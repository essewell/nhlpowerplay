/**
 * Where everybody stands at a pause. In the offensive zone the engine places the men, on a named spot or where a drawn
 * line left them; for a draw or a rush it only knows the situation, so those line-ups are ours (illustrative, not engine facts).
 * Pure. O(skaters) per call. Coordinates: engine feet.
 */
import { FACEOFF_DOTS, OZ_SPOTS, type SpotName } from "@powerplay/engine/constants.ts";
import type { PpSpot } from "@powerplay/engine/formation.ts";
import type { Vec2 } from "@powerplay/engine/likelihood.ts";
import { toIce } from "@powerplay/engine/path.ts";
import type { RunState } from "@powerplay/engine/sim-types.ts";

export interface Layout {
  men: Map<number, Vec2>;
  kill: Vec2[];
  goalie: { y: number; late: number };
  puck: Vec2;
  /** PP man holding the puck, or null (a draw). */
  carrier: number | null;
  up: "zone" | "rush" | "draw";
}

export const GOALIE_X = 85.3;
/** The net-front man stands beside the goalie, not inside him. */
const NET_FRONT_SIDE_FT = 7;
/** Where the puck sits off a man's peg when it is on his blade. */
const BLADE = { x: -0.6, y: 5.2 } as const;

/** Feet, taker first; then two wings, then the back men. Relative to the dot. */
const DRAW = [{ x: -5.5, y: 0 }, { x: -3, y: 15 }, { x: -3, y: -15 }, { x: -25, y: 12 }, { x: -25, y: -12 }, { x: -33, y: 0 }] as const;
const DRAW_KILL = [{ x: 5.5, y: 0 }, { x: 6, y: 13 }, { x: 6, y: -13 }, { x: 17, y: -4 }, { x: 15, y: 9 }] as const;
const RUSH = [{ x: 2, y: 0 }, { x: 10, y: 27 }, { x: 10, y: -27 }, { x: -12, y: 13 }, { x: -12, y: -13 }, { x: -24, y: 2 }] as const;
export const RUSH_KILL = [{ x: 33, y: 9 }, { x: 33, y: -9 }, { x: 47, y: 17 }, { x: 47, y: -17 }, { x: 58, y: 0 }] as const;

export const spotFeet = (spot: SpotName): Vec2 => {
  const p = OZ_SPOTS[spot];
  if (spot === "net_front") return { x: p.x - 1, y: NET_FRONT_SIDE_FT };
  return offBoards(p);
};
/** Keep big tin men off the boards they would otherwise stand inside. */
const offBoards = (p: Vec2): Vec2 => ({ x: p.x, y: Math.max(-35, Math.min(35, p.y)) });
/** Where one of your men stands in the zone. */
export const manFeet = (x: PpSpot): Vec2 => (x.at === undefined ? spotFeet(x.spot) : offBoards(x.at));

/** Shooting side by where he stands: the blade opens to the middle. True = blade to screen left when seen from behind. */
export const bladeLeft = (p: Vec2): boolean => p.y < -1;
export const bladeAt = (p: Vec2, left = bladeLeft(p)): Vec2 => ({ x: p.x + BLADE.x, y: p.y + (left ? BLADE.y : -BLADE.y) });

const keepOn = (p: Vec2): Vec2 => ({ x: Math.min(88, p.x), y: Math.max(-36, Math.min(36, p.y)) });

/** Everybody's place for a state the player is looking at. */
export function layoutOf(s: Pick<RunState, "phase" | "ppSpots" | "pkPos" | "carrier" | "puck" | "goalie">, taker?: number): Layout {
  const goalie = { y: s.goalie.y, late: s.goalie.late };
  const ids = s.ppSpots.map((x) => x.id);
  const carrier = s.carrier.kind === "pp" ? s.carrier.id : null;
  const lead = taker ?? carrier;
  const order = lead === null || !ids.includes(lead) ? ids : [lead, ...ids.filter((id) => id !== lead)];
  if (s.phase.kind === "faceoff") {
    const dot = FACEOFF_DOTS[s.phase.dot];
    const at = (p: Vec2): Vec2 => keepOn({ x: dot.x + p.x, y: dot.y + p.y });
    return {
      men: new Map(order.flatMap((id, i) => { const p = DRAW[i]; return p === undefined ? [] : [[id, at(p)] as const]; })),
      kill: s.pkPos.flatMap((_, i) => { const p = DRAW_KILL[i]; return p === undefined ? [] : [at(p)]; }),
      goalie, puck: { x: dot.x, y: dot.y }, carrier: null, up: "draw",
    };
  }
  if (s.phase.kind === "zone_entry" || s.phase.kind === "breakout") {
    const men = new Map(order.flatMap((id, i) => { const p = RUSH[i]; return p === undefined ? [] : [[id, { x: p.x, y: p.y }] as const]; }));
    const holder = carrier === null ? undefined : men.get(carrier);
    return {
      men, kill: s.pkPos.flatMap((_, i) => { const p = RUSH_KILL[i]; return p === undefined ? [] : [{ x: p.x, y: p.y }]; }),
      goalie, puck: holder === undefined ? { x: 0, y: 0 } : bladeAt(holder), carrier, up: "rush",
    };
  }
  const men = new Map(s.ppSpots.map((x) => [x.id, manFeet(x)] as const));
  const holder = carrier === null ? undefined : men.get(carrier);
  return {
    men, kill: clearOf(s.pkPos.map((p) => ({ x: p.x, y: p.y })), [...men.values()]),
    goalie, puck: holder === undefined ? { ...s.puck } : bladeAt(holder), carrier, up: "zone",
  };
}

const MIN_GAP_FT = 6.5;
/** Nudge defenders off your men so no two pegs overlap (drawing only; odds use the engine's own positions). O(D x S). */
function clearOf(kill: Vec2[], men: readonly Vec2[]): Vec2[] {
  return kill.map((k, i) => {
    let p = k;
    for (let pass = 0; pass < 3; pass++) {
      for (const m of [...men, ...kill.slice(0, i), { x: GOALIE_X, y: 0 }]) {
        const dx = p.x - m.x, dy = p.y - m.y, d = Math.hypot(dx, dy);
        if (d >= MIN_GAP_FT) continue;
        const ux = d < 0.01 ? 0 : dx / d, uy = d < 0.01 ? (i % 2 === 0 ? 1 : -1) : dy / d;
        p = { x: m.x + ux * MIN_GAP_FT, y: m.y + uy * MIN_GAP_FT };
      }
    }
    return toIce({ x: p.x, y: Math.max(-38, Math.min(38, p.y)) });
  });
}
