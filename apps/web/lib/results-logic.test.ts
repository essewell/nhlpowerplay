import { test } from "node:test";
import assert from "node:assert/strict";
import { err, ok } from "@powerplay/engine/result.ts";
import type { Call, EndDetail, EndReason, RunEvent, RunState } from "@powerplay/engine/sim-types.ts";
import type { CallReview, GradeReport, GradeWord, ScenarioView } from "./contracts.ts";
import {
  betterCall, callWords, classifyStored, clockLeft, filmClock, GRADE_EMOJI, luckSentence, parseMode, percentileValue, pointsText,
  ptsText, realBenchLine, resultWord, sameCall, selectBanner, shareText, shareTitle, standingText, summarizeRun, type CallContext, type RunSummary,
} from "./results-logic.ts";
import { RUN_VERSION, type StoredRun } from "./run/persistence.ts";

const goalEvent = (side: "pp" | "pk", period: number, elapsedS: number): RunEvent => ({
  i: 0, callIndex: 0, atS: 0, clock: { period, elapsedS }, kind: "goal", detail: { side },
});

function run(opts: {
  startPp?: number; endPp: number; reason?: EndReason; detail?: EndDetail; log?: RunEvent[]; ended?: boolean;
}) {
  const phase: RunState["phase"] = opts.ended === false
    ? { kind: "decision" }
    : { kind: "ended", reason: opts.reason ?? "pp_expired", detail: opts.detail ?? null };
  return {
    scenario: { score: { pp: opts.startPp ?? 1, pk: 1 } },
    state: { score: { pp: opts.endPp, pk: 1 }, phase, log: opts.log ?? [] } as unknown as RunState,
  };
}

const banner = (r: ReturnType<typeof run>) => selectBanner(summarizeRun(r));

test("banner: one PP goal is scored, with the goal clock and period", () => {
  const b = banner(run({ endPp: 2, reason: "pp_expired", log: [goalEvent("pp", 2, 683)] }));
  assert.equal(b.ending, "scored");
  assert.equal(b.title, "Goal");
  assert.equal(b.sub, "At 11:23 of the second.");
});

test("banner: two goals say how many and when the last one was", () => {
  const b = banner(run({ endPp: 3, log: [goalEvent("pp", 1, 100), goalEvent("pk", 1, 150), goalEvent("pp", 1, 200)] }));
  assert.equal(b.ending, "scored");
  assert.equal(b.title, "2 goals");
  assert.equal(b.sub, "The last one at 3:20 of the first.");
});

test("banner edge: goals scored before the penalty expired still read as scored", () => {
  const b = banner(run({ endPp: 2, reason: "pp_expired", log: [goalEvent("pp", 3, 1) ] }));
  assert.equal(b.ending, "scored");
  assert.equal(b.sub, "At 0:01 of the third.");
});

test("banner edge: overtime winner ends the game and is a scored banner", () => {
  const b = banner(run({ endPp: 2, reason: "game_end", detail: "ot_goal", log: [goalEvent("pp", 4, 103)] }));
  assert.equal(b.ending, "scored");
  assert.equal(b.sub, "At 1:43 of overtime.");
});

test("banner edge: a goal with no log entry still says scored, without inventing a clock", () => {
  const b = banner(run({ endPp: 2, log: [] }));
  assert.equal(b.ending, "scored");
  assert.equal(b.sub, "");
});

test("banner edge: shorthanded goal ends the run -> shorthanded banner, even after a PP goal", () => {
  const plain = banner(run({ endPp: 1, reason: "sh_goal", log: [goalEvent("pk", 2, 30)] }));
  assert.equal(plain.ending, "shorthanded");
  assert.equal(plain.title, "Shorthanded goal against");
  const after = banner(run({ endPp: 2, reason: "sh_goal", log: [goalEvent("pp", 2, 10), goalEvent("pk", 2, 30)] }));
  assert.equal(after.ending, "shorthanded");
});

