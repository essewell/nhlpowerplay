/**
 * Step 4 integration contract between the app layers (written first so parallel work agrees).
 * Types only. Implementations:
 *   lib/data.ts, lib/daily.ts, lib/run/*      -> data + run layer
 *   lib/copy.ts                               -> all UI strings (docs/COPY.md; drafts marked pending)
 *   components/ui/*                           -> shared primitives
 *   app/** screens                            -> consume only what is declared here
 *
 * Rules: every number shown comes from the engine (legalCalls / likelihood) or the export; no game
 * facts, years, names or percentages typed into UI code. No analytics. Runs, streaks and
 * settings live in localStorage (docs/LAUNCH.md); only a posted leaderboard score leaves the device (lib/leaderboard).
 */
import type { CallOption, Call, GameType, RunState, RunInput, Phase } from "@powerplay/engine/sim-types.ts";
import type { RatingFlag } from "@powerplay/engine/loader.ts";

export type Mode = "daily" | "endless";

/** A scenario as exported (parseScenario output) plus what the UI needs that the engine drops. */
export interface ScenarioView {
  id: string;
  teams: { pp: string; pk: string };                    // abbreviations from the export
  /** The season's first year (2024 = 2024-25) and which side was at home: what they wear. Optional so hand-built views keep compiling; without them both sides wear the plain set. */
  season?: number;
  home?: "pp" | "pk";
  score: { pp: number; pk: number };
  period: number;
  clockElapsedS: number;
  strength: { pp: number; pk: number };
  stageText: string | null;                              // from stage code map; null if unknown
  gameNumber: number | null;                             // derived from the NHL game id
  stakes: string | null;                                 // curated narrative only, else null
  players: Record<number, { number: number | null; first: string; last: string; pos: string }>;
  /** 2 = regular season, 3 = playoffs. Optional so hand-built views keep compiling; readers fall back to 3 (v1 data is playoffs only). */
  gameType?: GameType;
  /** What the real bench did (export `real_outcome`). Optional for the same reason; the Results card is omitted when absent. */
  realOutcome?: {
    result: "goal" | "no_goal" | "sh_goal_against";
    scorerId: number | null;
    /** [primary, secondary] assist ids from the play-by-play, null where there was none. */
    assistIds: [number | null, number | null];
    /** Seconds elapsed in the scenario's period when the real power play ended. */
    endT: number;
  };
}

export type Loadable<T> =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "empty" }
  | { status: "ready"; value: T };

/** lib/daily.ts */
export interface DailyInfo {
  date: string;              // YYYY-MM-DD in America/Vancouver
  number: number;            // 1-based position in schedule.json; fallback picks get the day offset
  scenario: ScenarioView;
}

/** lib/run: one run, driven in a Web Worker; the hook mirrors its state. */
export interface RunSnapshot {
  mode: Mode;
  date: string | null;       // daily date the run started on (edge 7: finish on that scenario)
  scenario: ScenarioView;
  input: RunInput;
  state: RunState;
  phase: Phase;
  machineState: "intro" | "faceoffCall" | "zoneEntryCall" | "breakoutCall" | "decision"
    | "celebrating" | "ended" | "error";
  options: CallOption[];     // legalCalls for the current pause ([] when not paused)
  calls: Call[];             // applied calls, in order (persisted; replay key with seed)
  flags: RatingFlag[];       // loader fallbacks -> "League average" tags
  error: string | null;
  /** Grade of the call that led to this snapshot; null when no call did (start, continue, resume, an ignored call). */
  review: CallReview | null;
  busy: boolean;             // true while a CALL is in flight (disable buttons: edge 9)
}

export interface RunControls {
  start(): void;
  call(call: Call): void;    // sends CALL with the next callIndex; ignored while busy
  continue(): void;          // after a PP goal celebration
}

/** Everything needed to redraw a pause in the film room (engine positions, feet). */
export interface PauseStill {
  phase: Phase["kind"];
  ppSpots: RunState["ppSpots"];
  pkPos: RunState["pkPos"];
  puck: { x: number; y: number };
  /** Where he stood and how late he was: often the reason a shot was worth taking. */
  goalie: RunState["goalie"];
  carrierId: number | null;
}

export type GradeWord = "best" | "close" | "costly" | "miss";

/** One graded call. Values are net goal chance for the rest of the power play, in points (1 pt = 1%). */
export interface CallReview {
  callIndex: number;
  grade: GradeWord;
  call: Call;
  best: Call;
  valuePts: number;
  bestPts: number;
  /** bestPts - valuePts, never negative. */
  lossPts: number;
  /** The likelihood the player saw on the option they took. */
  p: number;
  clock: RunState["clock"];
  still: PauseStill;
}

/** The finished run's report. `reviews` are in call order. */
export interface GradeReport {
  status: "loading" | "error" | "empty" | "ready";
  reviews: CallReview[];
  /** 0-100 against simulated benches facing the same pauses; null when nothing was gradeable. */
  percentile: number | null;
  yourLossPts: number;
  typicalLossPts: number;
  benches: number;
}

/** lib/copy.ts: `t(key, vars?)`; unknown key -> throws in dev, returns the key in prod builds. */
export type CopyVars = Record<string, string | number>;
