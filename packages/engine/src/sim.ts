/**
 * Discrete-event power-play run simulation (API contract in sim-types.ts).
 *
 * Stateless module: no module-level mutable state; every exported function takes plain JSON data
 * (RunInput, RunState) and returns a NEW RunState inside a Result; arguments are never mutated.
 * Safe in Web Workers and on the server. All randomness comes from RunState.rng via
 * modes.prngNext and is compared as integers (see draw()). The PRNG is integer-exact; the
 * probabilities use Math.exp/Math.log, which engines approximate, so quantisation makes a
 * cross-engine draw flip very unlikely but not impossible: the server replay of (input, calls) is
 * authoritative for official scores. No dates, no Math.random, no ambient clock.
 *
 * Shape of a run: the player's call is resolved as one timed step; the sim then auto-plays timed
 * steps (loose pucks, PK possessions, regroups, auto breakouts, set-ups) until it reaches a pause
 * phase (faceoff / decision / zone_entry / breakout when settings.askEveryTouch) or the run ends.
 *
 * Clock protocol for a step starting at absolute t0 with duration d (integer >= 1):
 *   E = clock.nextBoundaryS. If t0 + d > E the step is cut: clock -> E, nothing is drawn, then the
 *   boundary (PP end or period end) is handled. Otherwise the event resolves at t1 = t0 + d with
 *   penalties expired exclusively first (a penalty expiring exactly at t1 is still on) and
 *   inclusively after.
 *
 * Roster rule: input.pp.skaters may include bench skaters (see RunInput.pp). The first
 * starting-strength skaters in input order start on the ice. When PP strength drops (goalie back in, regular-season OT) the non-carrier skaters latest in input
 * order leave; when it rises, the earliest absent skaters join on free formation spots. PK skater
 * identities only matter for faceoffs, which use the best PK taker in input.pk.skaters.
 *
 * Tempo: every pause knows how the carrier got the puck (RunState.arrival). Right after a pass the box and
 * the goalie are late; after a skate, draw, set-up or regroup they are set. All odds come from tempo.ts.
 * The exact grader (grader.ts) mirrors the failure chains below; change both together
 * (grader.mc.test.ts compares them by Monte Carlo).
 */
import {
  absS, clockAt, endPeriod, expireUpTo, maxPpStrength, nextBoundaryS, periodLengthS, ppActive, ppEndS, releaseOnGoal,
  strengthOf,
} from "./clock.ts";
import {
  BASE_SKATERS, BREAKOUT, CLEAR_REENTRY_MIN_S, FACEOFF, FACEOFF_DOTS, GIVE_AND_GO, KILL, MAX_AUTO_STEPS_PER_CALL, MAX_CALLS_PER_RUN, MOVE,
  NET, OPENING_FACEOFF_LEFT_P, OZ_BOUNDS, OZ_SPOTS, PK, PP_FORMATIONS, PROB_QUANTUM, RECOVERY,
  REGULATION_PERIODS, SET_PLAYS, SHOT_OPTIONS, SKATE_MAX_FT, TEMPO, TIME,
  type KillStyle, type SetPlayId, type ShotOption, type SpotName,
} from "./constants.ts";
import {
  fitOf, formationSpots, isSkaterCount, nearestPp, placePp, placePpPinned, posOf, spotPos,
  type FormationSide, type PpSpot,
} from "./formation.ts";
import {
  baseRate, dist, distanceBucket, validPos, type Corner, type Skater, type Vec2,
} from "./likelihood.ts";
import { fnv1a, prngNext } from "./modes.ts";
import { rimRoute, throughNet } from "./path.ts";
import { err, ok, type Result } from "./result.ts";
import {
  atNetFront, backDoor, buildOf, entryOdds, drawTakers, faceoffOdds, feedAndShoot, followed, giveAway, goalieFor, isScreened, killStyleOf, legalShots, loners, nextBuild, passOdds, pkShape,
  playMove, rimOdds, setPlayOdds, setPlayReceiver, setPlayTarget, shotOdds, shotSplit, skateTo, type Played, type PricedShot,
  shotSeconds,
} from "./tempo.ts";
import type {
  Arrival, BreakoutMethod, Call, CallOption, EndDetail, EndReason, EntryLane, EntryMethod, FaceoffDot, FaceoffTarget, GameType,
  MoveLine, PpFormationName, RunEvent, RunInput, RunState, Step, Then,
} from "./sim-types.ts";

/** Chooses a call from the options offered; used by autoPlay (bots, fuzzers, grader rollouts). */
export type Policy = (options: CallOption[], state: RunState) => Call;

const UINT32_RANGE = 2 ** 32;        // maps a uint32 draw to [0, 1)
const MAX_UINT32 = UINT32_RANGE - 1;
const MIN_STEP_S = 1;                // every simulated event takes at least one whole second
const STATE_VERSION = 1;
const CORNERS: readonly Corner[] = ["top_left", "top_right", "bottom_left", "bottom_right", "five_hole"];
const FACEOFF_TARGETS: readonly FaceoffTarget[] = ["point", "half_wall", "back"];
const ENTRY_METHODS: readonly EntryMethod[] = ["carry", "drop", "dump"];
const ENTRY_LANES: readonly EntryLane[] = ["left", "middle", "right"];
const BREAKOUT_METHODS: readonly BreakoutMethod[] = ["carry", "pass", "rim"];
const FORMATION_NAMES: readonly string[] = Object.keys(PP_FORMATIONS);

const isSpot = (s: unknown): s is SpotName => typeof s === "string" && Object.hasOwn(OZ_SPOTS, s);
const isShotOption = (s: unknown): s is ShotOption => typeof s === "string" && Object.hasOwn(SHOT_OPTIONS, s);
const isSetPlay = (s: unknown): s is SetPlayId => typeof s === "string" && Object.hasOwn(SET_PLAYS, s);
const isCorner = (s: unknown): s is Corner => CORNERS.some((c) => c === s);
const isTarget = (s: unknown): s is FaceoffTarget => FACEOFF_TARGETS.some((c) => c === s);
const isEntry = (s: unknown): s is EntryMethod => ENTRY_METHODS.some((c) => c === s);
const isLane = (s: unknown): s is EntryLane => ENTRY_LANES.some((c) => c === s);
const isFormation = (s: unknown): s is PpFormationName => typeof s === "string" && FORMATION_NAMES.includes(s);
const isBreakout = (s: unknown): s is BreakoutMethod => BREAKOUT_METHODS.some((c) => c === s);
const isProb = (p: number): boolean => Number.isFinite(p) && p >= 0 && p <= 1;
const posMult = (m: number): boolean => Number.isFinite(m) && m > 0;
const copyVec = (v: Vec2): Vec2 => ({ x: v.x, y: v.y });

/**
 * O(1). Where a successful entry lands (ASSUMPTION — tune). `carrier` is the spot the puck carrier
 * ends on; for a drop the trailer receives at `trailer` while the dropper takes `carrier`.
 * carry: that side's half wall (middle: point_middle). drop: trailer at that lane's point, dropper on
 * that side's half wall (middle: circle top on the overload side). dump: PP recovery low on that side
 * (goal line; middle: net front).
 */
export function entryLanding(method: EntryMethod, lane: EntryLane, side: FormationSide): { carrier: SpotName; trailer: SpotName | null } {
  switch (method) {
    case "carry":
      return { carrier: lane === "left" ? "half_wall_left" : lane === "right" ? "half_wall_right" : "point_middle", trailer: null };
    case "drop":
      return {
        carrier: lane === "left" ? "half_wall_left" : lane === "right" ? "half_wall_right"
          : side === "left" ? "circle_top_left" : "circle_top_right",
        trailer: lane === "left" ? "point_left" : lane === "right" ? "point_right" : "point_middle",
      };
    case "dump":
      return { carrier: lane === "left" ? "goal_line_left" : lane === "right" ? "goal_line_right" : "net_front", trailer: null };
  }
}

// ============================================================================ validation
// Inputs and states may come from the network (server replay, a resumed run), so every check is
// structural first: malformed data returns err and never throws.

const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const isVec = (x: unknown): x is Vec2 => isObj(x) && validPos({ x: Number(x.x), y: Number(x.y) })
  && typeof x.x === "number" && typeof x.y === "number";
const isNonNegInt = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
const isUint32 = (x: unknown): x is number => isNonNegInt(x) && x <= MAX_UINT32;
const PHASE_KINDS: readonly string[] = ["faceoff", "decision", "zone_entry", "breakout", "ended"];
const ARRIVALS: readonly string[] = ["pass", "rebound", "carry", "rim"];
const END_REASONS: readonly string[] = ["pp_expired", "sh_goal", "cleared_out", "game_end"];
const END_DETAILS: readonly (string | null)[] = ["ot_goal", "shootout", "regulation_end", "empty_net", null];

/** Problem with one penalty record, or null. `now` (when given) rejects already-expired penalties. O(1). */
function penaltyProblem(p: unknown, now: number | null): string | null {
  if (!isObj(p)) return "penalty must be an object";
  if (!Number.isInteger(p.id)) return `invalid penalty id ${String(p.id)}`;
  if (p.side !== "pp" && p.side !== "pk") return `invalid penalty side ${String(p.side)}`;
  if (p.kind !== "minor" && p.kind !== "double_minor" && p.kind !== "major") return `invalid penalty kind ${String(p.kind)}`;
  if (!Number.isInteger(p.durationS) || (p.durationS as number) <= 0) return `invalid penalty duration ${String(p.durationS)}`;
  if (p.coincidental !== undefined && typeof p.coincidental !== "boolean") return `invalid penalty coincidental flag ${String(p.coincidental)}`;
  if (p.expiresAtS !== null && !isNonNegInt(p.expiresAtS)) return `invalid penalty expiry ${String(p.expiresAtS)}`;
  if (now !== null && p.expiresAtS !== null && (p.expiresAtS as number) < now) {
    return `penalty ${String(p.id)} expiry ${String(p.expiresAtS)} is before the start (${now})`;
  }
  return null;
}

/** Penalty list: an array of well-formed penalties with unique ids. O(K). */
function penaltiesProblem(ps: unknown, now: number | null): string | null {
  if (!Array.isArray(ps)) return "penalties must be an array";
  const ids = new Set<unknown>();
  for (const p of ps) {
    const e = penaltyProblem(p, now);
    if (e !== null) return e;
    if (ids.has((p as { id: unknown }).id)) return `duplicate penalty id ${String((p as { id: unknown }).id)}`;
    ids.add((p as { id: unknown }).id);
  }
  return null;
}

const isClock = (c: unknown): boolean => isObj(c) && Number.isInteger(c.period) && Number.isInteger(c.elapsedS);
const isScore = (c: unknown): boolean => isObj(c) && isNonNegInt(c.pp) && isNonNegInt(c.pk);

/**
 * Checks everything about the input that must hold for the whole run (rosters, ratings, rates,
 * settings, seed, game type). O(S + R) for S skaters and R rate rows.
 */