test("banner: penalty expired and cleared out are both 'kill holds' with their own reason", () => {
  const expired = banner(run({ endPp: 1, reason: "pp_expired" }));
  assert.equal(expired.ending, "held");
  assert.equal(expired.title, "Kill holds");
  assert.equal(expired.sub, "The penalty ran out.");
  const cleared = banner(run({ endPp: 1, reason: "cleared_out" }));
  assert.equal(cleared.sub, "They cleared it, and there was no time to get back in.");
});

test("banner edge: game ended without a goal -> held; empty net has its own line", () => {
  assert.equal(banner(run({ endPp: 1, reason: "game_end", detail: "regulation_end" })).sub,
    "The game ended before the power play did.");
  assert.equal(banner(run({ endPp: 1, reason: "game_end", detail: "shootout" })).ending, "held");
  assert.equal(banner(run({ endPp: 1, reason: "game_end", detail: "empty_net" })).sub,
    "They found your empty net.");
});

test("summarizeRun edge: a run that has not ended is reported as not ended, no reason", () => {
  const s = summarizeRun(run({ endPp: 1, ended: false }));
  assert.equal(s.ended, false);
  assert.equal(s.reason, null);
});

test("summarizeRun edge: a PP score below the starting score never counts negative goals", () => {
  assert.equal(summarizeRun(run({ startPp: 3, endPp: 1 })).ppGoals, 0);
});

test("summarizeRun: last PP goal ignores later shorthanded goals", () => {
  const s = summarizeRun(run({ endPp: 2, reason: "sh_goal", log: [goalEvent("pp", 1, 50), goalEvent("pk", 1, 90)] }));
  assert.deepEqual(s.lastPpGoal, { period: 1, elapsedS: 50 });
});

const heldSummary: RunSummary = { ended: true, ppGoals: 0, lastPpGoal: null, reason: "pp_expired", detail: null };
test("selectBanner: held summary is held", () => assert.equal(selectBanner(heldSummary).ending, "held"));

const real = (result: "goal" | "no_goal" | "sh_goal_against"): NonNullable<ScenarioView["realOutcome"]> =>
  ({ result, scorerId: null, assistIds: [null, null], endT: 0 });

function view(patch: Partial<ScenarioView> = {}): ScenarioView {
  return {
    id: "x", teams: { pp: "AAA", pk: "BBB" }, score: { pp: 1, pk: 1 }, period: 2, clockElapsedS: 0,
    strength: { pp: 5, pk: 4 }, stageText: null, gameNumber: null, stakes: null,
    players: {
      1: { number: 1, first: "Ann", last: "Alpha", pos: "C" },
      2: { number: 2, first: "Bo", last: "Beta", pos: "D" },
      3: { number: 3, first: "Cy", last: "Gamma", pos: "W" },
    },
    ...patch,
  };
}

const goal = (scorerId: number | null, assistIds: [number | null, number | null], endT: number): ScenarioView =>
  view({ realOutcome: { result: "goal", scorerId, assistIds, endT } });

test("realBenchLine: a goal names the scorer and the assists, then says how you compare", () => {
  assert.equal(realBenchLine(goal(3, [2, 1], 683), "held"), "The real bench scored at 11:23: Gamma from Beta and Alpha. They got this one.");
  assert.equal(realBenchLine(goal(3, [2, 1], 683), "scored"), "The real bench scored at 11:23: Gamma from Beta and Alpha. So did you.");
});

test("realBenchLine edge: one assist, no assist", () => {
  assert.match(realBenchLine(goal(3, [2, null], 60), "scored") ?? "", /Gamma from Beta\./);
  assert.match(realBenchLine(goal(3, [null, 1], 60), "scored") ?? "", /Gamma from Alpha\./);
  assert.match(realBenchLine(goal(3, [null, null], 60), "scored") ?? "", /Gamma, unassisted\./);
});

test("realBenchLine edge: an unknown assister drops the assists; an unknown scorer drops every name", () => {
  assert.match(realBenchLine(goal(3, [2, 999], 600), "held") ?? "", /^The real bench scored at 10:00: Gamma\. /);
  assert.match(realBenchLine(goal(null, [2, 1], 5), "held") ?? "", /^The real bench scored at 0:05\. /);
  assert.match(realBenchLine(goal(999, [null, null], 5), "held") ?? "", /^The real bench scored at 0:05\. /);
});

