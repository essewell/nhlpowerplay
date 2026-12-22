/**
 * Where scores are kept. Server only. `supabaseStore` calls the three functions of
 * supabase/migrations/*_leaderboard.sql over REST; `memoryStore` does the same sums in memory for tests and previews.
 */
import type { StoredRun } from "../run/persistence.ts";
import type { BoardRow } from "./types.ts";

export interface Entry {
  date: string;
  /** sha256 of the device token. */
  player: string;
  name: string;
  percentile: number;
  lossPts: number;
  scored: boolean;
  run: StoredRun;
  /** Keyed hash of the connection and the date; null when the host does not say. */
  conn: string | null;
}
export interface Standings { players: number; rows: BoardRow[]; you: BoardRow | null }

/** Rejects when the database cannot be reached or refuses; the caller turns that into "unreachable". */
export interface BoardStore {
  post(e: Entry): Promise<"posted" | "again" | "flood">;
  board(date: string, player: string | null, top: number): Promise<Standings>;
  /** Everything this player posted. Returns how many rows went. */
  remove(player: string): Promise<number>;
}

/** ASSUMPTION: a school or an office can share one connection, so this is far above a household and far below a script. */
export const POSTS_PER_CONNECTION = 20;
const TIMEOUT_MS = 6_000;

/** `key` is the project's secret key (sb_secret_...). New keys go in the apikey header alone; the gateway turns it into the role. */
export function supabaseStore(cfg: { url: string; key: string; fetchFn?: typeof fetch }): BoardStore {
  const base = cfg.url.replace(/\/+$/, "");
  const call = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    const res = await (cfg.fetchFn ?? fetch)(`${base}/rest/v1/rpc/${fn}`, {
      method: "POST", headers: { apikey: cfg.key, "content-type": "application/json" }, body: JSON.stringify(args),
      cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`${fn}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    return res.json();
  };
  return {
    async post(e) {
      const said = await call("post_daily_score", {
        p_date: e.date, p_player: e.player, p_name: e.name, p_percentile: e.percentile, p_loss: e.lossPts, p_scored: e.scored,
        p_run: { seed: e.run.seed, scenarioId: e.run.scenarioId, formation: e.run.formation, calls: e.run.calls, v: e.run.v },
        p_conn: e.conn, p_conn_limit: POSTS_PER_CONNECTION,
      });
      if (said === "posted" || said === "again" || said === "flood") return said;
      throw new Error(`post_daily_score said ${JSON.stringify(said)}`);
    },
    async board(date, player, top) {
      return (await call("daily_board", { p_date: date, p_player: player, p_top: top })) as Standings;
    },
    async remove(player) {
      return Number(await call("remove_player", { p_player: player }));
    },
  };
}

/** Ownership: one Map, one server process, lost with it. O(n log n) per board. */
export function memoryStore(): BoardStore {
  const entries = new Map<string, Entry>();
  const on = (date: string): Entry[] => [...entries.values()].filter((e) => e.date === date);
  return {
    async post(e) {
      const key = `${e.date}:${e.player}`;
      if (entries.has(key)) return "again";
      if (e.conn !== null && on(e.date).filter((x) => x.conn === e.conn).length >= POSTS_PER_CONNECTION) return "flood";
      entries.set(key, e);
      return "posted";
    },
    async board(date, player, top) {
      const all = on(date).sort((a, b) => b.percentile - a.percentile || a.lossPts - b.lossPts);
      const rows = all.map((e): BoardRow => ({
        rank: 1 + all.findIndex((x) => x.percentile === e.percentile && x.lossPts === e.lossPts),
        name: e.name, percentile: e.percentile, lossPts: e.lossPts, scored: e.scored, you: e.player === player,
      }));
      return { players: rows.length, rows: rows.slice(0, top), you: rows.find((r) => r.you) ?? null };
    },
    async remove(player) {
      const mine = [...entries].filter(([, e]) => e.player === player);
      for (const [k] of mine) entries.delete(k);
      return mine.length;
    },
  };
}

/** `secret` keys the hash of a connection. */
export interface PickedStore { store: BoardStore | null; practice: boolean; secret: string }

/**
 * Only the production deploy may use the database, whatever settings the others can see. Every other Netlify deploy, and a
 * local server that asks for it, gets a practice board. `context` is Netlify's CONTEXT, fixed at build; unset off Netlify.
 */
export function pickStore(env: { context?: string; url?: string; key?: string; practice: boolean }): PickedStore {
  const { context = "", url = "", key = "" } = env;
  if (context === "production") {
    return url !== "" && key !== "" ? { store: supabaseStore({ url, key }), practice: false, secret: key } : { store: null, practice: false, secret: "" };
  }
  const practice = context !== "" || env.practice;
  return { store: practice ? memoryStore() : null, practice, secret: "practice" };
}
