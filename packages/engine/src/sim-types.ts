/**
 * Plain-data types for a simulated power-play run. Everything is JSON-serialisable so a run can
 * be persisted, posted to a Web Worker, or replayed on the server from (RunInput, Call[]).
 * Types only: no runtime code, no state.
 *
 * Time: integer seconds. `Clock.elapsedS` counts up within a period; penalty expiry is stored in
 * ABSOLUTE game seconds (sum of earlier period lengths + elapsed), so carry-over across periods
 * needs no bookkeeping. See clock.ts for the conversions.
 */
import type { KillStyle, SetPlayId, ShotOption, SpotName } from "./constants.ts";
import type { BaseRateRow, Corner, Goalie, Skater, Vec2 } from "./likelihood.ts";

export type Side = "pp" | "pk";
export type PenaltyKind = "minor" | "double_minor" | "major";

export interface Penalty {
  id: number;
  side: Side;
  kind: PenaltyKind;
  /** Absolute game second it expires; null while queued behind the 2 active penalties. */
  expiresAtS: number | null;
  /** Full length in seconds; a queued penalty starts with this when promoted. */
  durationS: number;
  /**
   * NHL Rule 19.1: one minor per team at a stoppage with nothing else on the clocks, both served at
   * 4v4 without substitution. The seat is a skater down on its side like any other penalty, but a
   * goal never releases it (Rule 16.2, "except when coincidental penalties are being served"; Table 12
   * example G4). Absent means false.
   */
  coincidental?: boolean;
}

/** NHL API gameType: 2 = regular season, 3 = playoffs. */
export type GameType = 2 | 3;
export interface Clock { period: number; elapsedS: number }
export interface Score { pp: number; pk: number }
export interface Strength { pp: number; pk: number }

export type FaceoffDot = "oz_left" | "oz_right" | "centre";
export type FaceoffTarget = "point" | "half_wall" | "back";
export type EntryMethod = "carry" | "dump" | "drop";
/** Which lane the entry attacks, from the attacking team's view (y > 0 is left). */
export type EntryLane = "left" | "middle" | "right";
export type BreakoutMethod = "carry" | "pass" | "rim";

export type Carrier = { kind: "pp"; id: number } | { kind: "pk" } | { kind: "loose" };
/**
 * How the carrier just got the puck, or null once the kill is set again (after a skate, a faceoff win, a
 * set-up or a regroup). pass: `from` is the passer's position. rebound: a puck won within
 * TEMPO.TIGHT_FT of the net; `from` is the net. carry: he skated here himself; `from` is where the kill still thinks he is.
 * rim: round the boards from `from`. `n`: how many moves in a row the kill has been chasing, 1 to TEMPO.BUILD_MAX
 * (absent = 1); it goes back to nothing when the puck is lost or play stops.
 */
export type Arrival = { from: Vec2; how: "pass" | "rebound" | "carry" | "rim"; n?: number } | null;
/** y: where the goalie stands across the crease (ft, + = attackers' left). late: 0 = set, 1 = fully beaten by the last pass. */
export interface GoalieState { y: number; late: number }
export type EndReason = "pp_expired" | "sh_goal" | "cleared_out" | "game_end";
export type EndDetail = "ot_goal" | "shootout" | "regulation_end" | "empty_net" | null;

export type Phase =
  | { kind: "faceoff"; dot: FaceoffDot }
  | { kind: "decision" }                 // puck on a PP stick in the offensive zone
  | { kind: "zone_entry" }
  | { kind: "breakout" }                 // only reached when settings.askEveryTouch
  | { kind: "ended"; reason: EndReason; detail: EndDetail };

/** Player-chosen PP setups. "overload" stacks the side of the puck (mirrors left/right with the play). */
export type PpFormationName = "umbrella" | "one_three_one" | "overload" | "spread";

