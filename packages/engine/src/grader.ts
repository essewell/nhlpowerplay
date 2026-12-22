/**
 * Exact grader: what was every option worth at a pause?
 *
 * Value = expected NET goals (PP goals minus shorthanded goals) from now to the end of the run, given that
 * call and sound play afterwards. Computed by backward recursion over whole seconds, no sampling:
 *   state = (arrangement of skaters on spots, carrier, how the puck arrived, second).
 * The failure chains (loose puck, PK possession, clear, regroup, entry, draws) mirror sim.ts step by
 * step and use the same odds (tempo.ts), so the value is what the simulation really averages
 * (grader.test.ts checks this by Monte Carlo).
 *
 * Sound play after the graded call ("continuation"):
 *   in the zone  the best of pass / shoot / set play in the current arrangement. Skating is graded at the
 *                pause itself but left out of the continuation: every skate opens a new arrangement;
 *   draws        the best taker, the best target, the current formation;
 *   entries      the best carry (three lanes) in the current formation.
 *
 * Approximations (all outside the common single minor):
 *   - after a PP goal that leaves a power play, the rest is valued at one constant strength (the one at
 *     the middle of the time left), without period breaks, and in the formation the pause started in;
 *   - a skater who comes out of the box at the exact second a puck is recovered is already on the ice for it.
 *
 * Ownership: all tables live inside one call (or one Tables value held by its caller); no module state.
 * Safe in Web Workers and on the server. Errors come back as Result.
 *
 * Cost: O(T x A x S^2 x C) for T seconds left, A arrangements (about 15 in the zone, 40 to 50 when
 * formations are being chosen), S <= 6 skaters and C <= ~30 options. Measured: about 10 ms at an in-zone
 * pause of a minor, 30 to 60 ms at a draw or an entry; the first call in a fresh engine takes about twice that.
 */
import { absS, expireUpTo, periodLengthS, ppActive, ppEndS, releaseOnGoal, strengthOf } from "./clock.ts";
import {
  BREAKOUT, CLEAR_REENTRY_MIN_S, FACEOFF, FACEOFF_DOTS, GRADE_MAX_LOSS_PTS, KILL, NET, OZ_SPOTS, PK, POINTS_PER_GOAL, PP_FORMATIONS,
  RECOVERY, REGULATION_PERIODS, SET_PLAYS, TIME, type KillStyle, type SetPlayId, type SpotName,
} from "./constants.ts";
import { fitOf, moveCarrierTo, nearestPp, placePp, placePpPinned, spotPos, type FormationSide, type PpSpot } from "./formation.ts";
import type { Corner, Skater, Vec2 } from "./likelihood.ts";
import { err, ok, type Result } from "./result.ts";
import type {
  Arrival, Call, EntryLane, EntryMethod, FaceoffDot, FaceoffTarget, GoalieState, Penalty, PpFormationName, RunInput, RunState,
} from "./sim-types.ts";
import {
  breakoutP, ENTRY_LOSS, entryLanding, faceoffWinner, joinSkaters, priceCalls, reboundArrival, wideSpot, type Evaluated, type Plan,
} from "./sim.ts";
import {
  entryOdds, drawTakers, faceoffOdds, goalieFor, isScreened, killStyleOf, legalShots, passOdds, pkShape, setPlayOdds, setPlayReceiver, setPlayTarget,
  shotOdds, shotSplit, type PricedShot,
  shotSeconds,
} from "./tempo.ts";

export type Grade = "best" | "close" | "costly" | "miss";
/** One option at a pause: the odds shown and the value in goals (0.12 = 12 points). */
export interface ValuedCall { call: Call; p: number; value: number }
/**
 * `options` holds every legal call in legalCalls order; at a faceoff or zone entry the same calls in each OTHER
 * formation follow. `best` is an index into it.
 */
export interface PauseEval { callIndex: number; options: ValuedCall[]; best: number }
export interface CallGrade {
  callIndex: number; call: Call; best: Call; grade: Grade; valuePts: number; bestPts: number; lossPts: number; p: number;
}

/** Internal control flow only: unwraps a Result inside the table builder; caught at the exported functions. */
class GraderError extends Error {}
function un<T>(r: Result<T>): T {
  if (!r.ok) throw new GraderError(r.error);
  return r.value;
}
function guarded<T>(f: () => T): Result<T> {
  try {
    return ok(f());
  } catch (e) {
    if (e instanceof GraderError) return err(`grader: ${e.message}`);
    throw e;
  }
}
/** Array read that must be in range (noUncheckedIndexedAccess). */
function at<T>(a: ArrayLike<T>, i: number): T {
  const v = a[i];
  if (v === undefined) throw new GraderError(`index ${i} out of range ${a.length}`);
  return v;
}

const SPOTS = Object.keys(OZ_SPOTS) as SpotName[];
const spotIndex = new Map(SPOTS.map((s, i) => [s, i]));
const spotNo = (s: SpotName): number => spotIndex.get(s) ?? -1;
const FORMATIONS = Object.keys(PP_FORMATIONS) as PpFormationName[];
const SET_PLAY_IDS = Object.keys(SET_PLAYS) as SetPlayId[];
const CORNERS: readonly Corner[] = ["top_left", "top_right", "bottom_left", "bottom_right", "five_hole"];
const TARGETS: readonly FaceoffTarget[] = ["point", "half_wall", "back"];
const SIDES: readonly FormationSide[] = ["left", "right"];
const LANES: readonly EntryLane[] = ["left", "middle", "right"];
const CONT_ENTRIES: readonly { method: EntryMethod; lane: EntryLane }[] = LANES.map((lane) => ({ method: "carry", lane }));

// How the puck arrived, as a small integer: 0 = settled, 1 + i = pass from skater i, REB = rebound.
const SETTLED = 0;
const REB = 7;
const ARRIVALS = 8;
const NO_SPOT = SPOTS.length;        // memo key for "settled"
const REB_SPOT = SPOTS.length + 1;   // memo key for "rebound"
const FROM_SPOTS = SPOTS.length + 2;
const SHOT_NUMS = 4;                 // pBlocked, then goal / save / miss probability overall

