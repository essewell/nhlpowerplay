# PowerPlay — NHL power-play coaching game

You coach a real NHL power play. Play pauses whenever the puck reaches one of your skaters;
the player picks PASS / SKATE / SHOOT / SET PLAY, or draws lines for any of the men and runs them all at once, in up to four steps joined by passes.
Every option shows its chance, and every call is graded. Modes: **Daily** (same scenario for everyone) and **Endless** (random real scenarios).

Specs: `docs/DIRECTION.md` (the look, the rules of the table, the voice; it wins over the rest),
`docs/DESIGN.md` (tokens + pages), `docs/COPY.md`, `docs/KICKOFF.md` (session plan). Read the
relevant section before any change. If a requirement is ambiguous, ask; never guess silently.

## Layout
- `packages/engine/` — pure TypeScript: likelihood model (`likelihood.ts`), modes (`modes.ts`), sim and state
  machine (`sim.ts`, `machine.ts`), odds after a puck move and drawn plays (`tempo.ts`), lines on the ice (`path.ts`),
  grader (`grader.ts`), tunables (`constants.ts`). No DOM, no `Date.now`, no
  `Math.random`: all randomness comes from the seeded PRNG passed in. Imports use `.ts` extensions
  (`allowImportingTsExtensions` + `noEmit`, or a bundler that rewrites them).
- `apps/web/` — Next.js App Router + Tailwind. The engine runs in a Web Worker and runs live in localStorage; the
  only thing that leaves the device is a leaderboard score someone chooses to post. The play screen:
  - `lib/run/` — one run: plan, worker host, controller, saved run. `lib/grade/` — the report on Results.
  - `lib/play/choices.ts` — what can be called at a pause, once: the dock, the tags on the ice and the number keys
    all read it. `draw.ts` turns a thumb into a play; `ice-tags.ts` places the tags and reads taps; `narrate.ts` says what happened; `strings.ts` holds
    the words.
  - `lib/stage/` — the canvas table: `choreo.ts` turns engine events into a timeline, `player.ts` plays it,
    `stations.ts` places the camera, `*-art.ts` draw.
  - `lib/leaderboard/` + `app/api/leaderboard/` — the board: the server replays a posted run and scores it itself.
    `supabase/` holds its one table and three functions, with the steps to set them up.
  - `components/play/` — `PlayScreen` (what shows when), `Stage` (canvas), `IceTags`, `Dock`.
  - `lib/**/*.test.ts` and `test/` run in node; `lib/testing/` holds their fixtures. `e2e/` is Playwright on the
    synthetic `dev-fixtures/`; `e2e/bench.ts` knows how to play the game.
- `data-pipeline/` — Python 3.10+, stdlib only. Builds the scenario/ratings DB from NHL
  play-by-play 2009-10..2025-26 and exports JSON. Never called at runtime.
- `data-pipeline/data/export/` — pipeline output, committed; `apps/web` predev/prebuild
  copies it into the gitignored `apps/web/public/data/` (`data-sync.ts`; a bad export fails the build).

## Data truth rules
- Real (from PBP): scenarios, on-ice units, base P(goal) by shot type x distance, shooter
  finishing/accuracy, goalie goals-vs-expected, faceoff %, playmaking, matchups.
- Modeled (flagged ASSUMPTION in `constants.ts`): pass completion, carry retention, net-zone
  factors, OZ spot coordinates. Never present modeled numbers as historical facts in UI copy.
- Never type player stats or game facts into code or copy. Curated moments live only in
  `data-pipeline/data/curated_moments.json`, each with sources.

## Code rules
- Runnable code only. Explicit errors: engine returns `Result<T>`; never swallow exceptions.
- No magic numbers: tunables in `constants.ts` with a source or `ASSUMPTION — tune`.
- Big-O comment on every algorithm; thread/worker ownership comment at the top of stateful modules.
- Tests: happy path + at least 5 edge cases per public function; a determinism test for any
  engine change (same seed + same calls => identical run).
- A saved run is only its calls. An engine, ratings or base-rate change that alters replays needs `RUN_VERSION` raised
  (`lib/run/persistence.ts`); `replay-lock.test.ts` catches the engine half.
- New dependency => say why in the PR description.
- Before declaring done: Intent Validation, Edge Case Audit (>=5), Integration Verification,
  UX Stress Test, Documentation Sync.

## Commands (PowerShell or bash, from repo root)
- Engine tests: `node --test "packages/engine/src/*.test.ts"`
- Web: `pnpm typecheck`, `pnpm lint`, `pnpm test:web`; `pnpm test:e2e` (needs a Playwright browser; CI runs it)
- Pipeline tests: `cd data-pipeline; python -m unittest discover -s pipeline/tests -t .`
- Pipeline: `cd data-pipeline; python -m pipeline.build probe --game-id 2023020204 --date 2023-11-10`
  then `ingest --seasons all --types 3`, `ratings`, `curate`, `schedule --start <date>`, `export`;
  `reschedule --start <date>` reorders only the exported schedule.json (no DB)
