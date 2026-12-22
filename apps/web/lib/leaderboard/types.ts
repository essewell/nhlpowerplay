/** What the board's page and the site's server say to each other (GET, POST and DELETE /api/leaderboard). Types and constants only. */
import type { StoredRun } from "../run/persistence.ts";
import type { NameProblem } from "./names.ts";

export interface BoardRow { rank: number; name: string; percentile: number; lossPts: number; scored: boolean; you: boolean }
export interface Board {
  date: string;
  players: number;
  rows: BoardRow[];
  /** Your own row, wherever it is; null when you are not on this day's board. */
  you: BoardRow | null;
  /** A deploy preview's board: kept in the server's memory, gone when it restarts. */
  practice: boolean;
}

/** `off`: no database is set up. `closed`: that Daily is over. `version`: played on an older build of the game. */
export type BoardProblem = "off" | "closed" | "version" | "run" | "flood" | "unreachable" | `name_${NameProblem}`;
/** `again`: you were on that day's board already, with your first score. */
export type PostReply = { status: "posted" | "again"; board: Board };
export type Reply<T> = { ok: true; value: T } | { ok: false; problem: BoardProblem };

export interface PostBody { name: string; run: StoredRun }

export const BOARD_PATH = "/api/leaderboard";
/** Carries the device's random token. A custom header also keeps other sites from posting for you: browsers ask first, and nothing here says yes. */
export const PLAYER_HEADER = "x-powerplay-player";
/** 128 random bits, as hex. */
export const TOKEN_RE = /^[0-9a-f]{32}$/;
/** A run that starts before midnight can be finished, and posted, the day after. */
export const LATE_DAYS = 1;
/** Rows on the board page. */
export const TOP_ROWS = 100;
