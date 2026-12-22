import { test } from "node:test";
import assert from "node:assert/strict";
import { vancouverDate } from "./daily.ts";
import {
  dailyStreak, formatMmSs, matchupLine, periodWords, secondsLeft, shiftDate, situationHeadline, streakText, untilNextDaily,
  weekdayIndex,
} from "./home-logic.ts";

const at = (pp: number, pk: number, period: number, clockElapsedS: number, gameType: 2 | 3 = 3) =>
  situationHeadline({ score: { pp, pk }, period, clockElapsedS, gameType });

test("situationHeadline: tied, up and down, in the words of the game", () => {
  assert.equal(at(3, 3, 4, 100), "Tied 3-3 in overtime");
  assert.equal(at(1, 2, 3, 948), "Down one, 4:12 left in the third");
  assert.equal(at(2, 1, 2, 300), "Up one in the second");
  assert.equal(at(1, 4, 1, 0), "Down three in the first");
});

test("situationHeadline edge: 0-0 is scoreless, not tied 0-0", () => assert.equal(at(0, 0, 1, 200), "Scoreless in the first"));

test("situationHeadline edge: the clock shows in the last ten of the third and the last two of any period", () => {
  assert.equal(at(1, 1, 3, 599), "Tied 1-1 in the third");
  assert.equal(at(1, 1, 3, 600), "Tied 1-1, 10:00 left in the third");
  assert.equal(at(1, 1, 1, 1079), "Tied 1-1 in the first");
  assert.equal(at(1, 1, 1, 1080), "Tied 1-1, 2:00 left in the first");
  assert.equal(at(1, 1, 3, 1200), "Tied 1-1, 0:00 left in the third");
});

test("situationHeadline edge: extra overtimes have names, then numbers", () => {
  assert.equal(at(2, 2, 5, 10), "Tied 2-2 in double overtime");
  assert.equal(at(2, 2, 6, 10), "Tied 2-2 in triple overtime");
  assert.equal(at(2, 2, 7, 10), "Tied 2-2 in overtime number 4");
});

test("situationHeadline edge: regular-season overtime is five minutes long", () =>
  assert.equal(at(2, 2, 4, 200, 2), "Tied 2-2, 1:40 left in overtime"));

test("situationHeadline edge: a clock that cannot be real is left out, a double-digit gap uses digits", () => {
  assert.equal(at(1, 2, 3, 1300), "Down one in the third");
  assert.equal(at(1, 2, 3, 900.5), "Down one in the third");
  assert.equal(at(12, 1, 2, 0), "Up 11 in the second");
});

test("matchupLine: who you coach, the strength, and the stage when it is known", () => {
  const v = { teams: { pp: "AAA", pk: "BBB" }, strength: { pp: 5, pk: 4 }, stageText: "Final", gameNumber: 4 };
  assert.equal(matchupLine(v), "You coach AAA, 5-on-4 against BBB. Final, Game 4.");
  assert.equal(matchupLine({ ...v, gameNumber: null }), "You coach AAA, 5-on-4 against BBB. Final.");
  assert.equal(matchupLine({ ...v, stageText: null }), "You coach AAA, 5-on-4 against BBB.");
});

test("secondsLeft edge: nonsense clocks give null, never a made-up time", () => {
  assert.equal(secondsLeft(2, 600, 3), 600);
  assert.equal(secondsLeft(5, 0), 1200, "defaults to a playoff game");
  assert.equal(secondsLeft(1, 1201, 3), null);
  assert.equal(secondsLeft(1, -1, 3), null);
  assert.equal(secondsLeft(0, 10, 3), null);
  assert.equal(secondsLeft(5, 0, 2), null, "regular season has no period 5");
});

test("periodWords covers every named period", () =>
  assert.deepEqual([1, 2, 3, 4].map(periodWords), ["the first", "the second", "the third", "overtime"]));

test("formatMmSs: whole seconds only", () => {
  assert.equal(formatMmSs(0), "0:00");
  assert.equal(formatMmSs(683), "11:23");
  assert.equal(formatMmSs(Number.NaN), null);
  assert.equal(formatMmSs(-1), null);
});

test("untilNextDaily: 18:00 Pacific on an ordinary day -> 6h 0m", () => {
  // 2024-03-02 18:00 PST = 2024-03-03T02:00Z
  assert.deepEqual(untilNextDaily(new Date("2024-03-03T02:00:00Z")), { h: 6, m: 0 });
});

test("untilNextDaily edge: rounds up to the next minute, never 0h 0m while time is left", () => {
  // 23:59:30 PST on 2024-03-02 = 2024-03-03T07:59:30Z
  assert.deepEqual(untilNextDaily(new Date("2024-03-03T07:59:30Z")), { h: 0, m: 1 });
});

