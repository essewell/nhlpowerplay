/** The endpoint against the real export and the practice store: the server's score is the player's score, and nothing else gets in. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fnv1a, mulberry32 } from "@powerplay/engine/modes.ts";
import { MAX_CALLS_PER_RUN } from "@powerplay/engine/constants.ts";
import { autoPlay, initRun } from "@powerplay/engine/sim.ts";
import type { Call } from "@powerplay/engine/sim-types.ts";
import { createDataSource, V1_LOAD_OPTS } from "../data.ts";
import { reportFor } from "../grade/review.ts";
import { FORMATIONS } from "../play/formations.ts";
import { RUN_VERSION, type StoredRun } from "../run/persistence.ts";
import { drawnPlay } from "../testing/pauses.ts";
import { roundLoss } from "./score.ts";
import { handleBoard, MAX_BODY_BYTES, type BoardDeps } from "./server.ts";
import { memoryStore, pickStore, POSTS_PER_CONNECTION, supabaseStore, type BoardStore } from "./store.ts";
import { BOARD_PATH, PLAYER_HEADER, type Board, type PostReply } from "./types.ts";

const EXPORT = new URL("../../../../data-pipeline/data/export/", import.meta.url);
const source = createDataSource({ base: "file", fetchFn: async (url) => new Response(await readFile(new URL(url.slice("file/".length), EXPORT), "utf8")) });
const bundle = await source.bundle();
assert.ok(bundle.ok);
const { schedule } = bundle.value;

/** Noon in Vancouver on a schedule day. */
const noon = (date: string): Date => new Date(`${date}T20:00:00Z`);
const deps = (date: string, store: BoardStore | null = memoryStore(), more: Partial<BoardDeps> = {}): BoardDeps =>
  ({ store, practice: false, source, secret: "k", now: () => noon(date), ...more });
const token = (n: number): string => n.toString(16).padStart(32, "0");
const call = (d: BoardDeps, method: string, player: string | null, body?: unknown, o: { ip?: string; query?: string } = {}): Promise<Response> =>
  handleBoard(new Request(`http://board${BOARD_PATH}${o.query ?? ""}`, {
    method, body: body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body),
    headers: { ...(player === null ? {} : { [PLAYER_HEADER]: player }), ...(o.ip === undefined ? {} : { "x-nf-client-connection-ip": o.ip }) },
  }), d);
const problem = async (r: Promise<Response>): Promise<string> => { const x = await r; return `${x.status} ${((await x.json()) as { problem?: string }).problem}`; };

/** Play the Daily of the nth schedule day with a random hand. */
async function played(n: number, salt = 0): Promise<{ run: StoredRun; percentile: number; loss: number; goals: number } | null> {
  const day = schedule[n % schedule.length]!, rng = mulberry32(fnv1a(`${n}:${salt}`));
  const formation = FORMATIONS[Math.floor(rng() * FORMATIONS.length)]!;
  const loaded = await source.runInput(day.scenario_id, { ...V1_LOAD_OPTS, formation });
  assert.ok(loaded.ok);
  const { input } = loaded.value.loaded, first = initRun(input);
  assert.ok(first.ok);
  const calls: Call[] = [];
  const end = autoPlay(first.value, input, (options, state) => {
    // Every third touch is a play somebody drew.
    const c = (calls.length % 3 === 1 ? drawnPlay(state, input, rng, true) : null) ?? options[Math.floor(rng() * options.length)]!.call;
    calls.push(c);
    return c;
  }, MAX_CALLS_PER_RUN);
  assert.ok(end.ok);
  const report = reportFor(input, calls);
  assert.ok(report.ok);
  if (report.value.percentile === null) return null;
  return {
    run: { v: RUN_VERSION, mode: "daily", date: day.date, scenarioId: day.scenario_id, seed: input.seed, formation, calls, ended: true },
    percentile: report.value.percentile, loss: roundLoss(report.value.yourLossPts), goals: end.value.score.pp - first.value.score.pp,
  };
}
const one = (await played(0))!;
const DAY = one.run.date!;

