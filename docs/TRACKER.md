# Build tracker

Owned by Claude Code. One row per step in docs/KICKOFF.md; a step is done only when its gate passes.

| Step | Gate | Status | Date | Note |
| --- | --- | --- | --- | --- |
| 0 Local setup | engine tests 17 pass; pipeline tests 20 pass | done | 2026-10-18 | Node 24.15.0, pnpm 10.4.1, Python 3.12.10 |
| 1 Scaffold monorepo | CI green; `pnpm dev` serves empty home page in design colours and fonts | done | 2026-10-18 | CI run 39161201119 green on 32d4cec (engine, pipeline, web). Home verified at 390 px: bg #0B1220, Barlow Condensed 700, IBM Plex Sans. Repo: github.com/essewell/nhlpowerplay, default branch main |
| 2 Engine sim core | determinism test + 10k fuzz pass; Big-O comments present | done | 2026-10-18 | CI green on f0e45f5. 338 engine tests in ~7 s: 10k fuzz over 11 fixtures with zero errors, determinism + replay + JSON resume, calibration within 2 sigma. engine-reviewer: gate passes after roster fix. XState run machine. |
| 3 Data into the app | all exported files validate; a scenario loads in a unit test | done | 2026-12-22 | 403 real playoff power plays; `data.test.ts` loads every one; the web build fails on a bad export |
| 4 Screens | Playwright mobile test plays the Daily start to finish; axe shows no contrast errors | done | 2026-12-22 | New play screen (docs/DIRECTION.md). Unit tests: every board, tag and tap over fuzzed runs, the choreographer, the live table on a fake clock. e2e rewritten, 30 tests on synthetic data: whole runs by tap, by keyboard and with reduced motion; reload, skip, goal and replay, next Endless deal; axe, 44 px targets and sideways overflow on every screen of a run. All 30 pass in GitHub Actions, the only place they run |
| 5 Grader, results, share | one pause grades in <150 ms on a mid-range phone profile | done, except the phone timing | 2026-12-22 | Exact grader, checked against raw play (`grader.mc.test.ts`). 19 ms median and 71 ms at the 95th percentile in Node on a cloud machine; no phone measured. Percentile against 2,000 simulated benches |
| 6 Backend | server score equals client score on 1,000 fuzzed runs; RLS tests pass | built, waiting for the hosted project | 2026-12-22 | `supabase/README.md`; LAUNCH.md, Leaderboard. 1,000 runs: `FUZZ_RUNS=1000 node --test apps/web/lib/leaderboard/server.test.ts` (CI plays 12) |
| 7 Deploy | the 5-step audit in CLAUDE.md passes on the preview URL | on the preview (PR #2), waiting for Emmett | 2026-12-22 | Audit below. Merging to main puts it live. A PR preview serves the push before the latest one: check the `build` meta tag |
| 8 Deeper play | sharp play scores 38 to 50%, ordinary 26 to 37%, random at most 12% (row 11 raised these); a drawn play replays the same on the server; e2e draws by thumb and by mouse | done (PR #4) | 2026-12-24 | Rims, play behind the net, build-up, drawn plays with a preset action. RUN_VERSION 4 |
| 9 Give-and-go, back door | both are priced, graded and replayed like any drawn play; each is worth more the longer the kill has chased (`moves.test.ts`); drawing well scores no more than 2 points above version 4 | done, live (PR #5) | 2026-12-25 | Sharp drawing 37% of power plays (36% before; 1,900 played each way), a give-and-go every time 25%, a back door every time 6%. RUN_VERSION 5 |
| 10 Polish | the puck is in the picture for the whole of every shot (`choreo.test.ts`); a name sits between its man and his tag, and no two tags overlap; a play of several steps is worth exactly the same calls made one at a time (`moves.test.ts`) and replays the same on the server (`replay-lock.test.ts`) | done, live (PR #6) | 2026-12-25 | Up to 4 steps a drawing. RUN_VERSION stays 5: older runs replay the same, and their fingerprint is locked |
| 11 A fighting chance | somebody who doesn't know hockey scores on about 1 real power play in 3; good calls well ahead of random ones (`pacing.test.ts`); no Daily nobody can win; the bench says shoot only when the grader agrees (`choices.test.ts`) | on the preview, waiting for Emmett | 2026-12-26 | Friends who play hockey could not score. 1,600 power plays each, before and after (800 before): sensible taps 15% to 33%, reading the numbers 27% to 54%, random 11% to 19%, perfect 39% to 67% (200). RUN_VERSION 6 |

## Carry-overs

Closed in Step 2a (a8f4e5a): EndlessQueue Result API, distance/lane input validation, non-finite positions,
edge-case tests for every public likelihood and modes function, single `Result<T>`, `noUncheckedIndexedAccess` on.

Closed in Steps 3 to 5: zero-length power plays, rosters, `penalties[]` and `goalie_pulled` in the export, base-rate
validation, calendar dates, and tuning (`pacing.test.ts` holds the targets).

Deferred engine edge cases: 8 (offline submit): the name stays in the box and the run on the device, so posting again works; 10 (slow device) no longer applies: the grader does no rollouts.

## Audit, 2026-12-22 (the five steps in CLAUDE.md)

1. **Intent.** Play stops when the puck reaches a stick; pass, skate, shoot (type, then a spot on the net) or a set play,
   each with a small chance; Daily is the same for everyone, Endless is dealt; real playoff power plays. A finished Daily can go on a leaderboard
   that the server scores itself.
2. **Edge cases.** One second left (a shot still fits, and the pause opens on it); a save from older odds (refused);
   storage blocked or corrupt (plays on, says so); reload in the middle; a held key; Skip in the middle of a play; a set
   play and a pass that share a man; no Daily for the date; nobody but defencemen for the draw.
3. **Integration.** Engine, pipeline, web and 30 Playwright tests in CI. The dock, the tags on the ice and the number
   keys read one list of calls.
4. **UX stress.** Played on the preview: whole Endless runs at 1440x860 and 500x860,
   part of one at 880x600, and the first Daily at 1440x860 to an overtime goal, its replay, the results and the share card. In CI:
   390 px by tap, keyboard alone, reduced motion, axe, 44 px targets, no sideways scroll at 320.
   Not done: a real phone, a real screen reader, listening to the sound.
5. **Docs.** This file, LAUNCH, COPY, DESIGN, DIRECTION and CLAUDE.md match the code.
