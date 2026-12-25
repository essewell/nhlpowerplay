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
 *   in the zone  the best of pass / shoot / set play in the current arrangement. Skating, drawn plays and rims are
 *                graded at the pause itself (the touch that follows them too) but left out of the continuation: every
 *                skate opens a new arrangement;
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
  RECOVERY, REGULATION_PERIODS, SET_PLAYS, TEMPO, TIME, type KillStyle, type SetPlayId, type SpotName,
} from "./constants.ts";
import { fitOf, nearestPp, placePp, placePpPinned, posOf, spotPos, type FormationSide, type PpSpot } from "./formation.ts";
import type { Corner, Skater, Vec2 } from "./likelihood.ts";
import { err, ok, type Result } from "./result.ts";
import type {
  Arrival, Call, EntryLane, EntryMethod, FaceoffDot, FaceoffTarget, GoalieState, Penalty, PpFormationName, RunInput, RunState,
} from "./sim-types.ts";
import {
  breakoutP, ENTRY_LOSS, entryLanding, evaluate, faceoffWinner, joinSkaters, priceCalls, reboundArrival, touches, wideSpot, type Evaluated,
  type Plan, type View,
} from "./sim.ts";
import {
  atNetFront, entryOdds, drawTakers, faceoffOdds, goalieFor, isScreened, killStyleOf, legalShots, loners, passOdds, pkShape, setPlayOdds, setPlayReceiver, setPlayTarget,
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

// How the puck arrived, as a small integer: 0 = settled, REB = rebound, else a pass from skater i after `build` moves in a row.
const SETTLED = 0;
const MAX_MEN = 6;
const REB = 1 + MAX_MEN * TEMPO.BUILD_MAX;
const ARRIVALS = REB + 1;
const passed = (from: number, build: number): number => 1 + (build - 1) * MAX_MEN + from;
/** Moves in a row behind an arrival code, and the passer. O(1). */
const buildIn = (r: number): number => (r === SETTLED || r === REB ? 0 : Math.floor((r - 1) / MAX_MEN) + 1);
const passerIn = (r: number): number => (r - 1) % MAX_MEN;
const nextIn = (r: number): number => Math.min(TEMPO.BUILD_MAX, buildIn(r) + 1);
// Memo keys. A place is a named spot or, after a drawn play, a point on the ice (numbered as they turn up).
const PLACES = 128;
const FROM_SETTLED = PLACES * TEMPO.BUILD_MAX;
const FROM_REBOUND = FROM_SETTLED + 1;
const FROMS = FROM_SETTLED + 2;
const MAX_PK = 8;
const COVERS = 256;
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

const arrKey = (k: number, spots: readonly PpSpot[]): string => `${k}|${spots.map((x) => `${x.id}:${x.at === undefined ? x.spot : `${x.at.x},${x.at.y}`}`).join(";")}`;
const indexOf = (spots: readonly PpSpot[], id: number): number => spots.findIndex((x) => x.id === id);
const nearIdx = (spots: readonly PpSpot[], p: Vec2): number => indexOf(spots, un(nearestPp(spots, p)));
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
  const standing = (id: number, pos: Vec2): Skater => ({ ...who(id).s, pos });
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
  const passMemo = new Map<number, { p: number; mid: Vec2 }>(), shotMemo = new Map<number, Float64Array>();
  const playMemo = new Map<number, { p: number; mid: Vec2; shot: Float64Array }>();
  const shapeMemo = new Map<number, { pk: Vec2[]; goalie: GoalieState }>();
  const places: Vec2[] = SPOTS.map(spotPos), placeNos = new Map<string, number>();
  const placeNo = (x: PpSpot): number => {
    if (x.at === undefined) return spotNo(x.spot);
    const key = `${x.at.x},${x.at.y}`;
    let i = placeNos.get(key);
    if (i === undefined) {
      i = places.push({ x: x.at.x, y: x.at.y }) - 1;
      if (i >= PLACES) throw new GraderError("too many places");
      placeNos.set(key, i);
    }
    return i;
  };
  const coverNos = new Map<string, number>([["", 0]]);
  /** The men the kill has to pick up when `id` has the puck: who they are and a number for the memo keys. */
  const coverOf = (spots: readonly PpSpot[], id: number): { no: number; men: Vec2[] } => {
    const men = loners(spots, id), key = men.map((p) => `${p.x},${p.y}`).join(";");
    const no = coverNos.get(key) ?? coverNos.size;
    if (no >= COVERS) throw new GraderError("too many drawn arrangements");
    coverNos.set(key, no);
    return { no, men };
  };
  const arrivalOf = (from: number): Arrival => (from === FROM_SETTLED ? null
    : from === FROM_REBOUND ? { from: { x: NET.x, y: NET.y }, how: "rebound" }
      : { from: { ...at(places, Math.floor(from / TEMPO.BUILD_MAX)) }, how: "pass", n: (from % TEMPO.BUILD_MAX) + 1 });
  const shape = (key: number, me: PpSpot, from: number, pkN: number, cover: readonly Vec2[]): { pk: Vec2[]; goalie: GoalieState } => {
    let r = shapeMemo.get(key);
    if (r === undefined) {
      const p = posOf(me), a = arrivalOf(from);
      r = { pk: un(pkShape(p, a, pkN, kill, false, cover)), goalie: goalieFor(p, a) };
      shapeMemo.set(key, r);
    }
    return r;
  };
  const optionsFor = (ix: number[], num: number[], spots: readonly PpSpot[], c: number, r: number, pkN: number,
    siteOf: (spot: SpotName) => number): void => {
    const me = at(spots, c), meI = who(me.id).i, pos = posOf(me), cover = coverOf(spots, me.id);
    const from = r === SETTLED ? FROM_SETTLED : r === REB ? FROM_REBOUND : placeNo(at(spots, passerIn(r))) * TEMPO.BUILD_MAX + buildIn(r) - 1;
    const stand = ((placeNo(me) * FROMS + from) * MAX_PK + pkN) * COVERS + cover.no, base = stand * MAX_MEN + meI;
    const { pk, goalie } = shape(stand, me, from, pkN, cover.men), arrival = arrivalOf(from);
    const head = ix.push(c * ARRIVALS + r, c, spots.length - 1, 0, 0);
    spots.forEach((x, j) => {
      if (j === c) return;
      const key = base * PLACES + placeNo(x);
      let o = passMemo.get(key);
      if (o === undefined) {
        o = un(passOdds(standing(me.id, pos), standing(x.id, posOf(x)), pk, kill, arrival));
        passMemo.set(key, o);
      }
      num.push(o.p);
      ix.push(j * ARRIVALS + passed(c, nextIn(r)), nearIdx(spots, o.mid));
    });
    const screened = isScreened(spots, me.id);
    const shotKey = base * 2 + (screened ? 1 : 0);
    let shots = shotMemo.get(shotKey);
    if (shots === undefined) {
      const sk = standing(me.id, pos);
      shots = worthwhile(legalShots(pos, arrival).flatMap((o) => CORNERS.map((corner) =>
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
      const key = (((base * SET_PLAY_IDS.length + pi) * MAX_MEN + who(rid).i) * 2 + (scr ? 1 : 0)) * COVERS + coverOf(spots, rid).no;
      let m = playMemo.get(key);
      if (m === undefined) {
        const o = un(setPlayOdds(input, id, standing(me.id, pos), standing(rid, spotPos(t.spot)), t.corner, pk, kill, arrival, spots));
        m = { p: o.pass.p, mid: o.pass.mid, shot: shotNumbers(o.shot) };
        playMemo.set(key, m);
      }
      ix.push(nearIdx(spots, m.mid), siteOf(t.spot));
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
      // The carriers' own places first (index = skater), then the spots set plays are shot from.
      const siteSpots = spots.map(posOf), named = new Map<SpotName, number>();
      const siteOf = (sp: SpotName): number => {
        const i = named.get(sp) ?? siteSpots.push(spotPos(sp)) - 1;
        named.set(sp, i);
        return i;
      };
      const ix: number[] = [], num: number[] = [];
      let states = 0;
      for (let c = 0; c < s.pp; c++) {
        for (let r = 0; r < ARRIVALS; r++) {
          const reachable = r === SETTLED || (r === REB ? reboundArrival(posOf(at(spots, c))) !== null : passerIn(r) !== c && passerIn(r) < s.pp);
          if (!reachable) continue;
          optionsFor(ix, num, spots, c, r, s.pk, siteOf);
          states++;
        }
      }
      return {
        spots, opts: { states, ix: Int32Array.from(ix), p: Float64Array.from(num) },
        scramble: spots.map((x) => (reboundArrival(posOf(x)) === null ? SETTLED : REB)),
        sites: siteSpots.map((p) => ({ ...siteBase(spots, p), dotK: kOther(a.k, p.y >= 0 ? "left" : "right") })),
      };
    });
  }

  const T: Tables = { input, kill, passS: KILL[kill].PASS_S, line, ctxs, arrs, byKey, n, lineups, landings, drawP, entryP };
  if (goalValue !== undefined) line.afterGoal = goalValue(T);
  fill(T);
  return T;
}

/** O(S). Who gets to a blocked, wide or rebounding shot from `p`, and whether that is a scramble. */
function siteBase(spots: readonly PpSpot[], p: Vec2): Omit<Site, "dotK"> {
  const near = nearIdx(spots, p), wide = nearIdx(spots, wideSpot(p));
  const front = spots.findIndex((x) => atNetFront(posOf(x)));
  const net = front >= 0 ? front : nearIdx(spots, NET);
  const scr = (i: number): number => (reboundArrival(posOf(at(spots, i))) === null ? SETTLED : REB);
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
  const visit = (plan: Evaluated["plan"]): void => {
    if (plan.kind === "chain") {
      visit(plan.first.plan);
      arrs.push({ formation, side, spots: plan.state.ppSpots });
      visit(plan.rest.plan);
    } else if (plan.kind === "move" || plan.kind === "give_and_go") {
      arrs.push({ formation, side, spots: plan.play.spots });
    } else if (plan.kind === "zone_entry") {
      formations.add(plan.formation);
    } else if (plan.kind === "faceoff" && plan.formation !== undefined) {
      formations.add(plan.formation);
      if (plan.dot !== "centre") arrs.push({ formation: plan.formation, side: dotSide(plan.dot, side), spots: afterDraw(view, input, plan) });
    }
  };
  for (const { plan } of priced) visit(plan);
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

/**
 * Value of holding the puck at second t in arrangement `a` when the tables have no entry for how it got there (a carry,
 * a rim): the best touch from exactly that situation, then sound play. O(C x pricing).
 */
function touchValue(S: Solved, view: RunState, a: Arr, id: number, arrival: Arrival, t: number): number {
  const { T } = S, { line, input, kill } = T;
  // On a boundary the tables hold what play turns into, whoever has it.
  if (t >= line.H || line.restart[t] === true) return at(a.v, t * T.n * ARRIVALS + SETTLED);
  const seg = at(line.seg, t), set = at(a.bySeg, seg);
  // A man has just had to leave (regular-season overtime only): the tables do not follow that either.
  if (set === null) return at(a.v, t * T.n * ARRIVALS + SETTLED);
  const c = indexOf(set.spots, id);
  const puck = posOf(at(set.spots, c)), pkPos = un(pkShape(puck, arrival, at(line.segs, seg).pk, kill, false, loners(set.spots, id)));
  const s: RunState = { ...view, phase: { kind: "decision" }, ppSpots: set.spots, carrier: { kind: "pp", id }, puck, arrival, pkPos, goalie: goalieFor(puck, arrival) };
  const v: View = { input, gt: input.gameType, kill, s, now: t, boundary: at(line.bound, t) };
  let best = -Infinity;
  for (const call of un(touches(v))) best = Math.max(best, planValue(S, s, un(evaluate(v, call)), t, a));
  return best;
}

/**
 * Value of one priced option at `view`, `t` seconds after the tables start. `arr`: its arrangement, when it is known.
 * `won`: what the pass at the end of it is worth when it gets there, if that is not sound play: the next step of a
 * drawn play. O(S), a skate or a rim O(C x pricing), a play of several steps the sum of its steps.
 */
function planValue(S: Solved, view: RunState, e: Evaluated, t: number, arr?: Arr, won?: number): number {
  if (e.plan.kind === "chain") {
    const { first, state, rest } = e.plan;
    return planValue(S, view, first, t, arr, planValue(S, state, rest, t + first.option.durationS));
  }
  const { T } = S, { line, ctxs, n } = T, { plan } = e, b = at(line.bound, t), t1 = t + e.option.durationS;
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
  if (view.carrier.kind !== "pp") throw new GraderError("no carrier to value");
  const me = view.carrier.id, a = arr ?? find(k, view.ppSpots);
  const menOf = (x: Arr): PpSpot[] => {
    const set = at(x.bySeg, at(line.seg, t));
    if (set === null) throw new GraderError("no lineup to value");
    return set.spots;
  };
  /** Nobody has it at `p`: who is nearest decides. */
  const fail = (x: Arr, table: Float64Array, p: Vec2): number => at(table, t1 * n + nearIdx(menOf(x), p));
  const pass = (x: Arr, o: { to: number; p: number; mid: Vec2; n: number }): number =>
    o.p * (won ?? vAt(x, indexOf(menOf(x), o.to), passed(indexOf(menOf(x), me), o.n))) + (1 - o.p) * fail(x, x.fail, o.mid);
  const shot = (x: Arr, from: Vec2, s: PricedShot): number => {
    const site: Site = { ...siteBase(menOf(x), from), dotK: kOf(view.formation, from.y >= 0 ? "left" : "right") };
    const w = afterShot(T, x, site, t1);
    return shotValue(shotNumbers(s), 0, w.blocked, 1 + line.afterGoal(k, t1), w.saved, w.missed);
  };
  const placeOf = (x: Arr, id: number): Vec2 => posOf(at(menOf(x), indexOf(menOf(x), id)));
  switch (plan.kind) {
    case "pass": return pass(a, plan);
    case "rim": return plan.p * touchValue(S, view, a, plan.to, plan.arrival, t1) + (1 - plan.p) * fail(a, a.loose, plan.end);
    case "shoot": return shot(a, plan.at, plan.shot);
    case "set_play": return plan.passP * shot(a, spotPos(plan.toSpot), plan.shot) + (1 - plan.passP) * fail(a, a.fail, plan.mid);
    case "move": {
      const { play, then } = plan, x = find(k, play.spots);
      const kept = then === null ? touchValue(S, view, x, me, play.arrival, t1)
        : then.kind === "pass" ? pass(x, then)
          : then.kind === "shoot" ? shot(x, placeOf(x, me), then.shot)
            : then.passP * shot(x, placeOf(x, then.to), then.shot) + (1 - then.passP) * fail(x, x.fail, then.mid);
      return play.p * kept + (1 - play.p) * fail(a, a.loose, play.lost);
    }
    case "give_and_go": {
      const { play, give, back } = plan, x = find(k, play.spots);
      return give.p * (back.p * shot(x, placeOf(x, me), plan.shot) + (1 - back.p) * fail(x, x.fail, back.mid)) + (1 - give.p) * fail(x, x.fail, give.mid);
    }
  }
}

/**
 * Every option of a pause: the legal calls, then (draws and entries) the same calls in the other formations, or the
 * drawn play in `drawn`, which no list could hold. O(C x pricing).
 */
function pauseOptions(state: RunState, input: RunInput, drawn?: Call): { view: RunState; priced: Evaluated[] } {
  const base = un(priceCalls(state, input));
  const kind = state.phase.kind;
  if (drawn?.type === "move") return { view: base.view, priced: [...base.priced, ...un(priceCalls(state, input, [drawn])).priced] };
  if (kind !== "faceoff" && kind !== "zone_entry") return base;
  const others = FORMATIONS.filter((f) => f !== base.view.formation).flatMap((formation) =>
    base.priced.flatMap(({ option: { call } }): Call[] =>
      (call.type === "faceoff" || call.type === "zone_entry" ? [{ ...call, formation }] : [])));
  return { view: base.view, priced: [...base.priced, ...un(priceCalls(state, input, others)).priced] };
}

/**
 * Grade every option at a pause. `call`: the call that was made there, so that a drawn play is graded along with the
 * rest. Errors on an ended run or malformed input. Cost: see the header.
 */
export function evaluatePause(state: RunState, input: RunInput, call?: Call): Result<PauseEval> {
  return guarded(() => {
    const { view, priced } = pauseOptions(state, input, call);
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
    const allowed = priced.filter(({ option: { call: c } }) => c.type !== "skate" && !(c.type === "pass" && c.rim === true)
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
    case "pass": return b.type === "pass" && a.to === b.to && a.rim === b.rim;
    case "move": return b.type === "move" && JSON.stringify(a) === JSON.stringify(b);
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
