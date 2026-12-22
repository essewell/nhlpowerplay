import assert from "node:assert/strict";
import test from "node:test";
import { cleanName } from "./names.ts";

const shown = (raw: unknown): string => { const r = cleanName(raw); return r.ok ? r.name : `(${r.problem})`; };

test("ordinary names go up as typed, tidied", () => {
  for (const [raw, want] of [
    ["Emmett", "Emmett"], ["  Two   Way  ", "Two Way"], ["O'Brien-Smith", "O'Brien-Smith"], ["bench_99", "bench_99"], ["Zoë", "Zoë"],
    ["李小龙", "李小龙"], ["Björn 5", "Björn 5"], ["１２３ｱ", "123ア"], ["Ａce", "Ace"], ["अनिल", "अनिल"],
  ] as const) assert.equal(shown(raw), want);
});

test("innocent names that contain a rude word are fine", () => {
  for (const n of ["Scunthorpe", "Hancock", "Grapes", "Therapist", "Nazir", "Slutsky", "Ishita", "Supaporn", "Dick", "Swank", "Night Shift", "Canal", "Cockburn", "Raccoon"]) assert.equal(shown(n), n);
});

test("rude names are refused, spelled out, spaced out, stretched, in digits or in accents", () => {
  const rot = (s: string): string => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 84) % 26) + 97));
  for (const n of ["shpx", "Shpx lbh".toLowerCase(), "s h p x", "s-h-p-x", "shhhpx", "fu1g", "phag", "ovt phag", "avttre", "uvgyre"]) assert.equal(shown(rot(n)), "(rude)", n);
  assert.equal(shown(rot("shpx").replace("u", "ü")), "(rude)");
  assert.equal(shown(rot("fuvg").replace("i", "1")), "(rude)");
});

test("edge: too short, too long, not a string, only spaces, only punctuation", () => {
  assert.equal(shown("A"), "(short)");
  assert.equal(shown("   "), "(short)");
  assert.equal(shown(undefined), "(short)");
  assert.equal(shown({ length: 5 }), "(short)");
  assert.equal(shown("a".repeat(16)), "a".repeat(16));
  assert.equal(shown("a".repeat(17)), "(long)");
  assert.equal(shown("a".repeat(100_000)), "(long)");
  assert.equal(shown("--"), "(letters)");
});

test("edge: markup, links, control and direction characters, emoji and stacked marks never reach the board", () => {
  for (const n of ["<b>hi</b>", "a.com", "x/y", "a\u0000b", "a\u202Eb", "a\u200Bb", "ok 😀", "a&amp;b", `Z${"\u0301".repeat(6)}a`]) assert.equal(shown(n), "(letters)", JSON.stringify(n));
  assert.equal(shown("a\nb"), "a b");
});
