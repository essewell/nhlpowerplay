/**
 * Playing the game from a test: what the play screen is waiting for, the three ways to make a call (dock, ice,
 * keyboard) and a tour of every board. The saved run in localStorage is the count of calls made, so a test never
 * mistakes a slow answer for a new pause. Runs in the Playwright runner (node), not the browser.
 */
import { expect, type Locator, type Page } from "@playwright/test";
import { applyCall, initRun, legalCalls, replay } from "@powerplay/engine/sim.ts";
import type { Call, RunState } from "@powerplay/engine/sim-types.ts";
import type { Mode, RunSnapshot } from "../lib/contracts.ts";
import { t } from "../lib/copy.ts";
import { V1_LOAD_OPTS } from "../lib/data.ts";
import { boardFor, FRESH_SETUP, goodLook, lastShot, modeCounts, MODES4, type Mode4 } from "../lib/play/choices.ts";
import { fillCopy } from "../lib/play/strings.ts";
import { RUN_VERSION, STORAGE_KEYS, type StoredRun } from "../lib/run/persistence.ts";
import { makeView, project } from "../lib/stage/camera.ts";
import { stationFor } from "../lib/stage/choreo.ts";
import { layoutOf } from "../lib/stage/layout.ts";
import { cameraFor } from "../lib/stage/stations.ts";
import { fixtureSource, SCENARIO_A } from "../lib/testing/fixtures.ts";
import { snapshotOf } from "../lib/testing/pauses.ts";

/** Far more calls than a two-minute power play has room for. */
const MAX_CALLS = 80;
/** One call: the worker grades it, then the table plays it out. */
const TURN_MS = 30_000;
const POLL_MS = 50;
/** Characters of visible page text shown in a failure message. */
const TEXT_CHARS = 700;
/** A whole run on a cold `next dev`. */
export const RUN_TIMEOUT_MS = 180_000;
/** The first visit to a page: `next dev` compiles it then. */
export const COLD_MS = 30_000;

export const dock = (page: Page): Locator => page.getByRole("region", { name: fillCopy("play.sheet.aria") });
export const rink = (page: Page): Locator => page.getByRole("img", { name: fillCopy("bench.stage.aria") });
export const calls = (page: Page): Locator => page.locator("[data-call]:enabled");
export const mode = (page: Page, m: Mode4): Locator => page.locator(`[data-mode="${m}"]`);
export const skipKey = (page: Page): Locator => page.getByRole("button", { name: fillCopy("bench.skip"), exact: true });
export const startKey = (page: Page): Locator => page.getByRole("button", { name: fillCopy("bench.start"), exact: true });
export const resultsKey = (page: Page): Locator => page.getByRole("link", { name: fillCopy("bench.results"), exact: true });
export const isPlaying = (page: Page): Promise<boolean> => page.locator('section[aria-busy="true"]').isVisible();

export async function savedRun(page: Page, m: Mode): Promise<StoredRun | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEYS.run(m));
  return raw === null ? null : JSON.parse(raw) as StoredRun;
}

async function visibleText(page: Page): Promise<string> {
  const text = await page.locator("body").innerText().catch(() => "(page not readable)");
  return text.replace(/\s+/g, " ").slice(0, TEXT_CHARS);
}

/** Wait until the table is at rest: a call is wanted, or the power play is over. `skip` jumps to the end of each play. */
export async function nextTurn(page: Page, skip = true): Promise<"call" | "over"> {
  const deadline = Date.now() + TURN_MS;
  let seen: "call" | "over" | null = null;
  while (Date.now() < deadline) {
    if (await isPlaying(page)) { seen = null; if (skip) await page.keyboard.press("Escape"); }
    else {
      const now = await resultsKey(page).isVisible() ? "over" : await calls(page).first().isVisible() ? "call" : null;
      // Twice in a row: a new pause is on the page for a frame before its play starts.
      if (now !== null && now === seen) return now;
      seen = now;
    }
    await page.waitForTimeout(POLL_MS);
  }
  throw new Error(`Neither a call nor the end after ${TURN_MS} ms (${page.url()}). Visible text: ${await visibleText(page)}`);
}