/** The clock ahead: strength per second and where steps get cut. Index = seconds from now, 0..H. */
interface Line {
  H: number;
  /** Seconds until the advantage ends (may lie past H when the game ends first). */
  ppEnd: number;
  segs: { pp: number; pk: number }[];
  seg: number[];
  /** First boundary strictly after t: a period end or H. */
  bound: number[];
  restart: boolean[];
  /** The PP net is empty (until its next goal). */
  pulled: boolean;
  /** Expected net goals after a PP goal at t (without that goal), for context k. */
  afterGoal: (k: number, t: number) => number;
}
/** A formation and its strong side: what regroups, draws and entries depend on. */
interface Ctx {
  formation: PpFormationName; side: FormationSide;
  clear: Float64Array; entry: Float64Array; centre: Float64Array; dot: Float64Array; pkCentre: Float64Array;
}
/**
 * Precomputed options of every reachable state (carrier + arrival) of an arrangement, as two flat streams read
 * front to back by the hot loop. Per state:
 *   ix: slot (c * ARRIVALS + r), shot site, #passes, #shots, #plays, then (slot of the receiver, fail index) per
 *       pass and (fail index, site) per play
 *   p:  pass odds, then SHOT_NUMS per shot, then pass odds + SHOT_NUMS per play
 */
interface Options { states: number; ix: Int32Array; p: Float64Array }
/** What a shot from one spot leads to when it does not score. */
interface Site { near: number; nearR: number; wide: number; wideR: number; net: number; netR: number; dotK: number }
interface Arr {
  k: number;
  spots: PpSpot[];
  /** First second this arrangement can occur. */
  from: number;
  /** Per strength segment: spots with joined skaters, every reachable state, shot sites (first n = the carriers' own spots). */
  bySeg: ({ spots: PpSpot[]; opts: Options; sites: Site[]; scramble: number[] } | null)[];
  /** [t * n * ARRIVALS + c * ARRIVALS + r] */
  v: Float64Array;
  /** Per PP skater nearest the puck: PK in possession, loose puck, failed pass. [t * n + c] */
  pk: Float64Array; loose: Float64Array; fail: Float64Array;
}

/** All tables for one pause. Second t of every table is t seconds after it, so later pauses can be valued too. */
interface Tables {
  input: RunInput; kill: KillStyle; passS: number; line: Line;
  ctxs: Ctx[]; arrs: Arr[]; byKey: Map<string, Arr>; n: number;
  /** Lineups [ctx][strength segment] and entry landings `${ctx}/${pp}/${method}/${lane}`. */
  lineups: Arr[][]; landings: Map<string, { arr: Arr; holder: number }>;
  /** Best draw odds per strength segment. */
  drawP: number[];
  entryP: Map<string, number>;
}

const arrKey = (k: number, spots: readonly PpSpot[]): string => `${k}|${spots.map((x) => `${x.id}:${x.spot}`).join()}`;
const indexOf = (spots: readonly PpSpot[], id: number): number => spots.findIndex((x) => x.id === id);
const nearIdx = (spots: readonly PpSpot[], p: Vec2): number => indexOf(spots, un(nearestPp(spots, p)));
const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dotSide = (dot: FaceoffDot, side: FormationSide): FormationSide => (dot === "centre" ? side : dot === "oz_left" ? "left" : "right");

/** O(T x K^2). The clock from absolute second `now` on, if the PP does not score. chainGoals fills in afterGoal. */
function timeline(state: RunState, input: RunInput, now: number): Line & { pens: Penalty[][]; periods: number[] } {
  const gt = input.gameType;
  const ppEnd = (ppEndS(state.penalties) ?? now) - now;
  const segs: Line["segs"] = [], seg: number[] = [], restart: boolean[] = [], pens: Penalty[][] = [], periods: number[] = [];
  let period = state.clock.period;
  let periodEnd = now - state.clock.elapsedS + un(periodLengthS(period, gt));
  let H = ppEnd;
  for (let t = 0; t <= H; t++) {
    restart.push(false);
    if (now + t === periodEnd && t < ppEnd) {
      // Mirrors clock.endPeriod: an untied third period and a regular-season overtime end the game.
      const over = period >= REGULATION_PERIODS && (period === REGULATION_PERIODS ? state.score.pp !== state.score.pk : gt === 2);
      if (over) H = t;
      else {
        restart[t] = true;
        period++;
        periodEnd += un(periodLengthS(period, gt));
      }
    }
    const ps = expireUpTo(state.penalties, now + t, true);
    pens.push(ps);
    periods.push(period);
    const st = t < H ? un(strengthOf(ps, state.goaliePulled, period, gt)) : segs[segs.length - 1] ?? { pp: 0, pk: 0 };
    let i = segs.findIndex((x) => x.pp === st.pp && x.pk === st.pk);
    if (i < 0) i = segs.push({ pp: st.pp, pk: st.pk }) - 1;
    seg.push(i);
  }
  return { H, ppEnd, segs, seg, bound: bounds(H, restart), restart, pulled: state.goaliePulled, afterGoal: () => 0, pens, periods };
}

/** O(T). */
function bounds(H: number, restart: readonly boolean[]): number[] {
  const out: number[] = Array<number>(H + 1).fill(H);
  for (let t = H - 1; t >= 0; t--) out[t] = t + 1 === H || restart[t + 1] === true ? t + 1 : at(out, t + 1);
  return out;
}

/**
 * What a pause needs priced beyond the usual continuation. entrySide: also price drops and dumps from that side.
 * landFrom: first second a zone entry can have landed (tables of entry landings start there).
 */
interface Roots {
  arrs: { formation: PpFormationName; side: FormationSide; spots: PpSpot[] }[];
  formations: PpFormationName[];
  entrySide: FormationSide | null;
  landFrom: number;
}

/**
 * Build and fill every table for `line`. Pricing is memoised by geometry (who, from where, to where, where
 * the puck came from), which arrangements share.
 */
