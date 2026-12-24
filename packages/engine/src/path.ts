/**
 * Lines on the ice: what a thumb drew, turned into a few corners in whole feet that a man can skate, and the geometry
 * the simulation reads off them. A line is stored and replayed exactly as `tidyLine` returns it, and the engine takes
 * nothing that `lineProblem` complains about, so the browser and the server always skate the same line.
 *
 * Stateless and pure. Only + - x / and Math.sqrt (exact on every JS engine), so replays agree to the bit.
 */
import { MOVE, NET, RINK, RIM } from "./constants.ts";
import { dist, validPos, type Vec2 } from "./likelihood.ts";
import type { Pt } from "./sim-types.ts";

const vec = (p: Pt): Vec2 => ({ x: p[0], y: p[1] });
/** Quarter circle over radius: the length of a rounded corner. */
const QUARTER = Math.PI / 2;
/** Half the straight part of the end boards, and where the side boards start to turn. */
const STRAIGHT_Y = RINK.Y_ABS_MAX + RINK.CORNER_MARGIN - RINK.CORNER_R;
const TURN_X = RINK.X_MAX + RINK.CORNER_MARGIN - RINK.CORNER_R;
const REACH_R = RINK.CORNER_R - RINK.CORNER_MARGIN;

/** O(1). Is this ice a man can stand on? */
export function onIce(p: Vec2): boolean {
  const y = Math.abs(p.y);
  if (!validPos(p) || p.x < RINK.X_MIN || p.x > RINK.X_MAX || y > RINK.Y_ABS_MAX || inNet(p)) return false;
  return p.x <= TURN_X || y <= STRAIGHT_Y || dist({ x: p.x, y }, { x: TURN_X, y: STRAIGHT_Y }) <= REACH_R;
}
const inNet = (p: Vec2): boolean => p.x > RINK.NET_X0 && p.x < RINK.NET_X1 && Math.abs(p.y) < RINK.NET_HALF_Y;

/** O(1). Does the straight line a -> b go through the net? (Liang-Barsky against the net's box; touching it is fine.) */
export function throughNet(a: Vec2, b: Vec2): boolean {
  let lo = 0, hi = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - RINK.NET_X0], [dx, RINK.NET_X1 - a.x], [-dy, a.y + RINK.NET_HALF_Y], [dy, RINK.NET_HALF_Y - a.y]] as const) {
    if (p === 0) { if (q <= 0) return false; continue; }
    const t = q / p;
    if (p < 0) lo = Math.max(lo, t); else hi = Math.min(hi, t);
  }
  return lo < hi;
}

/** O(P). */
export function pathLength(from: Vec2, path: readonly Pt[]): number {
  let sum = 0, at = from;
  for (const p of path) { sum += dist(at, vec(p)); at = vec(p); }
  return sum;
}

/** O(P). The point `d` feet along the line; its end when it is shorter. */
export function pointAlong(from: Vec2, path: readonly Pt[], d: number): Vec2 {
  let at = from, left = d;
  for (const p of path) {
    const to = vec(p), leg = dist(at, to);
    if (leg > 0 && left <= leg) { const k = Math.max(0, left) / leg; return { x: at.x + (to.x - at.x) * k, y: at.y + (to.y - at.y) * k }; }
    left -= leg;
    at = to;
  }
  return { ...at };
}

/** O(P). Why this line cannot be skated, or null. Takes anything: it may come from the network. */
export function lineProblem(from: Vec2, path: unknown, maxFt: number): string | null {
  if (!Array.isArray(path) || path.length === 0 || path.length > MOVE.MAX_POINTS) return `a line has 1 to ${MOVE.MAX_POINTS} corners`;
  let at = from;
  for (const p of path as unknown[]) {
    if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])) return "a corner is two whole feet";
    const to = { x: p[0] as number, y: p[1] as number };
    if (!onIce(to)) return `(${to.x}, ${to.y}) is not on the ice`;
    if (throughNet(at, to)) return "a line cannot go through the net";
    at = to;
  }
  const len = pathLength(from, path as Pt[]);
  return len < MOVE.MIN_FT ? "the line is too short" : len > maxFt ? `the line is ${len.toFixed(1)} ft, over ${maxFt}` : null;
}