function validateStatic(input: RunInput): Result<GameType> {
  if (!isObj(input)) return err("input must be an object");
  const gt = input.gameType;
  if (gt !== 2 && gt !== 3) return err(`gameType must be 2 or 3, got ${String(gt)}`);
  if (!isUint32(input.seed)) return err(`seed must be a uint32 integer, got ${String(input.seed)}`);
  if (typeof input.scenarioId !== "string") return err("scenarioId must be a string");
  const st: unknown = input.settings;
  if (!isObj(st) || typeof st.askEveryTouch !== "boolean") return err("invalid settings");
  if (typeof st.formation !== "string" || !FORMATION_NAMES.includes(st.formation)) {
    return err(`unknown formation ${String(st.formation)}`);
  }
  if (st.kill !== undefined && !(typeof st.kill === "string" && Object.hasOwn(KILL, st.kill))) {
    return err(`unknown kill style ${String(st.kill)}`);
  }
  const pp: unknown = input.pp, pk: unknown = input.pk;
  if (!isObj(pp) || !Array.isArray(pp.skaters) || !isObj(pk) || !Array.isArray(pk.skaters)) return err("missing rosters");
  const ids = new Set<number>();
  const claim = (id: unknown): string | null => {
    if (!Number.isInteger(id)) return `invalid id ${String(id)}`;
    if (ids.has(id as number)) return `duplicate id ${String(id)}`;
    ids.add(id as number);
    return null;
  };
  for (const s of pp.skaters as unknown[]) {
    if (!isObj(s)) return err("PP skater must be an object");
    const e = claim(s.id);
    if (e !== null) return err(e);
    const name = String(s.name);
    if (!isVec(s.pos)) return err(`non-finite position for ${name}`);
    if (!posMult(Number(s.playmakingMult)) || !posMult(Number(s.finishingMult)) || !posMult(Number(s.puckControlMult))
      || typeof s.playmakingMult !== "number" || typeof s.finishingMult !== "number" || typeof s.puckControlMult !== "number") {
      return err(`invalid multiplier for ${name}`);
    }
    if (typeof s.accuracy !== "number" || !(s.accuracy > 0 && s.accuracy <= 1)) return err(`invalid accuracy for ${name}`);
    if (typeof s.shootsLeft !== "boolean") return err(`invalid shootsLeft for ${name}`);
    if (typeof s.faceoffWinRate !== "number" || !(s.faceoffWinRate > 0 && s.faceoffWinRate < 1)) {
      return err(`faceoffWinRate must be in (0,1) for ${name}`);
    }
  }
  for (const s of pk.skaters as unknown[]) {
    if (!isObj(s)) return err("PK skater must be an object");
    const e = claim(s.id);
    if (e !== null) return err(e);
    if (typeof s.faceoffWinRate !== "number" || !(s.faceoffWinRate > 0 && s.faceoffWinRate < 1)) {
      return err(`faceoffWinRate must be in (0,1) for ${String(s.name)}`);
    }
  }
  if (pk.skaters.length === 0) return err("no PK skaters");
  const g: unknown = pk.goalie;
  if (!isObj(g)) return err("missing goalie");
  const ge = claim(g.id);
  if (ge !== null) return err(ge);
  if (typeof g.gaMult !== "number" || !posMult(g.gaMult)) return err(`invalid gaMult for ${String(g.name)}`);
  if (typeof g.catchesLeft !== "boolean") return err(`invalid catchesLeft for ${String(g.name)}`);
  if (!Array.isArray(input.rates)) return err("rates must be an array");
  for (const r of input.rates as unknown[]) {
    if (!isObj(r) || typeof r.shot_type !== "string" || typeof r.attempts !== "number" || !Number.isFinite(r.attempts)
      || r.attempts < 0 || typeof r.p_unblocked !== "number" || !isProb(r.p_unblocked) || !Number.isInteger(r.dist_bucket)) {
      return err(`invalid base-rate row ${JSON.stringify(r)}`);
    }
  }
  return ok(gt);
}

/** The farthest a shot can come from: the blue line by the boards. */
const FARTHEST: Vec2 = { x: OZ_BOUNDS.X_MIN, y: OZ_BOUNDS.Y_ABS_MAX };
/**
 * Every shot option needs base-rate data at every distance bucket a shot can come from: a drawn line can end anywhere
 * in the zone. O(O x B x R) for O options, B buckets, R rows.
 */
function validateRateCoverage(input: RunInput): Result<void> {
  const last = distanceBucket(dist(FARTHEST, NET));
  if (!last.ok) return last;
  const buckets = Array.from({ length: last.value + 1 }, (_, b) => b);
  for (const opt of Object.keys(SHOT_OPTIONS).filter(isShotOption)) {
    for (const b of buckets) {
      const r = baseRate(input.rates, opt, b);
      if (!r.ok) return err(`base-rate coverage: ${opt} has no data for distance bucket ${b} (${r.error})`);
    }
  }
  return ok(undefined);
}

/**
 * The starting situation: clock, score, penalties, power play and rosters. PP roster rule: at
 * least the highest PP strength the penalty timeline can reach (clock.maxPpStrength) and at most
 * BASE_SKATERS (+1 while the goalie is pulled; a pulled goalie never comes back out mid-run).
 * Returns the start second and the starting PP strength. O(K^2 + S + O x B x R).
 */
function validateStart(input: RunInput, gt: GameType): Result<{ now: number; ppOnIce: number }> {
  if (!isClock(input.clock)) return err("invalid clock");
  const now = absS(input.clock, gt);
  if (!now.ok) return now;
  if (!isScore(input.score)) return err("invalid score");
  if (typeof input.goaliePulled !== "boolean") return err("goaliePulled must be a boolean");
  const pe = penaltiesProblem(input.penalties, now.value);
  if (pe !== null) return err(pe);
  if (!ppActive(input.penalties)) return err("no power play: the PK side must have more active penalties");
  const st = strengthOf(input.penalties, input.goaliePulled, input.clock.period, gt);
  if (!st.ok) return st;
  const maxPp = BASE_SKATERS + (input.goaliePulled ? 1 : 0);
  const need = maxPpStrength(input.penalties, input.goaliePulled, input.clock, gt);
  if (!need.ok) return need;
  const nPp = input.pp.skaters.length;
  if (nPp < need.value) {
    return err(`the penalty timeline reaches ${need.value} PP skaters on the ice; the roster lists only ${nPp} PP skaters`);
  }
  if (nPp > maxPp) return err(`at most ${maxPp} PP skaters (on ice plus bench) can be used, got ${nPp}`);
  if (input.pk.skaters.length !== st.value.pk) {
    return err(`expected ${st.value.pk} PK skaters for this strength, got ${input.pk.skaters.length}`);
  }
  const cov = validateRateCoverage(input);
  if (!cov.ok) return cov;
  return ok({ now: now.value, ppOnIce: st.value.pp });
}

/** Structural check of a RunState that may have come back from JSON. O(K + S + D). */
function validateState(s: unknown): Result<RunState> {
  if (!isObj(s) || s.v !== STATE_VERSION) return err("invalid run state");
  if (!isUint32(s.rng)) return err("invalid run state: rng");
  if (!isNonNegInt(s.callCount) || !isNonNegInt(s.step)) return err("invalid run state: counters");
  if (!isClock(s.clock)) return err("invalid run state: clock");
  const pe = penaltiesProblem(s.penalties, null);
  if (pe !== null) return err(`invalid run state: ${pe}`);
  if (!isScore(s.score)) return err("invalid run state: score");
  if (typeof s.goaliePulled !== "boolean" || typeof s.justScored !== "boolean") return err("invalid run state: flags");
  const ph = s.phase;
  if (!isObj(ph) || typeof ph.kind !== "string" || !PHASE_KINDS.includes(ph.kind)) return err("invalid run state: phase");
  if (ph.kind === "faceoff" && !(typeof ph.dot === "string" && Object.hasOwn(FACEOFF_DOTS, ph.dot))) {
    return err("invalid run state: faceoff dot");
  }
  if (ph.kind === "ended" && (typeof ph.reason !== "string" || !END_REASONS.includes(ph.reason)
    || !END_DETAILS.some((d) => d === ph.detail))) return err("invalid run state: end");
  if (!isVec(s.puck)) return err("invalid run state: puck");
  const c = s.carrier;
  if (!isObj(c) || !((c.kind === "pp" && Number.isInteger(c.id)) || c.kind === "pk" || c.kind === "loose")) {
    return err("invalid run state: carrier");
  }
  if (!Array.isArray(s.ppSpots) || !s.ppSpots.every((x: unknown) => isObj(x) && Number.isInteger(x.id) && isSpot(x.spot) && (x.at === undefined || isVec(x.at)))) {
    return err("invalid run state: ppSpots");
  }
  if (!Array.isArray(s.pkPos) || !s.pkPos.every(isVec)) return err("invalid run state: pkPos");
  if (!Array.isArray(s.log)) return err("invalid run state: log");
  // Older saved states have no formation fields; makeView fills them from the input.
  if (s.formation !== undefined && !isFormation(s.formation)) return err("invalid run state: formation");
  if (s.formationSide !== undefined && s.formationSide !== "left" && s.formationSide !== "right") {
    return err("invalid run state: formationSide");
  }
  // Same for the tempo fields: absent = the kill and the goalie are set.
  const a = s.arrival, g = s.goalie;
  if (a !== undefined && a !== null && !(isObj(a) && isVec(a.from) && ARRIVALS.some((h) => h === a.how)
    && (a.n === undefined || (Number.isInteger(a.n) && (a.n as number) >= 1 && (a.n as number) <= TEMPO.BUILD_MAX)))) {
    return err("invalid run state: arrival");
  }
  if (g !== undefined && !(isObj(g) && Number.isFinite(g.y) && typeof g.late === "number" && g.late >= 0 && g.late <= 1)) {
    return err("invalid run state: goalie");
  }
  return ok(s as unknown as RunState);
}

// ============================================================================ working state

/** Mutable working copy for one exported call. Never escapes except as the returned RunState. */
interface Sim {
  input: RunInput;
  gt: GameType;
  kill: KillStyle;
  s: RunState;
  abs: number;           // absolute second of s.clock
  ci: number | null;     // callIndex attributed to logged events (null = auto-played)
  sure?: true;           // every draw comes off: what a step leads to when it works
}

/** Copy of a RunState deep enough that mutating the copy never touches the original. O(size). */
function cloneState(s: RunState): RunState {
  return {
    ...s,
    clock: { ...s.clock },
    penalties: s.penalties.map((p) => ({ ...p })),
    score: { ...s.score },
    phase: { ...s.phase },
    puck: copyVec(s.puck),
    carrier: { ...s.carrier },
    ppSpots: s.ppSpots.map((p) => ({ ...p })),
    pkPos: s.pkPos.map(copyVec),
    arrival: s.arrival === null ? null : { ...s.arrival, from: copyVec(s.arrival.from) },
    goalie: { ...s.goalie },
    log: [...s.log], // events are never mutated after they are pushed
  };
}

/** O(1). */
function log(m: Sim, kind: string, extra: Pick<RunEvent, "p" | "u" | "detail"> = {}): void {
  m.s.log.push({ i: m.s.log.length, callIndex: m.ci, atS: m.abs, clock: { ...m.s.clock }, kind, ...extra });
}

/** O(1). One uint32 draw scaled to [0, PROB_QUANTUM). */
function nextQuantum(m: Sim): { q: number; u: number } {
  const [u32, next] = prngNext(m.s.rng);
  m.s.rng = next;
  return { q: Math.floor((u32 * PROB_QUANTUM) / UINT32_RANGE), u: u32 / UINT32_RANGE };
}

type Detail = Record<string, string | number | boolean>;

/** O(1). Bernoulli(p) compared as integers; logged with p and u. `detail` may depend on the outcome (who got the puck). */
function draw(m: Sim, name: string, p: number, detail: Detail | ((hit: boolean) => Detail) = {}): boolean {
  if (m.sure === true) { log(m, `draw:${name}`, { p, detail: { ...(typeof detail === "function" ? detail(true) : detail), hit: true } }); return true; }
  const { q, u } = nextQuantum(m);
  const hit = q < Math.round(p * PROB_QUANTUM);
  log(m, `draw:${name}`, { p, u, detail: { ...(typeof detail === "function" ? detail(hit) : detail), hit } });
  return hit;
}