function solve(input: RunInput, kill: KillStyle, line: Line, roots: Roots,
  goalValue?: (T: Tables) => Line["afterGoal"]): Tables {
  const { H, segs } = line;
  const n = Math.max(...segs.map((s) => s.pp));
  const skaters = new Map(input.pp.skaters.map((s, i) => [s.id, { s, i }]));
  const who = (id: number): { s: RunInput["pp"]["skaters"][number]; i: number } => skaters.get(id) ?? un(err(`unknown PP skater ${id}`));
  const standing = (id: number, spot: SpotName): Skater => ({ ...who(id).s, pos: spotPos(spot) });
  const ctxs: Ctx[] = [];
  const arr64 = (): Float64Array => new Float64Array(H + 1);
  const ctxOf = (formation: PpFormationName, side: FormationSide): number => {
    const i = ctxs.findIndex((c) => c.formation === formation && c.side === side);
    return i >= 0 ? i : ctxs.push({ formation, side, clear: arr64(), entry: arr64(), centre: arr64(), dot: arr64(), pkCentre: arr64() }) - 1;
  };
  const arrs: Arr[] = [], byKey = new Map<string, Arr>();
  const addArr = (k: number, spots: PpSpot[], from = 0): Arr => {
    const key = arrKey(k, spots);
    const had = byKey.get(key);
    if (had !== undefined) {
      had.from = Math.min(had.from, from);
      return had;
    }
    const a: Arr = { k, spots, from, bySeg: [], v: new Float64Array((H + 1) * n * ARRIVALS), pk: new Float64Array((H + 1) * n),
      loose: new Float64Array((H + 1) * n), fail: new Float64Array((H + 1) * n) };
    byKey.set(key, a);
    arrs.push(a);
    return a;
  };

  // ---- arrangements
  for (const r of roots.arrs) addArr(ctxOf(r.formation, r.side), r.spots);
  for (const f of roots.formations) for (const side of SIDES) ctxOf(f, side);
  const fit = fitOf(input);
  const lineups: Arr[][] = [], landings: Tables["landings"] = new Map(), entryP = new Map<string, number>();
  const allEntries = (["carry", "drop", "dump"] as const).flatMap((method) => LANES.map((lane) => ({ method, lane })));
  const qb = input.pp.skaters[0];
  if (qb === undefined) throw new GraderError("no PP skaters");
  const ppCounts = [...new Set(segs.map((s) => s.pp))];
  for (let k = 0; k < ctxs.length; k++) {
    const { formation, side } = at(ctxs, k);
    const byCount = new Map(ppCounts.map((c) => [c,
      addArr(k, un(placePp(input.pp.skaters.slice(0, c).map((s) => s.id), formation, qb.id, side, fit)))]));
    lineups.push(segs.map((s) => byCount.get(s.pp) ?? un(err("no lineup"))));
    for (const { method, lane } of side === roots.entrySide ? allEntries : CONT_ENTRIES) {
      entryP.set(`${k}/${method}/${lane}`, entryOdds({ ...qb }, method, lane, side).p);
      const k2 = ctxOf(formation, lane === "middle" ? side : lane), to = at(ctxs, k2);
      const land = entryLanding(method, lane, to.side);
      for (const c of ppCounts) {
        const ids = input.pp.skaters.slice(0, c).map((s) => s.id);
        const pins: PpSpot[] = [{ id: qb.id, spot: land.carrier }];
        const trailer = ids[1];
        if (land.trailer !== null && trailer !== undefined) pins.push({ id: trailer, spot: land.trailer });
        const arr = addArr(k2, un(placePpPinned(ids, formation, to.side, pins, fit)), roots.landFrom);
        const holder = land.trailer !== null && trailer !== undefined ? trailer : qb.id;
        landings.set(`${k}/${c}/${method}/${lane}`, { arr, holder: indexOf(arr.spots, holder) });
      }
    }
  }
  const drawP = segs.map((g) => Math.max(...drawTakers(input.pp.skaters.slice(0, g.pp)).map((s) => un(faceoffOdds(input, s)).p)));

  // ---- pricing, memoised by geometry
  const passMemo = new Map<number, number>(), shotMemo = new Map<number, Float64Array>();
  const playMemo = new Map<number, { p: number; shot: Float64Array }>();
  const shapeMemo = new Map<number, { pk: Vec2[]; goalie: GoalieState }>();
  const arrivalOf = (from: number): Arrival => (from === NO_SPOT ? null
    : from === REB_SPOT ? { from: { x: NET.x, y: NET.y }, how: "rebound" } : { from: spotPos(at(SPOTS, from)), how: "pass" });
  const shape = (spot: SpotName, from: number, pkN: number): { pk: Vec2[]; goalie: GoalieState } => {
    const key = (spotNo(spot) * FROM_SPOTS + from) * 8 + pkN;
    let r = shapeMemo.get(key);
    if (r === undefined) {
      const p = spotPos(spot), a = arrivalOf(from);
      r = { pk: un(pkShape(p, a, pkN, kill)), goalie: goalieFor(p, a) };
      shapeMemo.set(key, r);
    }
    return r;
  };
  const optionsFor = (ix: number[], num: number[], spots: readonly PpSpot[], c: number, r: number, pkN: number,
    siteOf: (spot: SpotName) => number): void => {
    const me = at(spots, c), meI = who(me.id).i;
    const from = r === SETTLED ? NO_SPOT : r === REB ? REB_SPOT : spotNo(at(spots, r - 1).spot);
    const base = ((meI * SPOTS.length + spotNo(me.spot)) * FROM_SPOTS + from) * 8 + pkN;
    const { pk, goalie } = shape(me.spot, from, pkN), arrival = arrivalOf(from), pos = spotPos(me.spot);
    const head = ix.push(c * ARRIVALS + r, c, spots.length - 1, 0, 0);
    spots.forEach((x, j) => {
      if (j === c) return;
      const key = base * SPOTS.length + spotNo(x.spot);
      let p = passMemo.get(key);
      if (p === undefined) {
        p = un(passOdds(standing(me.id, me.spot), standing(x.id, x.spot), pk, kill, arrival)).p;
        passMemo.set(key, p);
      }
      num.push(p);
      ix.push(j * ARRIVALS + 1 + c, nearIdx(spots, mid(pos, spotPos(x.spot))));
    });
    const screened = isScreened(spots, me.id);
    const shotKey = base * 2 + (screened ? 1 : 0);
    let shots = shotMemo.get(shotKey);
    if (shots === undefined) {
      const sk = standing(me.id, me.spot);
      shots = worthwhile(legalShots(me.spot, arrival).flatMap((o) => CORNERS.map((corner) =>
        shotNumbers(un(shotOdds(input, sk, o, corner, pk, goalie, screened, arrival))))));
      shotMemo.set(shotKey, shots);
    }
    num.push(...shots);
    let plays = 0;
    SET_PLAY_IDS.forEach((id, pi) => {
      const t = setPlayTarget(id, pos);
      const rid = t === null ? null : setPlayReceiver(spots, me.id, t.spot);
      if (t === null || rid === null) return;
      const scr = isScreened(spots, rid);
      const key = ((base * SET_PLAY_IDS.length + pi) * input.pp.skaters.length + who(rid).i) * 2 + (scr ? 1 : 0);
      let m = playMemo.get(key);
      if (m === undefined) {
        const o = un(setPlayOdds(input, id, standing(me.id, me.spot), standing(rid, t.spot), t.corner, pk, kill, arrival, scr));
        m = { p: o.pass.p, shot: shotNumbers(o.shot) };
        playMemo.set(key, m);
      }
      ix.push(nearIdx(spots, mid(pos, spotPos(t.spot))), siteOf(t.spot));
      num.push(m.p, ...m.shot);
      plays++;
    });
    ix[head - 2] = shots.length / SHOT_NUMS;
    ix[head - 1] = plays;
  };
  const kOther = (k: number, side: FormationSide): number => ctxOf(at(ctxs, k).formation, side);
  for (const a of arrs) {
    const { formation, side } = at(ctxs, a.k);
    a.bySeg = segs.map((s) => {
      if (s.pp < a.spots.length) return null; // built for a later, bigger power play
      const spots = s.pp === a.spots.length ? a.spots : un(joinSkaters(a.spots, formation, side, s.pp, input));
      const siteSpots = spots.map((x) => x.spot);
      const siteOf = (sp: SpotName): number => {
        const i = siteSpots.indexOf(sp);
        return i >= 0 ? i : siteSpots.push(sp) - 1;
      };
      const ix: number[] = [], num: number[] = [];
      let states = 0;
      for (let c = 0; c < s.pp; c++) {
        for (let r = 0; r < ARRIVALS; r++) {
          const reachable = r === SETTLED || (r === REB ? reboundArrival(at(spots, c).spot) !== null : r - 1 !== c && r - 1 < s.pp);
          if (!reachable) continue;
          optionsFor(ix, num, spots, c, r, s.pk, siteOf);
          states++;
        }
      }
      return {
        spots, opts: { states, ix: Int32Array.from(ix), p: Float64Array.from(num) },
        scramble: spots.map((x) => (reboundArrival(x.spot) === null ? SETTLED : REB)),
        sites: siteSpots.map((sp) => ({ ...siteBase(spots, sp), dotK: kOther(a.k, spotPos(sp).y >= 0 ? "left" : "right") })),
      };
    });
  }

  const T: Tables = { input, kill, passS: KILL[kill].PASS_S, line, ctxs, arrs, byKey, n, lineups, landings, drawP, entryP };
  if (goalValue !== undefined) line.afterGoal = goalValue(T);
  fill(T);
  return T;
}

