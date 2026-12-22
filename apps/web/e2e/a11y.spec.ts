import { expect, test } from "@playwright/test";
import { t } from "../lib/copy.ts";
import { RUN_TIMEOUT_MS, tour } from "./bench.ts";
import { axeViolations, expectNoAxeViolations, STATIC_PATHS } from "./support.ts";

test.describe("axe: wcag2a, wcag2aa, color-contrast", () => {
  test("/ (today's power play loaded)", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: t("home.daily.cta") }).waitFor();
    await expectNoAxeViolations(page);
  });

  test("/results with nothing played", async ({ page }) => {
    await page.goto("/results?mode=endless");
    await page.getByText(t("results.noRun.title")).waitFor();
    await expectNoAxeViolations(page);
  });

  test("every screen of a run", async ({ page }) => {
    test.setTimeout(RUN_TIMEOUT_MS);
    const seen = await tour(page, async (screen) => { expect.soft(await axeViolations(page), `axe: ${screen}`).toEqual([]); });
    test.info().annotations.push({ type: "screens", description: seen.join(", ") });
  });

  for (const p of STATIC_PATHS) {
    test(p, async ({ page }) => {
      await page.goto(p);
      await page.getByRole("heading", { level: 1 }).waitFor();
      await expectNoAxeViolations(page);
    });
  }
});
