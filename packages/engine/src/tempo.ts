/**
 * Tempo: what the last puck movement did to the penalty kill and the goalie, and the odds of every
 * puck move given that. This is the one place both the simulation (sim.ts) and the exact grader
 * (grader.ts) get their probabilities from.
 *
 * The idea: a kill that has settled is hard to beat. A pass drags the box and the goalie across; for
 * one touch they are late, the more so the wider the puck swung round the net. Everything here is a
 * pure function of (puck, arrival, kill style). All numbers are modeled (ASSUMPTION in constants.ts).
 *
 * Stateless, no randomness, no exceptions; safe in Web Workers and on the server. Angles use only
 * Math.sqrt, so browser and server agree to the bit.
 */
import {
  BACK_DOOR, COVER, ENTRY, GIVE_AND_GO, KILL, KILL_STYLES, MOVE, NET, OZ_SPOTS, PASS, QUALITY, RIM, RINK, SET_PLAYS, SET_PLAY_MAX_SPOT_DIST_FT, SHOT_OPTIONS,
  SHOT_RANGE, SKATE, SKATE_SPEED_FPS, TEMPO, TIME, type KillStyle, type SetPlayId, type ShotOption, type SpotName,
} from "./constants.ts";
import { mirrorSpot, pkPositions, posOf, spotPos, type PpSpot } from "./formation.ts";
import {
  dist, nearestThreat, passLikelihood, shotLikelihood, zoneFor,
  type Corner, type PassLikelihood, type ShotLikelihood, type Skater, type Vec2,
} from "./likelihood.ts";
import { fnv1a } from "./modes.ts";
import { lineProblem, pathLength, pointAlong, rimEnd, rimRoute, throughNet } from "./path.ts";
import { err, ok, type Result } from "./result.ts";
import type { Arrival, EntryLane, EntryMethod, GoalieState, MoveLine, PpSkater, RunInput } from "./sim-types.ts";

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
const logit = (p: number): number => Math.log(p / (1 - p));
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** O(n) in the scenario id. The kill this run faces: the chosen one, else the same pick for everyone on this scenario. */
export function killStyleOf(input: RunInput): KillStyle {
  return input.settings.kill ?? KILL_STYLES[fnv1a(`kill:${input.scenarioId}`) % KILL_STYLES.length] ?? "box";
}

/** O(1). Unit vector net -> p; straight out (-x) for a point on the net. */
function fromNet(p: Vec2): Vec2 {
  const d = dist(p, NET);
  return d > 0 ? { x: (p.x - NET.x) / d, y: (p.y - NET.y) / d } : { x: -1, y: 0 };
}

/** O(1). How far a pass from a to b makes the goalie slide, as a share of the whole crease (0 = straight up and down the middle). */
export function sweep(a: Vec2, b: Vec2): number {
  return Math.abs(fromNet(a).y - fromNet(b).y) / 2;
}

/** O(1). Moves in a row the kill has been chasing, this one included. */
export const buildOf = (arrival: Arrival): number => (arrival === null || arrival.how === "rebound" ? 0 : arrival.n ?? 1);
/** O(1). The same, once the puck has moved again. */
export const nextBuild = (arrival: Arrival): number => Math.min(TEMPO.BUILD_MAX, buildOf(arrival) + 1);

/** O(1). Share of the box still standing where the puck was. 0 when the kill is set. */
export function boxLag(arrival: Arrival, style: KillStyle, setPlay = false): number {
  if (arrival === null) return 0;
  const lag = KILL[style].LAG * (arrival.how === "carry" ? TEMPO.CARRY_LAG : 1) + Math.max(0, buildOf(arrival) - 1) * TEMPO.BUILD_LAG;
  return Math.min(TEMPO.LAG_MAX, lag + (setPlay ? TEMPO.SET_PLAY_LAG : 0));
}

/** O(S). Men the kill has to go and find: off the puck, near the net, and not where the set-up would have them. */
export const loners = (spots: readonly PpSpot[], carrierId: number): Vec2[] =>
  spots.flatMap((x) => (x.at === undefined || x.id === carrierId || dist(posOf(x), NET) > COVER.RANGE_FT ? [] : [posOf(x)]));

