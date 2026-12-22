/**
 * The page's side of the board. Nothing is sent until a score is posted; the token is made then. Main thread only.
 * Every failure is a value: the board may be missing, slow or broken and the game must not notice.
 */
import type { KeyValueStore } from "../run/store.ts";
import type { StoredRun } from "../run/persistence.ts";
import { BOARD_PATH, PLAYER_HEADER, TOKEN_RE, type Board, type BoardProblem, type PostBody, type PostReply, type Reply } from "./types.ts";

const PLAYER_KEY = "powerplay.v1.player";
const TIMEOUT_MS = 12_000;
const TOKEN_BYTES = 16;

/** The secret that says a score is yours, and the name you last used. */
export interface Player { token: string; name: string }

export function readPlayer(store: KeyValueStore): Player | null {
  try {
    const p = JSON.parse(store.get(PLAYER_KEY) ?? "null") as Partial<Player> | null;
    return p !== null && typeof p.token === "string" && TOKEN_RE.test(p.token) && typeof p.name === "string" ? { token: p.token, name: p.name } : null;
  } catch {
    return null; // damaged: the same as never having posted
  }
}
const newToken = (): string => Array.from(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)), (b) => b.toString(16).padStart(2, "0")).join("");

async function ask<T>(path: string, token: string | null, init: RequestInit = {}): Promise<Reply<T>> {
  try {
    const res = await fetch(path, {
      ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { ...(token === null ? {} : { [PLAYER_HEADER]: token }), ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
    });
    const body = (await res.json()) as T & { problem?: BoardProblem };
    return res.ok ? { ok: true, value: body } : { ok: false, problem: body.problem ?? "unreachable" };
  } catch (e) {
    console.warn(`PowerPlay: leaderboard: ${e instanceof Error ? e.message : String(e)}`);
    return { ok: false, problem: "unreachable" };
  }
}

export const fetchBoard = (store: KeyValueStore, date: string): Promise<Reply<Board>> =>
  ask<Board>(`${BOARD_PATH}?date=${encodeURIComponent(date)}`, readPlayer(store)?.token ?? null);

/** The token is saved before the score goes out, so a reply that never arrives does not cost you the way back to it. */
export function postRun(store: KeyValueStore, name: string, run: StoredRun): Promise<Reply<PostReply>> {
  const token = readPlayer(store)?.token ?? newToken();
  store.set(PLAYER_KEY, JSON.stringify({ token, name } satisfies Player));
  return ask<PostReply>(BOARD_PATH, token, { method: "POST", body: JSON.stringify({ name, run } satisfies PostBody) });
}

/** Deletes everything you posted, then forgets the token. */
export async function removeMe(store: KeyValueStore): Promise<Reply<{ removed: number }>> {
  const player = readPlayer(store);
  if (player === null) return { ok: true, value: { removed: 0 } };
  const r = await ask<{ removed: number }>(BOARD_PATH, player.token, { method: "DELETE" });
  if (r.ok) store.remove(PLAYER_KEY);
  return r;
}
