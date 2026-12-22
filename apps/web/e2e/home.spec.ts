import { expect, test } from "@playwright/test";
import { t } from "../lib/copy.ts";
import { HISTORY_KEY, type HistoryEntry } from "../lib/history.ts";
import { fixtureScenario, STATIC_PATHS, tRegex } from "./support.ts";

const FOOTER_LINKS = [
  { key: "nav.howItWorks", path: "/how-it-works" },
  { key: "nav.about", path: "/about" },
  { key: "footer.link.privacy", path: "/privacy" },
  { key: "footer.link.terms", path: "/terms" },
] as const;

/** Four invented Endless runs, one of them a goal. */
const HISTORY: HistoryEntry[] = [0, 1, 2, 3].map((seed) => ({
  mode: "endless", date: "2099-01-01", scenarioId: "zz-synthetic", seed, teams: { pp: "BBB", pk: "AAA" },
  goalsFor: seed === 0 ? 1 : 0, goalsAgainst: 0, percentile: 50, grades: { best: 1, close: 0, costly: 0, miss: 0 },
}));

test.describe("Home", () => {
  test("shows today's situation from the data files, with the rink and one main key", async ({ page }) => {
    const sc = fixtureScenario();
    await page.goto("/");
    await expect(page.getByRole("link", { name: t("home.daily.cta") })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(tRegex("home.headline"));
    await expect(page.getByRole("img", { name: t("og.image.alt") })).toBeVisible();
    await expect(page.getByText(new RegExp(`\\b${sc.pp}\\b.*\\b${sc.pk}\\b`))).toBeVisible();
    await expect(page.getByText(t("app.tagline")), "first visit explains the game").toBeVisible();
    await expect(page.getByRole("heading", { name: t("home.endless.none") })).toBeVisible();
    await expect(page.getByRole("link", { name: t("home.endless.cta") })).toBeVisible();
  });

  test("a returning player sees their power-play percentage and no introduction", async ({ page }) => {
    await page.addInitScript(([key, runs]) => window.localStorage.setItem(key as string, JSON.stringify({ v: 1, runs })), [HISTORY_KEY, HISTORY] as const);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: t("home.endless.rate", { goals: 1, chances: 4, pct: "25.0" }) })).toBeVisible();
    await page.getByRole("link", { name: t("home.daily.cta") }).waitFor();
    await expect(page.getByText(t("app.tagline"))).toHaveCount(0);
  });

  test("nothing scrolls sideways at 320, 390 and 1440", async ({ page }) => {
    for (const p of ["/", ...STATIC_PATHS]) {
      await page.goto(p);
      for (const width of [320, 390, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(over, `${p} at ${width}`).toBeLessThanOrEqual(0);
      }
    }
  });

  test("Home leads to the leaderboard", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("main").getByRole("link", { name: t("nav.board") }).tap();
    await expect(page).toHaveURL(/\/leaderboard$/);
  });

  test("the header explains the game, the wordmark goes home", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("banner").getByRole("link", { name: t("nav.howItWorks") }).click();
    await expect(page).toHaveURL(/\/how-it-works$/);
    await page.getByRole("link", { name: t("a11y.backToHome") }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("footer links on a static page reach every static page", async ({ page }) => {
    for (const link of FOOTER_LINKS) {
      await page.goto("/about");
      const nav = page.getByRole("navigation", { name: t("footer.nav.label") });
      await nav.getByRole("link", { name: t(link.key), exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${link.path}$`));
    }
  });

  test("footer carries the non-affiliation notice on Home and every static page", async ({ page }) => {
    for (const p of ["/", ...STATIC_PATHS]) {
      await page.goto(p);
      await expect(page.getByText(t("footer.notice")), p).toBeVisible();
    }
  });
});