/** O(C). One draw partitioned by cumulative cut points; returns the outcome index 0..C. Logs p = first cut. */
function drawSplit(m: Sim, name: string, cuts: readonly number[], detail: Detail | ((outcome: number) => Detail) = {}): number {
  const { q, u } = nextQuantum(m);
  let outcome = cuts.length;
  for (let i = 0; i < cuts.length; i++) {
    const c = cuts[i];
    if (c !== undefined && q < Math.round(c * PROB_QUANTUM)) { outcome = i; break; }
  }
  const named: Record<string, number> = {};
  cuts.forEach((c, i) => { named[`cut${i}`] = c; });
  log(m, `draw:${name}`, { p: cuts[0] ?? 0, u, detail: { ...(typeof detail === "function" ? detail(outcome) : detail), ...named, outcome } });
  return outcome;
}

/** O(period). */
function setAbs(m: Sim, abs: number): Result<void> {
  const c = clockAt(abs, m.gt);
  if (!c.ok) return c;
  m.s.clock = c.value;
  m.abs = abs;
  return ok(undefined);
}

/** O(1). */
function end(m: Sim, reason: EndReason, detail: EndDetail): void {
  m.s.phase = { kind: "ended", reason, detail };
  log(m, "end", { detail: { reason, detail: detail ?? "none" } });
}

/** O(S). Index of a PP skater in input order, or -1. */
const inputIndex = (input: RunInput, id: number): number => input.pp.skaters.findIndex((s) => s.id === id);

/** O(S). On-ice ids in input order. */
function rosterIds(m: Sim): number[] {
  const on = new Set(m.s.ppSpots.map((x) => x.id));
  return m.input.pp.skaters.filter((s) => on.has(s.id)).map((s) => s.id);
}

/** O(S). First on-ice PP skater in input order: the default puck carrier off a regroup or a centre draw. */
function quarterback(m: Sim): Result<number> {
  const id = rosterIds(m)[0];
  return id === undefined ? err("no PP skaters on ice") : ok(id);
}

/**
 * Make the on-ice PP roster match the current strength (see the roster rule in the header).
 * O(S^2) for S <= 6 skaters.
 */
function syncRoster(m: Sim): Result<void> {
  const st = strengthOf(m.s.penalties, m.s.goaliePulled, m.s.clock.period, m.gt);
  if (!st.ok) return st;
  const n = st.value.pp;
  const cur = m.s.ppSpots;
  if (cur.length === n) return ok(undefined);
  if (!isSkaterCount(n)) return err(`no PP formation for ${n} skaters`);
  if (n > m.input.pp.skaters.length) return err(`strength needs ${n} PP skaters, input has ${m.input.pp.skaters.length}`);
  const carrierId = m.s.carrier.kind === "pp" ? m.s.carrier.id : null;
  if (n < cur.length) {
    const leaving = new Set(cur.filter((x) => x.id !== carrierId)
      .sort((a, b) => inputIndex(m.input, b.id) - inputIndex(m.input, a.id))
      .slice(0, cur.length - n).map((x) => x.id));
    m.s.ppSpots = cur.filter((x) => !leaving.has(x.id));
    return ok(undefined);
  }
  const joined = joinSkaters(cur, m.s.formation, m.s.formationSide, n, m.input);
  if (!joined.ok) return joined;
  m.s.ppSpots = joined.value;
  return ok(undefined);
}

/** O(S^2). The earliest absent skaters in input order join on free formation spots until `n` are on the ice; nobody else moves. */
export function joinSkaters(cur: readonly PpSpot[], formation: PpFormationName, side: FormationSide, n: number, input: RunInput): Result<PpSpot[]> {
  const on = new Set(cur.map((x) => x.id));
  const taken = new Set<SpotName>(cur.map((x) => x.spot));
  const spots = formationSpots(formation, n, side);
  if (!spots.ok) return spots;
  const free = [...spots.value, ...Object.keys(OZ_SPOTS).filter(isSpot)];
  const out: PpSpot[] = cur.map((x) => ({ ...x }));
  for (const s of input.pp.skaters.filter((x) => !on.has(x.id)).slice(0, n - cur.length)) {
    const spot = free.find((sp) => !taken.has(sp));
    if (spot === undefined) return err("no free spot for a joining PP skater");
    taken.add(spot);
    out.push({ id: s.id, spot });
  }
  return ok(out);
}

/** Roster sync, then PK positions and the goalie for the current puck, arrival and strength. O(S^2 + D). */
function refresh(m: Sim): Result<void> {
  const r = syncRoster(m);
  if (!r.ok) return r;
  if (m.s.carrier.kind === "pp") {
    const id = m.s.carrier.id;
    if (!m.s.ppSpots.some((x) => x.id === id)) return err(`carrier ${id} is not on the ice`);
  }
  const st = strengthOf(m.s.penalties, m.s.goaliePulled, m.s.clock.period, m.gt);
  if (!st.ok) return st;
  const pk = pkShape(m.s.puck, m.s.arrival, st.value.pk, m.kill, false, m.s.carrier.kind === "pp" ? loners(m.s.ppSpots, m.s.carrier.id) : []);
  if (!pk.ok) return pk;
  m.s.pkPos = pk.value;
  m.s.goalie = goalieFor(m.s.puck, m.s.arrival);
  return ok(undefined);
}

/** Everyone back on the current formation's spots, the quarterback on the first. O(S^2). */
function lineUp(m: Sim): Result<void> {
  const ids = rosterIds(m);
  const first = ids[0];
  if (first === undefined) return err("no PP skaters on ice");
  const placed = placePp(ids, m.s.formation, first, m.s.formationSide, fitOf(m.input));
  if (!placed.ok) return placed;
  m.s.ppSpots = placed.value;
  return ok(undefined);
}

/** Line up for a faceoff at `dot`: formation spots, loose puck on the dot. O(S^2 + D). */
function setFaceoff(m: Sim, dot: FaceoffDot): Result<void> {
  m.s.carrier = { kind: "loose" };
  m.s.arrival = null;
  const r = syncRoster(m);
  if (!r.ok) return r;
  // The overload side follows the dot: the strong side is where the draw is.
  if (dot !== "centre") m.s.formationSide = dot === "oz_left" ? "left" : "right";
  const l = lineUp(m);
  if (!l.ok) return l;
  m.s.puck = copyVec(FACEOFF_DOTS[dot]);
  m.s.phase = { kind: "faceoff", dot };
  log(m, "faceoff_setup", { detail: { dot } });
  return refresh(m);
}

/** O(S). Place of an on-ice PP skater. */
function placeOf(m: Pick<Sim, "s">, id: number): Result<PpSpot> {
  const h = m.s.ppSpots.find((x) => x.id === id);
  return h === undefined ? err(`PP skater ${id} is not on the ice`) : ok(h);
}

/** Give the puck to on-ice PP skater `id` at their spot; phase decision. `arrival` null = the kill gets set. O(S). */
function giveTo(m: Sim, id: number, arrival: Arrival = null): Result<null> {
  const sp = placeOf(m, id);
  if (!sp.ok) return sp;
  m.s.carrier = { kind: "pp", id };
  m.s.puck = posOf(sp.value);
  m.s.arrival = arrival;
  m.s.phase = { kind: "decision" };
  return ok(null);
}

/** O(1). A puck won this close to the net is a scramble: the goalie is still down. */
export const reboundArrival = (at: Vec2): Arrival =>
  (dist(at, NET) <= TEMPO.TIGHT_FT ? { from: { x: NET.x, y: NET.y }, how: "rebound" } : null);

/** Who wins a puck at `at`: the nearest PP skater and the nearest defender, for the log and the recovery. O(S + D). */
function contest(m: Sim, at: Vec2): Result<{ byId: number; detail: (pp: boolean) => Detail }> {
  const id = nearestPp(m.s.ppSpots, at);
  if (!id.ok) return id;
  return ok({ byId: id.value, detail: (pp) => ({ x: at.x, y: at.y, ...(pp ? { byId: id.value } : { pkIndex: nearestPk(m, at) }) }) });
}

/** O(D). Index of the defender nearest `at` (ties: lowest), -1 with nobody there. */
function nearestPk(m: Sim, at: Vec2): number {
  let best = -1, bestD = Infinity;
  m.s.pkPos.forEach((p, i) => {
    const d = dist(p, at);
    if (d < bestD) { best = i; bestD = d; }
  });
  return best;
}

/** PP skater `id` comes up with a puck at `at`. Outside the zone that means a new entry; `scramble`: in tight it is a rebound. O(S). */
function ppRecovers(m: Sim, id: number, at: Vec2, scramble: boolean): Result<null> {
  if (at.x < OZ_BOUNDS.X_MIN) return toZoneEntry(m);
  const sp = placeOf(m, id);
  if (!sp.ok) return sp;
  return giveTo(m, id, scramble ? reboundArrival(posOf(sp.value)) : null);
}

/** Move to the zone-entry pause: everyone regrouped in formation, the quarterback carrying from centre ice. O(S^2). */
function toZoneEntry(m: Sim): Result<null> {
  const l = lineUp(m);
  if (!l.ok) return l;
  const qb = quarterback(m);
  if (!qb.ok) return qb;
  m.s.carrier = { kind: "pp", id: qb.value };
  m.s.puck = copyVec(FACEOFF_DOTS.centre);
  m.s.phase = { kind: "zone_entry" };
  return ok(null);
}

// ============================================================================ evaluating calls

/** Read-only view used to price calls. `now` and `boundary` share any one clock. */
export interface View { input: RunInput; gt: GameType; kill: KillStyle; s: RunState; now: number; boundary: number }

/** How a call resolves. Exported for the grader, which turns a plan into an expected value. */
export type Plan =
  | { kind: "pass"; to: number; p: number; mid: Vec2; n: number }
  | { kind: "rim"; to: number; p: number; arrival: NonNullable<Arrival>; end: Vec2 }
  | { kind: "move"; to: SpotName; play: Played; then: ThenPlan | null }
  /** `rest` is run from `state`, which `first` leaves behind when its pass gets to `to`. */
  | { kind: "chain"; to: number; first: Evaluated; state: RunState; rest: Evaluated }
  /** `give`: the pass to `to`, `back`: the one to the shooter, who is where `play` leaves him; the kill is at `pkPos` in between. */
  | { kind: "give_and_go"; to: number; play: Pick<Played, "spots" | "seconds" | "arrival">; pkPos: Vec2[]; give: { p: number; mid: Vec2 }; back: { p: number; mid: Vec2 }; shot: PricedShot; door: boolean }
  | { kind: "shoot"; shooterId: number; at: Vec2; shot: PricedShot }
  | { kind: "set_play"; receiverId: number; toSpot: SpotName; passP: number; mid: Vec2; shot: PricedShot }
  | { kind: "faceoff"; dot: FaceoffDot; takerId: number; target: FaceoffTarget; p: number; formation?: PpFormationName }
  | { kind: "zone_entry"; method: EntryMethod; lane: EntryLane; formation: PpFormationName; p: number }
  | { kind: "breakout"; method: BreakoutMethod; p: number };
/** The preset action at the end of a drawn play, priced from where it leaves everybody. */
export type ThenPlan =
  | { kind: "pass"; to: number; p: number; mid: Vec2; n: number; door: boolean }
  | { kind: "one_timer"; to: number; passP: number; mid: Vec2; shot: PricedShot; door: boolean }
  | { kind: "shoot"; shot: PricedShot };
export interface Evaluated { option: CallOption; plan: Plan }

/** O(K^3 + period). */
function makeView(state: RunState, input: RunInput, gt: GameType): Result<View> {
  const vs = validateState(state);
  if (!vs.ok) return vs;
  const now = absS(state.clock, gt);
  if (!now.ok) return now;
  const b = nextBoundaryS(state.penalties, state.clock, gt);
  if (!b.ok) return b;
  const raw: Partial<RunState> = state;
  const arrival = raw.arrival ?? null;
  const s: RunState = { ...state, formation: raw.formation ?? input.settings.formation, formationSide: raw.formationSide ?? "left",
    arrival, goalie: raw.goalie ?? goalieFor(state.puck, arrival) };
  return ok({ input, gt, kill: killStyleOf(input), s, now: now.value, boundary: b.value });
}