test("realBenchLine: no goal, a shorthanded goal against, and no data", () => {
  assert.equal(realBenchLine(view({ realOutcome: real("no_goal") }), "held"), "The real bench didn't score. Neither did you.");
  assert.equal(realBenchLine(view({ realOutcome: real("no_goal") }), "scored"), "The real bench didn't score. You got more out of it.");
  assert.equal(realBenchLine(view({ realOutcome: real("sh_goal_against") }), "held"), "The real bench gave up a shorthanded goal. You got more out of it.");
  assert.equal(realBenchLine(view({ realOutcome: real("sh_goal_against") }), "shorthanded"), "The real bench gave up a shorthanded goal. So did you.");
  assert.equal(realBenchLine(view({ realOutcome: real("no_goal") }), "shorthanded"), "The real bench didn't score. They got this one.");
  assert.equal(realBenchLine(view(), "scored"), null);
});

test("parseMode: daily and endless only", () => {
  assert.equal(parseMode("daily"), "daily");
  assert.equal(parseMode("endless"), "endless");
  for (const bad of [null, undefined, "", "Daily", "weekly", "daily "]) assert.equal(parseMode(bad), null);
});

const stored = (patch: Partial<StoredRun>): StoredRun =>
  ({ v: RUN_VERSION, mode: "daily", date: "2099-01-01", scenarioId: "s", seed: 1, formation: "one_three_one", calls: [], ended: false, ...patch });

test("classifyStored: ended, in progress, nothing, unreadable", () => {
  assert.deepEqual(classifyStored(ok(stored({ ended: true }))), { access: "ended", date: "2099-01-01" });
  assert.deepEqual(classifyStored(ok(stored({}))), { access: "in_progress", date: "2099-01-01" });
  assert.deepEqual(classifyStored(ok(null)), { access: "none", date: null });
  assert.deepEqual(classifyStored(err("corrupt")), { access: "none", date: null });
  assert.deepEqual(classifyStored(ok(stored({ mode: "endless", date: null, ended: true }))), { access: "ended", date: null });
});

test("percentileValue: rounds, clamps, rejects non-numbers", () => {
  assert.deepEqual([72.4, 99.6, 0, 0.4, -3, 250].map(percentileValue), [72, 99, 1, 1, 1, 99]);
  assert.equal(percentileValue(null), null);
  assert.equal(percentileValue(Number.NaN), null);
});

test("pointsText and ptsText: plurals, small losses, no negative zero", () => {
  assert.deepEqual([0, 0.4, 0.6, 1.4, 9.2, -5].map(pointsText),
    ["less than a point", "less than a point", "1 point", "1 point", "9 points", "less than a point"]);
  assert.deepEqual([0, 4.25, -0.04, 11].map(ptsText), ["0.0", "4.3", "0.0", "11.0"]);
});

const review = (grade: GradeWord, callIndex = 0): CallReview => ({ grade, callIndex }) as CallReview;
const report = (patch: Partial<GradeReport> = {}): GradeReport => ({
  status: "ready", reviews: [review("best"), review("costly", 1)], percentile: 50, yourLossPts: 6, typicalLossPts: 6, benches: 400, ...patch,
});

test("standingText: a share of the benches, and words at the ends of the scale", () => {
  assert.equal(standingText(78, 2000), "Better than 78% of 2,000 simulated benches given the same pauses.");
  assert.equal(standingText(99, 2000), "Better than nearly all of 2,000 simulated benches given the same pauses.");
  assert.equal(standingText(1, 2000), "Nearly all of 2,000 simulated benches did better with the same pauses.");
  assert.equal(standingText(78, 0), "Better than 78% of simulated benches given the same pauses.");
});

test("betterCall: the best call, but never next to a call that graded best", () => {
  const mine: Call = { type: "pass", to: 1 }, best: Call = { type: "pass", to: 2 };
  assert.equal(betterCall({ call: mine, best, grade: "close" }), best);
  assert.equal(betterCall({ call: mine, best, grade: "best" }), null, "half a point is not a better call");
  assert.equal(betterCall({ call: mine, best: { ...mine }, grade: "best" }), null);
});

