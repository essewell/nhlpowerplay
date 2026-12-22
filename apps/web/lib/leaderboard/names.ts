/**
 * Names on the public board. Pure; the page uses it to answer while you type, the server to decide.
 * A word list only stops the obvious: for the rest there is the `hidden` column (docs/LAUNCH.md, Leaderboard).
 */
export const NAME_MIN = 2;
export const NAME_MAX = 16;
/** Raw input longer than this is not worth cleaning up. */
const RAW_MAX = 200;
export type NameProblem = "short" | "long" | "letters" | "rude";

/** Letters of any script with their marks, digits, and a few joiners. No dots or slashes: a name is not a link. */
const ALLOWED = /^[\p{L}\p{M}\p{N} '_-]+$/u;
/** More marks than letters is a name built to spill over its neighbours. */
const PILED = /\p{M}{3,}/u;

/**
 * Base64 so the list does not turn up in a search of the code. The first are refused anywhere in a name, the second only
 * as a word of their own (Scunthorpe, Hancock and grapes are fine,
 * and so are Nazir, Slutsky and a therapist).
 */
const words = (b64: string): string[] => atob(b64).split(" ");
const ANYWHERE = words("ZnVjayBuaWdnIGZhZ2dvdCBoaXRsZXIgcGVuaXMgdmFnaW5hIHdob3JlIHJldGFyZCBwdXNzeSB0cmFubnkgYml0Y2ggaml6eg==");
const ALONE = new Set(words("Y3VudCBjdW50cyBjb2NrIGNvY2tzIGZhZyBmYWdzIHJhcGUgcmFwaXN0IGN1bSBjaGluayBjaGlua3Mgc3BpYyBzcGljcyBraWtlIGtpa2VzIGdvb2sgZ29va3MgcGFraSBwYWtpcyBjb29uIGNvb25zIHR3YXQgYW5hbCBhbnVzIGtrayBzaGl0IHNoaXRzIHNoaXRoZWFkIGJ1bGxzaGl0IHNsdXQgc2x1dHMgcG9ybiB3YW5rIHdhbmtlciBuYXppIG5hemlz"));
const LOOKALIKE: Readonly<Record<string, string>> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b" };

/** O(length x words). */
function isRude(name: string): boolean {
  const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[0134578]/g, (d) => LOOKALIKE[d] ?? d);
  const parts = plain.split(/[^a-z]+/).filter((p) => p !== "");
  const joined = parts.join("");
  const squeezed = joined.replace(/(.)\1+/g, "$1");
  if ([...parts, joined].some((p) => ALONE.has(p))) return true;
  return ANYWHERE.some((w) => joined.includes(w) || squeezed.includes(w));
}

const lengthOf = (s: string): number => [...s].length;

/** The name as it will be shown, or what is wrong with it. */
export function cleanName(raw: unknown): { ok: true; name: string } | { ok: false; problem: NameProblem } {
  const err = (problem: NameProblem) => ({ ok: false, problem }) as const;
  if (typeof raw !== "string") return err("short");
  if (raw.length > RAW_MAX) return err("long");
  const name = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (lengthOf(name) < NAME_MIN) return err("short");
  if (lengthOf(name) > NAME_MAX) return err("long");
  if (!ALLOWED.test(name) || !/[\p{L}\p{N}]/u.test(name) || PILED.test(name.normalize("NFD"))) return err("letters");
  return isRude(name) ? err("rude") : { ok: true, name };
}