/** O(1). */
function option(v: View, call: Call, p: number, breakdown: Record<string, number>, durationS: number): Result<CallOption> {
  if (!isProb(p)) return err(`probability ${p} for ${call.type} is not in [0,1]`);
  if (!Number.isInteger(durationS) || durationS < MIN_STEP_S) return err(`invalid duration ${durationS}`);
  return ok({ call, p, breakdown, durationS, cutByClock: v.now + durationS > v.boundary });
}

/** O(S). An on-ice PP skater as a likelihood Skater standing where he is, or at `at`. */
function ppSkaterAt(v: View, id: number, at?: Vec2): Result<Skater> {
  const base = v.input.pp.skaters.find((s) => s.id === id);
  if (base === undefined) return err(`unknown PP skater ${id}`);
  const x = v.s.ppSpots.find((y) => y.id === id);
  if (x === undefined) return err(`PP skater ${id} is not on the ice`);
  return ok({ ...base, pos: at ?? posOf(x) });
}

/** O(S). The puck carrier in a decision phase. */
function carrierOf(v: View): Result<Skater> {
  const c = v.s.carrier;
  if (c.kind !== "pp") return err(`decision phase needs a PP carrier, carrier is ${c.kind}`);
  return ppSkaterAt(v, c.id);
}

/** Breakdown fields for a priced shot, including the sampled conditional split. O(1). */
function shotBreakdown(shot: PricedShot): Record<string, number> {
  const { pGU, saveCut } = shotSplit(shot);
  return {
    pGoal: shot.pGoal, pBlocked: shot.pBlocked, pOnNet: shot.pOnNet, distanceFt: shot.distanceFt,
    pGoalIfUnblocked: pGU, pSaveIfUnblocked: saveCut - pGU, pMissIfUnblocked: 1 - saveCut,
    quality: shot.quality, late: shot.late,
    whyGoalie: shot.why.goalie, whyCrowd: shot.why.crowd, whyAngle: shot.why.angle, whyScreen: shot.why.screen, whySide: shot.why.side,
  };
}

/** Lines as text for the log, which holds only plain values: "id:x,y x,y;id:x,y". readLines is the inverse. O(points). */
const writeLines = (lines: readonly MoveLine[]): string => lines.map((l) => `${l.id}:${l.path.map((p) => `${p[0]},${p[1]}`).join(" ")}`).join(";");
/** The lines of a logged drawn play. O(points). */
export const readLines = (text: string): MoveLine[] => text.split(";").flatMap((part) => {
  const [id, path] = part.split(":");
  return path === undefined ? [] : [{ id: Number(id), path: path.split(" ").map((xy) => { const [x, y] = xy.split(","); return [Number(x), Number(y)] as const; }) }];
});

/** Only the known fields of a (validated) call, for the persisted log. O(1), O(points) for a drawn play. */
function callDetail(call: Call): Record<string, string | number> {
  switch (call.type) {
    case "pass": return { type: call.type, to: call.to, ...(call.rim === true ? { rim: "rim" } : {}) };
    case "move": return { type: call.type, lines: writeLines(call.lines), ...(call.then === undefined ? {} : { then: call.then.type,
      ...(call.then.type === "shoot" ? { option: call.then.option } : { to: call.then.to, ...(call.then.type === "pass" ? {} : { option: "one_timer" }) }),
      ...(call.then.type === "pass" ? {} : { corner: call.then.corner }) }) };
    case "skate": return { type: call.type, to: call.to };
    case "shoot": return { type: call.type, option: call.option, corner: call.corner };
    case "set_play": return { type: call.type, id: call.id };
    case "faceoff": return { type: call.type, takerId: call.takerId, target: call.target,
      ...(call.formation !== undefined ? { formation: call.formation } : {}) };
    case "zone_entry": return { type: call.type, method: call.method,
      ...(call.lane !== undefined ? { lane: call.lane } : {}),
      ...(call.formation !== undefined ? { formation: call.formation } : {}) };
    case "breakout": return { type: call.type, method: call.method };
  }
}

/** O(1). */
export const breakoutP = (method: BreakoutMethod): number =>
  (method === "carry" ? BREAKOUT.CARRY_P : method === "pass" ? BREAKOUT.PASS_P : BREAKOUT.RIM_P);

/**
 * Price one call in the current phase and say how it would resolve. Errors for calls that are not
 * legal here (wrong phase, unknown target, self pass, unavailable set play). O(D + R + S).
 */
export function evaluate(v: View, call: Call): Result<Evaluated> {
  const ph = v.s.phase;
  if (ph.kind === "ended") return err("run has ended");
  if (call === null || typeof call !== "object") return err("call must be an object");
  const wrongPhase = (): Result<Evaluated> => err(`call ${String(call.type)} is not legal in phase ${ph.kind}`);
  const done = (o: Result<CallOption>, plan: Plan): Result<Evaluated> => (o.ok ? ok({ option: o.value, plan }) : o);
  switch (call.type) {
    case "pass": {
      if (ph.kind !== "decision") return wrongPhase();
      const from = carrierOf(v);
      if (!from.ok) return from;
      if (call.to === from.value.id) return err("cannot pass to self");
      if (!v.s.ppSpots.some((x) => x.id === call.to)) return err(`unknown pass target ${call.to}`);
      const to = ppSkaterAt(v, call.to);
      if (!to.ok) return to;
      if (call.rim !== undefined && call.rim !== true) return err("rim must be true or absent");
      if (call.rim === true) {
        const o = rimOdds(from.value, to.value, v.s.pkPos);
        if (o === null) return err(`no rim from here to ${call.to}`);
        return done(option(v, call, o.p, { distanceFt: o.distanceFt, receiverThreat: o.receiverThreat }, TIME.RIM_S),
          { kind: "rim", to: call.to, p: o.p, end: o.end, arrival: { from: from.value.pos, how: "rim", n: nextBuild(v.s.arrival) } });
      }
      const r = passOdds(from.value, to.value, v.s.pkPos, v.kill, v.s.arrival);
      if (!r.ok) return r;
      const { p, distanceFt, laneThreat, receiverThreat, mid } = r.value;
      return done(option(v, call, p, { distanceFt, laneThreat, receiverThreat }, KILL[v.kill].PASS_S), { kind: "pass", to: call.to, p, mid, n: nextBuild(v.s.arrival) });
    }
    case "skate": {
      if (ph.kind !== "decision") return wrongPhase();
      const c = carrierOf(v);
      if (!c.ok) return c;
      if (!isSpot(call.to)) return err(`unknown spot ${String(call.to)}`);
      const here = v.s.ppSpots.find((x) => x.id === c.value.id);
      if (here?.spot === call.to && here.at === undefined) return err(`carrier is already on spot ${call.to}`);
      if (v.s.ppSpots.some((x) => x.spot === call.to && x.id !== c.value.id)) return err(`a teammate holds spot ${call.to}`);
      if (dist(c.value.pos, spotPos(call.to)) > SKATE_MAX_FT) return err(`spot ${call.to} is too far to carry to in one go`);
      const r = skateTo(v.s.ppSpots, c.value, call.to, v.s.pkPos, v.kill, v.s.arrival);
      if (!r.ok) return r;
      return done(option(v, call, r.value.p, { distanceFt: r.value.distanceFt, pathThreat: r.value.pathThreat }, r.value.seconds),
        { kind: "move", to: call.to, play: r.value, then: null });
    }
    case "move": {
      if (ph.kind !== "decision") return wrongPhase();
      const c = carrierOf(v);
      if (!c.ok) return c;
      if (call.more !== undefined) return evaluateChain(v, call, call.more);
      if (isObj(call.then) && call.then.type === "give_and_go") return evaluateGive(v, c.value, call, call.then);
      const r = Array.isArray(call.lines) && call.lines.length === 0 && call.then !== undefined ? ok(standing(v, c.value))
        : playMove(v.s.ppSpots, c.value, call.lines, v.s.pkPos, v.kill, v.s.arrival);
      if (!r.ok) return r;
      const play = r.value, to = play.spots.find((x) => x.id === c.value.id)?.spot;
      if (to === undefined) return err("the carrier has no place after the play");
      const keep = { distanceFt: play.distanceFt, pathThreat: play.pathThreat, keepP: play.p };
      if (call.then === undefined) return done(option(v, call, play.p, keep, play.seconds), { kind: "move", to, play, then: null });
      const t = evaluateThen(v, play, call.then);
      if (!t.ok) return t;
      const { plan, p, breakdown, seconds } = t.value;
      return done(option(v, call, play.p * p, { ...breakdown, ...keep, thenP: p }, play.seconds + seconds), { kind: "move", to, play, then: plan });
    }
    case "shoot": {
      if (ph.kind !== "decision") return wrongPhase();
      if (!isShotOption(call.option)) return err(`unknown shot option ${String(call.option)}`);
      if (!isCorner(call.corner)) return err(`unknown corner ${String(call.corner)}`);
      const c = carrierOf(v);
      if (!c.ok) return c;
      if (!legalShots(c.value.pos, v.s.arrival).includes(call.option)) return err(`shot option ${call.option} is not available from here`);
      const shot = shotOdds(v.input, c.value, call.option, call.corner, v.s.pkPos, v.s.goalie, isScreened(v.s.ppSpots, c.value.id), v.s.arrival);
      if (!shot.ok) return shot;
      return done(option(v, call, shot.value.pGoal, shotBreakdown(shot.value), shotSeconds(v.boundary - v.now)),
        { kind: "shoot", shooterId: c.value.id, at: copyVec(c.value.pos), shot: shot.value });
    }
    case "set_play": {
      if (ph.kind !== "decision") return wrongPhase();
      if (!isSetPlay(call.id)) return err(`unknown set play ${String(call.id)}`);
      const c = carrierOf(v);
      if (!c.ok) return c;
      const sp = setPlayTarget(call.id, c.value.pos);
      const rid = sp === null ? null : setPlayReceiver(v.s.ppSpots, c.value.id, sp.spot);
      if (sp === null || rid === null) return err(`set play ${call.id} is not available: nobody can reach the shooting spot`);
      const recv = ppSkaterAt(v, rid, spotPos(sp.spot));
      if (!recv.ok) return recv;
      const odds = setPlayOdds(v.input, call.id, c.value, recv.value, sp.corner, v.s.pkPos, v.kill, v.s.arrival, v.s.ppSpots);
      if (!odds.ok) return odds;
      const { pass, shot } = odds.value, at = recv.value.pos;
      return done(option(v, call, pass.p * shot.pGoal,
        { ...shotBreakdown(shot), passP: pass.p, receiverId: rid, toX: at.x, toY: at.y }, KILL[v.kill].PASS_S + TIME.SHOT_S),
      { kind: "set_play", receiverId: rid, toSpot: sp.spot, passP: pass.p, mid: pass.mid, shot });
    }
    case "faceoff": {
      if (ph.kind !== "faceoff") return wrongPhase();
      if (!isTarget(call.target)) return err(`unknown faceoff target ${String(call.target)}`);
      if (call.formation !== undefined && !isFormation(call.formation)) return err(`unknown formation ${String(call.formation)}`);
      if (!v.s.ppSpots.some((x) => x.id === call.takerId)) return err(`unknown faceoff taker ${call.takerId}`);
      const taker = v.input.pp.skaters.find((s) => s.id === call.takerId);
      if (taker === undefined) return err(`unknown faceoff taker ${call.takerId}`);
      const odds = faceoffOdds(v.input, taker);
      if (!odds.ok) return odds;
      const { p, pOpponent, opponentId } = odds.value;
      return done(option(v, call, p, { pTaker: taker.faceoffWinRate, pOpponent, opponentId }, TIME.FACEOFF_S),
        { kind: "faceoff", dot: ph.dot, takerId: call.takerId, target: call.target, p,
          ...(call.formation !== undefined ? { formation: call.formation } : {}) });
    }
    case "zone_entry": {
      if (ph.kind !== "zone_entry") return wrongPhase();
      if (!isEntry(call.method)) return err(`unknown entry method ${String(call.method)}`);
      if (call.lane !== undefined && !isLane(call.lane)) return err(`unknown entry lane ${String(call.lane)}`);
      if (call.formation !== undefined && !isFormation(call.formation)) return err(`unknown formation ${String(call.formation)}`);
      const lane = call.lane ?? "middle", formation = call.formation ?? v.s.formation;
      const c = carrierOf(v);
      if (!c.ok) return c;
      const { p, laneLogit } = entryOdds(c.value, call.method, lane, v.s.formationSide);
      return done(option(v, call, p, { carrierId: c.value.id, laneLogit, laneOddsMult: Math.exp(laneLogit) }, TIME.ENTRY_S),
        { kind: "zone_entry", method: call.method, lane, formation, p });
    }
    case "breakout": {
      if (ph.kind !== "breakout") return wrongPhase();
      if (!isBreakout(call.method)) return err(`unknown breakout method ${String(call.method)}`);
      const p = breakoutP(call.method);
      return done(option(v, call, p, {}, TIME.BREAKOUT_S), { kind: "breakout", method: call.method, p });
    }
    default:
      return err(`unknown call type ${String((call as { type?: unknown }).type)}`);
  }
}