test("luckSentence: keeps the calls apart from the bounce", () => {
  assert.equal(luckSentence("held", report({ yourLossPts: 2 })), "Sharp calls, no luck.");
  assert.equal(luckSentence("scored", report({ yourLossPts: 2 })), "Sharp calls, and they paid off.");
  assert.equal(luckSentence("scored", report({ yourLossPts: 9.2 })), "It went in, but you left 9 points on the table.");
  assert.equal(luckSentence("held", report({ yourLossPts: 9.2 })), "You left 9 points on the table, and the kill held.");
  assert.equal(luckSentence("shorthanded", report({ yourLossPts: 1, typicalLossPts: 0.5 })), "You left 1 point on the table, and they made you pay.");
  assert.equal(luckSentence("held", report()), "Ordinary calls, ordinary ending.");
});

test("luckSentence edge: every call the best one is said outright, except when they scored on you", () => {
  const perfect = report({ reviews: [review("best"), review("best", 1)], percentile: 99 });
  assert.equal(luckSentence("scored", perfect), "The best call every time, and it went in.");
  assert.equal(luckSentence("held", perfect), "The best call every time. The puck didn't care.");
  assert.equal(luckSentence("shorthanded", perfect), "Sharp calls, cruel bounce.");
});

test("luckSentence edge: the percentile has the result in it, so it never changes the verdict on the calls", () => {
  for (const percentile of [null, 1, 50, 99]) {
    assert.equal(luckSentence("held", report({ percentile, yourLossPts: 9 })), "You left 9 points on the table, and the kill held.");
  }
});

test("luckSentence edge: losing next to nothing is not called loose; the sharp cut-off is inclusive", () => {
  assert.equal(luckSentence("held", report({ yourLossPts: 0.3, typicalLossPts: 0.1 })), "Ordinary calls, ordinary ending.");
  assert.equal(luckSentence("held", report({ yourLossPts: 4.5 })), "Sharp calls, no luck.");
  assert.equal(luckSentence("held", report({ yourLossPts: 7.5 })), "Ordinary calls, ordinary ending.");
});

test("luckSentence edge: nothing graded says nothing", () => {
  assert.equal(luckSentence("held", report({ reviews: [] })), null);
  for (const status of ["loading", "error", "empty"] as const) assert.equal(luckSentence("held", report({ status })), null);
});

const ctx: CallContext = { players: view().players, goalie: { id: 9, name: "G", gaMult: 1, catchesLeft: true } };
test("callWords: every kind of call in plain hockey words", () => {
  const cases: [Call, string][] = [
    [{ type: "pass", to: 2 }, "Pass to Beta"],
    [{ type: "skate", to: "slot" }, "Skate to the slot"],
    [{ type: "skate", to: "half_wall_left" }, "Skate to the left half wall"],
    [{ type: "shoot", option: "slap", corner: "top_right" }, "Slap shot, high glove"],
    [{ type: "shoot", option: "one_timer", corner: "bottom_left" }, "One-timer, low blocker"],
    [{ type: "shoot", option: "wrap_around", corner: "five_hole" }, "Wraparound, five-hole"],
    [{ type: "set_play", id: "cross_seam_one_timer" }, "Set play: cross-seam one-timer"],
    [{ type: "faceoff", takerId: 1, target: "point" }, "Win the draw to the point"],
    [{ type: "faceoff", takerId: 1, target: "back" }, "Win the draw straight back"],
    [{ type: "zone_entry", method: "carry", lane: "left" }, "Carry it in, left side"],
    [{ type: "zone_entry", method: "dump", lane: "right" }, "Dump it in, right side"],
    [{ type: "breakout", method: "rim" }, "Rim it out"],
  ];
  for (const [call, words] of cases) assert.equal(callWords(call, ctx), words);
});

test("callWords edge: a right-catching goalie swaps glove and blocker", () =>
  assert.equal(callWords({ type: "shoot", option: "slap", corner: "top_right" }, { ...ctx, goalie: { ...ctx.goalie, catchesLeft: false } }),
    "Slap shot, high blocker"));