/** O(S). Who gets to a blocked, wide or rebounding shot from `spot`, and whether that is a scramble. */
function siteBase(spots: readonly PpSpot[], spot: SpotName): Omit<Site, "dotK"> {
  const p = spotPos(spot), near = nearIdx(spots, p), wide = nearIdx(spots, wideSpot(p));
  const front = spots.findIndex((x) => x.spot === "net_front");
  const net = front >= 0 ? front : nearIdx(spots, NET);
  const scr = (i: number): number => (reboundArrival(at(spots, i).spot) === null ? SETTLED : REB);
  return { near, nearR: scr(near), wide, wideR: scr(wide), net, netR: scr(net) };
}

/** pBlocked and the overall goal / save / miss probabilities of a priced shot. O(1). */
function shotNumbers(s: PricedShot): Float64Array {
  const { pGU, saveCut } = shotSplit(s), open = 1 - s.pBlocked;
  return Float64Array.of(s.pBlocked, open * pGU, open * (saveCut - pGU), open * (1 - saveCut));
}

/**
 * O(C^2). Drop shots another shot beats whatever happens next. All shots of one state share pBlocked, so two
 * differ by (goal gap) x (G - M) + (save gap) x (S - M). A goal is worth at least 1 and a save or a miss leaves
 * about the same (S - M is far below half of G - M), so a goal gap of half the save gap decides it.
 */
function worthwhile(shots: readonly Float64Array[]): Float64Array {
  const g = (x: Float64Array): number => at(x, 1), sv = (x: Float64Array): number => at(x, 2);
  const kept = shots.filter((a, i) => !shots.some((b, j) => {
    const lead = g(b) - g(a) - Math.abs(sv(b) - sv(a)) / 2;
    return lead > 0 || (lead === 0 && j < i);
  }));
  return Float64Array.from(kept.flatMap((x) => [...x]));
}

/** Net value of a shot from `site` resolved at t1 (not cut). `w` = value of [block, goal, save, miss]. O(1). */
function shotValue(shot: Float64Array, o: number, wb: number, wg: number, ws: number, wm: number): number {
  return (shot[o] ?? 0) * wb + (shot[o + 1] ?? 0) * wg + (shot[o + 2] ?? 0) * ws + (shot[o + 3] ?? 0) * wm;
}

/** What follows a blocked / saved / missed shot from a site at second t, all resolved in that same second. O(1). */
function afterShot(T: Tables, a: Arr, s: Site, t: number): { blocked: number; saved: number; missed: number } {
  const v = t * T.n * ARRIVALS, p = t * T.n;
  const won = (c: number, r: number, pp: number): number =>
    pp * (a.v[v + c * ARRIVALS + r] as number) + (1 - pp) * (a.pk[p + c] as number);
  return {
    blocked: won(s.near, s.nearR, RECOVERY.BLOCKED_PP_P),
    saved: RECOVERY.SAVE_FREEZE_P * (at(T.ctxs, s.dotK).dot[t] as number)
      + (1 - RECOVERY.SAVE_FREEZE_P) * won(s.net, s.netR, RECOVERY.REBOUND_PP_P),
    missed: won(s.wide, s.wideR, RECOVERY.MISS_PP_P),
  };
}