export interface PpSkater extends Skater {
  /** Shrunk faceoff win rate from ratings (pipeline FACEOFF_PRIOR_RATE when unknown). */
  faceoffWinRate: number;
  /**
   * How well he suits each job on a power play (higher = better), so the point man plays the point and the net-front
   * man stands in front. Absent on every skater = spots are filled in input order (tests, older inputs).
   */
  fit?: Record<PpRole, number>;
  /** false = he is never sent in for a faceoff (defencemen). Absent = he can be. */
  takesDraws?: boolean;
}
/** Jobs on a power play; formation.ts maps every spot to one. */
export type PpRole = "point" | "flank" | "bumper" | "net";
export interface PkSkater { id: number; name: string; faceoffWinRate: number }

export interface RunInput {
  scenarioId: string;
  /** uint32 seed; all randomness in the run comes from it. */
  seed: number;
  gameType: GameType;
  clock: Clock;
  score: Score;
  penalties: Penalty[];
  goaliePulled: boolean;
  /**
   * PP skaters in priority order, on-ice skaters first, then bench skaters. Length must be at
   * least the highest PP strength the penalty timeline can reach (clock.maxPpStrength, e.g. 5 for a
   * 4v3 whose PP minor ends first) and at most BASE_SKATERS (+1 while the goalie is pulled). The
   * first starting-strength skaters start on the ice. When strength rises (a PP-side penalty ends),
   * the earliest absent skaters join; when it drops, the non-carrier skaters latest in this order leave.
   */
  pp: { skaters: PpSkater[] };
  pk: { skaters: PkSkater[]; goalie: Goalie };
  rates: BaseRateRow[];
  /** Fixed for the whole run and part of the replay key (it changes the call sequence). */
  settings: {
    askEveryTouch: boolean;
    formation: PpFormationName;
    /** How the PK defends. Omitted = derived from scenarioId, so everyone gets the same Daily (tempo.killStyleOf). */
    kill?: KillStyle;
  };
}

/** Whole feet, [x, y]. */
export type Pt = readonly [number, number];
/** Where one man skates, corner by corner, starting from where he stands. */
export interface MoveLine { id: number; path: readonly Pt[] }
/** What the man with the puck does the moment he is there. */
export type Then =
  | { type: "pass"; to: number }
  | { type: "one_timer"; to: number; corner: Corner }
  /** The other way round: he gives it to `to` first, skates his line without it and gets it straight back for a one-timer. */
  | { type: "give_and_go"; to: number; corner: Corner }
  | { type: "shoot"; option: ShotOption; corner: Corner };

/** One step of a drawn play: every line is skated at the same time, then `then`. No lines: he does it from where he stands. */
export interface Step { lines: readonly MoveLine[]; then?: Then }

export type Call =
  /** `rim`: round the boards behind the net instead of straight at him. */
  | { type: "pass"; to: number; rim?: true }
  | { type: "skate"; to: SpotName }
  /** Drawn play. `more`: the steps after a pass at the end of the first one, each run only if the pass before it gets there. */
  | ({ type: "move"; more?: readonly Step[] } & Step)
  | { type: "shoot"; option: ShotOption; corner: Corner }
  | { type: "set_play"; id: SetPlayId }
  /** `formation` applies if the PP wins an offensive-zone draw; omitted = keep the current one. */
  | { type: "faceoff"; takerId: number; target: FaceoffTarget; formation?: PpFormationName }
  /** `lane` decides where the entry lands; `formation` is the setup after a clean entry.
   *  Both optional for replay of older calls (default: middle / current formation). */
  | { type: "zone_entry"; method: EntryMethod; lane?: EntryLane; formation?: PpFormationName }
  | { type: "breakout"; method: BreakoutMethod };

/**
 * One resolved step, for animation, review and debugging. `p`/`u` are logged for every draw.
 *
 * `detail` fields that say who got a contested puck and where (feet):
 *   x, y     puck spot of the event (draw:intercept, draw:skate on a loss, draw:loose, draw:block,
 *            draw:blocked_recover, draw:rebound, draw:miss_recover, draw:pk_possession, sh_chance, save, miss)
 *   byId     PP skater who comes up with it (only when the PP does); that skater then holds it on their own spot
 *   pkIndex  index into pkPos (its order never changes within a call) of the defender who gets, blocks or holds
 *            it (only when the PK does)
 *   shooterId  on draw:block, draw:shot, save, miss and PP goals
 *   spot     on draw:pass of a set play: the spot the receiver shoots from
 *   skaterId, held   on draw:skate: the man with the puck; held = he stood still while the others moved
 *   give     on draw:pass: the first half of a give-and-go; everybody skates his line while it travels
 *   back     on draw:pass: the second half
 *   door     on draw:pass: to a man at the back door
 *   (kind "next": the next step of a drawn play starts; its detail is that step, as on "call")
 *   rim      on draw:pass: it goes round the boards (x, y: where it is loose when he does not get it)
 */