/** The nth call has been applied and saved, and the screen has had two frames to start playing it. */
export async function landed(page: Page, m: Mode, n: number): Promise<void> {
  await expect.poll(async () => (await savedRun(page, m))?.calls.length, { timeout: TURN_MS, message: `call ${n} is saved` }).toBe(n);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

export const isDecision = (page: Page): Promise<boolean> => mode(page, "pass").isVisible();
/** Call n of a run goes round the four modes; a mode with nothing on offer falls back to a pass. */
const modeAt = (n: number): Mode4 => MODES4[n % MODES4.length] ?? "pass";
async function chooseMode(page: Page, n: number, choose: (m: Mode4) => Promise<void>): Promise<void> {
  if (!(await isDecision(page))) return;
  const m = await mode(page, modeAt(n)).isEnabled() ? modeAt(n) : "pass";
  await choose(m);
  await expect(mode(page, m)).toHaveAttribute("aria-pressed", "true");
}

export type MakeCall = (page: Page, n: number) => Promise<void>;
export const byDock: MakeCall = async (page, n) => {
  await chooseMode(page, n, (m) => mode(page, m).click());
  await calls(page).first().click();
};
export const onTheIce: MakeCall = async (page, n) => {
  await chooseMode(page, n, (m) => mode(page, m).tap());
  // The draw board has nothing to hit until something is drawn: a tap on open ice sends the man with the puck there.
  if (await isDecision(page) && await mode(page, "skate").getAttribute("aria-pressed") === "true") {
    const [carrier] = await menOnPage(page);
    if (carrier === undefined) throw new Error("nobody has the puck");
    await drawByThumb(page, carrier, await inside(page, carrier, 0.3));
  }
  await page.locator("[data-tag]").first().tap();
};
const MODE_KEY = { pass: "p", skate: "k", shoot: "s", set_play: "t" } as const;
export const byKeyboard: MakeCall = async (page, n) => {
  await chooseMode(page, n, (m) => page.keyboard.press(MODE_KEY[m]));
  await page.keyboard.press("1");
};

/** From the current pause to the horn. Returns how many calls the whole run took. */
export async function playOut(page: Page, m: Mode, make: MakeCall, o: { from?: number; skip?: boolean } = {}): Promise<number> {
  for (let n = o.from ?? 0; n < MAX_CALLS; n++) {
    if (await nextTurn(page, o.skip) === "over") return n;
    await make(page, n);
    await landed(page, m, n + 1);
  }
  throw new Error(`Still playing after ${MAX_CALLS} calls. Visible text: ${await visibleText(page)}`);
}

export async function startDaily(page: Page): Promise<void> {
  await page.goto("/play/daily");
  await startKey(page).click();
  await expect(startKey(page)).toHaveCount(0);
}

/** Make calls until the man with the puck has all four kinds to choose from. Returns how many it took. */
export async function toDecision(page: Page): Promise<number> {
  await startDaily(page);
  for (let n = 0; ; n++) {
    expect(await nextTurn(page), "a decision comes before the horn").toBe("call");
    if (await isDecision(page)) return n;
    await byDock(page, n);
    await landed(page, "daily", n + 1);
  }
}

/** Where your men stand on the page at this pause of the Daily, the man with the puck first. */
export async function menOnPage(page: Page): Promise<{ id: number; x: number; y: number }[]> {
  const run = await savedRun(page, "daily"), box = await rink(page).boundingBox();
  if (run === null || box === null) throw new Error("no run on screen");
  const loaded = await fixtureSource().runInput(run.scenarioId, { ...V1_LOAD_OPTS, formation: run.formation });
  if (!loaded.ok) throw new Error(loaded.error);
  const state = replay({ ...loaded.value.loaded.input, seed: run.seed }, run.calls);
  if (!state.ok) throw new Error(state.error);
  const l = layoutOf(state.value), vp = { w: box.width, h: box.height };
  const view = makeView(cameraFor(stationFor(state.value, (l.carrier === null ? undefined : l.men.get(l.carrier)) ?? l.puck), vp), vp);
  return [...l.men].map(([id, m]) => { const p = project(view, m.x, m.y); return { id, x: box.x + p.x, y: box.y + p.y }; })
    .sort((a, b) => Number(b.id === l.carrier) - Number(a.id === l.carrier));
}

interface At { x: number; y: number }
const DRAG_STEPS = 12;
/** One finger down, along and up, as the browser itself would see it: it decides whether that scrolls the page. */
export async function drawByThumb(page: Page, from: At, to: At): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", p?: At) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p === undefined ? [] : [{ x: p.x, y: p.y }] });
  await send("touchStart", from);
  for (let i = 1; i <= DRAG_STEPS; i++) await send("touchMove", { x: from.x + ((to.x - from.x) * i) / DRAG_STEPS, y: from.y + ((to.y - from.y) * i) / DRAG_STEPS });
  await send("touchEnd");
  await cdp.detach();
}
/** A point part of the way from a man to the middle of the zone: always ice he can skate to. */
export async function inside(page: Page, p: At, share = 0.5): Promise<At> {
  const box = await rink(page).boundingBox();
  if (box === null) throw new Error("no rink");
  return { x: p.x + (box.x + box.width / 2 - p.x) * share + 6, y: p.y + (box.y + box.height * 0.6 - p.y) * share + 6 };
}
/** Go on from the pass at the end of the step on the ice. The table walks through it first; this skips to the end of that. */
export async function nextStep(page: Page): Promise<void> {
  const steps = page.getByRole("list", { name: fillCopy("bench.steps.aria") }).getByRole("listitem"), n = await steps.count();
  await page.locator("[data-next-step]").click();
  await expect(steps).toHaveCount(n + 1);
  await expect(async () => { await page.keyboard.press(" "); await expect(drawnKey(page)).toBeEnabled({ timeout: 200 }); }).toPass();
}
export const drawnKey = (page: Page): Locator => page.locator('[data-call="drawn"]');