/** Value of an entry from context k started at second t. O(1). */
function entryValue(T: Tables, k: number, method: EntryMethod, lane: EntryLane, p: number, t: number, kLand: number): number {
  const { line } = T, b = at(line.bound, t), t1 = Math.min(t + TIME.ENTRY_S, b);
  const from = at(T.ctxs, k);
  if (t + TIME.ENTRY_S > b) return at(from.clear, b); // cut: nothing drawn, formation unchanged
  const land = T.landings.get(`${kLand}/${at(line.segs, at(line.seg, t1)).pp}/${method}/${lane}`);
  if (land === undefined) throw new GraderError(`no landing for ${method}/${lane}`);
  const home = at(at(T.lineups, land.arr.k), at(line.seg, t));
  const lost = at(home.pk, t1 * T.n + nearIdx(home.spots, ENTRY_LOSS));
  const t2 = t1 === b ? b : Math.min(t1 + TIME.SETUP_S, at(line.bound, t1));
  return p * at(land.arr.v, (t2 * T.n + land.holder) * ARRIVALS + SETTLED) + (1 - p) * lost;
}

/** Best draw at an offensive dot (side of context k), lineup in formation, started at t. O(1). */
function dotValue(T: Tables, k: number, t: number): number {
  const { line } = T, b = at(line.bound, t), t1 = t + TIME.FACEOFF_S, c = at(T.ctxs, k);
  if (t1 > b) return at(c.clear, b);
  const a = at(at(T.lineups, k), at(line.seg, t)), dot: FaceoffDot = c.side === "left" ? "oz_left" : "oz_right";
  let win = -Infinity;
  for (const target of TARGETS) {
    const w = indexOf(a.spots, un(faceoffWinner(a.spots, target, dot)));
    win = Math.max(win, at(a.v, (t1 * T.n + w) * ARRIVALS + SETTLED));
  }
  const p = at(T.drawP, at(line.seg, t));
  return p * win + (1 - p) * lostDraw(at(c.clear, t1), at(a.pk, t1 * T.n + nearIdx(a.spots, FACEOFF_DOTS[dot])));
}
const lostDraw = (clear: number, pk: number): number => FACEOFF.LOSS_CLEAR_P * clear + (1 - FACEOFF.LOSS_CLEAR_P) * pk;

/** Centre draw: a win is a zone entry, a loss puts the PK on the puck outside the zone. O(1). */
function centreValue(T: Tables, kWin: number, k: number, p: number, t: number): number {
  const b = at(T.line.bound, t), t1 = t + TIME.FACEOFF_S, c = at(T.ctxs, k);
  if (t1 > b) return at(c.clear, b);
  return p * at(at(T.ctxs, kWin).entry, t1) + (1 - p) * lostDraw(at(c.clear, t1), at(c.pkCentre, t1));
}

/** Expected value of a PK possession resolving at t1, given the value if the PP takes the puck back. Mirrors "pk_possession". O(1). */
function possession(pulled: boolean, clear: number, back: number): number {
  const en = pulled ? PK.EN_CLEAR_GOAL_P : 0, sh = pulled ? PK.EN_GOAL_P : PK.SH_GOAL_P;
  return PK.CLEAR_P * (-en + (1 - en) * clear) + PK.SH_CHANCE_P * (-sh + (1 - sh) * clear)
    + (1 - PK.CLEAR_P - PK.SH_CHANCE_P) * back;
}

/**
 * Backward pass. Every event takes at least a second, so at second t everything needed is already known.
 * Tables at a boundary second hold the value of what the boundary turns play into: 0 at the end, a centre
 * draw at a period break. O(T x A x S x R x C).
 */
