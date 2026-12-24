/** GET, POST and DELETE of /api/leaderboard over a store. No framework, so tests call it with plain Requests. Server only. */
import { createHash, createHmac } from "node:crypto";
import { isCalendarDate } from "@powerplay/engine/schema.ts";
import type { DataSource } from "../data.ts";
import { cleanName } from "./names.ts";
import { officialScore } from "./score.ts";
import type { BoardStore } from "./store.ts";
import { PLAYER_HEADER, TOKEN_RE, TOP_ROWS, type Board, type BoardProblem, type PostReply } from "./types.ts";

export interface BoardDeps {
  /** null: no database is set up. */
  store: BoardStore | null;
  practice: boolean;
  source: DataSource;
  /** Keys the connection hash, so it cannot be turned back into an address by trying them all. */
  secret: string;
  now: () => Date;
}

/** A run of taps is one or two KB; one with every man drawn at every pause can reach 40. Whatever is sent is stored, so the lid is low. */
export const MAX_BODY_BYTES = 64 * 1024;
const STATUS: Record<BoardProblem, number> = {
  off: 503, closed: 409, version: 409, run: 400, flood: 429, unreachable: 502, name_short: 400, name_long: 400, name_letters: 400, name_rude: 400,
};

const reply = (body: unknown, status = 200): Response => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (problem: BoardProblem): Response => reply({ problem }, STATUS[problem]);

/** The database knows players by the hash of their token, so a copy of the table cannot be used to act as them. */
const playerOf = (req: Request): string | null => {
  const token = req.headers.get(PLAYER_HEADER) ?? "";
  return TOKEN_RE.test(token) ? createHash("sha256").update(token).digest("hex") : null;
};
const connOf = (req: Request, date: string, secret: string): string | null => {
  const ip = req.headers.get("x-nf-client-connection-ip");
  return ip === null || ip === "" ? null : createHmac("sha256", secret).update(`${date} ${ip}`).digest("hex");
};

/** The body as text, or null once it passes the limit: the length header is only a claim. O(MAX_BODY_BYTES). */
async function readBody(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES || req.body === null) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
}

const boardOf = async (store: BoardStore, deps: BoardDeps, date: string, player: string | null): Promise<Board> =>
  ({ date, practice: deps.practice, ...(await store.board(date, player, TOP_ROWS)) });

async function post(req: Request, store: BoardStore, deps: BoardDeps): Promise<Response> {
  const player = playerOf(req), text = await readBody(req);
  if (player === null || text === null) return refuse("run");
  let body: unknown;
  try { body = JSON.parse(text); } catch { return refuse("run"); }
  if (typeof body !== "object" || body === null) return refuse("run");
  const { name: rawName, run } = body as { name?: unknown; run?: unknown };
  const name = cleanName(rawName);
  if (!name.ok) return refuse(`name_${name.problem}`);
  const score = await officialScore(run, deps.source, deps.now());
  if (!score.ok) return refuse(score.problem);
  const { date, percentile, lossPts, scored } = score.value;
  const said = await store.post({ date, player, name: name.name, percentile, lossPts, scored, run: score.value.run, conn: connOf(req, date, deps.secret) });
  if (said === "flood") return refuse("flood");
  return reply({ status: said, board: await boardOf(store, deps, date, player) } satisfies PostReply);
}

/** Never throws: anything unexpected is logged and answered with "unreachable", and the game goes on without the board. */
export async function handleBoard(req: Request, deps: BoardDeps): Promise<Response> {
  const { store } = deps;
  if (store === null) return refuse("off");
  try {
    if (req.method === "POST") return await post(req, store, deps);
    const player = playerOf(req);
    if (req.method === "DELETE") return player === null ? refuse("run") : reply({ removed: await store.remove(player) });
    const date = new URL(req.url).searchParams.get("date") ?? "";
    return isCalendarDate(date) ? reply(await boardOf(store, deps, date, player)) : refuse("run");
  } catch (e) {
    console.error(`leaderboard: ${req.method}: ${e instanceof Error ? e.message : String(e)}`);
    return refuse("unreachable");
  }
}