/** Slow the table (not the page) right down, so a play stays on screen until something skips it. Call before goto. */
export async function slowTable(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const SLOWER = 50;
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => frame((now) => f(now / SLOWER));
  });
}

/** Play the Daily and stop once at every kind of screen it shows, with nothing moving. Returns the screens in order. */
export async function tour(page: Page, check: (screen: string) => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const once = async (screen: string): Promise<void> => {
    if (seen.includes(screen)) return;
    seen.push(screen);
    await check(screen);
  };
  await slowTable(page);
  await page.goto("/play/daily");
  await startKey(page).waitFor();
  await once("intro");
  await startKey(page).click();
  await playOut(page, "daily", async (p, n) => {
    if (await isDecision(p)) {
      for (const m of MODES4) {
        if (seen.includes(m) || !(await mode(p, m).isEnabled())) continue;
        await mode(p, m).click();
        await expect(m === "skate" ? p.getByText(fillCopy("bench.read.draw")) : p.locator("[data-tag]").first()).toBeVisible();
        await once(m);
        if (m !== "skate") continue;
        for (const man of (await menOnPage(p)).slice(0, 2)) await drawByThumb(p, man, await inside(p, man));
        await expect(drawnKey(p)).toBeVisible();
        await once("drawn");
        await dock(p).locator('[data-pick="give_and_go"]').click();
        await once("give and go");
        await dock(p).locator('[data-pick="pass"]').click();
        await nextStep(p);
        await once("second step");
        await p.locator("[data-clear]").click();
      }
    } else await once(await dock(p).getByRole("heading", { level: 2 }).innerText());
    await byDock(p, n);
    await landed(p, "daily", n + 1);
    await expect(skipKey(p)).toBeVisible();
    await once("playing");
  });
  await once("over");
  expect(seen, "the tour saw the screens every run has").toEqual(expect.arrayContaining(["intro", fillCopy("bench.draw"), ...MODES4, "drawn", "give and go", "second step", "playing", "over"]));
  return seen;
}

const MAX_SEEDS = 500;
/**
 * An Endless run that has come to a pause you want, found by playing seeds through the engine with the same calls byDock
 * makes. `stop` sees the pause and what byDock's next call would lead to. Open /play/endless with it in localStorage.
 */