/** O(D x C). The nearest free defender leaves the shape toward each man in `cover`, goal side. The man on the puck stays on it. */
function pickUp(pk: readonly Vec2[], puck: Vec2, cover: readonly Vec2[]): Vec2[] {
  const out = pk.map((p) => ({ ...p })), busy = new Set<number>();
  const nearest = (p: Vec2): number => {
    let best = -1, d = Infinity;
    pk.forEach((q, i) => { const e = dist(p, q); if (!busy.has(i) && e < d) { best = i; d = e; } });
    return best;
  };
  busy.add(nearest(puck));
  for (const c of [...cover].sort((a, b) => dist(a, NET) - dist(b, NET))) {
    const i = nearest(c), p = pk[i];
    if (p === undefined) break;
    busy.add(i);
    const out1 = fromNet(c), to = { x: c.x - out1.x * COVER.GOAL_SIDE_FT, y: c.y - out1.y * COVER.GOAL_SIDE_FT };
    const d = dist(p, to), k = d === 0 ? 0 : Math.min(COVER.K, COVER.MAX_FT / d);
    out[i] = { x: p.x + (to.x - p.x) * k, y: p.y + (to.y - p.y) * k };
  }
  return out;
}

/**
 * O(D x C). Defender positions: the settled shape for the puck and the men in `cover`, blended with the shape for where
 * the puck came from. A late kill is late on the puck and on the cutters.
 */
export function pkShape(puck: Vec2, arrival: Arrival, pkCount: number, style: KillStyle, setPlay = false, cover: readonly Vec2[] = []): Result<Vec2[]> {
  const set = pkPositions(puck, pkCount, style);
  if (!set.ok) return set;
  const now = cover.length === 0 ? set.value : pickUp(set.value, puck, cover);
  if (arrival === null) return ok(now);
  const before = pkPositions(arrival.from, pkCount, style);
  if (!before.ok) return before;
  const w = boxLag(arrival, style, setPlay);
  return ok(now.map((p, i) => {
    const q = before.value[i] ?? p;
    return { x: p.x + w * (q.x - p.x), y: p.y + w * (q.y - p.y) };
  }));
}

/**
 * O(D). A give-and-go, once the puck is at `puck`: the man who was on the passer at `from` goes with him to `to`, `n`
 * moves into the chase. Nobody does when that man is now the one on the puck.
 */
export function followed(pk: readonly Vec2[], before: readonly Vec2[], from: Vec2, to: Vec2, puck: Vec2, n: number): Vec2[] {
  const nearest = (ps: readonly Vec2[], p: Vec2): number => ps.reduce((b, q, i) => (dist(q, p) < dist(ps[b] ?? q, p) ? i : b), 0);
  const i = nearest(before, from), p = pk[i], out = pk.map((x) => ({ ...x }));
  if (p === undefined || i === nearest(pk, puck)) return out;
  const u = fromNet(to), k = GIVE_AND_GO.FOLLOW[n] ?? 0;
  out[i] = { x: p.x + k * (to.x - u.x * COVER.GOAL_SIDE_FT - p.x), y: p.y + k * (to.y - u.y * COVER.GOAL_SIDE_FT - p.y) };
  return out;
}

/** O(1). How late the last move alone makes the goalie. */
function lateFrom(puck: Vec2, arrival: NonNullable<Arrival>): number {
  const across = clamp(sweep(arrival.from, puck) / TEMPO.FULL_SWEEP, 0, 1) ** TEMPO.SWEEP_POW;
  switch (arrival.how) {
    case "rebound": return TEMPO.REBOUND_LATE;
    case "rim": return TEMPO.RIM_LATE;
    case "carry": return TEMPO.CARRY_LATE * across;
    case "pass": {
      const late = TEMPO.PASS_LATE_MIN + (1 - TEMPO.PASS_LATE_MIN) * across;
      return arrival.from.x > NET.x && puck.x < NET.x ? Math.max(late, TEMPO.BEHIND_LATE) : late;
    }
  }
}