// 1,000 is the bar in docs/TRACKER.md; that takes a few minutes, so CI plays a sample: FUZZ_RUNS=1000 node --test ...
const RUNS = Number(process.env.FUZZ_RUNS ?? 12), FROM = Number(process.env.FUZZ_FROM ?? 0);
test(`server score equals client score on ${RUNS} random runs of real Dailies`, async () => {
  let scored = 0;
  for (let n = FROM; n < FROM + RUNS; n++) {
    const p = await played(n);
    if (p === null) continue;
    const r = await call(deps(p.run.date!), "POST", token(n + 1), { name: "Bench", run: p.run, percentile: 100, score: 100 });
    assert.equal(r.status, 200, `run ${n}`);
    const { status, board } = (await r.json()) as PostReply;
    assert.equal(status, "posted");
    assert.deepEqual(board.you, { rank: 1, name: "Bench", percentile: p.percentile, lossPts: p.loss, scored: p.goals > 0, you: true }, `run ${n}`);
    scored++;
  }
  assert.ok(scored > RUNS * 0.9, `${scored} of ${RUNS} had a percentile`);
});

test("a run the server cannot vouch for is refused, whatever it claims", async () => {
  const d = deps(DAY), go = (run: unknown): Promise<string> => problem(call(d, "POST", token(1), { name: "Bench", run }));
  assert.equal(await go({ ...one.run, calls: one.run.calls.slice(0, -1) }), "400 run", "not finished");
  assert.equal(await go({ ...one.run, calls: [...one.run.calls, one.run.calls[0]] }), "400 run", "calls after the end");
  assert.equal(await go({ ...one.run, calls: [{ type: "shoot", corner: "nowhere" }] }), "400 run", "a call nobody was offered");
  const drawn = one.run.calls.findIndex((c) => c.type === "move"), play = one.run.calls[drawn];
  assert.ok(play?.type === "move" && play.lines[0] !== undefined, "the run has a drawn play in it");
  for (const path of [[[89, 0]], [[200, 0]], [[60.5, 1]], [], "x", Array.from({ length: 500 }, () => [60, 1])]) {
    const forged: unknown = { ...play, lines: [{ id: play.lines[0].id, path }] };
    assert.equal(await go({ ...one.run, calls: one.run.calls.map((c, i): unknown => (i === drawn ? forged : c)) }), "400 run", `a line nobody can skate: ${JSON.stringify(path).slice(0, 30)}`);
  }
  assert.equal(await go({ ...one.run, calls: [] }), "400 run");
  assert.equal(await go({ ...one.run, seed: one.run.seed + 1 }), "400 run", "a luckier seed");
  assert.equal(await go({ ...one.run, scenarioId: schedule[1]!.scenario_id }), "400 run", "an easier power play");
  assert.equal(await go({ ...one.run, scenarioId: "../../secrets" }), "400 run");
  assert.equal(await go({ ...one.run, mode: "endless" }), "400 run");
  assert.equal(await go({ ...one.run, v: RUN_VERSION - 1 }), "409 version");
  assert.equal(await go(null), "400 run");
  assert.equal(((await (await call(d, "GET", null, undefined, { query: `?date=${DAY}` })).json()) as Board).players, 0, "nothing got in");
});

test("a Daily can be posted on its day and the day after, not before and not later", async () => {
  const at = (iso: string): BoardDeps => deps(DAY, memoryStore(), { now: () => new Date(iso) });
  const next = schedule[1]!.date, body = { name: "Bench", run: one.run };
  assert.equal((await call(at(`${DAY}T07:00:00Z`), "POST", token(1), body)).status, 200, "midnight in Vancouver, by either set of time zone rules");
  assert.equal(await problem(call(at(`${DAY}T05:59:00Z`), "POST", token(1), body)), "409 closed", "the evening before");
  assert.equal((await call(at(`${next}T20:00:00Z`), "POST", token(1), body)).status, 200);
  assert.equal(await problem(call(at(`${schedule[2]!.date}T20:00:00Z`), "POST", token(1), body)), "409 closed");
});