/** The state a drawn play leaves behind if he keeps the puck, a moment before the next touch. O(S + D). */
export function afterPlay(s: RunState, play: Pick<Played, "spots" | "arrival">, carrierId: number, kill: KillStyle, commit = false): Result<RunState> {
  const me = play.spots.find((x) => x.id === carrierId);
  if (me === undefined) return err("the carrier has no place after the play");
  const puck = posOf(me), pk = pkShape(puck, play.arrival, s.pkPos.length, kill, commit, loners(play.spots, carrierId));
  if (!pk.ok) return pk;
  return ok({ ...s, ppSpots: play.spots, puck, arrival: play.arrival, pkPos: pk.value, goalie: goalieFor(puck, play.arrival, commit), carrier: { kind: "pp", id: carrierId } });
}

/** A step without lines: everybody stays where he is, and nothing can go wrong before he acts. O(1). */
const standing = (v: View, me: Skater): Played =>
  ({ p: 1, seconds: 0, distanceFt: 0, pathThreat: 0, spots: v.s.ppSpots, arrival: v.s.arrival, lost: me.pos });

/** Did the pass of a step get to `to`, with play going on? O(1). */
const arrived = (s: RunState, to: number): boolean => s.phase.kind === "decision" && s.carrier.kind === "pp" && s.carrier.id === to && s.arrival?.how === "pass";

/** The very pause a step leads to when its pass gets there, clock and penalties included; its log is that step alone. null: play is stopped first. O(K^3 + S^2 + D). */
function stepped(v: View, e: Evaluated, to: number): Result<RunState | null> {
  const abs = absS(v.s.clock, v.gt);
  if (!abs.ok) return abs;
  const m: Sim = { input: v.input, gt: v.gt, kill: v.kill, s: cloneState({ ...v.s, log: [] }), abs: abs.value, ci: null, sure: true };
  log(m, "call", { p: e.option.p, detail: callDetail(e.option.call) });
  const r = timed(m, e.option.durationS, "move", () => resolvePlan(m, e.plan));
  return !r.ok ? r : ok(arrived(m.s, to) ? m.s : null);
}

/** The steps of a play one after the other: each is worth what it would be as a call of its own, made from where the one before it leaves everybody. O(steps x evaluate). */
function evaluateChain(v: View, call: Extract<Call, { type: "move" }>, more: unknown): Result<Evaluated> {
  if (!Array.isArray(more) || more.length === 0 || more.length >= MOVE.STEPS_MAX) return err(`a drawn play has at most ${MOVE.STEPS_MAX} steps`);
  const [head, ...tail] = more as readonly unknown[];
  if (!isObj(head)) return err("a step must be an object");
  if (!isObj(call.then) || call.then.type !== "pass") return err("only a pass can be followed by another step");
  const { to } = call.then, first = evaluate(v, { type: "move", lines: call.lines, then: call.then });
  if (!first.ok) return first;
  const s = stepped(v, first.value, to);
  if (!s.ok) return s;
  if (s.value === null) return err("play stops before the next step");
  const w = makeView(s.value, v.input, v.gt);
  if (!w.ok) return w;
  const step = head as unknown as Step;
  const rest = evaluate(w.value, { type: "move", lines: step.lines, ...(step.then === undefined ? {} : { then: step.then }), ...(tail.length === 0 ? {} : { more: tail as Step[] }) });
  if (!rest.ok) return rest;
  const a = first.value.option, b = rest.value.option;
  return ok({ option: { call, p: a.p * b.p, breakdown: { ...b.breakdown, leadP: a.p }, durationS: a.durationS + b.durationS, cutByClock: b.cutByClock },
    plan: { kind: "chain", to, first: first.value, state: s.value, rest: rest.value } });
}

/** The preset action of a drawn play, from where the play leaves everybody. A shot is committed on the way in, so the goalie reads it late. O(S + D + R). */
function evaluateThen(v: View, play: Played, then: Then): Result<{ plan: ThenPlan; p: number; breakdown: Record<string, number>; seconds: number }> {
  if (then === null || typeof then !== "object" || v.s.carrier.kind !== "pp") return err("invalid preset action");
  const id = v.s.carrier.id, passS = KILL[v.kill].PASS_S;
  const s = afterPlay(v.s, play, id, v.kill, then.type === "shoot" && play.seconds > 0);
  if (!s.ok) return s;
  const w: View = { ...v, s: s.value }, me = ppSkaterAt(w, id);
  if (!me.ok) return me;
  if (then.type === "shoot") {
    if (!isShotOption(then.option) || !isCorner(then.corner)) return err("unknown preset shot");
    if (!legalShots(me.value.pos, s.value.arrival).includes(then.option)) return err(`shot option ${then.option} is not available from there`);
    const shot = shotOdds(v.input, me.value, then.option, then.corner, s.value.pkPos, s.value.goalie, isScreened(play.spots, id), s.value.arrival);
    return shot.ok ? ok({ plan: { kind: "shoot", shot: shot.value }, p: shot.value.pGoal, breakdown: shotBreakdown(shot.value), seconds: TIME.SHOT_S }) : shot;
  }
  if (then.type !== "pass" && then.type !== "one_timer") return err(`unknown preset action ${String((then as { type?: unknown }).type)}`);
  if (then.to === id || !play.spots.some((x) => x.id === then.to)) return err(`unknown pass target ${String(then.to)}`);
  const to = ppSkaterAt(w, then.to);
  if (!to.ok) return to;
  const open = slipped(v, me.value.pos, to.value, v.s.arrival), door: Record<string, number> = open === null ? {} : { backDoor: open };
  if (then.type === "pass") {
    const r = passOdds(me.value, to.value, s.value.pkPos, v.kill, s.value.arrival, 0, open ?? 0);
    if (!r.ok) return r;
    const { p, laneThreat, receiverThreat, mid } = r.value;
    return ok({ plan: { kind: "pass", to: then.to, p, mid, n: nextBuild(play.arrival), door: open !== null }, p, breakdown: { laneThreat, receiverThreat, passP: p, ...door }, seconds: passS });
  }
  if (!isCorner(then.corner)) return err(`unknown corner ${String(then.corner)}`);
  if (!legalShots(to.value.pos, { from: me.value.pos, how: "pass" }).includes("one_timer")) return err("no one-timer from there");
  const r = feedAndShoot(v.input, "one_timer", then.corner, 0, me.value, to.value, s.value.pkPos, v.kill, s.value.arrival, play.spots, open ?? 0);
  if (!r.ok) return r;
  const { pass, shot } = r.value;
  return ok({ plan: { kind: "one_timer", to: then.to, passP: pass.p, mid: pass.mid, shot, door: open !== null }, p: pass.p * shot.pGoal,
    breakdown: { ...shotBreakdown(shot), passP: pass.p, ...door }, seconds: passS + TIME.SHOT_S });
}

/** O(S). tempo.backDoor for a man standing at `to.pos` after a play: how open he is, `arrival` telling how long the kill has been chasing. */
function slipped(v: View, puck: Vec2, to: Skater, arrival: Arrival): number | null {
  const was = placeOf(v, to.id);
  return was.ok ? backDoor(puck, posOf(was.value), to.pos, buildOf(arrival)) : null;
}

/** The state between the two passes of a give-and-go, the puck on `to`'s stick. O(S + D). */
export function afterGive(s: RunState, play: Pick<Played, "spots" | "arrival">, carrierId: number, to: number, kill: KillStyle): Result<RunState> {
  const next = afterPlay(s, play, to, kill), was = s.ppSpots.find((x) => x.id === carrierId), is = play.spots.find((x) => x.id === carrierId);
  if (!next.ok) return next;
  if (was === undefined || is === undefined) return err(`PP skater ${carrierId} is not on the ice`);
  return ok({ ...next.value, pkPos: followed(next.value.pkPos, s.pkPos, posOf(was), posOf(is), next.value.puck, buildOf(s.arrival)) });
}

/** A give-and-go: the pass off as the kill stands now, the pass back and the shot as that leaves it. O(S^2 + D + R). */
function evaluateGive(v: View, me: Skater, call: Extract<Call, { type: "move" }>, then: Extract<Then, { type: "give_and_go" }>): Result<Evaluated> {
  if (!isCorner(then.corner)) return err(`unknown corner ${String(then.corner)}`);
  if (then.to === me.id || !v.s.ppSpots.some((x) => x.id === then.to)) return err(`unknown pass target ${String(then.to)}`);
  const play = giveAway(v.s.ppSpots, me, call.lines, v.kill, v.s.arrival);
  if (!play.ok) return play;
  const s = afterGive(v.s, play.value, me.id, then.to, v.kill);
  if (!s.ok) return s;
  const { pkPos } = s.value, w: View = { ...v, s: s.value }, wall = ppSkaterAt(w, then.to), back = ppSkaterAt(w, me.id);
  if (!wall.ok) return wall;
  if (!back.ok) return back;
  if (!legalShots(back.value.pos, { from: wall.value.pos, how: "pass" }).includes("one_timer")) return err("no one-timer from there");
  const give = passOdds(me, wall.value, v.s.pkPos, v.kill, v.s.arrival);
  if (!give.ok) return give;
  const open = slipped(v, wall.value.pos, back.value, s.value.arrival);
  const r = feedAndShoot(v.input, "one_timer", then.corner, 0, wall.value, back.value, pkPos, v.kill, s.value.arrival, play.value.spots, open ?? 0);
  if (!r.ok) return r;
  const { pass, shot } = r.value, giveP = give.value.p;
  const o = option(v, call, giveP * pass.p * shot.pGoal, { ...shotBreakdown(shot), giveP, passP: pass.p, ...(open === null ? {} : { backDoor: open }) },
    play.value.seconds + GIVE_AND_GO.RETURN_S + TIME.SHOT_S);
  return o.ok ? ok({ option: o.value, plan: { kind: "give_and_go", to: then.to, play: play.value, pkPos, give: { p: giveP, mid: give.value.mid }, back: { p: pass.p, mid: pass.mid }, shot, door: open !== null } }) : o;
}

/**
 * What can be done with the puck without skating or rimming it: pass, shoot, set play. Exported for the grader, whose
 * "sound play" is the best of these. O(C + S).
 */
