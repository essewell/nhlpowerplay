import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COPY, hasCopy, ordinal, pctValue, periodOrdinal, rawCopy, spotName, t } from "./copy.ts";
import { OZ_SPOTS } from "@powerplay/engine/constants.ts";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const COPY_MD = read("../../../docs/COPY.md");

/** Every `| key | copy |` row of docs/COPY.md. */
function parseCopyMd(md: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of md.split(/\r?\n/)) {
    const m = /^\| ([A-Za-z][\w.]*) \| (.*) \|$/.exec(line);
    if (m?.[1] && m[2] !== undefined && m[1] !== "Key") out.set(m[1], m[2].replaceAll("&#124;", "|"));
  }
  return out;
}

test("docs/COPY.md and COPY hold the same keys with the same text", () => {
  assert.deepEqual([...parseCopyMd(COPY_MD)], Object.entries(COPY));
});

/** Wording the bench still owns (components/play); it is replaced together with those screens. */
const BENCH = /^(pause|shot|faceoff|entry|celebrate|skate|setplay|tag|spot)\./;

test("voice: no middle dots, arrows or exclamation marks outside the bench", () => {
  const bad = Object.entries(COPY).filter(([k, v]) => !BENCH.test(k) && /[·→←!]/.test(v)).map(([k]) => k);
  assert.deepEqual(bad, []);
});

test("the dropped \"looks like\" idea is gone", () => {
  assert.deepEqual(Object.entries(COPY).filter(([k, v]) => /looksLike/.test(k) || /looks like \{/.test(v)), []);
});

test("no digit-percent figures or four-digit years inside copy values (templates only)", () => {
  const bad: string[] = [];
  for (const [key, value] of Object.entries(COPY)) {
    if (/\d+(\.\d+)?\s*%/.test(value) || /\b(19|20)\d{2}\b/.test(value)) bad.push(`${key}: ${value}`);
  }
  assert.deepEqual(bad, []);
});

test("no emoji in copy (the share text's grade row lives in results-logic)", () => {
  const bad = Object.entries(COPY).filter(([, v]) => /\p{Extended_Pictographic}/u.test(v)).map(([k]) => k);
  assert.deepEqual(bad, []);
});

test("t: interpolates {vars}, numbers included, repeated placeholders all replaced", () => {
  assert.equal(t("home.daily.played", { h: 3, m: 7 }), "You've had your shift. The next one drops in 3h 7m.");
  assert.equal(t("shot.targets", { side: "glove" }), "Top left · glove · Top right · glove · Low blocker · 5-hole · Low glove");
  assert.equal(t("app.name"), "PowerPlay");
});

test("t: percent templates take pctValue (engine pct without the sign)", () => {
  assert.equal(t("pause.pass.row.pct", { pct: pctValue(0.123) }), "12% connects");
  assert.equal(t("pause.skate.row.pct", { pct: pctValue(0.001) }), "<1% keeps puck");
  assert.equal(pctValue(Number.NaN), "n/a");
  assert.equal(pctValue(1), "100");
  assert.equal(pctValue(0), "<1");
});

test("t: unknown key throws outside production, returns the key in production", () => {
  assert.throws(() => t("no.such.key" as never), /unknown key/);
  assert.throws(() => rawCopy("no.such.key" as never), /unknown key/);
  const prev = process.env.NODE_ENV;
  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  try {
    assert.equal(t("no.such.key" as never), "no.such.key");
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = prev;
  }
});

test("t: missing variable throws outside production, keeps the placeholder in production", () => {
  assert.throws(() => t("film.position", { n: 1 }), /needs variable "total"/);
  const prev = process.env.NODE_ENV;
  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  try {
    assert.equal(t("film.position", { n: 1 }), "Call 1 of {total}");
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = prev;
  }
});

test("t: empty-string and zero variable values are used, not treated as missing", () => {
  assert.equal(t("film.position", { n: 0, total: 0 }), "Call 0 of 0");
  assert.equal(t("pause.pass.row.title", { lastName: "" }), "");
});

test("t: extra vars are ignored; vars containing braces are not re-expanded", () => {
  assert.equal(t("home.streak", { n: "{n}", unused: 1 }), "{n}-day streak");
});

test("hasCopy guards data-driven keys", () => {
  assert.equal(hasCopy("app.name"), true);
  assert.equal(hasCopy("spot.slot"), true);
  assert.equal(hasCopy("toString"), false);
  assert.equal(hasCopy("__proto__"), false);
});

test("spotName covers all 14 engine spots with distinct display names", () => {
  const names = (Object.keys(OZ_SPOTS) as Array<keyof typeof OZ_SPOTS>).map((s) => spotName(s));
  assert.equal(names.length, 14);
  assert.equal(new Set(names).size, 14);
  assert.equal(spotName("point_left"), "Left point");
});

test("periodOrdinal: regulation, overtime and multi-overtime; rejects bad input", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(periodOrdinal), ["1st", "2nd", "3rd", "OT", "2OT", "3OT"]);
  for (const bad of [0, -1, 1.5, Number.NaN]) assert.throws(() => periodOrdinal(bad), /invalid period/);
});

test("ordinal: endings, the teens, rounding and bad input", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 11, 12, 13, 21, 78, 100, 101, 111].map(ordinal),
    ["0th", "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "78th", "100th", "101st", "111th"]);
  assert.equal(ordinal(92.6), "93rd");
  assert.equal(ordinal(Number.NaN), "n/a");
});

test("meta titles stay inside search-result limits", () => {
  assert.ok(COPY["meta.title.home"].length <= 60);
  assert.ok(COPY["meta.description"].length <= 160);
  assert.ok(COPY["meta.title.page"].includes("{pageName}"));
});