test("one score a day each: the first one stands, and you can take it down", async () => {
  const d = deps(DAY), other = (await played(0, 1))!;
  await call(d, "POST", token(1), { name: "First", run: one.run });
  const second = (await (await call(d, "POST", token(1), { name: "Second", run: other.run })).json()) as PostReply;
  assert.equal(second.status, "again");
  assert.equal(second.board.you?.name, "First");
  await call(d, "POST", token(2), { name: "Other", run: other.run });
  const board = (await (await call(d, "GET", token(2), undefined, { query: `?date=${DAY}` })).json()) as Board;
  assert.deepEqual(board.rows.map((r) => r.you).sort(), [false, true]);
  assert.ok(!/[0-9a-f]{32}/.test(JSON.stringify(board)), "no id or token in what the public gets");
  assert.deepEqual(await (await call(d, "DELETE", token(1))).json(), { removed: 1 });
  const after = (await (await call(d, "GET", null, undefined, { query: `?date=${DAY}` })).json()) as Board;
  assert.deepEqual(after.rows.map((r) => r.name), ["Other"]);
});

test("ranking: percentile, then chance given up, and equal scores share a rank", async () => {
  const store = memoryStore(), at = (player: string, percentile: number, lossPts: number) =>
    store.post({ date: DAY, player, name: player, percentile, lossPts, scored: false, run: one.run, conn: null });
  await at("c", 80, 9); await at("a", 90, 5); await at("b", 90, 7); await at("b2", 90, 7); await at("d", 10, 0);
  assert.deepEqual((await store.board(DAY, null, 9)).rows.map((r) => `${r.rank} ${r.name}`), ["1 a", "2 b", "2 b2", "4 c", "5 d"]);
  assert.deepEqual((await store.board(DAY, "d", 2)).you?.rank, 5, "your row comes even when the list stops above it");
});

test("one connection cannot fill the board, and its address is not kept", async () => {
  const store = memoryStore(), seen: (string | null)[] = [];
  const d = deps(DAY, { ...store, post: (e) => { seen.push(e.conn); return store.post(e); } });
  for (let n = 1; n <= POSTS_PER_CONNECTION; n++) assert.equal((await call(d, "POST", token(n), { name: "Bench", run: one.run }, { ip: "203.0.113.7" })).status, 200);
  assert.equal(await problem(call(d, "POST", token(99), { name: "Bench", run: one.run }, { ip: "203.0.113.7" })), "429 flood");
  assert.equal((await call(d, "POST", token(99), { name: "Bench", run: one.run }, { ip: "203.0.113.8" })).status, 200);
  assert.equal(new Set(seen).size, 2);
  assert.ok(seen.every((c) => c !== null && !c.includes("203")));
});

test("edge: bad names, no token, bad JSON, huge bodies, bad dates", async () => {
  const d = deps(DAY), run = one.run;
  assert.equal(await problem(call(d, "POST", token(1), { name: "x", run })), "400 name_short");
  assert.equal(await problem(call(d, "POST", token(1), { name: "<script>", run })), "400 name_letters");
  assert.equal(await problem(call(d, "POST", token(1), { run })), "400 name_short");
  for (const who of [null, "", "123", token(1).toUpperCase().replace("0", "G")]) assert.equal(await problem(call(d, "POST", who, { name: "Bench", run })), "400 run");
  assert.equal(await problem(call(d, "POST", token(1), "{")), "400 run");
  assert.equal(await problem(call(d, "POST", token(1), "null")), "400 run");
  assert.equal(await problem(call(d, "POST", token(1), "x".repeat(MAX_BODY_BYTES + 1))), "400 run");
  for (const q of ["", "?date=", "?date=2026-13-45", "?date=' or 1=1"]) assert.equal(await problem(call(d, "GET", null, undefined, { query: q })), "400 run");
  assert.equal(await problem(call(d, "DELETE", null)), "400 run");
});

