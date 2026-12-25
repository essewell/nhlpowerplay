/**
 * Pure helpers behind the Results screen and the share text (components/results/*). No DOM, no state, no clock reads.
 * Everything shown is derived from the finished run, the scenario's real outcome or the GradeReport;
 * nothing is typed in. Tested in results-logic.test.ts.
 */
import { OZ_SPOTS, type SpotName } from "@powerplay/engine/constants.ts";
import { dist, zoneFor, type Vec2 } from "@powerplay/engine/likelihood.ts";
import type { Result } from "@powerplay/engine/result.ts";
import type { Call, Clock, EndDetail, EndReason, RunEvent, Step, Then } from "@powerplay/engine/sim-types.ts";
import type { CallReview, GradeReport, GradeWord, Mode, RunSnapshot, ScenarioView } from "./contracts.ts";
import { ordinal, t } from "./copy.ts";
import { formatMmSs, periodWords, secondsLeft } from "./home-logic.ts";
import type { StoredRun } from "./run/persistence.ts";
import type { Ending } from "./share/scenes.ts";

export const MODES: readonly Mode[] = ["daily", "endless"];
/** Nobody is in the 0th or the 100th percentile: that would claim to beat none or all, your own place included. */
const PERCENTILE_MIN = 1, PERCENTILE_MAX = 99;

/** ?mode= value -> Mode, null when missing or unknown. O(1). */
export function parseMode(raw: string | null | undefined): Mode | null {
  return MODES.find((m) => m === raw) ?? null;
}

/** Where a mode's play screen lives. */
export const playHref = (mode: Mode): string => `/play/${mode}`;
export const resultsHref = (mode: Mode): string => `/results?mode=${mode}`;

export type StoredAccess = "none" | "in_progress" | "ended";

/**
 * What is saved for the mode, as far as Results is concerned. An unreadable save counts as "none":
 * Results only reads, the play screen is the one place that discards a corrupt save. O(1).
 */
export function classifyStored(read: Result<StoredRun | null>): { access: StoredAccess; date: string | null } {
  if (!read.ok || read.value === null) return { access: "none", date: null };
  return { access: read.value.ended ? "ended" : "in_progress", date: read.value.date };
}

// ------------------------------------------------------------------------------------ what happened

export interface RunSummary {
  ended: boolean;
  /** PP goals scored in this run (final PP score minus the scenario's starting PP score). */
  ppGoals: number;
  /** Clock of the last PP goal; null when the event log has none (a trimmed or replayed log). */
  lastPpGoal: Clock | null;
  reason: EndReason | null;
  detail: EndDetail;
}

const isPpGoal = (e: RunEvent): boolean => e.kind === "goal" && e.detail?.side === "pp";

/** Reduce a run snapshot to what the headline needs. O(log length). */
export function summarizeRun(run: Pick<RunSnapshot, "state"> & { scenario: Pick<ScenarioView, "score"> }): RunSummary {
  const { state } = run;
  const ppGoals = Math.max(0, state.score.pp - run.scenario.score.pp);
  const lastGoal = [...state.log].reverse().find(isPpGoal);
  const ph = state.phase;
  return {
    ended: ph.kind === "ended",
    ppGoals,
    lastPpGoal: lastGoal === undefined ? null : lastGoal.clock,
    reason: ph.kind === "ended" ? ph.reason : null,
    detail: ph.kind === "ended" ? ph.detail : null,
  };
}

export interface BannerView { ending: Ending; title: string; sub: string }

function goalSub(s: RunSummary): string {
  const clock = s.lastPpGoal === null ? null : formatMmSs(s.lastPpGoal.elapsedS);
  if (s.lastPpGoal === null || clock === null) return "";
  const vars = { clock, period: periodWords(s.lastPpGoal.period) };
  return t(s.ppGoals > 1 ? "results.banner.goal.sub.multi" : "results.banner.goal.sub", vars);
}

function heldSub(s: RunSummary): string {
  if (s.reason === "pp_expired") return t("results.end.expired");
  if (s.reason === "cleared_out") return t("results.end.cleared");
  return t(s.detail === "empty_net" ? "results.end.emptyNet" : "results.end.game");
}