/** Corners closer than this to the straight line between their neighbours say nothing (ft). */
const FLAT_FT = 1.2;
/** Beside the posts, in front and behind: the way round the net. */
const ROUND = { FRONT_X: RINK.NET_X0 - 2, BACK_X: 95, Y: 5 } as const;

/** O(1). The nearest ice to a point the thumb strayed to. */
export function toIce(p: Vec2): Vec2 {
  let x = Math.min(RINK.X_MAX, Math.max(RINK.X_MIN, p.x)), y = Math.min(RINK.Y_ABS_MAX, Math.max(-RINK.Y_ABS_MAX, p.y));
  const ay = Math.abs(y);
  if (x > TURN_X && ay > STRAIGHT_Y) {
    const c = { x: TURN_X, y: STRAIGHT_Y }, d = dist({ x, y: ay }, c);
    if (d > REACH_R) { x = c.x + ((x - c.x) * REACH_R) / d; y = Math.sign(y) * (c.y + ((ay - c.y) * REACH_R) / d); }
  }
  // Out of the net by the nearer of front and back.
  if (inNet({ x, y })) x = x < (RINK.NET_X0 + RINK.NET_X1) / 2 ? RINK.NET_X0 : RINK.NET_X1;
  return { x, y };
}

/** O(1). Whole feet, still on the ice. */
function whole(p: Vec2): Pt {
  const r: Pt = [Math.round(p.x) + 0, Math.round(p.y) + 0];
  if (onIce(vec(r))) return r;
  // Rounding outward over the edge: step toward the middle of the zone.
  const x = p.x > NET.x ? Math.floor(p.x) : Math.round(p.x);
  return [x + 0, Math.trunc(p.y) + 0];
}

/** O(1). Corners to add between a and b so the way goes round the net. Also the way a pass from behind it is drawn. */
export function roundNet(a: Vec2, b: Vec2): Vec2[] {
  if (!throughNet(a, b)) return [];
  const mid = (RINK.NET_X0 + RINK.NET_X1) / 2, front = (p: Vec2): boolean => p.x < mid;
  if (front(a) !== front(b)) {
    const side = a.y + b.y >= 0 ? ROUND.Y : -ROUND.Y, f = { x: ROUND.FRONT_X, y: side }, k = { x: ROUND.BACK_X, y: side };
    return front(a) ? [f, k] : [k, f];
  }
  const x = front(a) ? ROUND.FRONT_X : ROUND.BACK_X, s = a.y >= b.y ? 1 : -1;
  return [{ x, y: s * ROUND.Y }, { x, y: -s * ROUND.Y }];
}

/** O(P^2) worst case. Ramer-Douglas-Peucker: the corners that matter, at tolerance `eps`. */
function simplify(ps: readonly Vec2[], eps: number): Vec2[] {
  const a = ps[0], b = ps[ps.length - 1];
  if (a === undefined || b === undefined || ps.length < 3) return [...ps];
  let far = 0, at = 0;
  const len = dist(a, b);
  for (let i = 1; i < ps.length - 1; i++) {
    const p = ps[i] ?? a;
    const d = len === 0 ? dist(p, a) : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len;
    if (d > far) { far = d; at = i; }
  }
  return far <= eps ? [a, b] : [...simplify(ps.slice(0, at + 1), eps).slice(0, -1), ...simplify(ps.slice(at), eps)];
}

/**
 * O(P^2). What a thumb drew as a line the engine takes: kept on the ice, round the net, a few corners in whole feet,
 * cut where he runs out of time (`maxFt`). Empty when there is no line in it. `lineProblem` is null for anything returned.
 */