/** O(1). Where the goalie is and how late. `setPlay`: the shot was committed with the pass. */
export function goalieFor(puck: Vec2, arrival: Arrival, setPlay = false): GoalieState {
  const target = TEMPO.CREASE_HALF_FT * fromNet(puck).y;
  if (arrival === null) return { y: target, late: 0 };
  const build = Math.max(0, buildOf(arrival) - 1) * TEMPO.BUILD_LATE;
  const late = Math.min(1, lateFrom(puck, arrival) + build + (setPlay ? TEMPO.SET_PLAY_LATE : 0));
  return { y: target + late * (TEMPO.CREASE_HALF_FT * fromNet(arrival.from).y - target), late };
}

/** What a shot is worth and why: `total` is the product of the rest. 1 = no effect, except goalie, where a set one is 1. */
export interface Quality { total: number; goalie: number; crowd: number; angle: number; screen: number; side: number }

/**
 * O(D). Multiplier on P(goal | unblocked): QUALITY.SET with the goalie set, up to QUALITY.LATE on a
 * one-timer with him fully late; then the defenders crowding the shooter, the shooting angle, the screen,
 * and whether the corner is on the side the goalie has not reached yet. `loose`: a rebound. The goalie is down
 * and stays down however it is shot, and bodies are still turning to find the puck. `open`: see backDoor.
 */
export function shotQuality(option: ShotOption, at: Vec2, goalie: GoalieState, screened: boolean, pkPos: readonly Vec2[],
  corner?: Corner, loose = false, open = 0): Quality {
  const d = dist(at, NET);
  const beaten = QUALITY.SET + (QUALITY.LATE - QUALITY.SET) * goalie.late * (loose ? 1 : SHOT_OPTIONS[option].keepsLate);
  // The kill always has a body on the man at the net front, whatever the shape says.
  // A wrap-around is finished at the post, wherever he starts it, so that is where they meet him.
  const meet = option === "wrap_around" ? { x: NET.x - GOAL_LINE_FT, y: clamp(at.y, -POST_Y, POST_Y) } : at;
  const bodies = nearestThreat(meet, pkPos.map((pos) => ({ pos })), QUALITY.CROWD_SIGMA_FT) + (d <= TEMPO.NET_FT ? QUALITY.CROWD_NET * (1 - open) : 0);
  const crowd = Math.max(QUALITY.CROWD_MIN, 1 - QUALITY.CROWD * bodies * (loose ? QUALITY.CROWD_LOOSE : 1));
  // A wrap-around ends in front of the net wherever it starts.
  const angle = option !== "wrap_around" && d > 0
    ? QUALITY.ANGLE_MIN + (1 - QUALITY.ANGLE_MIN) * clamp((NET.x - at.x) / d / QUALITY.ANGLE_FULL_COS, 0, 1) : 1;
  const screen = screened && d >= QUALITY.SCREEN_MIN_FT ? QUALITY.SCREEN : 1;
  let side = 1;
  if (corner !== undefined && corner !== "five_hole") {
    // Too far to the shooter's left (y > his spot) leaves the right side open; a shooter faces +x, so right is -y.
    const off = (goalie.y - TEMPO.CREASE_HALF_FT * fromNet(at).y) / (2 * TEMPO.CREASE_HALF_FT);
    side = 1 + QUALITY.OPEN_SIDE * clamp(corner.endsWith("right") ? off : -off, -1, 1);
  }
  return { total: beaten * crowd * angle * screen * side, goalie: beaten / QUALITY.SET, crowd, angle, screen, side };
}

/** ft. A man this near the goal line, either side of it, can take it round the net. */
const GOAL_LINE_FT = 3;
/**
 * O(1). Shot types that make sense from `at` given how the puck arrived. Off a pass there is time for a one-timer or a
 * tip but not to go to the backhand or round the net. Behind the net there is only the wrap-around.
 */
export function legalShots(at: Vec2, arrival: Arrival): ShotOption[] {
  const d = dist(at, NET), offPass = arrival?.how === "pass";
  if (at.x > NET.x + GOAL_LINE_FT) return d <= TEMPO.TIGHT_FT ? ["wrap_around"] : [];
  const front = d <= TEMPO.NET_FT, low = front || at.x >= NET.x - GOAL_LINE_FT;
  const out: ShotOption[] = ["wrist", "snap"];
  if (d >= SHOT_RANGE.SLAP_MIN_FT) out.push("slap");
  if (d <= SHOT_RANGE.BACKHAND_MAX_FT && !offPass) out.push("backhand");
  if (offPass) out.push("one_timer");
  if (offPass && (front || (d < SHOT_RANGE.TIP_MAX_FT && !low))) out.push("tip");
  if (low && !offPass && d <= TEMPO.TIGHT_FT) out.push("wrap_around");
  return out;
}