/**
 * Headline for a finished run, in this order:
 *  1. ended by a shorthanded goal -> that, even if the PP scored earlier: it is how it ended;
 *  2. the PP scored at least once -> Goal (or "2 goals"), with the clock of the last one;
 *  3. otherwise the kill held, with the reason. O(1).
 */
export function selectBanner(s: RunSummary): BannerView {
  if (s.reason === "sh_goal") return { ending: "shorthanded", title: t("results.banner.shortie"), sub: t("results.end.shortie") };
  if (s.ppGoals > 0) {
    const title = s.ppGoals > 1 ? t("results.banner.goals", { n: s.ppGoals }) : t("results.banner.goal");
    return { ending: "scored", title, sub: goalSub(s) };
  }
  return { ending: "held", title: t("results.banner.noGoal"), sub: heldSub(s) };
}

const lastNameOf = (v: Pick<ScenarioView, "players">, id: number | null): string | null => {
  const last = id === null ? undefined : v.players[id]?.last;
  return last === undefined || last.length === 0 ? null : last;
};

const NO_GOAL_MATCH = { scored: "results.match.better", held: "results.match.bothMissed", shorthanded: "results.match.worse" } as const satisfies Record<Ending, string>;

/**
 * What the real bench did, and how that compares: "The real bench scored at 11:23: Gamma from Beta and Alpha. They
 * got this one." Names appear only when the id is on the rosters. Scoring beats holding on, which beats giving one up.
 * null when the scenario has no real outcome. O(1).
 */
export function realBenchLine(v: Pick<ScenarioView, "players" | "realOutcome">, you: Ending): string | null {
  const real = v.realOutcome;
  if (real === undefined) return null;
  if (real.result === "sh_goal_against") {
    return `${t("results.realBench.shortie")} ${t(you === "shorthanded" ? "results.match.same" : "results.match.better")}`;
  }
  if (real.result === "no_goal") {
    return `${t("results.realBench.noGoal")} ${t(NO_GOAL_MATCH[you])}`;
  }
  const clock = formatMmSs(real.endT) ?? t("common.dash");
  const scorer = lastNameOf(v, real.scorerId);
  const ids = real.assistIds.filter((id): id is number => id !== null);
  const names = ids.map((id) => lastNameOf(v, id));
  const known = names.filter((n): n is string => n !== null);
  const line = scorer === null ? t("results.realBench.goalNoScorer", { clock })
    : ids.length === 0 ? t("results.realBench.unassisted", { clock, scorer })
      : known.length < ids.length ? t("results.realBench.goalPlain", { clock, scorer })
        : t("results.realBench.goal", {
          clock, scorer, assists: known.length === 1 ? (known[0] ?? "") : t("results.realBench.assists", { a: known[0] ?? "", b: known[1] ?? "" }),
        });
  return `${line} ${t(you === "scored" ? "results.match.same" : "results.match.worse")}`;
}

// ------------------------------------------------------------------------------------ how you coached

/** Coach percentile for display: rounded, 1 to 99; null when it is not a usable number. O(1). */
export function percentileValue(p: number | null): number | null {
  if (p === null || !Number.isFinite(p)) return null;
  return Math.min(PERCENTILE_MAX, Math.max(PERCENTILE_MIN, Math.round(p)));
}

/** Where you stand among the simulated benches, in a sentence. The ends of the scale are said in words. O(1). */
export function standingText(pct: number, benches: number): string {
  if (benches <= 0) return t("results.percentile.subPlain", { pct });
  const vars = { pct, benches: benches.toLocaleString("en-CA") };
  return t(pct >= PERCENTILE_MAX ? "results.percentile.top" : pct <= PERCENTILE_MIN ? "results.percentile.bottom" : "results.percentile.sub", vars);
}

/** "9 points", "1 point", "less than a point". O(1). */
export function pointsText(pts: number): string {
  const n = Math.round(Math.max(0, pts));
  if (n === 0) return t("results.points.few");
  return n === 1 ? t("results.points.one") : t("results.points", { n });
}

/**
 * Your loss against a typical bench's, as a ratio: below is a sharp night, above a loose one. ASSUMPTION — tune.
 * Not the percentile: the final score is in that, and this sentence is about the calls alone.
 */
const SHARP_RATIO = 0.75;
const LOOSE_RATIO = 1.25;