async function runTo(stop: (snap: RunSnapshot, next: RunState) => boolean): Promise<StoredRun> {
  const loaded = await fixtureSource().runInput(SCENARIO_A, V1_LOAD_OPTS);
  if (!loaded.ok) throw new Error(loaded.error);
  for (let seed = 1; seed <= MAX_SEEDS; seed++) {
    const input = { ...loaded.value.loaded.input, seed };
    const first = initRun(input);
    if (!first.ok) throw new Error(first.error);
    let state = first.value;
    const made: Call[] = [];
    while (state.phase.kind !== "ended") {
      const legal = legalCalls(state, input);
      if (!legal.ok) throw new Error(legal.error);
      const snap = snapshotOf(input, state, legal.value);
      const m = modeCounts(snap)[modeAt(made.length)] > 0 ? modeAt(made.length) : "pass";
      const call = boardFor(snap, { ...FRESH_SETUP, mode: m })?.choices[0]?.call;
      if (call === undefined) throw new Error(`seed ${seed}: nothing to call`);
      const next = applyCall(state, input, call, state.callCount);
      if (!next.ok) throw new Error(next.error);
      if (stop(snap, next.value)) {
        return { v: RUN_VERSION, mode: "endless", date: null, scenarioId: SCENARIO_A, seed, formation: V1_LOAD_OPTS.formation, calls: made, ended: false };
      }
      made.push(call);
      state = next.value;
    }
  }
  throw new Error(`no such pause in ${MAX_SEEDS} seeds`);
}
/** One call short of a goal that ends it: make call number `calls.length`, and it goes in. */
export const runBeforeGoal = (): Promise<StoredRun> => runTo((snap, next) => next.phase.kind === "ended" && next.score.pp > snap.state.score.pp);
/** One call short of a pause where the bench says to shoot. */
export const runBeforeLook = (): Promise<StoredRun> => runTo((snap, next) => {
  if (next.phase.kind !== "decision") return false;
  const legal = legalCalls(next, snap.input);
  if (!legal.ok) throw new Error(legal.error);
  const then = snapshotOf(snap.input, next, legal.value);
  return goodLook(then) && !lastShot(then);
});
/** At a pause with a rim on offer. */
export const runAtRim = (): Promise<StoredRun> => runTo((snap) => snap.options.some((o) => o.call.type === "pass" && o.call.rim === true));

/** Put a run in localStorage before the page loads, unless the page has already saved its own. */
export async function resumeFrom(page: Page, run: StoredRun): Promise<void> {
  await page.addInitScript(([key, value]) => {
    if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value);
  }, [STORAGE_KEYS.run(run.mode), JSON.stringify(run)] as const);
}

/** Everything that sticks out of the frame sideways, or hides under the dock's edge. Empty is good. */
export function overflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const root = document.documentElement;
    const width = root.clientWidth;
    if (root.scrollWidth > width) out.push(`page: ${root.scrollWidth} in ${width}`);
    for (const el of Array.from(document.querySelectorAll("main section, main header"))) {
      if (el.scrollWidth > el.clientWidth + 1) out.push(`${el.tagName.toLowerCase()}: ${el.scrollWidth} in ${el.clientWidth}`);
    }
    for (const el of Array.from(document.querySelectorAll("main a, main button, main p, main h2, main canvas"))) {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (r.left < -0.5 || r.right > width + 0.5) out.push(`${el.tagName.toLowerCase()}[${(el.textContent ?? "").trim().slice(0, 30)}]: ${Math.round(r.left)}..${Math.round(r.right)} in ${width}`);
    }
    return out;
  });
}

/** The widest names in the real data, so a key that holds these holds them all. */
const LONG_NAMES = ["Nugent-Hopkins", "Ekman-Larsson", "van Riemsdyk", "Khusnutdinov", "Bouwmeester", "Marchessault"];
/** Give the power play the longest names there are. Call before goto. */
export async function longNames(page: Page): Promise<void> {
  await page.route("**/scenarios/*.json", async (route) => {
    const res = await route.fetch(), scenario = await res.json();
    scenario.pp.skaters.forEach((k: { last: string }, i: number) => { k.last = LONG_NAMES[i % LONG_NAMES.length] ?? k.last; });
    await route.fulfill({ response: res, json: scenario });
  });
}

/** Words in the dock that do not fit where they stand: cut off with an ellipsis, or sticking out of their key. */
export const cutOff = (page: Page): Promise<string[]> => dock(page).evaluate((root) => {
  const out: string[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("button, li, .truncate"))) {
    if (el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1) out.push(`${el.innerText.trim().replace(/\s+/g, " ")}: ${el.scrollWidth} in ${el.clientWidth}`);
  }
  return out;
});

export const resumedLine = (page: Page): Locator => dock(page).getByText(t("pause.resume.banner"));