function fill(T: Tables): void {
  const { line, ctxs, arrs, n, passS, input } = T;
  const { H, bound, seg, restart, pulled } = line;
  const breakP = input.settings.askEveryTouch ? Math.max(...(["carry", "pass", "rim"] as const).map(breakoutP)) : BREAKOUT.PASS_P;
  const stride = n * ARRIVALS;
  // Per arrangement: value of [blocked, saved, missed] per site and second, filled as the pass goes.
  const chains = arrs.map((a) => {
    const w = Math.max(1, ...a.bySeg.map((s) => s?.sites.length ?? 0));
    return { w, d: new Float64Array((H + 1) * w * 3) };
  });
  for (let t = H - 1; t >= 0; t--) {
    const b = at(bound, t), si = at(seg, t);
    const t1 = (d: number): number => Math.min(t + d, b);
    // Centre draw first: at a period break it is what every other table falls back to.
    for (let k = 0; k < ctxs.length; k++) {
      const c = at(ctxs, k);
      const poss = t1(TIME.PK_POSSESSION_S), cut = t + TIME.PK_POSSESSION_S > b;
      c.pkCentre[t] = cut ? at(c.clear, b) : possession(pulled, at(c.clear, poss), at(c.entry, poss));
      c.centre[t] = centreValue(T, k, k, at(T.drawP, si), t);
    }
    if (restart[t] === true) {
      for (const c of ctxs) for (const x of [c.clear, c.entry, c.dot, c.pkCentre]) x[t] = at(c.centre, t);
      for (let i = 0; i < arrs.length; i++) {
        const a = at(arrs, i), v = at(at(ctxs, a.k).centre, t), ch = at(chains, i);
        a.v.fill(v, t * stride, (t + 1) * stride);
        for (const x of [a.pk, a.loose, a.fail]) x.fill(v, t * n, (t + 1) * n);
        ch.d.fill(v, t * ch.w * 3, (t + 1) * ch.w * 3);
      }
      continue;
    }
    for (let k = 0; k < ctxs.length; k++) {
      const c = at(ctxs, k);
      // clear -> regroup -> breakout -> entry; too little time left ends the run.
      if (line.ppEnd - t < CLEAR_REENTRY_MIN_S) c.clear[t] = 0;
      else {
        const r = t1(TIME.REGROUP_S);
        const r2 = r === b ? b : Math.min(r + TIME.BREAKOUT_S, at(bound, r));
        const cut = r === b || r + TIME.BREAKOUT_S > at(bound, r);
        c.clear[t] = cut ? at(c.clear, r2) : breakP * at(c.entry, r2) + (1 - breakP) * at(c.clear, r2);
      }
      let e = -Infinity;
      for (const { method, lane } of CONT_ENTRIES) e = Math.max(e, entryValue(T, k, method, lane, T.entryP.get(`${k}/${method}/${lane}`) ?? 0, t, k));
      c.entry[t] = e;
      c.dot[t] = dotValue(T, k, t);
    }
    const shotT = t + shotSeconds(b - t), passT = t + passS, playT = passT + TIME.SHOT_S;
    for (let ai = 0; ai < arrs.length; ai++) {
      const a = at(arrs, ai), s = at(a.bySeg, si);
      if (s === null || t < a.from) continue;
      const clear = at(ctxs, a.k).clear, ch = at(chains, ai), m = s.spots.length, { v: V, pk, loose: L, fail } = a, D = ch.d;
      const gShot = shotT <= b ? 1 + line.afterGoal(a.k, shotT) : 0, gPlay = playT <= b ? 1 + line.afterGoal(a.k, playT) : 0;
      const end = at(clear, b); // all tables of a context agree at a boundary
      const vPass = passT * stride, fPass = passT * n, fPlay = playT * n, row = t * stride;
      const cShot = shotT * ch.w * 3, cPlay = playT * ch.w * 3;
      // Hot loop: indexes come from optionsFor and stay in range, hence the plain casts.
      const { ix, p: num, states } = s.opts;
      for (let q = 0, i = 0, k = 0; q < states; q++) {
        const slot = ix[i] as number, w0 = (ix[i + 1] as number) * 3, passes = ix[i + 2] as number, shots = ix[i + 3] as number;
        const plays = ix[i + 4] as number;
        i += 5;
        let best = shotT > b ? end : -Infinity;
        if (passT <= b) {
          for (let j = 0; j < passes; j++) {
            const p = num[k + j] as number;
            const v = p * (V[vPass + (ix[i + 2 * j] as number)] as number) + (1 - p) * (fail[fPass + (ix[i + 2 * j + 1] as number)] as number);
            if (v > best) best = v;
          }
        } else if (end > best) best = end;
        i += 2 * passes;
        k += passes;
        if (shotT <= b) {
          const wb = D[cShot + w0] as number, ws = D[cShot + w0 + 1] as number, wm = D[cShot + w0 + 2] as number;
          for (let j = k; j < k + shots * SHOT_NUMS; j += SHOT_NUMS) {
            const v = (num[j] as number) * wb + (num[j + 1] as number) * gShot + (num[j + 2] as number) * ws + (num[j + 3] as number) * wm;
            if (v > best) best = v;
          }
        }
        k += shots * SHOT_NUMS;
        if (playT <= b) {
          for (let j = 0; j < plays; j++) {
            const o = k + j * (1 + SHOT_NUMS), p = num[o] as number, w = cPlay + (ix[i + 2 * j + 1] as number) * 3;
            const v = p * ((num[o + 1] as number) * (D[w] as number) + (num[o + 2] as number) * gPlay
              + (num[o + 3] as number) * (D[w + 1] as number) + (num[o + 4] as number) * (D[w + 2] as number))
              + (1 - p) * (fail[fPlay + (ix[i + 2 * j] as number)] as number);
            if (v > best) best = v;
          }
        } else if (plays > 0 && end > best) best = end;
        i += 2 * plays;
        k += plays * (1 + SHOT_NUMS);
        V[row + slot] = best;
      }
      const poss = t + TIME.PK_POSSESSION_S, loose = t + TIME.LOOSE_S;
      const cPoss = poss > b ? 0 : clear[poss] as number;
      for (let c = 0; c < m; c++) {
        const held = poss > b ? end : possession(pulled, cPoss, V[(poss * n + c) * ARRIVALS + SETTLED] as number);
        const free = loose > b ? end : RECOVERY.LOOSE_PP_P * (V[(loose * n + c) * ARRIVALS + (s.scramble[c] as number)] as number)
          + (1 - RECOVERY.LOOSE_PP_P) * (pk[loose * n + c] as number);
        pk[t * n + c] = held;
        L[t * n + c] = free;
        fail[t * n + c] = RECOVERY.PASS_INTERCEPT_P * held + (1 - RECOVERY.PASS_INTERCEPT_P) * free;
      }
      for (let i = 0; i < s.sites.length; i++) {
        const x = afterShot(T, a, at(s.sites, i), t), w = (t * ch.w + i) * 3;
        ch.d[w] = x.blocked;
        ch.d[w + 1] = x.saved;
        ch.d[w + 2] = x.missed;
      }
    }
  }
}

// ============================================================================ from a state to values

/**
 * Fill in what a PP goal at each second leaves: nothing (the usual case), the same clock (a major), or a new
 * and shorter one, valued by its own table at a constant strength. O(T x K^2 + one solve per distinct strength).
 */
function chainGoals(state: RunState, input: RunInput, kill: KillStyle, now: number, line: ReturnType<typeof timeline>,
  self: () => Tables): void {
  const kinds: (null | "self" | { key: string; rem: number })[] = [null];
  const need = new Map<string, { pp: number; pk: number; H: number; again: boolean }>();
  for (let t = 1; t <= line.H; t++) {
    const abs = now + t, period = at(line.periods, t - 1);
    const before = expireUpTo(state.penalties, abs, false), released = releaseOnGoal(before, abs);
    const left = expireUpTo(released, abs, true), end = ppEndS(left);
    if (period > REGULATION_PERIODS || end === null) { kinds.push(null); continue; }
    if (!state.goaliePulled && JSON.stringify(before) === JSON.stringify(released)) { kinds.push("self"); continue; }
    let rem = end - abs;
    if (period === REGULATION_PERIODS && state.score.pp + 1 !== state.score.pk) {
      const e = line.bound.find((x) => x >= t) ?? line.H; // untied after the goal: the game ends with the period
      rem = Math.min(rem, Math.max(0, e - t));
    }
    if (rem <= 0) { kinds.push(null); continue; }
    const st = un(strengthOf(expireUpTo(left, abs + Math.floor(rem / 2), true), false, period, input.gameType));
    const again = ppActive(releaseOnGoal(left, abs + 1));
    const key = `${st.pp}v${st.pk}${again ? "+" : ""}`;
    need.set(key, { ...st, H: Math.max(rem, need.get(key)?.H ?? 0), again });
    kinds.push({ key, rem });
  }
  const subs = new Map<string, Tables>();
  for (const [key, w] of need) {
    const restart = Array<boolean>(w.H + 1).fill(false);
    const sub: Line = { H: w.H, ppEnd: w.H, segs: [{ pp: w.pp, pk: w.pk }], seg: Array<number>(w.H + 1).fill(0), restart,
      bound: bounds(w.H, restart), pulled: false, afterGoal: () => 0 };
    subs.set(key, solve(input, kill, sub, { arrs: [], formations: [state.formation], entrySide: null, landFrom: 0 },
      w.again ? (T) => (k, t) => at(at(T.ctxs, k).centre, t) : undefined));
  }
  line.afterGoal = (k, t) => {
    const kind = at(kinds, t);
    if (kind === null) return 0;
    if (kind === "self") return at(at(self().ctxs, k).centre, t);
    const T = subs.get(kind.key), side = at(self().ctxs, k).side, c = T?.ctxs.find((x) => x.side === side);
    if (T === undefined || c === undefined) throw new GraderError(`no table for a goal at ${t}`);
    return at(c.centre, T.line.H - kind.rem);
  };
}

