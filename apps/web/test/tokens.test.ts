import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GRADE_FACE } from "../lib/share/grade-art.ts";
import { THEME_COLOR } from "../lib/site.ts";
import { PAINT } from "../lib/stage/paint.ts";
import { compareTokens, contrast, kebab, paintTokens, parseCssAliases, parseCssColors } from "./design-tokens.ts";

const css = readFileSync(fileURLToPath(new URL("../app/globals.css", import.meta.url)), "utf8");
const colors = parseCssColors(css);
const paint = paintTokens(PAINT, GRADE_FACE);

test("every colour in globals.css is the rink's own paint, same name and hex", () => {
  assert.ok(colors.size >= 20, `expected the full palette, got ${colors.size}`);
  assert.deepEqual(compareTokens(paint, colors), []);
});

test("every alias points at a colour that exists", () => {
  for (const [name, target] of parseCssAliases(css)) assert.ok(colors.has(target), `--color-${name} -> --color-${target}`);
});

test("the browser theme colour is the room", () => assert.equal(THEME_COLOR, PAINT.room));

test("text pairs used on the page pass WCAG AA (4.5:1)", () => {
  const pairs: [string, string][] = [
    ["board", "room"], ["board", "room-lit"], ["board", "room-deep"], ["steel", "room"], ["steel", "room-lit"],
    ["steel", "room-deep"], ["steel", "casing"], ["kick", "room"], ["kick", "room-deep"], ["ink", "kick"], ["ink", "board"], ["line", "board"],
    ["board", "kill"], ["board", "blue"],
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrast(colors.get(fg) ?? "", colors.get(bg) ?? "");
    assert.ok(ratio >= 4.5, `${fg} on ${bg} is ${ratio.toFixed(2)}`);
  }
});

test("edge: a drifted hex and an invented colour are both reported", () => {
  const bad = parseCssColors("--color-room: #000000;\n--color-teal: #00FFFF;");
  assert.deepEqual(compareTokens(paint, bad), ["--color-room is #000000, the paint is #122C86", "--color-teal is not a paint"]);
});

test("edge: hex comparison ignores case; CRLF and non-colour vars are skipped", () => {
  const t = parseCssColors("  --radius-part: 4px;\r\n  --color-room: #122c86;\r\n");
  assert.deepEqual([...t.entries()], [["room", "#122C86"]]);
  assert.deepEqual(compareTokens(paint, t), []);
});

test("edge: an empty stylesheet is an error, not a silent pass", () =>
  assert.deepEqual(compareTokens(paint, parseCssColors("")), ["no colour tokens found in the CSS"]));

test("kebab: camel case to css names", () => {
  assert.equal(kebab("roomDeep"), "room-deep");
  assert.equal(kebab("ink"), "ink");
});