export function touches(v: View): Result<Call[]> {
  const c = carrierOf(v);
  if (!c.ok) return c;
  const calls: Call[] = v.s.ppSpots.flatMap((x): Call[] => (x.id === c.value.id ? [] : [{ type: "pass", to: x.id }]));
  for (const option of legalShots(c.value.pos, v.s.arrival)) for (const corner of CORNERS) calls.push({ type: "shoot", option, corner });
  for (const id of Object.keys(SET_PLAYS).filter(isSetPlay)) {
    const t = setPlayTarget(id, c.value.pos);
    if (t !== null && setPlayReceiver(v.s.ppSpots, c.value.id, t.spot) !== null) calls.push({ type: "set_play", id });
  }
  return ok(calls);
}

/** Every call legal in the current phase, in a stable order. Drawn plays are legal too but cannot be listed. O(C + S) for C candidate calls. */
function candidates(v: View): Result<Call[]> {
  const ph = v.s.phase;
  switch (ph.kind) {
    case "ended": return err("run has ended");
    case "faceoff": {
      const onIce = v.s.ppSpots.flatMap((x) => v.input.pp.skaters.find((k) => k.id === x.id) ?? []);
      return ok(drawTakers(onIce)
        .flatMap((x) => FACEOFF_TARGETS.map((target): Call => ({ type: "faceoff", takerId: x.id, target }))));
    }
    case "zone_entry":
      return ok(ENTRY_METHODS.flatMap((method) => ENTRY_LANES.map((lane): Call =>
        ({ type: "zone_entry", method, lane, formation: v.s.formation }))));
    case "breakout": return ok(BREAKOUT_METHODS.map((method): Call => ({ type: "breakout", method })));
    case "decision": {
      const c = carrierOf(v);
      if (!c.ok) return c;
      const taken = new Set<SpotName>(v.s.ppSpots.map((x) => x.spot));
      const here = v.s.ppSpots.find((x) => x.id === c.value.id);
      if (here?.at !== undefined) taken.delete(here.spot); // he is near it, not on it
      const calls = touches(v);
      if (!calls.ok) return calls;
      const rims = v.s.ppSpots.flatMap((x): Call[] => (x.id !== c.value.id && rimRoute(c.value.pos, posOf(x)) !== null ? [{ type: "pass", to: x.id, rim: true }] : []));
      const skates = Object.keys(OZ_SPOTS).filter(isSpot).flatMap((sp): Call[] => {
        const to = spotPos(sp), d = dist(c.value.pos, to);
        return taken.has(sp) || d > SKATE_MAX_FT || d < MOVE.MIN_FT || throughNet(c.value.pos, to) ? [] : [{ type: "skate", to: sp }];
      });
      return ok([...calls.value, ...rims, ...skates]);
    }
  }
}

// ============================================================================ resolving

/** Where the kill has the puck after a failed entry: the middle of the blue line. */
export const ENTRY_LOSS: Vec2 = { x: OZ_BOUNDS.X_MIN, y: 0 };

/** Auto-played follow-ups, processed until a pause phase. */
type Action =
  | { k: "loose" } | { k: "pk_possession" } | { k: "clear" } | { k: "regroup" } | { k: "auto_breakout" }
  | { k: "setup"; carrierId: number; method: EntryMethod; lane: EntryLane };

/** True when the clock sits exactly at the end of its period. O(1). */
function atPeriodEnd(m: Sim): Result<boolean> {
  const len = periodLengthS(m.s.clock.period, m.gt);
  return len.ok ? ok(m.s.clock.elapsedS === len.value) : len;
}

/** Period over: end the game or start the next period with a centre faceoff. O(S^2 + D). */
function endOfPeriod(m: Sim): Result<void> {
  const r = endPeriod(m.s.clock, m.s.score, m.gt);
  if (!r.ok) return r;
  log(m, "period_end", { detail: { period: m.s.clock.period } });
  if ("ended" in r.value) {
    end(m, "game_end", r.value.ended);
    return ok(undefined);
  }
  m.s.clock = r.value.next; // same absolute second
  return setFaceoff(m, "centre");
}

/** The clock reached nextBoundaryS mid-step: PP end or period end. O(K^2 + S^2). */
function atBoundary(m: Sim): Result<void> {
  m.s.penalties = expireUpTo(m.s.penalties, m.abs, true);
  if (!ppActive(m.s.penalties)) { end(m, "pp_expired", null); return ok(undefined); }
  const pe = atPeriodEnd(m);
  if (!pe.ok) return pe;
  if (pe.value) return endOfPeriod(m);
  return err(`clock boundary at ${m.abs} but neither the power play nor the period ended`);
}

/**
 * One timed step of `d` seconds following the clock protocol in the header. `resolve` runs at t1
 * (unless the step is cut) and returns the follow-up action or null at a pause. O(K^3 + S^2 + resolve).
 */
function timed(m: Sim, d: number, label: string, resolve: () => Result<Action | null>): Result<Action | null> {
  const e = nextBoundaryS(m.s.penalties, m.s.clock, m.gt);
  if (!e.ok) return e;
  m.s.step++;
  if (m.abs + d > e.value) {
    const c = setAbs(m, e.value);
    if (!c.ok) return c;
    log(m, "cut_by_clock", { detail: { step: label, durationS: d } });
    const b = atBoundary(m);
    return b.ok ? ok(null) : b;
  }
  const c = setAbs(m, m.abs + d);
  if (!c.ok) return c;
  m.s.penalties = expireUpTo(m.s.penalties, m.abs, false);
  m.s.arrival = null; // whoever ends up with the puck sets it again
  const r = resolve();
  if (!r.ok || m.s.phase.kind === "ended") return r.ok ? ok(null) : r;
  m.s.penalties = expireUpTo(m.s.penalties, m.abs, true);
  if (!ppActive(m.s.penalties)) { end(m, "pp_expired", null); return ok(null); }
  const pe = atPeriodEnd(m);
  if (!pe.ok) return pe;
  if (pe.value) {
    const eop = endOfPeriod(m);
    return eop.ok ? ok(null) : eop;
  }
  const f = refresh(m);
  return f.ok ? ok(r.value) : f;
}

/** PP goal at the current second. O(K + S^2). */
function ppGoal(m: Sim, shooterId: number): Result<null> {
  m.s.score.pp++;
  m.s.justScored = true;
  m.s.penalties = releaseOnGoal(m.s.penalties, m.abs);
  m.s.goaliePulled = false;
  log(m, "goal", { detail: { side: "pp", shooterId } });
  if (m.s.clock.period > REGULATION_PERIODS) { end(m, "game_end", "ot_goal"); return ok(null); }
  if (!ppActive(m.s.penalties)) { end(m, "pp_expired", null); return ok(null); }
  const f = setFaceoff(m, "centre");
  return f.ok ? ok(null) : f;
}

/** Shorthanded goal: the run ends. O(1). */
function shGoal(m: Sim): Result<null> {
  m.s.score.pk++;
  log(m, "goal", { detail: { side: "pk" } });
  end(m, "sh_goal", m.s.goaliePulled ? "empty_net" : null);
  return ok(null);
}

/** Failed pass: interception or a loose puck at the lane midpoint. O(1). */
function passFailure(m: Sim, mid: Vec2): Result<Action> {
  m.s.puck = copyVec(mid);
  if (draw(m, "intercept", RECOVERY.PASS_INTERCEPT_P, (hit) => ({ x: mid.x, y: mid.y, ...(hit ? { pkIndex: nearestPk(m, mid) } : {}) }))) {
    m.s.carrier = { kind: "pk" };
    return ok({ k: "pk_possession" });
  }
  m.s.carrier = { kind: "loose" };
  return ok({ k: "loose" });
}

/** PK gains the puck at `at`. O(1). */
function pkGets(m: Sim, at: Vec2): Result<Action> {
  m.s.puck = copyVec(at);
  m.s.carrier = { kind: "pk" };
  return ok({ k: "pk_possession" });
}

/** O(S + D). One battle for a puck at `at`: PP with probability `p` (a scramble), else the PK has it there. */
function battle(m: Sim, name: string, p: number, at: Vec2, ppId?: number): Result<Action | null> {
  const c = contest(m, at);
  if (!c.ok) return c;
  const id = ppId ?? c.value.byId;
  return draw(m, name, p, (hit) => ({ ...c.value.detail(hit), ...(hit ? { byId: id } : {}) }))
    ? ppRecovers(m, id, at, true) : pkGets(m, at);
}

/** Block / goal / save / miss chain for a shot from `at` by `shooterId`. O(S + K + D). */
function shotChain(m: Sim, shooterId: number, at: Vec2, shot: PricedShot): Result<Action | null> {
  if (draw(m, "block", shot.pBlocked, (hit) => ({ shooterId, x: at.x, y: at.y,
    ...(hit ? { pkIndex: blockerOf(m, at) } : {}) }))) return battle(m, "blocked_recover", RECOVERY.BLOCKED_PP_P, at);
  const { pGU, saveCut } = shotSplit(shot);
  const outcome = drawSplit(m, "shot", [pGU, saveCut], { shooterId });
  if (outcome === 0) return ppGoal(m, shooterId);
  if (outcome === 1) {
    log(m, "save", { detail: { shooterId, x: NET.x, y: NET.y } });
    if (draw(m, "freeze", RECOVERY.SAVE_FREEZE_P)) {
      const f = setFaceoff(m, at.y >= 0 ? "oz_left" : "oz_right");
      return f.ok ? ok(null) : f;
    }
    return battle(m, "rebound", RECOVERY.REBOUND_PP_P, NET, m.s.ppSpots.find((x) => atNetFront(posOf(x)))?.id);
  }
  const wide = wideSpot(at);
  log(m, "miss", { detail: { shooterId, x: wide.x, y: wide.y } });
  return battle(m, "miss_recover", RECOVERY.MISS_PP_P, wide);
}

/** O(1). Where a shot that misses the net from `at` ends up: the near-side goal line. */
export const wideSpot = (at: Vec2): Vec2 => spotPos(at.y >= 0 ? "goal_line_left" : "goal_line_right");

/** O(D). Defender closest to the shooting lane at -> net (display only). */
function blockerOf(m: Sim, at: Vec2): number {
  let best = -1, bestD = Infinity;
  const dx = NET.x - at.x, dy = NET.y - at.y, len2 = dx * dx + dy * dy;
  m.s.pkPos.forEach((p, i) => {
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((p.x - at.x) * dx + (p.y - at.y) * dy) / len2)) : 0;
    const d = dist(p, { x: at.x + t * dx, y: at.y + t * dy });
    if (d < bestD) { best = i; bestD = d; }
  });
  return best;
}

/** O(S). Faceoff winner group: point spots, half-wall spots, or nearest to the dot. */
export function faceoffWinner(spots: readonly PpSpot[], target: FaceoffTarget, dot: FaceoffDot): Result<number> {
  const prefix = target === "point" ? "point_" : target === "half_wall" ? "half_wall_" : null;
  const group = prefix === null ? spots : spots.filter((x) => x.spot.startsWith(prefix));
  return nearestPp(group.length > 0 ? group : spots, FACEOFF_DOTS[dot]);
}

/** O(1). For the log: this pass goes to the back door. */
const doorDetail = (plan: { door?: boolean }): Detail => (plan.door === true ? { door: true } : {});

/** A pass from where the puck is. O(S). */
function feed(m: Sim, plan: Omit<Extract<ThenPlan, { kind: "pass" }>, "door"> & { door?: boolean }): Result<Action | null> {
  const from = copyVec(m.s.puck);
  if (draw(m, "pass", plan.p, { to: plan.to, ...doorDetail(plan) })) return giveTo(m, plan.to, { from, how: "pass", n: plan.n });
  return passFailure(m, plan.mid);
}