/**
 * O(1). The defender on the puck costs a carrier he has settled on (right after a pass he is still closing);
 * a pass or carry into the crease area has sticks and the goalie in the way.
 */
function pressed(p: number, style: KillStyle, arrival: Arrival, to: Vec2, lo: number, hi: number, extra = 0): number {
  const z = KILL[style].PRESS_LOGIT * (1 - boxLag(arrival, style)) + (atNetFront(to) ? TEMPO.NET_LOGIT : 0) + extra;
  return z === 0 ? p : clamp(sigmoid(logit(p) + z), lo, hi);
}

/** Beside the posts: where a pass leaves the stick, or reaches it, when the net is in the way. */
const POST_Y = RINK.NET_HALF_Y + 2;
/**
 * O(1). The lane of a pass. With the net in between, the man behind it steps out to the other's side of it (the middle:
 * both sides are tried by passOdds).
 */
function lanes(a: Vec2, b: Vec2): readonly { a: Vec2; b: Vec2 }[] {
  if (!throughNet(a, b)) return [{ a, b }];
  const aBack = a.x > b.x, front = aBack ? b : a, back = aBack ? a : b;
  const sides = front.y === 0 ? [1, -1] : [Math.sign(front.y)];
  return sides.map((s) => { const out = { x: back.x, y: s * POST_Y }; return aBack ? { a: out, b } : { a, b: out }; });
}

/**
 * O(D). Pass odds against defenders at `pkPos`. `feedLogit`: extra difficulty of a set play's feed. `mid`: where it is
 * lost when it does not get there. `open`: see backDoor.
 */
export function passOdds(from: Skater, to: Skater, pkPos: readonly Vec2[], style: KillStyle, arrival: Arrival,
  feedLogit = 0, open = 0): Result<PassLikelihood & { mid: Vec2 }> {
  let best: (PassLikelihood & { mid: Vec2 }) | null = null;
  for (const l of lanes(from.pos, to.pos)) {
    const r = passLikelihood({ ...from, pos: l.a }, { ...to, pos: l.b }, pkPos.map((pos) => ({ pos })), open);
    if (!r.ok) return r;
    if (best === null || r.value.p > best.p) best = { ...r.value, mid: { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 } };
  }
  if (best === null) return err("no passing lane");
  return ok({ ...best, p: pressed(best.p, style, arrival, to.pos, PASS.FLOOR, PASS.CAP, feedLogit) });
}

/**
 * O(1). How far the kill has lost a man who ran from `from` to `to` with the puck at `puck`, `n` moves into the
 * chase: 0 (they saw him go) to 1. null when it is no back door: he has to come from somewhere else and end up beside
 * the post the puck is not on.
 */
export function backDoor(puck: Vec2, from: Vec2, to: Vec2, n: number): number | null {
  const y = Math.abs(to.y), depth = NET.x - to.x;
  if (puck.x > NET.x || Math.abs(puck.y) < BACK_DOOR.PUCK_FT || puck.y * to.y >= 0) return null;
  if (depth < 0 || depth > BACK_DOOR.DEPTH_FT || y < BACK_DOOR.NEAR_Y || y > BACK_DOOR.FAR_Y || dist(from, to) < BACK_DOOR.RUN_FT) return null;
  return BACK_DOOR.OPEN[n] ?? 0;
}

export interface RimOdds { p: number; distanceFt: number; receiverThreat: number; end: Vec2 }
/** O(D). Odds that the far man comes up with a rim; null when there is no rim from here to him. A press cannot get to it. */
export function rimOdds(from: Skater, to: Skater, pkPos: readonly Vec2[]): RimOdds | null {
  const route = rimRoute(from.pos, to.pos);
  if (route === null) return null;
  const end = rimEnd(to.pos), threat = nearestThreat(end, pkPos.map((pos) => ({ pos })), RIM.PRESSURE_SIGMA_FT);
  const z = RIM.B0 + RIM.ARC_PER_FT * route.arcFt + RIM.REACH_PER_FT * route.reachFt + RIM.PRESSURE * threat + RIM.SKILL * Math.log(from.playmakingMult);
  return { p: clamp(sigmoid(z), RIM.FLOOR, RIM.CAP), distanceFt: route.arcFt, receiverThreat: threat, end };
}

