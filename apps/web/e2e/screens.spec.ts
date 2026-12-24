/**
 * The rink fills its frame on real screens: phones at their own pixel density, on their side, turned over mid-play, and
 * a desktop. Runs in Chromium and in WebKit (every browser on an iPhone). Each test leaves its pictures in test-results/.
 */
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { fillCopy } from "../lib/play/strings.ts";
import { byDock, COLD_MS, dock, isDecision, landed, mode, nextTurn, resultsKey, resumeFrom, rink, RUN_TIMEOUT_MS, runBeforeGoal, skipKey, slowTable, startDaily, startKey } from "./bench.ts";

/** CSS px and device pixels per CSS px. The Pixel's height is what Chrome leaves under its own bar. */
const SCREENS = [
  { name: "small-iphone", width: 375, height: 667, density: 2 },
  { name: "pixel", width: 412, height: 784, density: 2.625 },
  { name: "big-iphone", width: 430, height: 932, density: 3 },
  { name: "phone-sideways", width: 844, height: 390, density: 3 },
  { name: "desktop", width: 1280, height: 800, density: 1 },
  { name: "laptop-retina", width: 1440, height: 900, density: 2 },
] as const;
const [, PIXEL] = SCREENS;
/** The canvas is a whole number of pixels, so its scale may be this far from exact. */
const ROUNDING = 0.005;

test.beforeEach(() => { test.setTimeout(RUN_TIMEOUT_MS); });

/** What the last frame was drawn at, as a share of the canvas: 1 fills it, 0.5 leaves it in the top left quarter. */
async function expectFills(page: Page, label: string): Promise<void> {
  const off = (): Promise<number> => rink(page).evaluate((el) => {
    const c = el as HTMLCanvasElement, m = c.getContext("2d")?.getTransform();
    if (m === undefined) throw new Error("the rink has no 2d context");
    return Math.max(Math.abs(1 - (m.a * c.clientWidth) / c.width), Math.abs(1 - (m.d * c.clientHeight) / c.height));
  });
  await expect.poll(off, { message: `${label}: the table is drawn as big as its canvas` }).toBeLessThan(ROUNDING);
}
const shoot = async (page: Page, info: TestInfo, name: string): Promise<void> => { await page.screenshot({ path: info.outputPath(`${name}.png`) }); };

for (const { name, width, height, density } of SCREENS) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, deviceScaleFactor: density });
    test("the first call of the Daily fills the frame", async ({ page }, info) => {
      await startDaily(page);
      expect(await nextTurn(page)).toBe("call");
      await shoot(page, info, name);
      await expectFills(page, name);
    });
  });
}

test.describe("one phone, every camera", () => {
  test.use({ viewport: { width: PIXEL.width, height: PIXEL.height }, deviceScaleFactor: PIXEL.density });

  test("pass, shoot, a play turned on its side and back, and the next pause", async ({ page }, info) => {
    await slowTable(page);
    await startDaily(page);
    let n = 0;
    while (await nextTurn(page) === "call" && !(await isDecision(page))) { await byDock(page, n); await landed(page, "daily", ++n); }
    await expect(page.locator("[data-tag]").first()).toBeVisible();
    await shoot(page, info, "pass");
    await expectFills(page, "pass");
    await mode(page, "shoot").click();
    await expect(mode(page, "shoot")).toHaveAttribute("aria-pressed", "true");
    await shoot(page, info, "shoot");
    await expectFills(page, "shoot");
    await mode(page, "pass").click();
    await byDock(page, 0);
    await landed(page, "daily", n + 1);
    await expect(skipKey(page)).toBeVisible();
    await expectFills(page, "playing");
    for (const [label, size] of [["sideways", { width: PIXEL.height, height: PIXEL.width }], ["upright-again", { width: PIXEL.width, height: PIXEL.height }]] as const) {
      await page.setViewportSize(size);
      await expect.poll(() => rink(page).evaluate((el) => el.clientWidth <= window.innerWidth && (el as HTMLCanvasElement).width >= el.clientWidth)).toBe(true);
      await expectFills(page, label);
      await shoot(page, info, label);
    }
  });

  test("a goal, its replay and the end", async ({ page }, info) => {
    const saved = await runBeforeGoal();
    await resumeFrom(page, saved);
    await slowTable(page);
    await page.goto("/play/endless");
    expect(await nextTurn(page)).toBe("call");
    await expectFills(page, "resumed");
    await byDock(page, saved.calls.length);
    await landed(page, "endless", saved.calls.length + 1);
    await page.keyboard.press("Escape");
    await expect(page.getByText(fillCopy("bench.goal"), { exact: true })).toBeVisible();
    await shoot(page, info, "goal");
    await expectFills(page, "goal");
    await page.keyboard.press("Escape");
    await expect(page.getByText(fillCopy("bench.replay"), { exact: true })).toBeVisible();
    await shoot(page, info, "replay");
    await expectFills(page, "replay");
    await page.keyboard.press("Escape");
    expect(await nextTurn(page)).toBe("over");
    await expect(dock(page)).toBeVisible();
    await shoot(page, info, "over");
    await expectFills(page, "over");
    await resultsKey(page).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: COLD_MS });
    await page.screenshot({ path: info.outputPath("results.png"), fullPage: true });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: COLD_MS });
    await page.screenshot({ path: info.outputPath("home.png"), fullPage: true });
  });

  test("before the start", async ({ page }, info) => {
    await page.goto("/play/daily");
    await expect(startKey(page)).toBeVisible({ timeout: COLD_MS });
    await shoot(page, info, "intro");
    await expectFills(page, "intro");
  });
});
