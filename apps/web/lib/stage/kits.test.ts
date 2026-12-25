import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { parseScenario } from "@powerplay/engine/schema.ts";
import { toScenarioView } from "../view.ts";
import { contrast, mix, rgb } from "./colour.ts";
import { kitsFor, PLAIN, type Dressing } from "./kits.ts";

const DIR = new URL("../../../../data-pipeline/data/export/scenarios/", import.meta.url);
const games = readdirSync(DIR).map((f) => {
  const sc = parseScenario(JSON.parse(readFileSync(new URL(f, DIR), "utf8")));
  assert.ok(sc.ok, f);
  return toScenarioView(sc.value);
});
const game = (pp: string, pk: string, season: number, home: "pp" | "pk" = "pp"): Dressing => ({ teams: { pp, pk }, season, home });

test("every power play in the game has both teams dressed, one in colour and one in white", () => {
  assert.ok(games.length > 400);
  for (const g of games) {
    const k = kitsFor(g);
    assert.notEqual(k, PLAIN, `${g.id}: ${g.teams.pp} or ${g.teams.pk} has no sweater`);
    const [home, road] = g.home === "pp" ? [k.you, k.kill] : [k.kill, k.you];
    assert.equal(road.base, "#FBFBF6");
    // 1.6 is gold against white (Nashville, Vegas), the closest pair there is; every other sweater is far darker.
    assert.ok(contrast(home.base, road.base) >= 1.6, `${g.id}: ${home.base}`);
    assert.ok(contrast(home.pants, home.helmet === home.pants ? road.helmet : road.base) >= 3, `${g.id}: pants`);
    for (const c of [k.you, k.kill]) assert.ok(contrast(c.number, c.base) >= 4.5, `${g.id}: number ${c.number} on ${c.base}`);
  }
});

test("the crowd leans to the home team, whoever you coach, with a few from out of town", () => {
  const near = (a: readonly number[], hex: string): boolean => Math.hypot(...rgb(hex).map((v, i) => v - (a[i] ?? 0))) < 90;
  for (const g of [game("PHI", "PIT", 2011), game("PIT", "PHI", 2011, "pk")]) {
    const { crowd } = kitsFor(g), home = crowd.filter((c) => near(c, "#F74902")).length;
    assert.ok(home >= 3 && home <= crowd.length / 2, `${home} of ${crowd.length} in orange`);
  }
  assert.deepEqual(kitsFor(game("PHI", "PIT", 2011)).crowd, kitsFor(game("PIT", "PHI", 2011, "pk")).crowd);
  assert.notDeepEqual(kitsFor(game("PHI", "PIT", 2011)).crowd, kitsFor(game("PHI", "PIT", 2011, "pk")).crowd);
  for (const g of games) for (const c of kitsFor(g).crowd) assert.ok(c.every((v) => v >= 0 && v <= 255), g.id);
});

test("a team wears what it wore that season, from the first game of it", () => {
  assert.notEqual(kitsFor(game("DAL", "DET", 2012)).you.base, kitsFor(game("DAL", "DET", 2013)).you.base);
  assert.equal(kitsFor(game("EDM", "FLA", 2016)).you.base, kitsFor(game("EDM", "FLA", 2025)).you.base);
  assert.notEqual(kitsFor(game("EDM", "FLA", 2021)).you.base, kitsFor(game("EDM", "FLA", 2025)).you.base);
});

test("two teams in the same red are still one red, one white", () => {
  const k = kitsFor(game("NJD", "CAR", 2011, "pk"));
  assert.equal(k.you.base, "#FBFBF6");
  assert.equal(k.kill.base, "#C8102E");
});

test("edge: a team, a season or a home side nobody knows puts both sides in the plain set", () => {
  for (const g of [game("XXX", "BOS", 2020), game("BOS", "XXX", 2020), game("VGK", "BOS", 2012), { teams: { pp: "BOS", pk: "NYR" } }, null]) assert.equal(kitsFor(g), PLAIN);
});

test("edge: mix stays inside its two colours and in six digits", () => {
  assert.equal(mix("#000000", "#0A0B0C", 0), "#000000");
  assert.equal(mix("#000000", "#0A0B0C", 1), "#0A0B0C");
  assert.equal(mix("#FFFFFF", "#000000", 0.5), "#808080");
});