// ============================================================================ skating

/** How a drawn play goes if he keeps the puck, and the odds that he does. */
export interface Played {
  p: number;
  seconds: number;
  distanceFt: number;
  pathThreat: number;
  /** Everybody's place afterwards. */
  spots: PpSpot[];
  arrival: NonNullable<Arrival>;
  /** Where he loses it when he does: beside the defender who got closest. */
  lost: Vec2;
}

const SPOT_NAMES = Object.keys(OZ_SPOTS) as SpotName[];
/** O(S x N). Name everybody who moved after the nearest free spot, the first in `moved` first. */
function renamed(spots: readonly PpSpot[], moved: ReadonlyMap<number, Vec2>): PpSpot[] {
  const taken = new Set(spots.filter((x) => !moved.has(x.id)).map((x) => x.spot));
  const named = new Map<number, PpSpot>();
  for (const [id, p] of moved) {
    let spot: SpotName | undefined, d = Infinity;
    for (const n of SPOT_NAMES) { const e = dist(OZ_SPOTS[n], p); if (!taken.has(n) && e < d) { spot = n; d = e; } }
    if (spot === undefined) continue; // more spots than skaters, always
    taken.add(spot);
    named.set(id, d <= MOVE.SNAP_FT ? { id, spot } : { id, spot, at: { ...p } });
  }
  return spots.map((x) => named.get(x.id) ?? { ...x });
}

/** O(S x P). The lines by skater, or why they cannot be skated. They may come from the network. */
function checkedLines(spots: readonly PpSpot[], carrierId: number, lines: readonly MoveLine[]): Result<Map<number, MoveLine>> {
  if (!Array.isArray(lines) || lines.length === 0) return err("a drawn play needs a line");
  const by = new Map<number, MoveLine>();
  for (const l of lines as readonly unknown[]) {
    if (l === null || typeof l !== "object") return err("a line must be an object");
    const line = l as MoveLine, man = spots.find((x) => x.id === line.id);
    if (man === undefined) return err(`no skater ${String(line.id)} to move`);
    if (by.has(line.id)) return err(`two lines for skater ${line.id}`);
    const why = lineProblem(posOf(man), line.path, line.id === carrierId ? MOVE.CARRY_MAX_FT : MOVE.FREE_MAX_FT);
    if (why !== null) return err(`skater ${line.id}: ${why}`);
    by.set(line.id, line);
  }
  return ok(by);
}

/**
 * O(S^2). Everybody's place when the lines have been skated: `first` all the way to the end of his, the others in line
 * order as far as `seconds` take them. A man without a line whose ice is skated into takes the ice the other one left.
 */
function skated(spots: readonly PpSpot[], first: number, by: ReadonlyMap<number, MoveLine>, seconds: number): PpSpot[] {
  const moved = new Map<number, Vec2>();
  const ordered = [...spots].filter((x) => by.has(x.id)).sort((a, b) => Number(b.id === first) - Number(a.id === first));
  for (const x of ordered) {
    const line = by.get(x.id);
    if (line === undefined) continue;
    const p = pointAlong(posOf(x), line.path, x.id === first ? pathLength(posOf(x), line.path) : seconds * MOVE.FREE_SPEED_FPS);
    moved.set(x.id, { x: Math.round(p.x) + 0, y: Math.round(p.y) + 0 }); // + 0: no negative zero
  }
  for (const mover of ordered) {
    const to = moved.get(mover.id), home = posOf(mover);
    const bumped = to === undefined ? undefined : spots.find((x) => x.id !== first && !moved.has(x.id) && dist(posOf(x), to) <= MOVE.SWITCH_FT);
    if (bumped !== undefined) moved.set(bumped.id, home);
  }
  return renamed(spots, moved);
}

