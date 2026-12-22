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
  ENTRY, KILL, KILL_STYLES, NET, PASS, QUALITY, SET_PLAYS, SET_PLAY_MAX_SPOT_DIST_FT, SHOT_OPTIONS, SHOT_RANGE,
  SKATE, TEMPO, TIME, type KillStyle, type SetPlayId, type ShotOption, type SpotName,
} from "./constants.ts";
import { mirrorSpot, pkPositions, spotPos, type PpSpot } from "./formation.ts";
import {
  dist, nearestThreat, passLikelihood, shotLikelihood, skateLikelihood, zoneFor,
  type Corner, type PassLikelihood, type ShotLikelihood, type SkateLikelihood, type Skater, type Vec2,
} from "./likelihood.ts";
import { fnv1a } from "./modes.ts";
import { err, ok, type Result } from "./result.ts";
import type { Arrival, EntryLane, EntryMethod, GoalieState, PpSkater, RunInput } from "./sim-types.ts";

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

/** O(1). Share of the box still standing where the puck was. 0 when the kill is set. */
export function boxLag(arrival: Arrival, style: KillStyle, setPlay = false): number {
  if (arrival === null) return 0;
  return Math.min(TEMPO.LAG_MAX, KILL[style].LAG + (setPlay ? TEMPO.SET_PLAY_LAG : 0));
}

/** O(D). Defender positions: the settled shape for the puck, blended with the shape for where it came from. */
export function pkShape(puck: Vec2, arrival: Arrival, pkCount: number, style: KillStyle, setPlay = false): Result<Vec2[]> {
  const now = pkPositions(puck, pkCount, style);
  if (!now.ok || arrival === null) return now;
  const before = pkPositions(arrival.from, pkCount, style);
  if (!before.ok) return before;
  const w = boxLag(arrival, style, setPlay);
  return ok(now.value.map((p, i) => {
    const q = before.value[i] ?? p;
    return { x: p.x + w * (q.x - p.x), y: p.y + w * (q.y - p.y) };
  }));
}

/** O(1). Where the goalie is and how late. `setPlay`: the shot was committed with the pass. */
export function goalieFor(puck: Vec2, arrival: Arrival, setPlay = false): GoalieState {
  const target = TEMPO.CREASE_HALF_FT * fromNet(puck).y;
  if (arrival === null) return { y: target, late: 0 };
  const swept = arrival.how === "rebound" ? TEMPO.REBOUND_LATE
    : TEMPO.PASS_LATE_MIN + (1 - TEMPO.PASS_LATE_MIN) * clamp(sweep(arrival.from, puck) / TEMPO.FULL_SWEEP, 0, 1) ** TEMPO.SWEEP_POW;
  const late = Math.min(1, swept + (setPlay ? TEMPO.SET_PLAY_LATE : 0));
  return { y: target + late * (TEMPO.CREASE_HALF_FT * fromNet(arrival.from).y - target), late };
}

/**
 * O(D). Multiplier on P(goal | unblocked): QUALITY.SET with the goalie set, up to QUALITY.LATE on a
 * one-timer with him fully late; then the defenders crowding the shooter, the shooting angle, the screen,
 * and whether the corner is on the side the goalie has not reached yet. `loose`: a rebound. The goalie is down
 * and stays down however it is shot, and bodies are still turning to find the puck.
 */
export function shotQuality(option: ShotOption, at: Vec2, goalie: GoalieState, screened: boolean, pkPos: readonly Vec2[],
  corner?: Corner, loose = false): number {
  const d = dist(at, NET);
  let q = QUALITY.SET + (QUALITY.LATE - QUALITY.SET) * goalie.late * (loose ? 1 : SHOT_OPTIONS[option].keepsLate);
  // The kill always has a body on the man at the net front, whatever the shape says.
  const crowd = nearestThreat(at, pkPos.map((pos) => ({ pos })), QUALITY.CROWD_SIGMA_FT) + (d <= TEMPO.NET_FT ? QUALITY.CROWD_NET : 0);
  q *= Math.max(QUALITY.CROWD_MIN, 1 - QUALITY.CROWD * crowd * (loose ? QUALITY.CROWD_LOOSE : 1));
  // A wrap-around ends in front of the net wherever it starts.
  if (option !== "wrap_around" && d > 0) {
    q *= QUALITY.ANGLE_MIN + (1 - QUALITY.ANGLE_MIN) * clamp((NET.x - at.x) / d / QUALITY.ANGLE_FULL_COS, 0, 1);
  }
  if (screened && d >= QUALITY.SCREEN_MIN_FT) q *= QUALITY.SCREEN;
  if (corner !== undefined && corner !== "five_hole") {
    // Too far to the shooter's left (y > his spot) leaves the right side open; a shooter faces +x, so right is -y.
    const off = (goalie.y - TEMPO.CREASE_HALF_FT * fromNet(at).y) / (2 * TEMPO.CREASE_HALF_FT);
    q *= 1 + QUALITY.OPEN_SIDE * clamp(corner.endsWith("right") ? off : -off, -1, 1);
  }
  return q;
}

/**
 * O(1). Shot types that make sense from `spot` given how the puck arrived (3 or 4 of them). Off a pass
 * there is time for a one-timer or a tip but not to go to the backhand or round the net.
 */