/** Tables covering `state`, every option at it, and every later pause of the same power play under sound play. */
interface Solved { T: Tables; now: number }

/** `reuse`: the tables will also value pauses that do not follow from `view`, so nothing may be left out. */
function solveFrom(view: RunState, input: RunInput, priced: readonly Evaluated[], reuse = false): Solved {
  const now = un(absS(view.clock, input.gameType)), kill = killStyleOf(input);
  const line = timeline(view, input, now);
  const { formation, formationSide: side } = view;
  const arrs: Roots["arrs"] = [{ formation, side, spots: view.ppSpots }];
  const formations = new Set<PpFormationName>([formation]);
  for (const { plan } of priced) {
    if (plan.kind === "skate" && view.carrier.kind === "pp") {
      arrs.push({ formation, side, spots: un(moveCarrierTo(view.ppSpots, view.carrier.id, plan.to)) });
    } else if (plan.kind === "zone_entry") {
      formations.add(plan.formation);
    } else if (plan.kind === "faceoff" && plan.formation !== undefined) {
      formations.add(plan.formation);
      if (plan.dot !== "centre") arrs.push({ formation: plan.formation, side: dotSide(plan.dot, side), spots: afterDraw(view, input, plan) });
    }
  }
  let T: Tables | null = null;
  chainGoals(view, input, kill, now, line, () => T ?? un(err("tables are not ready")));
  // From play in the zone it takes a clear, a regroup, a breakout, an entry and a set-up to land anywhere.
  const loop = TIME.REGROUP_S + TIME.BREAKOUT_S + TIME.ENTRY_S + TIME.SETUP_S;
  const inZone = view.phase.kind === "decision" || (view.phase.kind === "faceoff" && view.phase.dot !== "centre");
  const landFrom = !reuse && inZone && !line.restart.slice(0, loop).includes(true) ? Math.min(loop, line.H) : 0;
  T = solve(input, kill, line, { arrs, formations: [...formations], landFrom,
    entrySide: view.phase.kind === "zone_entry" ? side : null }, (built) => { T = built; return line.afterGoal; });
  return { T, now };
}

/** O(S^2). Arrangement after a draw won at an offensive dot: the winner stays put, a new formation forms round him. */
function afterDraw(view: RunState, input: RunInput, plan: Extract<Plan, { kind: "faceoff" }>): PpSpot[] {
  if (plan.formation === undefined || plan.formation === view.formation) return view.ppSpots;
  const w = un(faceoffWinner(view.ppSpots, plan.target, plan.dot)), spot = view.ppSpots.find((x) => x.id === w)?.spot;
  if (spot === undefined) throw new GraderError("draw winner has no spot");
  const ids = input.pp.skaters.map((s) => s.id).filter((id) => view.ppSpots.some((x) => x.id === id));
  return un(placePpPinned(ids, plan.formation, dotSide(plan.dot, view.formationSide), [{ id: w, spot }], fitOf(input)));
}

/** Value of one priced option at `view`, `t` seconds after the tables start. O(S). */
function planValue({ T }: Solved, view: RunState, e: Evaluated, t: number): number {
  const { line, ctxs, n } = T, { plan } = e, b = at(line.bound, t), t1 = t + e.option.durationS;
  const k = ctxs.findIndex((c) => c.formation === view.formation && c.side === view.formationSide);
  const kOf = (f: PpFormationName, side: FormationSide): number => ctxs.findIndex((c) => c.formation === f && c.side === side);
  const ctx = at(ctxs, k);
  if (t1 > b) return at(ctx.clear, b);
  const find = (kk: number, spots: readonly PpSpot[]): Arr => T.byKey.get(arrKey(kk, spots)) ?? un(err("arrangement is not in the tables"));
  const vAt = (a: Arr, c: number, r: number): number => at(a.v, (t1 * n + c) * ARRIVALS + r);
  switch (plan.kind) {
    case "zone_entry":
      return entryValue(T, k, plan.method, plan.lane, plan.p, t, kOf(plan.formation, view.formationSide));
    case "breakout": return plan.p * at(ctx.entry, t1) + (1 - plan.p) * at(ctx.clear, t1);
    case "faceoff": {
      const f = plan.formation ?? view.formation;
      if (plan.dot === "centre") return centreValue(T, kOf(f, view.formationSide), k, plan.p, t);
      const w = un(faceoffWinner(view.ppSpots, plan.target, plan.dot));
      const won = find(kOf(f, dotSide(plan.dot, view.formationSide)), afterDraw(view, T.input, plan)), here = find(k, view.ppSpots);
      return plan.p * vAt(won, indexOf(won.spots, w), SETTLED)
        + (1 - plan.p) * lostDraw(at(ctx.clear, t1), at(here.pk, t1 * n + nearIdx(here.spots, FACEOFF_DOTS[plan.dot])));
    }
    default: break;
  }
  const c = view.carrier.kind === "pp" ? indexOf(view.ppSpots, view.carrier.id) : -1;
  const a = find(k, view.ppSpots), set = at(a.bySeg, at(line.seg, t));
  if (c < 0 || set === null) throw new GraderError("no carrier to value");
  const fail = (table: Float64Array, m: Vec2): number => at(table, t1 * n + nearIdx(set.spots, m));
  const shot = (spot: SpotName, s: PricedShot): number => {
    const site: Site = { ...siteBase(set.spots, spot), dotK: kOf(view.formation, spotPos(spot).y >= 0 ? "left" : "right") };
    const x = afterShot(T, a, site, t1);
    return shotValue(shotNumbers(s), 0, x.blocked, 1 + line.afterGoal(k, t1), x.saved, x.missed);
  };
  switch (plan.kind) {
    case "pass": return plan.p * vAt(a, indexOf(set.spots, plan.to), 1 + c) + (1 - plan.p) * fail(a.fail, plan.mid);
    case "skate": return plan.p * vAt(find(k, un(moveCarrierTo(view.ppSpots, at(view.ppSpots, c).id, plan.to))), c, SETTLED)
      + (1 - plan.p) * fail(a.loose, plan.mid);
    case "shoot": return shot(at(set.spots, c).spot, plan.shot);
    case "set_play": return plan.passP * shot(plan.toSpot, plan.shot) + (1 - plan.passP) * fail(a.fail, plan.mid);
  }
}

