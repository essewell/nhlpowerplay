import { test } from "node:test";
import assert from "node:assert/strict";
import { nextTabIndex } from "../components/ui/logic.ts";
import { cx } from "../components/ui/cx.ts";
import { COPY } from "./copy.ts";
import { formatLegalDate, isProductionDeploy, SITE_CONFIG } from "./site.ts";

test("nextTabIndex: arrows wrap, Home and End jump", () => {
  assert.equal(nextTabIndex(0, "ArrowRight", 4), 1);
  assert.equal(nextTabIndex(3, "ArrowRight", 4), 0);
  assert.equal(nextTabIndex(0, "ArrowLeft", 4), 3);
  assert.equal(nextTabIndex(2, "Home", 4), 0);
  assert.equal(nextTabIndex(1, "End", 4), 3);
});

test("nextTabIndex: unhandled keys, empty list and bad index return null", () => {
  assert.equal(nextTabIndex(0, "Enter", 4), null);
  assert.equal(nextTabIndex(0, "ArrowRight", 0), null);
  assert.equal(nextTabIndex(4, "ArrowRight", 4), null);
  assert.equal(nextTabIndex(-1, "Home", 4), null);
  assert.equal(nextTabIndex(0.5, "Home", 4), null);
});

test("nextTabIndex: a single tab stays put", () => {
  assert.equal(nextTabIndex(0, "ArrowRight", 1), 0);
  assert.equal(nextTabIndex(0, "ArrowLeft", 1), 0);
});

test("cx drops falsy parts", () => {
  assert.equal(cx("a", false, null, undefined, "b"), "a b");
  assert.equal(cx(), "");
});

test("formatLegalDate: valid ISO formats, null/garbage give null", () => {
  assert.equal(formatLegalDate(null), null);
  assert.equal(formatLegalDate("not a date"), null);
  assert.equal(formatLegalDate("2026-13-45"), null);
  assert.match(formatLegalDate("2026-03-05") ?? "", /March/);
});

test("the legal pages carry a real date and no unfilled slot", () => {
  assert.notEqual(formatLegalDate(SITE_CONFIG.legalUpdated), null);
  const legal = Object.entries(COPY).filter(([k]) => /^(privacy|terms)\./.test(k));
  assert.ok(legal.length > 20);
  for (const [k, v] of legal) assert.deepEqual(v.match(/\{\w+\}/g), k.endsWith(".updated") ? ["{date}"] : null, k);
});

test("isProductionDeploy matches next.config.ts: only unset or production indexes", () => {
  assert.equal(isProductionDeploy({}), true);
  assert.equal(isProductionDeploy({ CONTEXT: "production" }), true);
  assert.equal(isProductionDeploy({ CONTEXT: "deploy-preview" }), false);
  assert.equal(isProductionDeploy({ CONTEXT: "branch-deploy" }), false);
  assert.equal(isProductionDeploy({ CONTEXT: "dev" }), false);
});
