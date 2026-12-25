/**
 * A drawn play in feet, for the table: the way every man goes and the lines to paint. Where everybody gets to is the
 * engine's answer (tempo.playMove); this only cuts the drawn lines there. Pure. O(men x corners).
 */
import { GOAL } from "./net-art.ts";
import { MOVE } from "@powerplay/engine/constants.ts";
import type { PpSpot } from "@powerplay/engine/formation.ts";
import { dist, type Vec2 } from "@powerplay/engine/likelihood.ts";
import { roundNet } from "@powerplay/engine/path.ts";
import type { MoveLine, Step, Then } from "@powerplay/engine/sim-types.ts";
import type { Played } from "@powerplay/engine/tempo.ts";
import { cornerAt } from "./corners.ts";
import { manFeet } from "./layout.ts";
import type { DrawnPlay } from "./scene.ts";
import { strokesThrough, type CallStroke } from "./strokes.ts";

/** Total length of a way (ft). O(P). */
export const wayLength = (way: readonly Vec2[]): number => way.slice(1).reduce((sum, p, i) => sum + dist(way[i] ?? p, p), 0);

/** The first `d` feet of a way. O(P). */
export function cutWay(way: readonly Vec2[], d: number): Vec2[] {
  const out = way.slice(0, 1);
  let left = d;
  for (const p of way.slice(1)) {
    const a = out[out.length - 1] ?? p, leg = dist(a, p);
    if (leg >= left) { if (leg > 0) out.push({ x: a.x + ((p.x - a.x) * left) / leg, y: a.y + ((p.y - a.y) * left) / leg }); return out; }
    out.push(p);
    left -= leg;
  }
  return out;
}

/** How far along a way the point nearest `p` is (ft), to a foot. O(length). */
export function nearestAlong(way: readonly Vec2[], p: Vec2): number {
  let best = 0, near = Infinity;
  for (let d = 0; d <= wayLength(way); d++) {
    const at = cutWay(way, d).at(-1) ?? p, e = dist(at, p);
    if (e < near) { near = e; best = d; }
  }
  return best;
}

/** Everybody who moves in the play, from where he stands on the table to where he gets to. */
export function waysOf(men: ReadonlyMap<number, Vec2>, before: readonly PpSpot[], play: Pick<Played, "spots" | "seconds">, lines: readonly MoveLine[], carrierId: number): Map<number, Vec2[]> {
  const out = new Map<number, Vec2[]>();
  for (const x of play.spots) {
    const from = men.get(x.id), line = lines.find((l) => l.id === x.id), was = before.find((s) => s.id === x.id), end = manFeet(x);
    if (from === undefined || was === undefined) continue;
    const moved = was.spot !== x.spot || was.at?.x !== x.at?.x || was.at?.y !== x.at?.y;
    if (line === undefined) { if (moved) out.set(x.id, [from, end]); continue; }
    const way = [from, ...line.path.map(([px, py]) => ({ x: px, y: py }))];
    // The puck sets the pace: a teammate gets as far as the time allows. The last step is onto his peg.
    out.set(x.id, [...(x.id === carrierId ? way : cutWay(way, play.seconds * MOVE.FREE_SPEED_FPS)).slice(0, -1), end]);
  }
  return out;
}

/**
 * Every line of a play, step after step: what each man skates, then what the man with the puck (`id` at first) does with
 * it. `men` is where they stand before the first step. O(steps x (men + corners)).
 */
export function playStrokes(steps: readonly Step[], id: number, men: ReadonlyMap<number, Vec2>): CallStroke[] {
  const ends = new Map(men);
  return steps.flatMap(({ lines: drawn, then }) => {
    const start = ends.get(id);
    const lines = drawn.flatMap((l) => {
      const from = ends.get(l.id), way = l.path.map(([x, y]) => ({ x, y })), end = way[way.length - 1];
      if (from === undefined || end === undefined) return [];
      ends.set(l.id, end);
      return strokesThrough([from, ...way], { ends: true });
    });
    const from = ends.get(id);
    if (then === undefined || start === undefined || from === undefined) return lines;
    const net = (at: Vec2, corner: string): CallStroke => ({ from: at, to: { x: GOAL.x, y: cornerAt(corner).y }, shot: true });
    const pass = (a: Vec2, b: Vec2, toMan = false): CallStroke[] => strokesThrough([a, ...roundNet(a, b), b], { ends: true, ...(toMan ? { toMan } : {}) });
    if (then.type === "shoot") return [...lines, net(from, then.corner)];
    const to = ends.get(then.to);
    if (to === undefined) return lines;
    if (then.type === "give_and_go") return [...lines, ...pass(start, to), ...pass(to, from), net(from, then.corner)];
    if (then.type === "one_timer") return [...lines, ...pass(from, to), net(to, then.corner)];
    id = then.to;
    return [...lines, ...pass(from, to, true)];
  });
}

/** The play as it is painted on the ice. */
export function paintedPlay(men: ReadonlyMap<number, Vec2>, ways: ReadonlyMap<number, readonly Vec2[]>, carrierId: number, then: Then | null): DrawnPlay {
  const place = (id: number): Vec2 | undefined => ways.get(id)?.at(-1) ?? men.get(id);
  const mine = ways.get(carrierId), from = place(carrierId);
  const net = (corner: string, at: Vec2) => ({ from: at, to: { x: GOAL.x, y: cornerAt(corner).y }, shot: true });
  const others = [...ways].flatMap(([id, way]) => (id === carrierId ? [] : strokesThrough(way, { ends: true })));
  if (then?.type === "give_and_go") {
    const start = men.get(carrierId), wall = place(then.to);
    if (mine === undefined || start === undefined || wall === undefined || from === undefined) return { puck: [], others, then: [] };
    const pass = (a: Vec2, b: Vec2) => strokesThrough([a, ...roundNet(a, b), b], { ends: true });
    return { puck: [], others: [...others, ...strokesThrough(mine, { ends: true })], then: [...pass(start, wall), ...pass(wall, from), net(then.corner, from)] };
  }
  const play = { puck: mine === undefined ? [] : strokesThrough(mine), others };
  if (then === null || from === undefined) return { ...play, then: [] };
  if (then.type === "shoot") return { ...play, then: [net(then.corner, from)] };
  const to = place(then.to);
  if (to === undefined) return { ...play, then: [] };
  const feed = strokesThrough([from, ...roundNet(from, to), to], { toMan: then.type === "pass", ends: true });
  return { ...play, then: then.type === "pass" ? feed : [...feed, net(then.corner, to)] };
}