/** Every option of a pause: the legal calls, then (draws and entries) the same calls in the other formations. O(C x pricing). */
function pauseOptions(state: RunState, input: RunInput): { view: RunState; priced: Evaluated[] } {
  const base = un(priceCalls(state, input));
  const kind = state.phase.kind;
  if (kind !== "faceoff" && kind !== "zone_entry") return base;
  const others = FORMATIONS.filter((f) => f !== base.view.formation).flatMap((formation) =>
    base.priced.flatMap(({ option: { call } }): Call[] =>
      (call.type === "faceoff" || call.type === "zone_entry" ? [{ ...call, formation }] : [])));
  return { view: base.view, priced: [...base.priced, ...un(priceCalls(state, input, others)).priced] };
}

/** Grade every option at a pause. Errors on an ended run or malformed input. Cost: see the header. */
export function evaluatePause(state: RunState, input: RunInput): Result<PauseEval> {
  return guarded(() => {
    const { view, priced } = pauseOptions(state, input);
    if (priced.length === 0) throw new GraderError("no legal calls");
    const solved = solveFrom(view, input, priced);
    const options = priced.map((e) => ({ call: e.option.call, p: e.option.p, value: planValue(solved, view, e, 0) }));
    let best = 0;
    options.forEach((o, i) => { if (o.value > at(options, best).value) best = i; });
    return { callIndex: view.callCount, options, best };
  });
}

/**
 * The continuation policy behind the values, as a playable policy (see the header): it picks what the
 * tables call best. Keeps one set of tables per penalty clock, so it is much cheaper than evaluatePause at
 * every pause. One value per run or batch of runs of the same input; for bots and for checking the grader
 * against the simulation.
 */
export function soundPolicy(input: RunInput): (state: RunState) => Result<{ call: Call; value: number }> {
  const cache = new Map<string, Solved>();
  return (state) => guarded(() => {
    const { view, priced } = un(priceCalls(state, input));
    const allowed = priced.filter(({ option: { call: c } }) => c.type !== "skate"
      && (c.type !== "zone_entry" || CONT_ENTRIES.some((e) => e.method === c.method)));
    const now = un(absS(view.clock, input.gameType));
    const key = JSON.stringify([view.penalties, view.goaliePulled, view.score, view.formation]);
    let s = cache.get(key);
    const k = s?.T.ctxs.findIndex((c) => c.formation === view.formation && c.side === view.formationSide) ?? -1;
    if (s === undefined || s.now > now || !s.T.byKey.has(arrKey(k, view.ppSpots))) {
      s = solveFrom(view, input, allowed, true);
      cache.set(key, s);
    }
    const from = s;
    const values = allowed.map((e) => ({ call: e.option.call, value: planValue(from, view, e, now - from.now) }));
    if (values.length === 0) throw new GraderError("no legal calls");
    return values.reduce((b, x) => (x.value > b.value ? x : b));
  });
}

// ============================================================================ grading a call

/** O(1). Same call; lane and formation compare as given. */
function sameCall(a: Call, b: Call): boolean {
  switch (a.type) {
    case "pass": return b.type === "pass" && a.to === b.to;
    case "skate": return b.type === "skate" && a.to === b.to;
    case "shoot": return b.type === "shoot" && a.option === b.option && a.corner === b.corner;
    case "set_play": return b.type === "set_play" && a.id === b.id;
    case "faceoff": return b.type === "faceoff" && a.takerId === b.takerId && a.target === b.target && a.formation === b.formation;
    case "zone_entry": return b.type === "zone_entry" && a.method === b.method && (a.lane ?? "middle") === (b.lane ?? "middle")
      && a.formation === b.formation;
    case "breakout": return b.type === "breakout" && a.method === b.method;
  }
}

/** O(C). The option a call stands for. A draw or entry without a formation, or naming the current one, is the first match without it. */
function findOption(ev: PauseEval, call: Call): ValuedCall | undefined {
  const exact = ev.options.find((o) => sameCall(o.call, call));
  if (exact !== undefined || (call.type !== "faceoff" && call.type !== "zone_entry")) return exact;
  if (call.formation !== undefined && !FORMATIONS.includes(call.formation)) return undefined;
  // Legal calls (current formation) come first, so the first hit ignoring the formation is the current one.
  return ev.options.find((o) => sameCall({ ...o.call, formation: undefined } as Call, { ...call, formation: undefined }));
}

/** O(C). Points lost by `call` against the best option, and the word for it. Errors if the call was not on offer. */
export function gradeCall(ev: PauseEval, call: Call): Result<CallGrade> {
  const best = ev.options[ev.best];
  if (best === undefined) return err(`best index ${ev.best} is not an option`);
  if (call === null || typeof call !== "object") return err("call must be an object");
  const o = findOption(ev, call);
  if (o === undefined) return err(`call ${JSON.stringify(call)} was not an option at this pause`);
  const valuePts = o.value * POINTS_PER_GOAL, bestPts = best.value * POINTS_PER_GOAL, lossPts = Math.max(0, bestPts - valuePts);
  const { BEST, CLOSE, COSTLY } = GRADE_MAX_LOSS_PTS;
  const grade: Grade = lossPts <= BEST ? "best" : lossPts <= CLOSE ? "close" : lossPts <= COSTLY ? "costly" : "miss";
  return ok({ callIndex: ev.callIndex, call, best: best.call, grade, valuePts, bestPts, lossPts, p: o.p });
}
