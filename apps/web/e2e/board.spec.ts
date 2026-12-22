import { expect, test } from "@playwright/test";
import { t } from "../lib/copy.ts";
import { byDock, overflow, playOut, resultsKey, RUN_TIMEOUT_MS, startDaily } from "./bench.ts";
import { expectNoAxeViolations } from "./support.ts";

const API = "**/api/leaderboard*";

test("the board turned off: its page says so, and nothing about it on a result", async ({ page }) => {
  test.setTimeout(RUN_TIMEOUT_MS);
  await page.route(API, (r) => r.fulfill({ status: 503, json: { problem: "off" } }));
  await page.goto("/leaderboard");
  await expect(page.getByText(t("board.off.title"))).toBeVisible();
  await expectNoAxeViolations(page);
  await startDaily(page);
  await playOut(page, "daily", byDock);
  await resultsKey(page).tap();
  await page.getByRole("button", { name: t("share.cta"), exact: true }).waitFor({ timeout: RUN_TIMEOUT_MS });
  await expect(page.getByRole("button", { name: t("board.post.cta") })).toHaveCount(0);
});

test("the board out of reach: play, grades and share are untouched, and the name you typed is kept", async ({ page }) => {
  test.setTimeout(RUN_TIMEOUT_MS);
  await page.route(API, (r) => r.abort());
  await startDaily(page);
  await playOut(page, "daily", byDock);
  await resultsKey(page).tap();
  await page.getByRole("button", { name: t("share.cta"), exact: true }).waitFor({ timeout: RUN_TIMEOUT_MS });
  await page.getByLabel(t("board.post.label")).fill("Third Liner");
  await page.getByRole("button", { name: t("board.post.cta") }).tap();
  await expect(page.getByText(t("board.problem.unreachable"))).toBeVisible();
  await expect(page.getByLabel(t("board.post.label"))).toHaveValue("Third Liner");
  await page.goto("/leaderboard");
  await expect(page.getByText(t("board.error.title"))).toBeVisible();
  await page.unroute(API);
  await page.getByRole("button", { name: t("board.error.cta") }).tap();
  await expect(page.getByRole("button", { name: t("board.day.before") })).toBeVisible();
  await expect(page.getByText(t("board.error.title"))).toHaveCount(0);
});

test("the day keys walk back and forward, and never past today", async ({ page }) => {
  await page.goto("/leaderboard");
  const today = page.locator("#board-day");
  await expect(today).toContainText(t("board.day.today", { date: "" }).trim());
  const after = page.getByRole("button", { name: t("board.day.after") });
  await expect(after).toBeDisabled();
  await page.getByRole("button", { name: t("board.day.before") }).tap();
  await expect(today).not.toContainText(t("board.day.today", { date: "" }).trim());
  await expect(page.getByText(t("board.empty.past"))).toBeVisible();
  await after.tap();
  await expect(after).toBeDisabled();
});

test("a busy board: long names and your own row below the fold all fit a phone", async ({ page }) => {
  const names = ["Third Liner", "Cherry Picker", "WWWWWWWWWWWWWWWW", "Ice Cold", "李小龙", "Backup Goalie", "Zamboni", "Two-Way", "Rookie", "Fourth Line"];
  const row = (i: number, name: string, you = false) => ({ rank: i, name, percentile: 100 - i, lossPts: i * 1.3, scored: i % 3 === 0, you });
  await page.route(API, (r) => r.fulfill({ json: { date: "2099-01-01", practice: false, players: 240, rows: names.map((n, i) => row(i + 1, n)), you: row(87, "Emergency Backup", true) } }));
  await page.goto("/leaderboard");
  await expect(page.getByRole("row", { name: /Emergency Backup/ })).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(names.length + 2);
  expect(await overflow(page), "nothing sticks out sideways").toEqual([]);
  await expectNoAxeViolations(page);
  await page.screenshot({ path: "test-results/board-phone.png", fullPage: true });
});