/**
 * O(S^2). The first half of a give-and-go: the puck goes to `to` and everybody skates while it travels, the passer
 * included, without the puck. The kill chases the pass, so it is one move further along when the puck comes back.
 */
export function giveAway(spots: readonly PpSpot[], carrier: Skater, lines: readonly MoveLine[], style: KillStyle, arrival: Arrival): Result<Pick<Played, "spots" | "seconds" | "arrival">> {
  const by = checkedLines(spots, carrier.id, lines);
  if (!by.ok) return by;
  if (!by.value.has(carrier.id)) return err("a give-and-go needs a line for the man with the puck");
  const seconds = KILL[style].PASS_S;
  return ok({ spots: skated(spots, carrier.id, by.value, seconds), seconds, arrival: { from: { ...carrier.pos }, how: "pass", n: nextBuild(arrival) } });
}

/**
 * O(T x D + S^2). Everybody skates his line at the same time. The kill is walked along with the puck, MOVE.STEPS_PER_S
 * times a second, from where it stands to where the new play pulls it; the closest each defender gets on the way, plus
 * who is there at the end, is what the carrier has to survive. `carrier` stands where the puck is.
 */
export function playMove(spots: readonly PpSpot[], carrier: Skater, lines: readonly MoveLine[], pkPos: readonly Vec2[], style: KillStyle,
  arrival: Arrival): Result<Played> {
  const read = checkedLines(spots, carrier.id, lines);
  if (!read.ok) return read;
  const start = carrier.pos, own = read.value.get(carrier.id)?.path ?? [], len = pathLength(start, own);
  const free = lines.reduce((m, l) => { const x = spots.find((s) => s.id === l.id); return x === undefined || x.id === carrier.id ? m : Math.max(m, pathLength(posOf(x), l.path)); }, 0);
  const seconds = Math.max(1, Math.ceil(len > 0 ? len / SKATE_SPEED_FPS : free / MOVE.FREE_SPEED_FPS));
  const after = skated(spots, carrier.id, read.value, seconds);
  const me = after.find((x) => x.id === carrier.id);
  if (me === undefined) return err("the man with the puck is not on the ice");
  const end = posOf(me);
  const next = { from: len > 0 ? pointAlong(start, own, Math.max(0, len - MOVE.TRAIL_FT)) : { ...start }, how: "carry" as const, n: Math.max(1, buildOf(arrival)) };

  // ---- the kill comes along
  const close = pkPos.map(() => 0);
  let lost = pointAlong(start, own, len / 2), worst = 0;
  const steps = len > 0 ? Math.ceil((len / SKATE_SPEED_FPS) * MOVE.STEPS_PER_S) : 0;
  for (let k = 1; k <= steps; k++) {
    const t = k / MOVE.STEPS_PER_S, puck = pointAlong(start, own, t * SKATE_SPEED_FPS), back = pointAlong(start, own, (t - 1 / MOVE.STEPS_PER_S) * SKATE_SPEED_FPS);
    const trail = pointAlong(start, own, Math.max(0, t * SKATE_SPEED_FPS - MOVE.TRAIL_FT));
    const shape = pkShape(puck, { from: trail, how: "carry", n: next.n }, pkPos.length, style);
    if (!shape.ok) return shape;
    const w = Math.min(1, t / MOVE.REACT_S);
    shape.value.forEach((q, i) => {
      const p0 = pkPos[i] ?? q, p = { x: p0.x + (q.x - p0.x) * w, y: p0.y + (q.y - p0.y) * w };
      if ((p.x - back.x) * (puck.x - back.x) + (p.y - back.y) * (puck.y - back.y) <= 0) return; // he has gone past him
      const threat = Math.exp(-((dist(p, puck) / SKATE.SIGMA_FT) ** 2));
      close[i] = Math.max(close[i] ?? 0, threat);
      if (threat > worst) { worst = threat; lost = puck; }
    });
  }
  const there = pkShape(end, next, pkPos.length, style, false, loners(after, carrier.id));
  if (!there.ok) return there;
  const pathThreat = close.reduce((a, b) => a + b, 0) + nearestThreat(end, there.value.map((pos) => ({ pos })), SKATE.SIGMA_FT);
  if (!(Number.isFinite(carrier.puckControlMult) && carrier.puckControlMult > 0)) return err(`invalid puckControlMult for ${carrier.name}`);
  const z = (len > 0 ? SKATE.B0 : MOVE.HOLD_B0) + SKATE.DIST_PER_FT * len + SKATE.THREAT * pathThreat + SKATE.SKILL * Math.log(carrier.puckControlMult);
  return ok({ p: pressed(clamp(sigmoid(z), SKATE.FLOOR, SKATE.CAP), style, arrival, end, SKATE.FLOOR, SKATE.CAP), seconds, distanceFt: len, pathThreat,
    spots: after, arrival: next, lost });
}