test("edge: no database is 'off', a broken one is 'unreachable', and neither throws", async () => {
  assert.equal(await problem(call(deps(DAY, null), "POST", token(1), { name: "Bench", run: one.run })), "503 off");
  const quiet = console.error; console.error = () => {};
  try {
    const dead = supabaseStore({ url: "http://db", key: "k", fetchFn: () => Promise.reject(new Error("no route")) });
    assert.equal(await problem(call(deps(DAY, dead), "GET", null, undefined, { query: `?date=${DAY}` })), "502 unreachable");
    const angry = supabaseStore({ url: "http://db", key: "k", fetchFn: async () => new Response('{"message":"permission denied"}', { status: 403 }) });
    assert.equal(await problem(call(deps(DAY, angry), "POST", token(1), { name: "Bench", run: one.run })), "502 unreachable");
  } finally { console.error = quiet; }
});

test("supabaseStore: calls the migration's functions, key in the apikey header only", async () => {
  const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const store = supabaseStore({ url: "https://db.example/", key: "sb_secret_x", fetchFn: async (url, init) => {
    sent.push({ url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return Response.json(String(url).endsWith("post_daily_score") ? "posted" : String(url).endsWith("remove_player") ? 2 : { players: 0, rows: [], you: null });
  } });
  assert.equal(await store.post({ date: DAY, player: "p", name: "N", percentile: 5, lossPts: 1.5, scored: true, run: one.run, conn: null }), "posted");
  assert.equal(await store.remove("p"), 2);
  await store.board(DAY, null, 5);
  assert.deepEqual(sent.map((s) => s.url), ["post_daily_score", "remove_player", "daily_board"].map((f) => `https://db.example/rest/v1/rpc/${f}`));
  assert.ok(sent.every((s) => s.headers.apikey === "sb_secret_x" && !("authorization" in s.headers)));
  // The argument names are the SQL's own: PostgREST matches functions by them.
  const sql = await readFile(new URL("../../../../supabase/migrations/20261222170000_leaderboard.sql", import.meta.url), "utf8");
  for (const s of sent) {
    const fn = s.url.split("/").pop()!, args = new RegExp(`create function public\\.${fn}\\(([^)]*)\\)`).exec(sql)?.[1] ?? "";
    assert.deepEqual(Object.keys(s.body).sort(), [...args.matchAll(/\bp_\w+/g)].map((m) => m[0]).sort(), fn);
  }
});

test("only the production deploy picks the database, even when every deploy can see its settings", async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request) => { asked.push(String(url)); return Response.json({ players: 0, rows: [], you: null }); });
  const both = { url: "https://db.test", key: "sb_secret_x", practice: false };

  const live = pickStore({ ...both, context: "production" });
  assert.deepEqual([live.practice, live.secret], [false, both.key]);
  await live.store!.board("2026-12-22", null, 5);
  assert.deepEqual(asked, ["https://db.test/rest/v1/rpc/daily_board"]);

  for (const context of ["deploy-preview", "branch-deploy", "preview-server", "dev", "Production", "production "]) {
    const p = pickStore({ ...both, context });
    assert.deepEqual([p.practice, p.secret], [true, "practice"], context);
    await p.store!.board("2026-12-22", null, 5);
    await p.store!.remove("nobody");
  }
  for (const context of ["", undefined]) {
    assert.equal(pickStore({ ...both, context }).store, null, "a local server with the settings");
    assert.equal(pickStore({ ...both, context, practice: true }).practice, true);
  }
  for (const half of [{ url: "" }, { key: "" }, { url: undefined }, { key: undefined }]) {
    assert.deepEqual(pickStore({ ...both, ...half, context: "production", practice: true }), { store: null, practice: false, secret: "" });
  }
  assert.equal(asked.length, 1, "nothing but production reached the database");
});