test("callWords edge: unknown ids, and entries from before lanes existed", () => {
  assert.equal(callWords({ type: "pass", to: 999 }, ctx), "Pass");
  assert.equal(callWords({ type: "zone_entry", method: "drop" }, ctx), "Drop pass, up the middle");
});

test("callWords edge: detail adds the taker and the setup, and only when known", () => {
  const d = { ...ctx, detail: true };
  assert.equal(callWords({ type: "faceoff", takerId: 1, target: "half_wall" }, d), "Win the draw to the half wall, Alpha taking it");
  assert.equal(callWords({ type: "faceoff", takerId: 999, target: "half_wall" }, d), "Win the draw to the half wall");
  assert.equal(callWords({ type: "zone_entry", method: "carry", lane: "left", formation: "one_three_one" }, d), "Carry it in, left side, into the 1-3-1");
  assert.equal(callWords({ type: "zone_entry", method: "carry", lane: "left" }, d), "Carry it in, left side");
  // Next to your own call, only what is different is said.
  const draw = { type: "faceoff", takerId: 1, target: "half_wall", formation: "one_three_one" } as const;
  assert.equal(callWords({ ...draw, formation: "umbrella" }, { ...d, unlike: draw }), "Win the draw to the half wall, into the umbrella");
  assert.equal(callWords({ ...draw, target: "back" }, { ...d, unlike: draw }), "Win the draw straight back");
  assert.equal(callWords({ type: "zone_entry", method: "drop", lane: "left", formation: "umbrella" }, { ...d, unlike: { type: "zone_entry", method: "carry", lane: "left", formation: "umbrella" } }), "Drop pass, left side");
});

test("sameCall: field for field, whatever the key order; undefined equals missing", () => {
  assert.equal(sameCall({ type: "pass", to: 2 }, { to: 2, type: "pass" }), true);
  assert.equal(sameCall({ type: "pass", to: 2 }, { type: "pass", to: 3 }), false);
  assert.equal(sameCall({ type: "zone_entry", method: "carry", lane: undefined }, { type: "zone_entry", method: "carry" }), true);
  assert.equal(sameCall({ type: "shoot", option: "wrist", corner: "top_left" }, { type: "shoot", option: "snap", corner: "top_left" }), false);
});

test("filmClock and clockLeft: time left, or just the period when the clock is nonsense", () => {
  assert.equal(filmClock({ period: 3, elapsedS: 948 }, 3), "4:12 left in the third");
  assert.equal(filmClock({ period: 4, elapsedS: 0 }, 2), "5:00 left in overtime");
  assert.equal(filmClock({ period: 1, elapsedS: 5000 }, 3), "the first");
  assert.equal(clockLeft({ period: 3, elapsedS: 948 }, 3), "4:12");
  assert.equal(clockLeft({ period: 1, elapsedS: -1 }, 3), "—");
});

test("resultWord", () => {
  assert.equal(resultWord("scored", 1), "Goal");
  assert.equal(resultWord("scored", 2), "2 goals");
  assert.equal(resultWord("held", 0), "Kill held");
  assert.equal(resultWord("shorthanded", 1), "Shorthanded goal against");
});

const share = {
  mode: "daily" as const, dailyNumber: 12, headline: "Tied 3-3 in overtime", result: "Goal", percentile: 78.4, url: "https://example.test",
  grades: ["best", "close", "costly", "miss"] as GradeWord[],
};
test("shareText: title, situation, grades, percentile, link", () =>
  assert.equal(shareText(share), "PowerPlay No. 12\nTied 3-3 in overtime. Goal.\n✅🟡🔶❌\n78th percentile\nhttps://example.test"));

test("shareText edge: no grades, percentile or number leaves those out, with no blank lines", () => {
  assert.equal(shareText({ ...share, dailyNumber: null, grades: [], percentile: null }), "PowerPlay\nTied 3-3 in overtime. Goal.\nhttps://example.test");
  assert.equal(shareTitle("endless", 12), "PowerPlay Endless");
});

test("GRADE_EMOJI: four different marks", () => assert.equal(new Set(Object.values(GRADE_EMOJI)).size, 4));