/** Resolve the player's call at t1. O(S + K + D). */
function resolvePlan(m: Sim, plan: Plan): Result<Action | null> {
  switch (plan.kind) {
    case "pass": return feed(m, plan);
    case "rim": {
      if (draw(m, "pass", plan.p, (hit) => ({ to: plan.to, rim: true, ...(hit ? {} : { x: plan.end.x, y: plan.end.y }) }))) return giveTo(m, plan.to, plan.arrival);
      // It is on the far wall either way: anybody's puck.
      m.s.puck = copyVec(plan.end);
      m.s.carrier = { kind: "loose" };
      return ok({ k: "loose" });
    }
    case "move": {
      const c = m.s.carrier, { play, then } = plan;
      if (c.kind !== "pp") return err("a carry without a PP carrier");
      if (play.seconds > 0 && !draw(m, "skate", play.p, (hit) => ({ to: plan.to, skaterId: c.id, ...(play.distanceFt === 0 ? { held: true } : {}), ...(hit ? {} : { x: play.lost.x, y: play.lost.y }) }))) {
        m.s.puck = copyVec(play.lost);
        m.s.carrier = { kind: "loose" };
        return ok({ k: "loose" });
      }
      const next = afterPlay(m.s, play, c.id, m.kill);
      if (!next.ok) return next;
      const { ppSpots, pkPos, puck } = next.value;
      m.s.ppSpots = ppSpots.map((x) => ({ ...x }));
      m.s.pkPos = pkPos;
      m.s.puck = puck;
      if (then === null) return giveTo(m, c.id, play.arrival);
      if (then.kind === "shoot") return shotChain(m, c.id, puck, then.shot);
      if (then.kind === "pass") return feed(m, then);
      if (!draw(m, "pass", then.passP, { to: then.to, setPlay: true, ...doorDetail(then) })) return passFailure(m, then.mid);
      const recv = placeOf(m, then.to);
      return recv.ok ? shotChain(m, then.to, posOf(recv.value), then.shot) : recv;
    }
    case "chain": return err("a chain is run step by step");
    case "give_and_go": {
      const c = m.s.carrier;
      if (c.kind !== "pp") return err("a give-and-go without a PP carrier");
      m.s.ppSpots = plan.play.spots.map((x) => ({ ...x }));
      if (!draw(m, "pass", plan.give.p, { to: plan.to, give: true })) return passFailure(m, plan.give.mid);
      const wall = placeOf(m, plan.to), me = placeOf(m, c.id);
      if (!wall.ok) return wall;
      if (!me.ok) return me;
      m.s.pkPos = plan.pkPos.map(copyVec);
      m.s.puck = posOf(wall.value);
      if (!draw(m, "pass", plan.back.p, { to: c.id, setPlay: true, back: true, ...doorDetail(plan) })) return passFailure(m, plan.back.mid);
      return shotChain(m, c.id, posOf(me.value), plan.shot);
    }
    case "shoot":
      return shotChain(m, plan.shooterId, plan.at, plan.shot);
    case "set_play": {
      // The receiver steps into the play spot for the shot and drops back to his own afterwards.
      if (!draw(m, "pass", plan.passP, { to: plan.receiverId, setPlay: true, spot: plan.toSpot })) return passFailure(m, plan.mid);
      return shotChain(m, plan.receiverId, spotPos(plan.toSpot), plan.shot);
    }
    case "faceoff":
      if (draw(m, "faceoff", plan.p, { takerId: plan.takerId, dot: plan.dot,
        ...(plan.formation !== undefined ? { formation: plan.formation } : {}) })) {
        const changed = plan.formation !== undefined && plan.formation !== m.s.formation;
        if (plan.formation !== undefined) m.s.formation = plan.formation;
        if (plan.dot === "centre") return toZoneEntry(m);
        const w = faceoffWinner(m.s.ppSpots, plan.target, plan.dot);
        if (!w.ok) return w;
        if (changed) {
          // A new setup on a won draw: the winner keeps his spot, the rest fall into the new formation.
          const at = placeOf(m, w.value);
          if (!at.ok) return at;
          const placed = placePpPinned(rosterIds(m), m.s.formation, m.s.formationSide, [{ id: w.value, spot: at.value.spot }], fitOf(m.input));
          if (!placed.ok) return placed;
          m.s.ppSpots = placed.value;
          log(m, "setup", { detail: { trigger: "faceoff", formation: m.s.formation, side: m.s.formationSide, dot: plan.dot } });
        }
        return giveTo(m, w.value);
      }
      m.s.carrier = { kind: "pk" };
      return ok(draw(m, "faceoff_loss_clear", FACEOFF.LOSS_CLEAR_P) ? { k: "clear" } : { k: "pk_possession" });
    case "zone_entry": {
      const c = m.s.carrier;
      if (c.kind !== "pp") return err("zone entry without a PP carrier");
      // The chosen setup applies whether or not the entry works: it is the player's standing preference.
      m.s.formation = plan.formation;
      if (plan.lane !== "middle") m.s.formationSide = plan.lane;
      if (draw(m, "entry", plan.p, { method: plan.method, lane: plan.lane, formation: plan.formation, side: m.s.formationSide })) {
        return ok({ k: "setup", carrierId: c.id, method: plan.method, lane: plan.lane });
      }
      const l = lineUp(m);
      return l.ok ? pkGets(m, ENTRY_LOSS) : l;
    }
    case "breakout":
      if (draw(m, "breakout", plan.p, { method: plan.method })) return toZoneEntry(m);
      return ok({ k: "clear" });
  }
}

/**
 * The player's call as a timed step, or its steps one after the other for as long as the passes get there. The luck of a
 * step depends on the seed AND the call: the same calls always end the same way, but on a Daily, where everybody has
 * the same seed, a day when nobody can score whatever they try is no longer possible. O(steps x timed).
 */
function runCall(m: Sim, e: Evaluated): Result<Action | null> {
  if (e.plan.kind !== "chain") {
    const { call } = e.option;
    // Doing it from where he stands is the plain pass or shot, however it was asked for.
    const plain = call.type === "move" && call.lines.length === 0 && (call.then?.type === "pass" || call.then?.type === "shoot") ? call.then : call;
    m.s.rng = fnv1a(`${m.s.rng}:${JSON.stringify(callDetail(plain))}`);
    return timed(m, e.option.durationS, e.option.call.type, () => resolvePlan(m, e.plan));
  }
  const { first, rest, to } = e.plan, r = runCall(m, first);
  if (!r.ok || r.value !== null || !arrived(m.s, to)) return r;
  log(m, "next", { p: rest.option.p, detail: callDetail(rest.option.call) });
  return runCall(m, rest);
}

/** One auto-played follow-up. O(K^3 + S^2 + D). */
function runAction(m: Sim, a: Action): Result<Action | null> {
  switch (a.k) {
    case "loose":
      return timed(m, TIME.LOOSE_S, "loose", () => battle(m, "loose", RECOVERY.LOOSE_PP_P, copyVec(m.s.puck)));
    case "pk_possession":
      return timed(m, TIME.PK_POSSESSION_S, "pk_possession", () => {
        const at = copyVec(m.s.puck);
        const c = contest(m, at);
        if (!c.ok) return c;
        const o = drawSplit(m, "pk_possession", [PK.CLEAR_P, PK.CLEAR_P + PK.SH_CHANCE_P], (k) => c.value.detail(k === 2));
        if (o === 0) {
          if (m.s.goaliePulled && draw(m, "en_clear", PK.EN_CLEAR_GOAL_P)) return shGoal(m);
          return ok({ k: "clear" });
        }
        if (o === 1) {
          log(m, "sh_chance", { detail: { x: at.x, y: at.y } });
          if (draw(m, "sh_goal", m.s.goaliePulled ? PK.EN_GOAL_P : PK.SH_GOAL_P)) return shGoal(m);
          return ok({ k: "clear" });
        }
        return ppRecovers(m, c.value.byId, at, false);
      });
    case "clear": {
      const ppEnd = ppEndS(m.s.penalties);
      if (ppEnd === null) { end(m, "pp_expired", null); return ok(null); }
      const remainingS = ppEnd - m.abs;
      m.s.carrier = { kind: "pk" };
      m.s.puck = copyVec(FACEOFF_DOTS.centre);
      log(m, "clear", { detail: { remainingS } });
      if (remainingS < CLEAR_REENTRY_MIN_S) { end(m, "cleared_out", null); return ok(null); }
      const f = refresh(m);
      return f.ok ? ok({ k: "regroup" }) : f;
    }
    case "regroup":
      return timed(m, TIME.REGROUP_S, "regroup", () => {
        const qb = quarterback(m);
        if (!qb.ok) return qb;
        m.s.carrier = { kind: "pp", id: qb.value };
        if (m.input.settings.askEveryTouch) { m.s.phase = { kind: "breakout" }; return ok(null); }
        return ok({ k: "auto_breakout" });
      });
    case "auto_breakout":
      return timed(m, TIME.BREAKOUT_S, "auto_breakout", () => {
        if (draw(m, "breakout", BREAKOUT.PASS_P, { method: "pass" })) return toZoneEntry(m);
        return ok({ k: "clear" });
      });
    case "setup":
      return timed(m, TIME.SETUP_S, "setup", () => {
        const ids = rosterIds(m);
        const land = entryLanding(a.method, a.lane, m.s.formationSide);
        const trailerId = land.trailer === null ? undefined : ids.find((id) => id !== a.carrierId);
        if (land.trailer !== null && trailerId === undefined) return err("drop entry needs a trailing teammate");
        const pins: PpSpot[] = [{ id: a.carrierId, spot: land.carrier }];
        if (land.trailer !== null && trailerId !== undefined) pins.push({ id: trailerId, spot: land.trailer });
        const placed = placePpPinned(ids, m.s.formation, m.s.formationSide, pins, fitOf(m.input));
        if (!placed.ok) return placed;
        m.s.ppSpots = placed.value;
        const holder = trailerId ?? a.carrierId;
        log(m, "setup", { detail: {
          trigger: "entry", method: a.method, lane: a.lane, formation: m.s.formation, side: m.s.formationSide,
          carrierId: holder, spot: trailerId !== undefined && land.trailer !== null ? land.trailer : land.carrier,
        } });
        return giveTo(m, holder);
      });
  }
}

/** True for phases where the player is asked for a call. O(1). */
function isPause(m: Sim): boolean {
  const k = m.s.phase.kind;
  return k === "faceoff" || k === "decision" || k === "zone_entry" || k === "ended"
    || (k === "breakout" && m.input.settings.askEveryTouch);
}

// ============================================================================ public API

/** Validate the input and build the opening state (one logged draw picks the OZ dot). O(S + R + K^3). */
export function initRun(input: RunInput): Result<RunState> {
  const gt = validateStatic(input);
  if (!gt.ok) return gt;
  const now = validateStart(input, gt.value);
  if (!now.ok) return now;
  const ids = input.pp.skaters.slice(0, now.value.ppOnIce).map((s) => s.id);
  const first = ids[0];
  if (first === undefined) return err("no PP skaters");
  const placed = placePp(ids, input.settings.formation, first, "left", fitOf(input));
  if (!placed.ok) return placed;
  const m: Sim = {
    input, gt: gt.value, kill: killStyleOf(input), abs: now.value.now, ci: null,
    s: {
      v: STATE_VERSION, rng: input.seed >>> 0, callCount: 0, step: 0,
      clock: { ...input.clock }, penalties: input.penalties.map((p) => ({ ...p })), score: { ...input.score },
      goaliePulled: input.goaliePulled, phase: { kind: "faceoff", dot: "centre" }, puck: copyVec(FACEOFF_DOTS.centre),
      carrier: { kind: "loose" }, ppSpots: placed.value, pkPos: [], justScored: false,
      arrival: null, goalie: { y: 0, late: 0 },
      formation: input.settings.formation, formationSide: "left", log: [],
    },
  };
  const left = draw(m, "opening_faceoff", OPENING_FACEOFF_LEFT_P);
  const f = setFaceoff(m, left ? "oz_left" : "oz_right");
  return f.ok ? ok(m.s) : f;
}

