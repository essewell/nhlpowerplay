/** The play screen itself: what each key and tap does, a goal, the next Endless deal, and how it sits on each screen. */
import { expect, test, type Page } from "@playwright/test";
import { t } from "../lib/copy.ts";
import { fillCopy } from "../lib/play/strings.ts";
import {
  byDock, calls, COLD_MS, cutOff, dock, isPlaying, landed, longNames, mode, nextTurn, overflow, resultsKey, resumeFrom, rink, RUN_TIMEOUT_MS,
  runAtRim, runBeforeGoal, runBeforeLook, savedRun, skipKey, slowTable, startDaily, startKey, toDecision, tour,
} from "./bench.ts";

/** A slowed play lasts far longer than these, so one that ends sooner was skipped. */
const SKIPPED_MS = 5_000;
const BETWEEN_SKIPS_MS = 1_000;

test.beforeEach(() => { test.setTimeout(RUN_TIMEOUT_MS); });

test("S opens the net, Escape goes back to Pass, and the ice shows the same calls as the dock", async ({ page }) => {
  await toDecision(page);
  await expect(mode(page, "pass")).toHaveAttribute("aria-pressed", "true");
  const onIce = () => page.locator("[data-tag]").evaluateAll((els) => els.map((e) => e.getAttribute("data-tag")).sort());
  const inDock = () => page.locator("[data-call]").evaluateAll((els) => els.map((e) => e.getAttribute("data-call")).sort());
  for (const [key, m] of [["k", "skate"], ["s", "shoot"], ["Escape", "pass"]] as const) {
    await page.keyboard.press(key);
    await expect(mode(page, m)).toHaveAttribute("aria-pressed", "true");
    // The draw board keeps the ice clear for drawing.
    await expect.poll(async () => JSON.stringify(await onIce()) === JSON.stringify(m === "skate" ? [] : await inDock()), { message: `${m}: tags and keys agree` }).toBe(true);
  }
  expect((await page.locator("[data-tag]").evaluateAll((els) => els.filter((e) => (e as HTMLElement).tabIndex >= 0 || e.closest("[aria-hidden=true]") === null))).length, "tags stay out of the tab order and the accessibility tree").toBe(0);
});

test("a tap on the man himself is a pass to him", async ({ page }) => {
  const n = await toDecision(page);
  const tag = page.locator('[data-tag]:not([data-tag^="rim"])').first();
  await expect(tag).toBeVisible();
  const box = await tag.boundingBox();
  if (box === null) throw new Error("the first tag has no box");
  // His tag hangs under his skates, so just above it is the man.
  const LEGS_PX = 8;
  await page.touchscreen.tap(box.x + box.width / 2, box.y - LEGS_PX);
  await landed(page, "daily", n + 1);
  expect((await savedRun(page, "daily"))?.calls[n]?.type).toBe("pass");
});

test("the draw: the taker and the set-up picked are the ones sent", async ({ page }) => {
  await startDaily(page);
  expect(await nextTurn(page)).toBe("call");
  const [takers, setups] = [dock(page).getByRole("radiogroup", { name: fillCopy("bench.taker") }), dock(page).getByRole("radiogroup", { name: fillCopy("bench.setup") })];
  const taker = takers.getByRole("radio", { checked: false }).last();
  const id = await taker.getAttribute("data-pick");
  await page.locator(`[data-pick="${id}"]`).tap();
  await expect(page.locator(`[data-pick="${id}"]`)).toHaveAttribute("aria-checked", "true");
  await setups.locator('[data-pick="umbrella"]').tap();
  await expect(setups.getByRole("radio", { checked: true })).toHaveAttribute("data-pick", "umbrella");
  await calls(page).first().tap();
  await landed(page, "daily", 1);
  expect((await savedRun(page, "daily"))?.calls[0]).toMatchObject({ type: "faceoff", takerId: Number(id), formation: "umbrella" });
});

test("Skip, a tap on the ice, Space, Enter and Escape each end the play", async ({ page }) => {
  await slowTable(page);
  await startDaily(page);
  const ways: [string, () => Promise<void>][] = [
    ["Skip", async () => { if (await skipKey(page).isVisible()) await skipKey(page).tap({ timeout: SKIPPED_MS }); }],
    ["a tap on the ice", async () => { const b = await rink(page).boundingBox(); if (b !== null) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); }],
    ...["Space", "Enter", "Escape"].map((k): [string, () => Promise<void>] => [k, () => page.keyboard.press(k)]),
  ];
  for (const [n, [name, skip]] of ways.entries()) {
    expect(await nextTurn(page), `${name}: the run is still on`).toBe("call");
    await byDock(page, n);
    await landed(page, "daily", n + 1);
    await expect(skipKey(page), `${name}: the play is on the table`).toBeVisible();
    // Once to the outcome, once to the end, and once more if it was a goal and is being replayed.
    for (let i = 0; i < 3 && await isPlaying(page); i++) {
      await skip();
      // Never press on into the next pause, where the same tap would be a call.
      await expect.poll(() => isPlaying(page), { timeout: BETWEEN_SKIPS_MS }).toBe(false).catch(() => undefined);
    }
    await expect.poll(() => isPlaying(page), { timeout: SKIPPED_MS, message: `${name} ends the play` }).toBe(false);
    expect((await savedRun(page, "daily"))?.calls, `${name} skips and does not call`).toHaveLength(n + 1);
  }
});