type Night = "perfect" | "sharp" | "fair" | "loose";
function nightOf(r: Pick<GradeReport, "reviews" | "yourLossPts" | "typicalLossPts">): Night {
  if (r.reviews.every((x) => x.grade === "best")) return "perfect";
  if (r.yourLossPts <= r.typicalLossPts * SHARP_RATIO) return "sharp";
  const loose = r.yourLossPts > r.typicalLossPts * LOOSE_RATIO;
  // "Less than a point on the table" is not a complaint worth making.
  return loose && Math.round(r.yourLossPts) >= 1 ? "loose" : "fair";
}

/**
 * One sentence that keeps the calls apart from the bounce: "Sharp calls, no luck.", "It went in, but you left 9 points
 * on the table." null when nothing was graded. O(reviews).
 */
export function luckSentence(ending: Ending, report: GradeReport): string | null {
  if (report.status !== "ready" || report.reviews.length === 0) return null;
  const night = nightOf(report);
  const pts = pointsText(report.yourLossPts);
  if (ending === "scored") return t(`results.luck.${night}.scored`, { pts });
  if (ending === "held") return t(`results.luck.${night}.held`, { pts });
  return t(`results.luck.${night === "perfect" ? "sharp" : night}.against`, { pts });
}

/** Points of goal chance with one decimal: 11.25 -> "11.3", -0.04 -> "0.0". O(1). */
export const ptsText = (v: number): string => (Math.round(v * 10) / 10 + 0).toFixed(1);

/** "4:12 left in the third"; just the period when the clock is not a real reading. O(1). */
export function filmClock(clock: Clock, gameType: ScenarioView["gameType"]): string {
  const left = secondsLeft(clock.period, clock.elapsedS, gameType);
  const text = left === null ? null : formatMmSs(left);
  return text === null ? periodWords(clock.period) : t("film.clock", { clock: text, period: periodWords(clock.period) });
}

/** The scoreboard clock alone ("4:12"), for the call list. O(1). */
export function clockLeft(clock: Clock, gameType: ScenarioView["gameType"]): string {
  const left = secondsLeft(clock.period, clock.elapsedS, gameType);
  return (left === null ? null : formatMmSs(left)) ?? t("common.dash");
}

// ------------------------------------------------------------------------------------ calls in words

export interface CallContext {
  /** Last names by player id. */
  players: ScenarioView["players"];
  goalie: RunSnapshot["input"]["pk"]["goalie"];
  /** Also say who takes the draw and which setup follows an entry: the parts that can be all that differs. */
  detail?: boolean;
  /** The call it is shown next to: details they share are left out. */
  unlike?: Call;
}

const place = (spot: SpotName): string => t(`place.${spot}`);
/** The named spot nearest a point on the ice. O(spots). */
const nearestSpot = (p: Vec2): SpotName =>
  (Object.keys(OZ_SPOTS) as SpotName[]).reduce((a, b) => (dist(OZ_SPOTS[b], p) < dist(OZ_SPOTS[a], p) ? b : a));

/** One step of a drawn play, as it reads in the middle of a sentence: "Point to the slot, then a pass to Kucherov". O(spots). */
function stepWords({ lines, then }: Step, ctx: CallContext): string {
  const lead = lines[0], end = lead?.path[lead.path.length - 1], name = lead === undefined ? null : lastNameOf(ctx, lead.id);
  const act = (a: Then): string => {
    const to = a.type === "shoot" ? null : lastNameOf(ctx, a.to);
    return to === null ? t("call.then.shoot") : t(a.type === "pass" ? "call.then.pass" : "call.then.oneTimer", { name: to });
  };
  if (end === undefined || name === null) return then === undefined ? t("pause.tab.skate") : act(then);
  const where = place(nearestSpot({ x: end[0], y: end[1] }));
  if (then?.type === "give_and_go") {
    const to = lastNameOf(ctx, then.to);
    if (to !== null) return t("call.giveAndGo", { name, to, place: where });
  }
  const move = t("call.move", { name, place: where }), all = lines.length > 1 ? t("call.move.more", { move, n: lines.length - 1 }) : move;
  return then === undefined ? all : t("call.move.then", { move: all, then: act(then) });
}