/**
 * Price `calls` (default: every legal call, in legalCalls order) without applying them, with the plan
 * each would resolve by and the seconds left to the next clock boundary. O(C x (D + R + S)).
 */
export function priceCalls(state: RunState, input: RunInput, calls?: readonly Call[]): Result<{ view: RunState; priced: Evaluated[] }> {
  const gt = validateStatic(input);
  if (!gt.ok) return gt;
  const v = makeView(state, input, gt.value);
  if (!v.ok) return v;
  const list = calls === undefined ? candidates(v.value) : ok(calls);
  if (!list.ok) return list;
  const priced: Evaluated[] = [];
  for (const c of list.value) {
    const e = evaluate(v.value, c);
    if (!e.ok) return err(`pricing ${c.type}: ${e.error}`);
    priced.push(e.value);
  }
  return ok({ view: v.value.s, priced });
}

/** The state in front of whoever has the puck once a pass, a rim or a skate has worked. null for any other plan. O(S + D). */
function stateAfter(v: View, plan: Plan): Result<RunState> | null {
  const c = v.s.carrier;
  if (c.kind !== "pp") return null;
  if (plan.kind === "move") return afterPlay(v.s, plan.play, c.id, v.kill);
  if (plan.kind !== "pass" && plan.kind !== "rim") return null;
  return afterPass(v.s, plan.to, v.kill, plan.kind === "rim" ? plan.arrival : undefined);
}

/** The state in front of `to` when the puck gets to him, by a plain pass unless `arrival` says otherwise. O(S + D). */
export function afterPass(s: RunState, to: number, kill: KillStyle, arrival: Arrival = { from: copyVec(s.puck), how: "pass", n: nextBuild(s.arrival) }): Result<RunState> {
  const at = placeOf({ s }, to);
  if (!at.ok) return at;
  const puck = posOf(at.value), pk = pkShape(puck, arrival, s.pkPos.length, kill, false, loners(s.ppSpots, to));
  return pk.ok ? ok({ ...s, puck, arrival, pkPos: pk.value, goalie: goalieFor(puck, arrival), carrier: { kind: "pp", id: to } }) : pk;
}

/** Chance of the best shot from a state with the puck on a PP stick, 0 where there is none. Same price as the next pause gives it. O(C x (D + R)). */
function bestShot(v: View): Result<number> {
  const c = carrierOf(v);
  if (!c.ok) return c;
  let best = 0;
  const screened = isScreened(v.s.ppSpots, c.value.id);
  for (const option of legalShots(c.value.pos, v.s.arrival)) for (const corner of CORNERS) {
    const shot = shotOdds(v.input, c.value, option, corner, v.s.pkPos, v.s.goalie, screened, v.s.arrival);
    if (!shot.ok) return shot;
    best = Math.max(best, shot.value.pGoal);
  }
  return ok(best);
}

/**
 * Options for the current phase, each priced exactly as applyCall would sample it. Passes, rims and skates also carry
 * `nextShot`: the best shot they open up if they work. O(C x (D + R + S)), C <= ~60, plus O(C) for each of those.
 */
export function legalCalls(state: RunState, input: RunInput): Result<CallOption[]> {
  const r = priceCalls(state, input);
  if (!r.ok) return r;
  const v = makeView(state, input, input.gameType);
  if (!v.ok) return v;
  const out: CallOption[] = [];
  for (const { option: o, plan } of r.value.priced) {
    const s = stateAfter(v.value, plan);
    if (s === null) { out.push(o); continue; }
    if (!s.ok) return s;
    const shot = bestShot({ ...v.value, s: s.value });
    if (!shot.ok) return shot;
    out.push({ ...o, breakdown: { ...o.breakdown, nextShot: shot.value } });
  }
  return ok(out);
}

/**
 * A drawn play as it stands, priced as applyCall samples it, and everything he could do the moment he is there: a pass
 * to each teammate, the best corner of a one-timer for each, his own best shot, and a give-and-go off each when he has a
 * line himself. `play` says where everybody gets to; `give` the same for a give-and-go, which leaves more time to skate.
 * `before`: the steps already drawn, all ending in a pass; the options are then the whole play, first step to last, and
 * `state` is what the last of them starts from, its log the step before it with everything going right. `keep` is null with no lines: he would be doing nothing.
 * Errors when the lines cannot be skated or play stops before this step. O(steps x evaluate + S x (D + R)).
 */
export function drawnOptions(state: RunState, input: RunInput, lines: readonly MoveLine[], before: readonly Step[] = []):
Result<{ play: Played; give: Pick<Played, "spots" | "seconds"> | null; keep: CallOption | null; then: CallOption[]; state: RunState }> {
  const gt = validateStatic(input);
  if (!gt.ok) return gt;
  let v = makeView(state, input, gt.value);
  if (!v.ok) return v;
  if (before.length >= MOVE.STEPS_MAX) return err(`a drawn play has at most ${MOVE.STEPS_MAX} steps`);
  const led: CallOption[] = [];
  for (const step of before) {
    if (step.then?.type !== "pass") return err("only a pass can be followed by another step");
    const e = evaluate(v.value, { type: "move", ...step });
    if (!e.ok) return e;
    const s = stepped(v.value, e.value, step.then.to);
    if (!s.ok) return s;
    if (s.value === null) return err("play stops before the next step");
    v = makeView(s.value, input, gt.value);
    if (!v.ok) return v;
    led.push(e.value.option);
  }
  const w = v.value, [head, ...rest] = before;
  const whole = (o: CallOption, then?: Then): CallOption => (head === undefined ? o : {
    ...o, p: led.reduceRight((p, x) => x.p * p, o.p), durationS: led.reduce((s, x) => s + x.durationS, o.durationS),
    call: { type: "move", ...head, more: [...rest, { lines, ...(then === undefined ? {} : { then }) }] },
  });
  const me = carrierOf(w);
  if (!me.ok) return me;
  const { id } = me.value;
  let play: Played, keep: CallOption | null = null;
  if (lines.length === 0) play = standing(w, me.value);
  else {
    const base = evaluate(w, { type: "move", lines });
    if (!base.ok) return base;
    if (base.value.plan.kind !== "move") return err("not a drawn play");
    play = base.value.plan.play;
    keep = whole(base.value.option);
  }
  const end = play.spots.find((x) => x.id === id), at = end === undefined ? me.value.pos : posOf(end);
  const thens: Then[][] = play.spots.flatMap((x): Then[][] => {
    if (x.id === id) return [];
    const quick = legalShots(posOf(x), { from: at, how: "pass" }).includes("one_timer");
    return [[{ type: "pass", to: x.id }], ...(quick ? [CORNERS.map((corner): Then => ({ type: "one_timer", to: x.id, corner }))] : [])];
  });
  thens.push(legalShots(at, play.arrival).flatMap((option) => CORNERS.map((corner): Then => ({ type: "shoot", option, corner }))));
  // Whoever gives it back, he shoots from the same place: ask once.
  const away = lines.some((l) => l.id === id) && legalShots(at, { from: NET, how: "pass" }).includes("one_timer")
    ? giveAway(w.s.ppSpots, me.value, lines, w.kill, w.s.arrival) : null;
  const give = away?.ok === true ? away.value : null;
  if (give !== null) for (const x of give.spots) if (x.id !== id) thens.push(CORNERS.map((corner): Then => ({ type: "give_and_go", to: x.id, corner })));
  const then: CallOption[] = [];
  for (const group of thens) {
    let best: { o: CallOption; t: Then } | null = null;
    for (const t of group) {
      const e = evaluate(w, { type: "move", lines, then: t });
      if (!e.ok) return e;
      if (best === null || e.value.option.p > best.o.p) best = { o: e.value.option, t };
    }
    if (best !== null) then.push(whole(best.o, best.t));
  }
  return ok({ play, give, keep, then, state: w.s });
}

/**
 * Apply the player's call number `callIndex` (must equal state.callCount), then auto-play to the
 * next pause or the end. Returns a new state; `state` is untouched on success and on error.
 * O(A x (K^3 + S^2 + D + R)) for A <= MAX_AUTO_STEPS_PER_CALL + remaining PP seconds auto steps, plus O(L) to copy the log.
 */
export function applyCall(state: RunState, input: RunInput, call: Call, callIndex: number): Result<RunState> {
  const gt = validateStatic(input);
  if (!gt.ok) return gt;
  const v = makeView(state, input, gt.value);
  if (!v.ok) return v;
  if (!Number.isInteger(callIndex) || callIndex !== state.callCount) {
    return err(`callIndex ${callIndex} does not match the next call ${state.callCount} (stale or repeated)`);
  }
  if (state.phase.kind === "ended") return err("run has ended");
  if (state.callCount + 1 > MAX_CALLS_PER_RUN) return err(`call cap reached (MAX_CALLS_PER_RUN ${MAX_CALLS_PER_RUN})`);
  const ev = evaluate(v.value, call);
  if (!ev.ok) return ev;

  const m: Sim = { input, gt: gt.value, kill: v.value.kill, s: cloneState(v.value.s), abs: v.value.now, ci: callIndex };
  m.s.callCount++;
  m.s.justScored = false;
  log(m, "call", { p: ev.value.option.p, detail: callDetail(call) });
  let next = runCall(m, ev.value);
  m.ci = null;
  // Loop guard that a legitimate run can never hit: every timed auto step uses >= 1 s and the run
  // ends with the advantage, so allow one step per remaining PP second on top of the base cap.
  const ppEnd = ppEndS(m.s.penalties);
  const stepCap = MAX_AUTO_STEPS_PER_CALL + Math.max(0, (ppEnd ?? m.abs) - m.abs);
  for (let steps = 0; ; steps++) {
    if (!next.ok) return next;
    const a = next.value;
    if (a === null) break;
    if (steps >= stepCap) return err(`more than ${stepCap} auto steps after one call (loop guard)`);
    next = runAction(m, a);
  }
  if (!isPause(m)) return err(`internal: stopped in non-pause phase ${m.s.phase.kind}`);
  return ok(m.s);
}

/** Let `policy` make up to `maxCalls` calls (stops early when the run ends). O(maxCalls x applyCall). */
export function autoPlay(state: RunState, input: RunInput, policy: Policy, maxCalls: number): Result<RunState> {
  if (!Number.isInteger(maxCalls) || maxCalls < 0) return err(`maxCalls must be a non-negative integer, got ${maxCalls}`);
  const vs = validateState(state);
  if (!vs.ok) return vs;
  let s = vs.value;
  for (let k = 0; k < maxCalls && s.phase.kind !== "ended"; k++) {
    const opts = legalCalls(s, input);
    if (!opts.ok) return opts;
    if (opts.value.length === 0) return err(`no legal calls in phase ${s.phase.kind}`);
    const next = applyCall(s, input, policy(opts.value, s), s.callCount);
    if (!next.ok) return next;
    s = next.value;
  }
  return ok(s);
}

/** Rebuild a run from its replay key. O(N x applyCall) for N calls. */
export function replay(input: RunInput, calls: Call[]): Result<RunState> {
  const init = initRun(input);
  if (!init.ok) return init;
  if (!Array.isArray(calls)) return err("calls must be an array");
  let s = init.value;
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    if (c === undefined) return err(`call ${i} is missing`);
    const next = applyCall(s, input, c, i);
    if (!next.ok) return err(`call ${i}: ${next.error}`);
    s = next.value;
  }
  return ok(s);
}

