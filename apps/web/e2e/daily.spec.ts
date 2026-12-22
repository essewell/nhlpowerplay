import { expect, test, type Page } from "@playwright/test";
import { t } from "../lib/copy.ts";
import { GRADE_EMOJI } from "../lib/results-logic.ts";
import {
  byDock, byKeyboard, calls, COLD_MS, dock, landed, nextTurn, onTheIce, playOut, resultsKey, resumedLine, rink, RUN_TIMEOUT_MS, savedRun,
  startDaily, startKey,
} from "./bench.ts";
import { axeViolations, escapeRe, fixtureScenario, tRegex } from "./support.ts";

/** Simulated benches are run through every pause before there is a percentile. */
const GRADING_MS = 60_000;
const ENDINGS = new RegExp(`^(${[t("results.banner.goal"), t("results.banner.noGoal"), t("results.banner.shortie")].map(escapeRe).join("|")}|${t("results.banner.goals", { n: "\\d+" })})$`);
const banner = (page: Page) => page.getByRole("heading", { level: 1, name: ENDINGS });

test.beforeEach(() => { test.setTimeout(RUN_TIMEOUT_MS); });

test("Home to Results by tapping the ice, then share it; the Daily is played once", async ({ page }) => {
  await page.addInitScript(() => {
    // No share sheet, and a clipboard the test can read, whatever the machine has.
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { document.documentElement.dataset.copied = text; } } });
  });
  const { pp, pk } = fixtureScenario();
  await page.goto("/");
  await page.getByRole("link", { name: t("home.daily.cta") }).tap();
  await expect(page).toHaveURL(/\/play\/daily$/, { timeout: COLD_MS });
  await expect(rink(page)).toBeVisible();
  await expect(page.locator("main header")).toContainText(new RegExp(`${pp} \\d+.*${pk} \\d+`));
  await startKey(page).tap();

  const made = await playOut(page, "daily", async (p, n) => {
    await expect(rink(p), "the rink never leaves").toBeVisible();
    if (n > 0) await expect(p.getByTestId("last-call")).toBeVisible();
    await onTheIce(p, n);
  });
  expect(made).toBeGreaterThan(0);
  expect((await savedRun(page, "daily"))?.ended).toBe(true);
  await expect(rink(page)).toBeVisible();
  await resultsKey(page).tap();

  await expect(page).toHaveURL(/\/results\?mode=daily$/, { timeout: COLD_MS });
  await expect(banner(page)).toBeVisible();
  await expect(page.getByText(new RegExp(t("home.daily.number", { n: "\\d+" })))).toBeVisible();
  const share = page.getByRole("button", { name: t("share.cta"), exact: true });
  await share.waitFor({ timeout: GRADING_MS });
  const graded = await page.getByRole("list", { name: t("film.list.label") }).getByRole("listitem").count();
  expect(graded, "every call is in the film room").toBe(made);
  expect.soft(await axeViolations(page), "axe on /results").toEqual([]);

  await share.tap();
  await expect(page.getByRole("dialog", { name: t("share.dialog.title") })).toBeVisible();
  await expect(page.getByText(t("share.copied"), { exact: true })).toBeVisible();
  const lines = (await page.evaluate(() => document.documentElement.dataset.copied ?? "")).split("\n");
  expect(lines[0]).toMatch(tRegex("share.daily"));
  expect(lines[1]).toMatch(tRegex("share.line"));
  const emoji = Object.values(GRADE_EMOJI);
  expect(Array.from(lines[2] ?? "").filter((c) => emoji.includes(c)), "one mark per call").toHaveLength(graded);
  expect(lines[lines.length - 1]).toBe(new URL(page.url()).origin);

  await page.getByRole("dialog").getByRole("button", { name: t("action.close"), exact: true }).tap();

  // Post it under a name: a bad one is caught on the page, a good one comes back from the server with a rank.
  const post = page.getByRole("button", { name: t("board.post.cta"), exact: true });
  const field = page.getByLabel(t("board.post.label"));
  await field.fill("x");
  await post.tap();
  await expect(page.getByRole("alert").filter({ hasText: tRegex("board.problem.name_short") })).toBeVisible();
  const name = `Bench ${Date.now() % 100_000}`;
  await field.fill(name);
  await post.tap();
  await expect(page.getByRole("heading", { name: new RegExp(`${tRegex("board.standing").source}|${tRegex("board.standing.only").source}`) })).toBeVisible({ timeout: GRADING_MS });
  const pct = await page.locator("main").getByText(/^\d+(st|nd|rd|th)$/).first().innerText();
  await expect(page.getByRole("row", { name: new RegExp(`${name}.*${pct}`) }), "the server's score is the one on the page").toBeVisible();
  expect.soft(await axeViolations(page), "axe with the board on /results").toEqual([]);
  await page.getByRole("link", { name: t("board.see") }).tap();
  await expect(page).toHaveURL(/\/leaderboard$/, { timeout: COLD_MS });
  await expect(page.getByRole("row", { name: new RegExp(name) })).toBeVisible();
  expect.soft(await axeViolations(page), "axe on a full /leaderboard").toEqual([]);

  // And take it down again.
  await page.getByRole("button", { name: t("board.remove.cta") }).tap();
  await page.getByRole("button", { name: t("board.remove.yes") }).tap();
  await expect(page.getByRole("button", { name: t("board.day.before") })).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);
  await page.goto("/results?mode=daily");

  // The finished run is stored: Results renders again, Home shows it, and there is no second attempt.
  await page.reload();
  await expect(banner(page)).toBeVisible();
  await page.goto("/");
  await expect(page.getByText(tRegex("home.daily.played"))).toBeVisible();
  await expect(page.getByRole("link", { name: t("home.daily.played.cta") })).toBeVisible();
  await expect(page.getByRole("link", { name: t("home.daily.cta"), exact: true })).toHaveCount(0);
  await page.goto("/play/daily");
  await expect(page).toHaveURL(/\/results\?mode=daily$/);
});