test("untilNextDaily edge: exactly midnight starts a full new day", () => {
  assert.deepEqual(untilNextDaily(new Date("2024-03-03T08:00:00Z")), { h: 24, m: 0 });
});

// Countdown cases use 2024 dates, which every tz release agrees on. From 2026-11-01 newer tz data has
// America/Vancouver on permanent UTC-7 (BC), older data keeps DST, so future dates are not portable.
// DST days use 2024 transitions. Future Pacific rules differ between
// tz releases (CI's Node and this PC disagree about 2026-11-01), and the countdown simply follows the
// runtime's own tz data, which is the browser's in production.
test("untilNextDaily edge: spring-forward day (2024-03-10) is 23 hours long", () => {
  assert.deepEqual(untilNextDaily(new Date("2024-03-10T08:00:00Z")), { h: 23, m: 0 }); // 00:00 PST
});

test("untilNextDaily edge: fall-back day (2024-11-03) is 25 hours long", () => {
  assert.deepEqual(untilNextDaily(new Date("2024-11-03T07:00:00Z")), { h: 25, m: 0 }); // 00:00 PDT
});

test("streakText: counts shown, zero/invalid falls back to the prompt", () => {
  assert.equal(streakText(4), "4-day streak");
  assert.equal(streakText(0), "No streak yet");
  assert.equal(streakText(-2), "No streak yet");
  assert.equal(streakText(1.5), "No streak yet");
});

test("dailyStreak: happy path counts consecutive days ending today", () => {
  assert.equal(dailyStreak(["2024-05-01", "2024-05-02", "2024-05-03"], "2024-05-03"), 3);
});

test("dailyStreak edge: a gap day breaks the streak", () => {
  assert.equal(dailyStreak(["2024-05-01", "2024-05-03", "2024-05-04"], "2024-05-04"), 2);
});

test("dailyStreak edge: today unplayed but yesterday played keeps the streak alive", () => {
  assert.equal(dailyStreak(["2024-05-01", "2024-05-02"], "2024-05-03"), 2);
});

test("dailyStreak edge: last played two days ago is a dead streak", () => {
  assert.equal(dailyStreak(["2024-05-01", "2024-05-02"], "2024-05-04"), 0);
});

test("dailyStreak edge: duplicates and unsorted input count once", () => {
  assert.equal(dailyStreak(["2024-05-03", "2024-05-02", "2024-05-03", "2024-05-02"], "2024-05-03"), 2);
});

test("dailyStreak edge: first ever play is a 1-day streak; empty history is 0", () => {
  assert.equal(dailyStreak(["2024-05-03"], "2024-05-03"), 1);
  assert.equal(dailyStreak([], "2024-05-03"), 0);
});

test("dailyStreak edge: streak crosses month and year boundaries and leap day", () => {
  assert.equal(dailyStreak(["2023-12-31", "2024-01-01"], "2024-01-01"), 2);
  assert.equal(dailyStreak(["2024-02-28", "2024-02-29", "2024-03-01"], "2024-03-01"), 3);
});

test("dailyStreak edge: dates after today are ignored; malformed today yields 0", () => {
  assert.equal(dailyStreak(["2024-05-04"], "2024-05-03"), 0);
  assert.equal(dailyStreak(["2024-05-03"], "not-a-date"), 0);
});

test("dailyStreak edge: rollover at Vancouver midnight, not UTC midnight", () => {
  const played = ["2024-05-02"];
  // 2024-05-03T06:59Z is 23:59 PDT on May 2 -> still the same day, today played.
  assert.equal(dailyStreak(played, vancouverDate(new Date("2024-05-03T06:59:00Z"))), 1);
  // One minute later it is May 3 in Vancouver: May 3 not played yet, May 2 keeps the streak.
  assert.equal(dailyStreak(played, vancouverDate(new Date("2024-05-03T07:00:00Z"))), 1);
  // A day later with nothing new played the streak is gone.
  assert.equal(dailyStreak(played, vancouverDate(new Date("2024-05-04T07:00:00Z"))), 0);
});

test("shiftDate and weekdayIndex: month, year and leap boundaries; Monday is 0; malformed is null", () => {
  assert.equal(shiftDate("2024-03-01", -1), "2024-02-29");
  assert.equal(shiftDate("2024-01-01", -1), "2023-12-31");
  assert.equal(shiftDate("2024-12-30", 6), "2025-01-05");
  assert.equal(shiftDate("nope", 1), null);
  assert.equal(weekdayIndex("2024-05-06"), 0);
  assert.equal(weekdayIndex("2024-05-05"), 6);
  assert.equal(weekdayIndex("x"), null);
});