/** A call the way you would say it on the bench: "Pass to Hedman", "Slap shot, high glove". O(1). */
export function callWords(call: Call, ctx: CallContext): string {
  switch (call.type) {
    case "pass": {
      const name = lastNameOf(ctx, call.to);
      if (call.rim === true && name !== null) return t("call.rim", { name });
      return name === null ? t("call.pass.unknown") : t("call.pass", { name });
    }
    case "skate":
      return t("call.skate", { place: place(call.to) });
    case "move": {
      const words = [call, ...(call.more ?? [])].map((s) => stepWords(s, ctx)).reduce((move, then) => t("call.move.then", { move, then }));
      return words.charAt(0).toUpperCase() + words.slice(1);
    }
    case "shoot":
      return t("call.shoot", { shot: t(`call.shot.${call.option}`), target: t(`call.target.${zoneFor(call.corner, ctx.goalie)}`) });
    case "set_play":
      return t("call.setPlay", { play: t(`call.play.${call.id}`) });
    case "faceoff": {
      const words = t(`call.faceoff.${call.target}`);
      if (ctx.detail !== true) return words;
      const old = ctx.unlike?.type === "faceoff" ? ctx.unlike : null;
      const name = old?.takerId === call.takerId ? null : lastNameOf(ctx, call.takerId);
      const taken = name === null ? words : t("call.faceoff.taker", { call: words, name });
      return call.formation === undefined || (old !== null && old.formation === call.formation) ? taken
        : t("call.setup", { call: taken, formation: t(`call.formation.${call.formation}`) });
    }
    case "zone_entry": {
      const words = t(`call.entry.${call.method}`, { lane: t(`call.lane.${call.lane ?? "middle"}`) });
      const same = ctx.unlike?.type === "zone_entry" && ctx.unlike.formation === call.formation;
      if (ctx.detail !== true || call.formation === undefined || same) return words;
      return t("call.setup", { call: words, formation: t(`call.formation.${call.formation}`) });
    }
    case "breakout":
      return t(`call.breakout.${call.method}`);
  }
}

/** Same call, field for field (key order does not matter). O(1). */
export function sameCall(a: Call, b: Call): boolean {
  const flat = (c: Call): string => JSON.stringify(Object.entries(c).filter(([, v]) => v !== undefined).sort(([x], [y]) => (x < y ? -1 : 1)));
  return flat(a) === flat(b);
}

/** The call to show next to yours, or null when yours graded best: a hair of difference is not a better call. O(1). */
export const betterCall = (r: Pick<CallReview, "call" | "best" | "grade">): Call | null =>
  r.grade === "best" || sameCall(r.call, r.best) ? null : r.best;

// ------------------------------------------------------------------------------------ sharing

/** The only emoji in the product: one per grade, same shapes as the pins (tick, dot, wedge, cross). */
export const GRADE_EMOJI: Record<GradeWord, string> = { best: "✅", close: "🟡", costly: "🔶", miss: "❌" };

/** "Goal", "2 goals", "Kill held", "Shorthanded goal against". O(1). */
export function resultWord(ending: Ending, ppGoals: number): string {
  if (ending === "shorthanded") return t("results.word.against");
  if (ending === "held") return t("results.word.killHeld");
  return ppGoals > 1 ? t("results.word.goals", { n: ppGoals }) : t("results.word.scored");
}

export interface ShareInput {
  mode: Mode;
  dailyNumber: number | null;
  headline: string;
  result: string;
  grades: readonly GradeWord[];
  percentile: number | null;
  url: string;
}

/** "PowerPlay No. 12", or the mode when the Daily's number is not known. O(1). */
export function shareTitle(mode: Mode, dailyNumber: number | null): string {
  if (mode === "endless") return t("share.endless");
  return dailyNumber === null ? t("app.name") : t("share.daily", { n: dailyNumber });
}

/** The text a player pastes: title, situation and result, a row of grades, percentile, link. O(grades). */
export function shareText(a: ShareInput): string {
  const pct = percentileValue(a.percentile);
  return [
    shareTitle(a.mode, a.dailyNumber),
    t("share.line", { headline: a.headline, result: a.result }),
    a.grades.map((g) => GRADE_EMOJI[g]).join(""),
    pct === null ? "" : t("share.percentile", { ordinal: ordinal(pct) }),
    a.url,
  ].filter((line) => line !== "").join("\n");
}
