/**
 * Reads the colour tokens in app/globals.css and checks them against the paint the canvas uses
 * (lib/stage/paint.ts, lib/share/grade-art.ts), so the page and the rink cannot drift apart. Test-only.
 * Complexity: each parse is O(L) in input lines; compare is O(T) in token count.
 */

export type TokenMap = Map<string, string>;

const CSS_COLOR = /^\s*--color-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/;
const CSS_ALIAS = /^\s*--color-([a-z0-9-]+)\s*:\s*var\(--color-([a-z0-9-]+)\)\s*;/;

/** "roomDeep" -> "room-deep". */
export const kebab = (name: string): string => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** `--color-<name>: #HEX;` declarations. */
export function parseCssColors(css: string): TokenMap {
  const out: TokenMap = new Map();
  for (const line of css.split(/\r?\n/)) {
    const m = CSS_COLOR.exec(line);
    if (m?.[1] && m[2]) out.set(m[1], m[2].toUpperCase());
  }
  return out;
}

/** `--color-<name>: var(--color-<other>);` declarations. */
export function parseCssAliases(css: string): TokenMap {
  const out: TokenMap = new Map();
  for (const line of css.split(/\r?\n/)) {
    const m = CSS_ALIAS.exec(line);
    if (m?.[1] && m[2]) out.set(m[1], m[2]);
  }
  return out;
}

/** Every colour in the CSS must be a paint of the same name and hex. Returns one message per problem. */
export function compareTokens(paint: TokenMap, css: TokenMap): string[] {
  const problems: string[] = [];
  if (css.size === 0) problems.push("no colour tokens found in the CSS");
  for (const [name, hex] of css) {
    const want = paint.get(name);
    if (want === undefined) problems.push(`--color-${name} is not a paint`);
    else if (want !== hex) problems.push(`--color-${name} is ${hex}, the paint is ${want}`);
  }
  return problems;
}

/** The paint objects as css names -> upper-case hex. */
export function paintTokens(paint: Readonly<Record<string, string>>, grades: Readonly<Record<string, string>>): TokenMap {
  const out: TokenMap = new Map();
  for (const [k, v] of Object.entries(paint)) out.set(kebab(k), v.toUpperCase());
  for (const [k, v] of Object.entries(grades)) out.set(`grade-${k}`, v.toUpperCase());
  return out;
}

const channel = (v: number): number => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio of two hex colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
