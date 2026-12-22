import { createDataSource, DATA_BASE, type DataSource } from "../../../lib/data.ts";
import { handleBoard, type BoardDeps } from "../../../lib/leaderboard/server.ts";
import { memoryStore, supabaseStore, type BoardStore } from "../../../lib/leaderboard/store.ts";

export const dynamic = "force-dynamic";

/** One per server process: the export is read once and practice scores last as long as it does. */
let source: DataSource | null = null;
let kept: { store: BoardStore | null; practice: boolean } | null = null;

/** The database when both settings are there, a practice board on previews and in tests, otherwise nothing. */
function pickStore(): { store: BoardStore | null; practice: boolean } {
  const url = process.env.SUPABASE_URL ?? "", key = process.env.SUPABASE_SECRET_KEY ?? "";
  if (url !== "" && key !== "") return { store: supabaseStore({ url, key }), practice: false };
  return process.env.PRACTICE_BOARD === "on" ? { store: memoryStore(), practice: true } : { store: null, practice: false };
}

/**
 * The server reads the same exported files the browser does, from this very deploy (DEPLOY_ORIGIN is fixed at build).
 * Only a local server has no such address and asks itself.
 */
function deps(req: Request): BoardDeps {
  const origin = process.env.DEPLOY_ORIGIN || new URL(req.url).origin;
  source ??= createDataSource({ base: `${origin}${DATA_BASE}`, fetchFn: (url) => fetch(url) });
  kept ??= pickStore();
  return { ...kept, source, secret: process.env.SUPABASE_SECRET_KEY ?? "practice", now: () => new Date() };
}

const handler = (req: Request): Promise<Response> => handleBoard(req, deps(req));
export { handler as GET, handler as POST, handler as DELETE };