/** O(T x D + S^2). Straight to a free named spot, or null when he cannot get there in one go. */
export function skateTo(spots: readonly PpSpot[], carrier: Skater, to: SpotName, pkPos: readonly Vec2[], style: KillStyle, arrival: Arrival): Result<Played> {
  const p = OZ_SPOTS[to];
  return playMove(spots, carrier, [{ id: carrier.id, path: [[p.x, p.y]] }], pkPos, style, arrival);
}

export interface PricedShot extends ShotLikelihood { quality: number; late: number; why: Quality }

/** O(D + R). Shot odds for a shooter standing at `shooter.pos`. `arrival`: how the puck got to him. */
export function shotOdds(input: RunInput, shooter: Skater, option: ShotOption, corner: Corner, pkPos: readonly Vec2[],
  goalie: GoalieState, screened: boolean, arrival: Arrival = null, open = 0): Result<PricedShot> {
  const why = shotQuality(option, shooter.pos, goalie, screened, pkPos, corner, arrival?.how === "rebound", open);
  const g = input.pk.goalie;
  const r = shotLikelihood(shooter, g, option, zoneFor(corner, g), pkPos.map((pos) => ({ pos })), input.rates, why.total);
  return r.ok ? ok({ ...r.value, quality: why.total, late: goalie.late, why }) : r;
}

/** O(1). Seconds a shot takes with `left` until the power play or period ends: at the horn it is hurried, never too late. */
export const shotSeconds = (left: number): number => Math.max(1, Math.min(TIME.SHOT_S, left));

/**
 * The split actually sampled for an unblocked shot: goal [0, pGU), save [pGU, saveCut), miss above.
 * pOnNet is a display number; the save band is max(pGU, pOnNet) - pGU. O(1).
 */
export function shotSplit(shot: ShotLikelihood): { pGU: number; saveCut: number } {
  const unblocked = 1 - shot.pBlocked;
  const pGU = unblocked > 0 ? Math.min(1, shot.pGoal / unblocked) : 0;
  return { pGU, saveCut: Math.max(pGU, shot.pOnNet) };
}

/** O(1). In the goalie's lap. */
export const atNetFront = (p: Vec2): boolean => p.x < NET.x && dist(p, NET) <= TEMPO.NET_FT;
/** O(S). True when someone other than the shooter stands at the net front. */
export const isScreened = (spots: readonly PpSpot[], shooterId: number): boolean =>
  spots.some((x) => x.id !== shooterId && atNetFront(posOf(x)));

/**
 * O(1). Where a set play is shot from and at which corner, for a carrier at `from`; null when it makes no
 * sense from there. The cross-seam play goes to the far circle, so it needs a carrier on one side; the low feed needs
 * one behind the goal line.
 */
export function setPlayTarget(id: SetPlayId, from: Vec2): { spot: SpotName; corner: Corner } | null {
  const { toSpot, corner } = SET_PLAYS[id];
  if (id === "low_feed" && from.x <= NET.x + GOAL_LINE_FT) return null;
  if (id !== "cross_seam_one_timer" || from.y > 0) return { spot: toSpot, corner };
  return from.y < 0 ? { spot: mirrorSpot(toSpot), corner: "top_left" } : null;
}