export function legalShots(spot: SpotName, arrival: Arrival): ShotOption[] {
  const d = dist(spotPos(spot), NET);
  const offPass = arrival?.how === "pass";
  const front = spot === "net_front", low = front || spot.startsWith("goal_line");
  const out: ShotOption[] = ["wrist", "snap"];
  if (d >= SHOT_RANGE.SLAP_MIN_FT) out.push("slap");
  if (d <= SHOT_RANGE.BACKHAND_MAX_FT && !offPass) out.push("backhand");
  if (offPass) out.push("one_timer");
  if (offPass && (front || spot === "slot")) out.push("tip");
  if (low && !offPass) out.push("wrap_around");
  return out;
}

/**
 * O(1). The defender on the puck costs a carrier he has settled on (right after a pass he is still closing);
 * a pass or carry into the crease area has sticks and the goalie in the way.
 */
function pressed(p: number, style: KillStyle, arrival: Arrival, to: Vec2, lo: number, hi: number, extra = 0): number {
  const z = KILL[style].PRESS_LOGIT * (1 - boxLag(arrival, style)) + (dist(to, NET) <= TEMPO.NET_FT ? TEMPO.NET_LOGIT : 0) + extra;
  return z === 0 ? p : clamp(sigmoid(logit(p) + z), lo, hi);
}

/** O(D). Pass odds against defenders at `pkPos`. `feedLogit`: extra difficulty of a set play's feed. */
export function passOdds(from: Skater, to: Skater, pkPos: readonly Vec2[], style: KillStyle, arrival: Arrival,
  feedLogit = 0): Result<PassLikelihood> {
  const r = passLikelihood(from, to, pkPos.map((pos) => ({ pos })));
  return r.ok ? ok({ ...r.value, p: pressed(r.value.p, style, arrival, to.pos, PASS.FLOOR, PASS.CAP, feedLogit) }) : r;
}

/** O(D). Odds of carrying the puck to a spot. */
export function skateOdds(c: Skater, to: SpotName, pkPos: readonly Vec2[], style: KillStyle, arrival: Arrival): Result<SkateLikelihood> {
  const r = skateLikelihood(c, to, pkPos.map((pos) => ({ pos })));
  return r.ok ? ok({ ...r.value, p: pressed(r.value.p, style, arrival, spotPos(to), SKATE.FLOOR, SKATE.CAP) }) : r;
}

export interface PricedShot extends ShotLikelihood { quality: number; late: number }

/** O(D + R). Shot odds for a shooter standing at `shooter.pos`. `arrival`: how the puck got to him. */
export function shotOdds(input: RunInput, shooter: Skater, option: ShotOption, corner: Corner, pkPos: readonly Vec2[],
  goalie: GoalieState, screened: boolean, arrival: Arrival = null): Result<PricedShot> {
  const quality = shotQuality(option, shooter.pos, goalie, screened, pkPos, corner, arrival?.how === "rebound");
  const g = input.pk.goalie;
  const r = shotLikelihood(shooter, g, option, zoneFor(corner, g), pkPos.map((pos) => ({ pos })), input.rates, quality);
  return r.ok ? ok({ ...r.value, quality, late: goalie.late }) : r;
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

/** O(S). True when someone other than the shooter stands at the net front. */
export const isScreened = (spots: readonly PpSpot[], shooterId: number): boolean =>
  spots.some((x) => x.spot === "net_front" && x.id !== shooterId);

/**
 * O(1). Where a set play is shot from and at which corner, for a carrier at `from`; null when it makes no
 * sense from there. The cross-seam play goes to the far circle, so it needs a carrier on one side.
 */
export function setPlayTarget(id: SetPlayId, from: Vec2): { spot: SpotName; corner: Corner } | null {
  const { toSpot, corner } = SET_PLAYS[id];
  if (id !== "cross_seam_one_timer" || from.y > 0) return { spot: toSpot, corner };
  return from.y < 0 ? { spot: mirrorSpot(toSpot), corner: "top_left" } : null;
}

/** O(S). Receiver for a set play: a non-carrier on the spot, else the nearest within range (ties: lowest id). */
export function setPlayReceiver(spots: readonly PpSpot[], carrierId: number, toSpot: SpotName): number | null {
  const target = spotPos(toSpot);
  let best: { id: number; d: number } | null = null;
  for (const x of spots) {
    if (x.id === carrierId) continue;
    const d = dist(spotPos(x.spot), target);
    if (d > SET_PLAY_MAX_SPOT_DIST_FT) continue;
    if (best === null || d < best.d || (d === best.d && x.id < best.id)) best = { id: x.id, d };
  }
  return best === null ? null : best.id;
}

/**
 * O(D + R). A set play: its feed, priced as the kill stands now, then the shot with the defence at
 * its latest (no time between pass and shot). `recv.pos` is the shooting spot.
 */
export function setPlayOdds(input: RunInput, id: SetPlayId, from: Skater, recv: Skater, corner: Corner,
  pkPos: readonly Vec2[], style: KillStyle, arrival: Arrival, screened: boolean): Result<{ pass: PassLikelihood; shot: PricedShot }> {
  const pass = passOdds(from, recv, pkPos, style, arrival, SET_PLAYS[id].feedLogit);
  if (!pass.ok) return pass;
  const next: Arrival = { from: from.pos, how: "pass" };
  const late = pkShape(recv.pos, next, pkPos.length, style, true);
  if (!late.ok) return late;
  const shot = shotOdds(input, recv, SET_PLAYS[id].option, corner, late.value, goalieFor(recv.pos, next, true), screened);
  return shot.ok ? ok({ pass: pass.value, shot: shot.value }) : shot;
}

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
