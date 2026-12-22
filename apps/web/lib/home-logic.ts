/**
 * Pure helpers behind the Home screen (components/home/*). No DOM, no state, no clock reads: the
 * caller passes `now`. Tested in home-logic.test.ts.
 */
import { periodLengthS } from "@powerplay/engine/clock.ts";
import type { GameType } from "@powerplay/engine/sim-types.ts";
import type { ScenarioView } from "./contracts.ts";
import { t } from "./copy.ts";
import { vancouverDate } from "./daily.ts";

const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND;
const MINUTES_PER_HOUR = 60;
/** v1 data is playoffs only (docs/LAUNCH.md), so a view without a game type is read as a playoff game. */
const DEFAULT_GAME_TYPE: GameType = 3;
/** The longest Vancouver day is 25 h (DST ends); +26 h from any instant is always on a later date. */
const SEARCH_WINDOW_MS = 26 * MINUTES_PER_HOUR * MS_PER_MINUTE;

/** "m:ss" for a whole number of seconds >= 0; null otherwise. O(1). */
export function formatMmSs(totalSeconds: number): string | null {
  if (!Number.isInteger(totalSeconds) || totalSeconds < 0) return null;
  const m = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const s = totalSeconds % SECONDS_PER_MINUTE;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Seconds left in the period; null when the clock is not a real reading. O(1). */
export function secondsLeft(period: number, elapsedS: number, gameType: GameType = DEFAULT_GAME_TYPE): number | null {
  const len = periodLengthS(period, gameType);
  if (!len.ok || !Number.isInteger(elapsedS) || elapsedS < 0 || elapsedS > len.value) return null;
  return len.value - elapsedS;
}

const LAST_REGULATION_PERIOD = 3;
const NAMED_PERIODS = 6;
/** "the third", "overtime", "double overtime", "overtime number 4". O(1). */
export function periodWords(period: number): string {
  if (period <= LAST_REGULATION_PERIOD || period <= NAMED_PERIODS) return t(`home.period.${period as 1 | 2 | 3 | 4 | 5 | 6}`);
  return t("home.period.more", { n: period - LAST_REGULATION_PERIOD });
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"] as const;
const numberWord = (n: number): string => NUMBER_WORDS[n] ?? String(n);

/** The clock is part of the story late in the third, and whenever a period is about to end. */
const LATE_THIRD_S = 600;
const LATE_ANY_S = 120;

/**
 * The situation in one line, from the data alone: "Tied 3-3 in overtime", "Down one, 4:12 left in the third",
 * "Up one in the second", "Scoreless in the first". A clock that is not a real reading is left out. O(1).
 */
export function situationHeadline(view: Pick<ScenarioView, "score" | "period" | "clockElapsedS" | "gameType">): string {
  const { pp, pk } = view.score;
  const lead = pp > pk ? t("home.lead.up", { n: numberWord(pp - pk) })
    : pp < pk ? t("home.lead.down", { n: numberWord(pk - pp) })
      : pp === 0 ? t("home.lead.scoreless") : t("home.lead.tied", { pp, pk });
  const left = secondsLeft(view.period, view.clockElapsedS, view.gameType);
  const period = periodWords(Math.max(1, view.period));
  const late = left !== null && (left <= LATE_ANY_S || (view.period === LAST_REGULATION_PERIOD && left <= LATE_THIRD_S));
  const clock = late ? formatMmSs(left) : null;
  return clock === null ? t("home.headline", { lead, period }) : t("home.headline.clock", { lead, clock, period });
}

/** Who you coach and who you face, with the stage of the game when it is known. O(1). */
export function matchupLine(view: Pick<ScenarioView, "teams" | "strength" | "stageText" | "gameNumber">): string {
  const stage = view.stageText === null ? null
    : view.gameNumber === null ? t("home.stage", { stageName: view.stageText })
      : t("home.stage.game", { stageName: view.stageText, gameNumber: view.gameNumber });
  const matchup = t("home.matchup", {
    pp: view.teams.pp, pk: view.teams.pk, ppSkaters: view.strength.pp, pkSkaters: view.strength.pk,
  });
  return stage === null ? matchup : `${matchup} ${stage}`;
}

/**
 * Whole hours and minutes until the Daily rolls over (midnight America/Vancouver), rounded UP to the
 * next minute so it never reads "0h 0m" with time left. Binary search to the millisecond on the Vancouver date (Intl
 * handles DST, so 23 h and 25 h days are exact). O(log window).
 */
export function untilNextDaily(now: Date): { h: number; m: number } {
  const today = vancouverDate(now);
  let lo = now.getTime();
  let hi = lo + SEARCH_WINDOW_MS;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (vancouverDate(new Date(mid)) === today) lo = mid;
    else hi = mid;
  }
  const minutes = Math.ceil((hi - now.getTime()) / MS_PER_MINUTE);
  return { h: Math.floor(minutes / MINUTES_PER_HOUR), m: minutes % MINUTES_PER_HOUR };
}

const MS_PER_DAY = 24 * MINUTES_PER_HOUR * MS_PER_MINUTE;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const utcMs = (date: string): number | null => {
  const m = ISO_DATE.exec(date);
  return m === null ? null : Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};

/** The calendar day `days` after `date` (YYYY-MM-DD); null if malformed. Pure calendar math in UTC, so no DST. O(1). */
export function shiftDate(date: string, days: number): string | null {
  const ms = utcMs(date);
  return ms === null ? null : new Date(ms + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Day of the week, Monday 0 .. Sunday 6; null if malformed. O(1). */
export function weekdayIndex(date: string): number | null {
  const ms = utcMs(date);
  return ms === null ? null : (new Date(ms).getUTCDay() + 6) % 7;
}

/**
 * Consecutive finished-Daily dates ending today, or ending yesterday when today's is not played yet (the
 * streak is still alive until the day rolls over). Order and duplicates in `played` do not matter;
 * dates after `today` are ignored. O(n).
 */
export function dailyStreak(played: readonly string[], today: string): number {
  const set = new Set(played);
  let day: string | null = set.has(today) ? today : shiftDate(today, -1);
  let n = 0;
  while (day !== null && set.has(day)) {
    n += 1;
    day = shiftDate(day, -1);
  }
  return n;
}

/** "4-day streak", or "No streak yet" for anything below one. O(1). */
export function streakText(streak: number): string {
  if (!Number.isInteger(streak) || streak < 1) return t("home.streak.none");
  return t("home.streak", { n: streak });
}

export type DailyStatus = "fresh" | "resume" | "done";