test("somebody who has never played is told when to shoot, not how to draw", async ({ page }) => {
  const saved = await runBeforeLook();
  await resumeFrom(page, saved);
  await page.goto("/play/endless");
  expect(await nextTurn(page)).toBe("call");
  await byDock(page, saved.calls.length);
  await landed(page, "endless", saved.calls.length + 1);
  expect(await nextTurn(page)).toBe("call");
  await expect(mode(page, "pass")).toHaveAttribute("aria-pressed", "true");
  await expect(dock(page).getByText(fillCopy("bench.read.shoot")).or(dock(page).getByText(fillCopy("bench.read.rebound")))).toBeVisible();
  await expect(dock(page).getByText(fillCopy("bench.coach"))).toHaveCount(0);
});

test("a goal: the word, the scorer, the replay, the result; then Endless deals another power play", async ({ page }) => {
  const saved = await runBeforeGoal();
  await resumeFrom(page, saved);
  await slowTable(page);
  await page.goto("/play/endless");
  expect(await nextTurn(page)).toBe("call");
  await byDock(page, saved.calls.length);
  await landed(page, "endless", saved.calls.length + 1);

  const word = page.getByText(fillCopy("bench.goal"), { exact: true });
  const replay = page.getByText(fillCopy("bench.replay"), { exact: true });
  await expect(word, "not before it goes in").toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(word).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(replay).toBeVisible();
  await expect(word).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(await nextTurn(page)).toBe("over");
  await expect(replay).toHaveCount(0);
  await expect(dock(page).getByText(t("pause.end.goal"), { exact: true })).toBeVisible();
  await expect(page.getByRole("timer"), "the clock stops where the goal went in").not.toHaveText("0:00");

  await resultsKey(page).click();
  await expect(page).toHaveURL(/\/results\?mode=endless$/, { timeout: COLD_MS });
  await expect(page.getByRole("heading", { level: 1, name: t("results.banner.goal"), exact: true })).toBeVisible();
  await page.getByRole("link", { name: t("results.cta.again") }).click();
  await expect(page).toHaveURL(/\/play\/endless$/, { timeout: COLD_MS });
  await expect(startKey(page)).toBeVisible();
  const next = await savedRun(page, "endless");
  expect(next).toMatchObject({ mode: "endless", calls: [], ended: false });
  // The synthetic pool holds one scenario, so what differs is how it is dealt; the queue itself is unit-tested.
  expect(next?.seed).not.toBe(saved.seed);
});

/** Phones, a tablet, a desktop, and a phone held sideways. `beside`: the dock is a column next to the rink. */
const SIZES = [
  { width: 360, height: 740, beside: false }, { width: 390, height: 844, beside: false }, { width: 768, height: 1024, beside: false },
  { width: 1280, height: 800, beside: true }, { width: 844, height: 390, beside: true },
];
const MIN_RINK_PX = 200;

test("nothing sticks out sideways on any screen of a run, and the dock sits where the size says", async ({ page }) => {
  const home = page.viewportSize();
  if (home === null) throw new Error("no viewport");
  await tour(page, async (screen) => {
    for (const { beside, ...size } of SIZES) {
      const label = `${screen} at ${size.width}x${size.height}`;
      await page.setViewportSize(size);
      // The tags follow a frame or two behind the ice.
      await expect.poll(() => overflow(page), { message: label }).toEqual([]);
      const ice = await rink(page).boundingBox(), panel = await dock(page).boundingBox();
      if (ice === null || panel === null) throw new Error(`${label}: the rink or the dock is not on screen`);
      expect(ice.width >= MIN_RINK_PX && ice.height >= MIN_RINK_PX, `${label}: rink ${ice.width}x${ice.height}`).toBe(true);
      expect(Math.round(panel.y + panel.height), `${label}: the dock ends with the screen`).toBeLessThanOrEqual(size.height);
      if (beside) expect(panel.x, `${label}: beside`).toBeGreaterThanOrEqual(ice.x + ice.width - 1);
      else expect(panel.y, `${label}: under`).toBeGreaterThanOrEqual(ice.y + ice.height - 1);
    }
    await page.setViewportSize(home);
    await expect.poll(() => overflow(page), { message: `${screen} back at the phone` }).toEqual([]);
  });
});

/** The narrowest phone we size for, a common one, and a Pixel with Chrome's bars showing. */
const PHONES = [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 412, height: 780 }];

/** A key with a name on two lines and its chance under them. */
const TWO_LINES_PX = 70;
async function expectFits(page: Page, screen: string): Promise<void> {
  const home = page.viewportSize();
  if (home === null) throw new Error("no viewport");
  for (const size of PHONES) {
    await page.setViewportSize(size);
    await expect.poll(() => cutOff(page), { message: `${screen} at ${size.width}` }).toEqual([]);
    const tallest = await calls(page).evaluateAll((keys) => Math.max(0, ...keys.map((k) => k.getBoundingClientRect().height)));
    expect(tallest, `${screen} at ${size.width}: a name takes two lines at most`).toBeLessThanOrEqual(TWO_LINES_PX);
  }
  if (screen === "pass") await expect.poll(() => dock(page).evaluate((el) => el.scrollHeight - el.clientHeight), { message: "the pass board does not scroll on a Pixel" }).toBeLessThanOrEqual(1);
  await page.setViewportSize(home);
}

test("the longest names there are fit every key on a phone, whole", async ({ page }) => {
  await longNames(page);
  await tour(page, async (screen) => {
    if (screen === "pass") await expect(calls(page).filter({ hasText: /Hopkins|Larsson|Riemsdyk/ }).first()).toBeVisible();
    await expectFits(page, screen);
  });
});

test("and a rim to one of them, the longest call there is", async ({ page }) => {
  await longNames(page);
  await resumeFrom(page, await runAtRim());
  await page.goto("/play/endless");
  expect(await nextTurn(page)).toBe("call");
  await mode(page, "pass").click();
  await expect(page.locator('[data-call^="rim"]').first()).toBeVisible();
  await expectFits(page, "a rim");
});