export function tidyLine(from: Vec2, drawn: readonly Vec2[], maxFt: number): Pt[] {
  const raw = [from, ...drawn.filter(validPos).map(toIce)];
  for (let eps = FLAT_FT; eps < RINK.X_MAX; eps *= 1.6) {
    const out: Pt[] = [];
    let at = from, left = maxFt;
    const add = (to: Vec2): boolean => {
      let p = whole(to);
      const d = dist(at, vec(p));
      if (d === 0) return true;
      const full = d > left;
      // A foot short of the limit, so rounding cannot push it over.
      if (full) { const k = Math.max(0, left - 1) / d; p = whole({ x: at.x + (vec(p).x - at.x) * k, y: at.y + (vec(p).y - at.y) * k }); }
      if (!onIce(vec(p)) || throughNet(at, vec(p)) || dist(at, vec(p)) > left) return false;
      left -= dist(at, vec(p));
      if (dist(at, vec(p)) > 0) out.push(p);
      at = vec(p);
      return !full;
    };
    simplify(raw, eps).slice(1).every((p) => [...roundNet(at, p), p].every(add));
    if (out.length > MOVE.MAX_POINTS) continue;
    return lineProblem(from, out, maxFt) === null ? out : [];
  }
  return [];
}

/** O(1). Feet along the boards from the middle of the end boards to the place nearest `p`. */
function roundBoards(p: Vec2): number {
  const y = Math.abs(p.y), corner = QUARTER * RINK.CORNER_R;
  if (p.x <= TURN_X) return STRAIGHT_Y + corner + (TURN_X - p.x);
  if (y <= STRAIGHT_Y) return y;
  const u = y - STRAIGHT_Y, v = p.x - TURN_X;
  return STRAIGHT_Y + (corner * u) / (u + v);
}
/** O(1). How far `p` is off the nearest side or end boards. */
const offBoards = (p: Vec2): number =>
  Math.min(RINK.Y_ABS_MAX + RINK.CORNER_MARGIN - Math.abs(p.y), RINK.X_MAX + RINK.CORNER_MARGIN - p.x);

/**
 * O(1). A rim from a to b: how far the puck runs along the boards behind the net, and how far b has to come over to get
 * it. null when that is not a play: somebody is too far off the wall, or they are on the same side.
 */
export function rimRoute(a: Vec2, b: Vec2): { arcFt: number; reachFt: number } | null {
  const reachFt = offBoards(b);
  if (offBoards(a) > RIM.FROM_FT || reachFt > RIM.TO_FT || a.y * b.y >= 0) return null;
  return { arcFt: roundBoards(a) + roundBoards(b), reachFt };
}

/** O(1). Where on the boards the far man picks a rim up. */
export const rimEnd = (b: Vec2): Vec2 => (b.x > TURN_X ? toIce({ x: b.x + RINK.CORNER_R, y: b.y }) : { x: b.x, y: Math.sign(b.y) * RINK.Y_ABS_MAX });

/** ft. Corners of a rim as it is drawn, and how far off the boards the puck runs. */
const RIM_STEP_FT = 6, OFF_BOARDS_FT = 1;
/** O(1). The point `s` feet along the boards from the middle of the end boards. The inverse of roundBoards. */
function boardsAt(s: number, side: number): Vec2 {
  const r = RINK.CORNER_R - OFF_BOARDS_FT, corner = QUARTER * RINK.CORNER_R, u = s - STRAIGHT_Y;
  if (u <= 0) return { x: TURN_X + r, y: side * s };
  if (u >= corner) return { x: TURN_X - (u - corner), y: side * (STRAIGHT_Y + r) };
  const f = u / corner, k = r / Math.sqrt(f * f + (1 - f) * (1 - f));
  return { x: TURN_X + (1 - f) * k, y: side * (STRAIGHT_Y + f * k) };
}
/** O(arc). The way of a rim, for drawing: onto the boards beside a, round behind the net, to where b picks it up. */
export function rimPath(a: Vec2, b: Vec2): Vec2[] {
  const from = roundBoards(a), to = roundBoards(b), side = a.y >= 0 ? 1 : -1, out: Vec2[] = [];
  for (let s = from; s > 0; s -= RIM_STEP_FT) out.push(boardsAt(s, side));
  for (let s = 0; s < to; s += RIM_STEP_FT) out.push(boardsAt(s, -side));
  out.push(boardsAt(to, -side));
  return out;
}