test("a whole power play on the keyboard alone", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: t("home.daily.cta") }).press("Enter");
  await startKey(page).press("Enter");
  await expect(startKey(page)).toHaveCount(0);

  // The first call with Tab and Enter, the rest with the number keys.
  expect(await nextTurn(page)).toBe("call");
  await calls(page).first().press("Enter");
  await landed(page, "daily", 1);
  await nextTurn(page);
  await expect(dock(page), "focus waits at the dock, not at the top of the page").toBeFocused();
  await playOut(page, "daily", byKeyboard, { from: 1 });

  await resultsKey(page).press("Enter");
  await expect(page).toHaveURL(/\/results\?mode=daily$/, { timeout: COLD_MS });
  await expect(banner(page)).toBeVisible();
});

test("reload in the middle: same pause, same clocks, same calls, and it plays on", async ({ page }) => {
  await startDaily(page);
  const before = 3;
  for (let n = 0; n < before; n++) {
    expect(await nextTurn(page)).toBe("call");
    await byDock(page, n);
    await landed(page, "daily", n + 1);
  }
  expect(await nextTurn(page)).toBe("call");
  const look = async () => ({
    title: await dock(page).getByRole("heading", { level: 2 }).innerText(),
    scoreboard: await page.locator("main header").innerText(),
    calls: await calls(page).allInnerTexts(),
    saved: await savedRun(page, "daily"),
  });
  const left = await look();

  await page.reload();
  await expect(resumedLine(page)).toBeVisible();
  await expect(startKey(page), "no second intro").toHaveCount(0);
  expect(await look()).toEqual(left);
  await page.goto("/");
  await page.getByRole("link", { name: t("home.daily.cta.resume") }).click();
  await expect(resumedLine(page)).toBeVisible();
  expect(await look()).toEqual(left);
  await byDock(page, before);
  await landed(page, "daily", before + 1);
});

test("reduced motion: a run still plays to its end by itself", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await startDaily(page);
  await playOut(page, "daily", byDock, { skip: false });
  const endings = [t("pause.end.goal"), t("pause.end.expired"), t("pause.end.cleared"), t("pause.end.shortie")];
  await expect(dock(page).getByText(new RegExp(`^(${endings.map(escapeRe).join("|")})$`))).toBeVisible();
  await expect(rink(page)).toBeVisible();
});
