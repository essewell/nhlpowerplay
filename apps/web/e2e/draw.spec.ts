/** Drawing a play on the ice: by thumb on a phone and by mouse on a desktop, with everybody moving and something to do at the end. */
import { expect, test } from "@playwright/test";
import { fillCopy } from "../lib/play/strings.ts";
import { calls, dock, drawByThumb, drawnKey, inside, landed, menOnPage, mode, nextStep, resumedLine, rink, RUN_TIMEOUT_MS, savedRun, toDecision } from "./bench.ts";

test.beforeEach(() => { test.setTimeout(RUN_TIMEOUT_MS); });

test("by thumb: two men drawn, a pass at the end, and it runs; the page never scrolls and drawing is never a call", async ({ page }) => {
  const n = await toDecision(page);
  await mode(page, "skate").tap();
  await expect(dock(page).getByText(fillCopy("bench.read.draw"))).toBeVisible();
  const [carrier, mate] = await menOnPage(page);
  if (carrier === undefined || mate === undefined) throw new Error("nobody on the ice");
  await drawByThumb(page, carrier, await inside(page, carrier));
  await expect(drawnKey(page)).toBeVisible();
  await expect(calls(page), "one play to run").toHaveCount(1);
  await drawByThumb(page, mate, await inside(page, mate, 0.4));
  expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);
  expect((await savedRun(page, "daily"))?.calls).toHaveLength(n);

  await dock(page).locator('[data-pick="pass"]').tap();
  const to = dock(page).getByRole("radiogroup", { name: fillCopy("bench.then.to"), exact: true });
  await to.getByRole("radio").last().tap();
  // A Pixel with Chrome's bars showing: everything a drawn play needs fits without scrolling.
  const phone = page.viewportSize();
  await page.setViewportSize({ width: 412, height: 780 });
  await expect.poll(() => dock(page).evaluate((el) => el.scrollHeight - el.clientHeight), { message: "the dock does not scroll" }).toBeLessThanOrEqual(1);
  if (phone !== null) await page.setViewportSize(phone);
  const picked = await to.getByRole("radio", { checked: true }).getAttribute("data-pick");
  await drawnKey(page).tap();
  await landed(page, "daily", n + 1);
  const call = (await savedRun(page, "daily"))?.calls[n];
  expect(call).toMatchObject({ type: "move", then: { type: "pass", to: Number(picked) } });
  expect(call?.type === "move" ? call.lines.map((l) => l.id) : []).toEqual([carrier.id, mate.id]);
});

test("by thumb: a give-and-go off the man you pick, and it fits a phone", async ({ page }) => {
  const n = await toDecision(page);
  await mode(page, "skate").tap();
  const [carrier, mate] = await menOnPage(page);
  if (carrier === undefined || mate === undefined) throw new Error("nobody on the ice");
  const give = dock(page).locator('[data-pick="give_and_go"]');
  await drawByThumb(page, mate, await inside(page, mate, 0.4));
  await expect(drawnKey(page)).toBeVisible();
  await expect(give, "only when he cuts himself").toHaveCount(0);
  await drawByThumb(page, carrier, await inside(page, carrier));
  await give.tap();
  const off = dock(page).getByRole("radiogroup", { name: fillCopy("bench.then.off"), exact: true });
  await off.locator(`[data-pick="${mate.id}"]`).tap();
  await expect(off.getByRole("radio", { checked: true })).toHaveAttribute("data-pick", String(mate.id));
  const phone = page.viewportSize();
  await page.setViewportSize({ width: 412, height: 780 });
  await expect.poll(() => dock(page).evaluate((el) => el.scrollHeight - el.clientHeight), { message: "the dock does not scroll" }).toBeLessThanOrEqual(1);
  if (phone !== null) await page.setViewportSize(phone);
  await drawnKey(page).tap();
  await landed(page, "daily", n + 1);
  expect((await savedRun(page, "daily"))?.calls[n]).toMatchObject({ type: "move", then: { type: "give_and_go", to: mate.id } });
});

test("a run you come back to says it was picked up, then says you can draw as soon as you press Skate", async ({ page }) => {
  await toDecision(page);
  await page.reload();
  await expect(resumedLine(page)).toBeVisible();
  await mode(page, "skate").tap();
  await expect(dock(page).getByText(fillCopy("bench.read.draw"))).toBeVisible();
  await expect(resumedLine(page)).toHaveCount(0);
});