export interface RunEvent {
  i: number;
  callIndex: number | null;   // null for auto-played steps
  atS: number;                // absolute game seconds
  clock: Clock;
  kind: string;
  p?: number;
  u?: number;
  detail?: Record<string, string | number | boolean>;
}

export interface RunState {
  v: 1;
  /** uint32 PRNG state for modes.prngNext. */
  rng: number;
  /** Number of calls applied; the next call must carry callIndex === callCount. */
  callCount: number;
  step: number;
  clock: Clock;
  penalties: Penalty[];
  score: Score;
  goaliePulled: boolean;
  phase: Phase;
  puck: Vec2;
  carrier: Carrier;
  /** PP skater positions are named OZ_SPOTS. */
  /** `spot` is where he stands by name. `at` (whole feet) only when a drawn line left him somewhere else: then `spot` is the nearest free name. */
  ppSpots: { id: number; spot: SpotName; at?: Vec2 }[];
  /** Defender positions (PK templates by kill style, trailing the last pass; deterministic). */
  pkPos: Vec2[];
  arrival: Arrival;
  goalie: GoalieState;
  /** True right after a PP goal; the machine shows a celebration, then a centre faceoff. */
  justScored: boolean;
  /** Current PP setup (starts as settings.formation; changed by entry / OZ faceoff calls). */
  formation: PpFormationName;
  /** Strong side for "overload"; ignored by the other formations. */
  formationSide: "left" | "right";
  log: RunEvent[];
}

/** One option offered to the player. `p` is exactly the probability sampled if chosen. */
export interface CallOption {
  call: Call;
  p: number;
  breakdown: Record<string, number>;
  durationS: number;
  /** True if the clock (PP end or period end) would run out before it resolves. */
  cutByClock: boolean;
}

/*
 * API contract (implemented in clock.ts and sim.ts; every function returns Result unless noted).
 *
 * clock.ts — pure helpers, all O(K) for K penalties unless noted:
 *   periodLengthS(period, gameType): Result<number>                         O(1)
 *   absS(clock, gameType): Result<number>                                   O(period)
 *   clockAt(abs, gameType): Result<Clock>                                   O(period)
 *   strengthOf(penalties, goaliePulled, period, gameType): Result<Strength>
 *   ppActive(penalties): boolean            PK has more active penalties than PP
 *   expireUpTo(penalties, abs, inclusive): Penalty[]   drop expired (< abs, or <= if inclusive), promote queued
 *   releaseOnGoal(penalties, abs): Penalty[]           PP goal: earliest PK minor ends, double minor -> 120 s left, major stays
 *   ppEndS(penalties): number | null                   absolute second the advantage ends if nothing happens
 *   nextBoundaryS(penalties, clock, gameType): Result<number>   min(ppEndS, end of current period), absolute
 *   endPeriod(clock, score, gameType): Result<{ next: Clock } | { ended: EndDetail }>
 *
 * tempo.ts: kill style, late box, goalie, shot quality, legal shots, and the odds of every puck move
 * grader.ts: evaluatePause / gradeCall (exact value of every option), bench.ts: benchPercentile
 *
 * sim.ts:
 *   initRun(input): Result<RunState>
 *   legalCalls(state, input): Result<CallOption[]>
 *   applyCall(state, input, call, callIndex): Result<RunState>   resolves the call, then auto-plays to the next pause
 *   autoPlay(state, input, policy, maxCalls): Result<RunState>   policy: (options, state) => Call
 *   replay(input, calls): Result<RunState>
 *   drawnOptions(state, input, lines, before): Result<{ play, give, keep, then, state }>   a drawn play (after the steps before it) and what he can do at the end of it
 */
