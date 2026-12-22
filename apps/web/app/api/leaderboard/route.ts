import { createDataSource, DATA_BASE, type DataSource } from "../../../lib/data.ts";
import { handleBoard, type BoardDeps } from "../../../lib/leaderboard/server.ts";
import { pickStore, type PickedStore } from "../../../lib/leaderboard/store.ts";

export const dynamic = "force-dynamic";

/** One per server process: the export is read once and practice scores last as long as it does. */
let source: DataSource | null = null;
let kept: PickedStore | null = null;

/**
 * The server reads the same exported files the browser does, from this very deploy (DEPLOY_ORIGIN is fixed at build).
 * Only a local server has no such address and asks itself.
 */
function deps(req: Request): BoardDeps {
  const origin = process.env.DEPLOY_ORIGIN || new URL(req.url).origin;
  source ??= createDataSource({ base: `${origin}${DATA_BASE}`, fetchFn: (url) => fetch(url) });
  kept ??= pickStore({
    context: process.env.DEPLOY_CONTEXT, url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY,
    practice: process.env.PRACTICE_BOARD === "on",
  });
  return { ...kept, source, now: () => new Date() };
}

const handler = (req: Request): Promise<Response> => handleBoard(req, deps(req));
export { handler as GET, handler as POST, handler as DELETE };