/** O(S). Receiver for a set play: a non-carrier on the spot, else the nearest within range (ties: lowest id). */
export function setPlayReceiver(spots: readonly PpSpot[], carrierId: number, toSpot: SpotName): number | null {
  const target = spotPos(toSpot);
  let best: { id: number; d: number } | null = null;
  for (const x of spots) {
    if (x.id === carrierId) continue;
    const d = dist(posOf(x), target);
    if (d > SET_PLAY_MAX_SPOT_DIST_FT) continue;
    if (best === null || d < best.d || (d === best.d && x.id < best.id)) best = { id: x.id, d };
  }
  return best === null ? null : best.id;
}

/**
 * O(D + R). A feed and the shot off it in one motion, the feed priced as the kill stands now, the shot with the defence
 * at its latest (no time between pass and shot). `recv.pos` is where he shoots from. `open`: see backDoor.
 */
export function feedAndShoot(input: RunInput, option: ShotOption, corner: Corner, feedLogit: number, from: Skater, recv: Skater,
  pkPos: readonly Vec2[], style: KillStyle, arrival: Arrival, spots: readonly PpSpot[], open = 0): Result<{ pass: PassLikelihood & { mid: Vec2 }; shot: PricedShot }> {
  const pass = passOdds(from, recv, pkPos, style, arrival, feedLogit, open);
  if (!pass.ok) return pass;
  const next: Arrival = { from: from.pos, how: "pass", n: nextBuild(arrival) };
  const late = pkShape(recv.pos, next, pkPos.length, style, true, loners(spots, recv.id));
  if (!late.ok) return late;
  const shot = shotOdds(input, recv, option, corner, late.value, goalieFor(recv.pos, next, true), isScreened(spots, recv.id), null, open);
  return shot.ok ? ok({ pass: pass.value, shot: shot.value }) : shot;
}
/** O(D + R). A set play, by name. */
export const setPlayOdds = (input: RunInput, id: SetPlayId, from: Skater, recv: Skater, corner: Corner, pkPos: readonly Vec2[], style: KillStyle,
  arrival: Arrival, spots: readonly PpSpot[]): ReturnType<typeof feedAndShoot> =>
  feedAndShoot(input, SET_PLAYS[id].option, corner, SET_PLAYS[id].feedLogit, from, recv, pkPos, style, arrival, spots);

/** O(P). Best PK faceoff taker (ties: lowest id). */
export function bestPkTaker(input: RunInput): { id: number; rate: number } | null {
  let best: { id: number; rate: number } | null = null;
  for (const k of input.pk.skaters) {
    if (best === null || k.faceoffWinRate > best.rate || (k.faceoffWinRate === best.rate && k.id < best.id)) {
      best = { id: k.id, rate: k.faceoffWinRate };
    }
  }
  return best;
}

/** O(S). Who can be sent in for a draw: no defencemen, unless there is nobody else. The sim and the grader share it. */
export function drawTakers(onIce: readonly PpSkater[]): readonly PpSkater[] {
  const able = onIce.filter((s) => s.takesDraws !== false);
  return able.length > 0 ? able : onIce;
}

/** O(P). P(this taker beats the best PK taker), log5. */
export function faceoffOdds(input: RunInput, taker: PpSkater): Result<{ p: number; opponentId: number; pOpponent: number }> {
  const opp = bestPkTaker(input);
  if (opp === null) return err("no PK faceoff taker");
  const a = taker.faceoffWinRate, b = opp.rate;
  return ok({ p: (a * (1 - b)) / (a * (1 - b) + b * (1 - a)), opponentId: opp.id, pOpponent: b });
}

/** O(1). Zone entry odds. The PK shades toward the PP's last strong side (ASSUMPTION, see ENTRY.LANE_LOGIT). */
export function entryOdds(carrier: Skater, method: EntryMethod, lane: EntryLane, side: "left" | "right"): { p: number; laneLogit: number } {
  const laneLogit = ENTRY.LANE_LOGIT[lane === "middle" ? "middle" : lane === side ? "strong" : "weak"];
  const base = method === "carry" ? logit(ENTRY.CARRY_P) + Math.log(carrier.puckControlMult)
    : method === "drop" ? logit(ENTRY.DROP_P) + Math.log(carrier.playmakingMult)
      : logit(ENTRY.DUMP_RECOVER_P);
  return { p: clamp(sigmoid(base + laneLogit), ENTRY.P_FLOOR, ENTRY.P_CAP), laneLogit };
}