test("taps draw too: open ice sends him there, a teammate is a pass, and the spots in the dock still skate at once", async ({ page }) => {
  const n = await toDecision(page);
  await mode(page, "skate").tap();
  const [carrier, , mate] = await menOnPage(page);
  if (carrier === undefined || mate === undefined) throw new Error("nobody on the ice");
  // Beside him, toward the middle: past a thumb's reach of the man himself, and short of the next one.
  const middle = (page.viewportSize()?.width ?? 0) / 2, STEP_PX = 65;
  await page.touchscreen.tap(carrier.x + (carrier.x < middle - 1 ? STEP_PX : -STEP_PX), carrier.y);
  await expect(drawnKey(page)).toBeVisible();
  await page.touchscreen.tap(mate.x, mate.y - 12);
  await expect(dock(page).locator('[data-pick="pass"]')).toHaveAttribute("aria-checked", "true");
  await expect(dock(page).locator(`[data-pick="${mate.id}"]`)).toHaveAttribute("aria-checked", "true");
  await page.locator("[data-clear]").tap();
  await expect(drawnKey(page)).toHaveCount(0);
  await expect(page.locator("[data-tag]"), "the ice is for drawing").toHaveCount(0);
  await calls(page).first().tap();
  await landed(page, "daily", n + 1);
  expect((await savedRun(page, "daily"))?.calls[n]?.type).toBe("skate");
});

test("nobody has to find the button: dragging a man on the first board draws", async ({ page }) => {
  await toDecision(page);
  await expect(page.getByText(fillCopy("bench.coach")), "shown how, the first time").toBeVisible();
  const [carrier] = await menOnPage(page);
  if (carrier === undefined) throw new Error("nobody on the ice");
  await drawByThumb(page, carrier, await inside(page, carrier));
  await expect(drawnKey(page)).toBeVisible();
  await page.locator("[data-clear]").tap();
  await mode(page, "pass").tap();
  await expect(page.getByText(fillCopy("bench.coach")), "and not again").toHaveCount(0);
});

test("by thumb: skate here, pass to him, he skates and shoots, and it fits a phone", async ({ page }) => {
  const n = await toDecision(page);
  const [carrier] = await menOnPage(page);
  if (carrier === undefined) throw new Error("nobody on the ice");
  const next = page.locator("[data-next-step]");
  await drawByThumb(page, carrier, await inside(page, carrier, 0.3));
  await expect(next, "only a pass can be followed").toBeDisabled();
  await dock(page).locator('[data-pick="pass"]').tap();
  const to = Number(await dock(page).getByRole("radiogroup", { name: fillCopy("bench.then.to"), exact: true }).getByRole("radio", { checked: true }).getAttribute("data-pick"));
  await nextStep(page);
  // Nobody new is drawn: undo goes back into the first step, and on again.
  await page.locator("[data-undo]").tap();
  await expect(dock(page).locator('[data-pick="pass"]')).toHaveAttribute("aria-checked", "true");
  await nextStep(page);
  await dock(page).locator('[data-pick="shoot"]').tap();
  const phone = page.viewportSize();
  await page.setViewportSize({ width: 412, height: 780 });
  await expect.poll(() => dock(page).evaluate((el) => el.scrollHeight - el.clientHeight), { message: "the dock does not scroll" }).toBeLessThanOrEqual(1);
  if (phone !== null) await page.setViewportSize(phone);
  await drawnKey(page).tap();
  await landed(page, "daily", n + 1);
  expect((await savedRun(page, "daily"))?.calls[n]).toMatchObject({ type: "move", lines: [{ id: carrier.id }], then: { type: "pass", to }, more: [{ then: { type: "shoot" } }] });
});

test("by mouse on a desktop: draw, undo, draw again, run it with the 1 key", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const n = await toDecision(page);
  await page.keyboard.press("k");
  await expect(mode(page, "skate")).toHaveAttribute("aria-pressed", "true");
  const [carrier] = await menOnPage(page);
  if (carrier === undefined) throw new Error("nobody on the ice");
  const to = await inside(page, carrier, 0.4);
  const draw = async (): Promise<void> => {
    await page.mouse.move(carrier.x, carrier.y);
    await page.mouse.down();
    await page.mouse.move((carrier.x + to.x) / 2, (carrier.y + to.y) / 2, { steps: 5 });
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
  };
  await draw();
  await expect(drawnKey(page)).toBeVisible();
  await page.locator("[data-undo]").click();
  await expect(drawnKey(page)).toHaveCount(0);
  await draw();
  await expect(drawnKey(page)).toBeVisible();
  expect(await drawnKey(page).locator(".truncate").evaluateAll((all) => all.every((el) => el.scrollWidth <= el.clientWidth)), "nothing on the key is cut off").toBe(true);
  expect((await savedRun(page, "daily"))?.calls).toHaveLength(n);
  await page.keyboard.press("1");
  await landed(page, "daily", n + 1);
  expect((await savedRun(page, "daily"))?.calls[n]?.type).toBe("move");
  await expect(rink(page)).toBeVisible();
});
