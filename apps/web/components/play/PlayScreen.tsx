"use client";

/**
 * A run, start to finish, on one screen: scoreboard, the table, the bench. Nothing here unmounts between the opening
 * draw and the horn. The run itself lives in the worker (useRun); this component decides what the table shows and when:
 * a new snapshot is first played out on the ice, and only then becomes the pause the player answers.
 * Main thread only.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Call } from "@powerplay/engine/sim-types.ts";
import type { CallReview, Mode, RunSnapshot } from "../../lib/contracts.ts";
import { hasCopy, spotName, t } from "../../lib/copy.ts";
import { matchupLine, periodWords, situationHeadline } from "../../lib/home-logic.ts";
import { benchRead, boardFor, drawRead, FRESH_SETUP, freshSetup, goodLook, modeCounts, MODES4, pressureOf, shotRead, type Choice, type Setup } from "../../lib/play/choices.ts";
import { grabAt, withLine, type Grab } from "../../lib/play/draw.ts";
import { lastCallIndex, narrate, type Narration } from "../../lib/play/narrate.ts";
import { carrierOf, playerLabel } from "../../lib/play/options.ts";
import { formatClock, periodClockLeftS, ppRemainingS } from "../../lib/play/scoreboard.ts";
import { fillCopy } from "../../lib/play/strings.ts";
import { betterCall, callWords, ptsText, resultsHref } from "../../lib/results-logic.ts";
import type { RunControlsEx } from "../../lib/run/controller.ts";
import { useRun } from "../../lib/run/use-run.ts";
import { sound } from "../../lib/sound/index.ts";
import { makeView, project, unproject, type Viewport } from "../../lib/stage/camera.ts";
import { choreograph, stationFor, stillScene, type ChoreoOpts } from "../../lib/stage/choreo.ts";
import { kitsFor, type Coat } from "../../lib/stage/kits.ts";
import { GOALIE_X, layoutOf } from "../../lib/stage/layout.ts";
import { PAINT, type Ctx } from "../../lib/stage/paint.ts";
import type { StagePlayer } from "../../lib/stage/player.ts";
import { EMPTY_SCENE, paintScene } from "../../lib/stage/scene.ts";
import { cameraFor, type Station } from "../../lib/stage/stations.ts";
import { Button } from "../ui/Button.tsx";
import { cx, FOCUS_RING } from "../ui/cx.ts";
import { GradeMark } from "../ui/GradeMark.tsx";
import { RinkCanvas } from "../ui/RinkCanvas.tsx";
import { Dock } from "./Dock.tsx";
import { choiceAt, IceTags } from "./IceTags.tsx";
import { Stage, type Pen } from "./Stage.tsx";
import type { MoveLine } from "@powerplay/engine/sim-types.ts";
import type { Vec2 } from "@powerplay/engine/likelihood.ts";
import { killStyleOf } from "@powerplay/engine/tempo.ts";
import { posOf } from "@powerplay/engine/formation.ts";
import { hasDrawn, rememberDrawn } from "../../lib/run/persistence.ts";
import { browserStore } from "../../lib/run/browser.ts";
import { strokesThrough } from "../../lib/stage/strokes.ts";
import { GOAL } from "../../lib/stage/net-art.ts";

const GLIDE_MS = 380;
/** Seconds left on the power play from which the building gets nervous. */
const TENSE_S = 15;
const MINOR_S = 120;
/** Past calls listed beside the rink. */
const MADE_SHOWN = 6;

const FRAME = "fixed inset-0 grid overflow-hidden bg-room grid-rows-[auto_minmax(0,1fr)_minmax(326px,43dvh)] side:grid-cols-[minmax(0,1fr)_min(380px,46vw)] side:grid-rows-[auto_minmax(0,1fr)]";
const DOCK = "relative overflow-y-auto overscroll-contain border-t-2 border-ink bg-room px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 side:col-start-2 side:row-span-2 side:row-start-1 side:border-l-2 side:border-t-0 side:px-5 side:py-5";

/** What just happened, while it plays and until the next call. */
interface Outcome { call: string; review: CallReview | null; better: string | null; narration: Narration | null; shown: boolean }

const numbersOf = (s: RunSnapshot): ChoreoOpts => ({
  numberOf: (id) => String(s.scenario.players[id]?.number ?? ""),
  nameOf: (id) => playerLabel(s, id).lastName,
  gloveRight: s.input.pk.goalie.catchesLeft,
  kits: kitsFor(s.scenario),
  kill: killStyleOf(s.input),
});
const restingStation = (s: RunSnapshot): Station => {
  const l = layoutOf(s.state);
  return stationFor(s.state, l.carrier === null ? l.puck : (l.men.get(l.carrier) ?? l.puck));
};
const isWaiting = (s: RunSnapshot): boolean =>
  s.machineState === "decision" || s.machineState === "faceoffCall" || s.machineState === "zoneEntryCall" || s.machineState === "breakoutCall";
const orZero = (r: ReturnType<typeof ppRemainingS>): number => (r.ok && r.value !== null ? r.value : 0);
const ppLeft = (s: RunSnapshot): number => orZero(ppRemainingS(s.state.penalties, s.state.clock, s.input.gameType));
/** What the power-play clock reads after a call. A goal wipes the penalty off the books; the clock stops where it went in. */
const ppAfter = (prev: RunSnapshot, s: RunSnapshot): number =>
  s.state.score.pp > prev.state.score.pp ? Math.max(ppLeft(s), ppLeft(prev) - (periodLeft(prev) - periodLeft(s))) : ppLeft(s);
const periodLeft = (s: RunSnapshot): number => { const r = periodClockLeftS(s.state.clock, s.input.gameType); return r.ok ? r.value : 0; };

export function PlayScreen({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [loadable, controls] = useRun(mode, null);
  const snap = loadable.status === "ready" ? loadable.value : null;
  const arrived = useRef<boolean | null>(null);

  // Arriving on a run that is already over: a Daily goes to its result, Endless deals the next power play.
  useEffect(() => {
    if (snap === null) return;
    if (arrived.current === null) arrived.current = snap.machineState === "ended";
    if (!arrived.current) return;
    if (snap.machineState !== "ended") arrived.current = false;
    else if (mode === "endless") controls.playAgain();
    else router.replace(resultsHref(mode));
  }, [snap, mode, controls, router]);

  if (loadable.status === "error" || snap?.machineState === "error") {
    return (
      <Shell>
        <div role="alert" className="flex flex-col gap-3">
          <h1 className="type-wide m-0 text-[26px]">{t("pause.error.title")}</h1>
          <p className="m-0">{t("pause.error.body")}</p>
          <Button onClick={() => window.location.reload()}>{t("pause.error.cta")}</Button>
          <Link href="/" className={cx("text-link self-start py-2", FOCUS_RING)}>{t("a11y.backToHome")}</Link>
        </div>
      </Shell>
    );
  }
  if (snap === null) return <Shell busy><p className="type-wide m-0 text-[22px]" role="status">{t("pause.loading.scenario")}</p></Shell>;
  // One mounted table per power play; Endless remounts it with a new one.
  return <Bench key={`${snap.scenario.id}:${snap.input.seed}`} mode={mode} snapshot={snap} controls={controls} />;
}

/** The goalie, alone, waiting for a power play. */
const paintWaiting = (ctx: Ctx, at: Viewport): void => {
  paintScene(ctx, cameraFor({ at: "bench" }, at), at, { ...EMPTY_SCENE, men: [], goalie: { x: GOALIE_X, y: 0, turn: 0, gloveRight: true }, puck: null });
};

/** Before there is a run to show: the empty table and one line. */
function Shell({ children, busy }: { children: React.ReactNode; busy?: boolean }) {
  return (
    <main className={FRAME} aria-busy={busy}>
      <div className="min-h-14" />
      <RinkCanvas paint={paintWaiting} label={fillCopy("bench.stage.aria")} className="h-full min-h-0" />
      <section className={DOCK}>{children}</section>
    </main>
  );
}

function Bench({ mode, snapshot, controls }: { mode: Mode; snapshot: RunSnapshot; controls: RunControlsEx }) {
  /** The snapshot on the table. Runs behind `snapshot` while a call plays out. */
  const [shown, setShown] = useState(snapshot);
  const [animating, setPlaying] = useState(false);
  const [boardAt, setBoardAt] = useState(snapshot);
  const [ppAt, setPpAt] = useState(() => ppLeft(snapshot));
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** Calls made since the page opened, newest first. */
  const [made, setMade] = useState<readonly Outcome[]>([]);
  const [setup, setSetup] = useState<Setup>(() => freshSetup(snapshot));
  const [hot, setHot] = useState<string | null>(null);
  const [gliding, setGliding] = useState(false);
  /** The step just drawn is being walked through, on the way to the next one. */
  const [walking, setWalking] = useState(false);
  /** Has never drawn a play in this browser: shown how, also before he asks. */
  const [novice, setNovice] = useState(false);
  useEffect(() => { const id = window.setTimeout(() => setNovice(!hasDrawn(browserStore())), 0); return () => window.clearTimeout(id); }, []);
  const [replay, setReplay] = useState(false);
  const [vp, setVp] = useState<Viewport>({ w: 0, h: 0 });
  const player = useRef<StagePlayer | null>(null);
  const shownRef = useRef(snapshot);
  const aiming = useRef(false);
  const clocks = useRef<{ from: RunSnapshot; to: RunSnapshot; pp: number } | null>(null);
  const ppClock = useRef<HTMLSpanElement>(null);
  const periodClock = useRef<HTMLSpanElement>(null);
  const dock = useRef<HTMLElement>(null);
  const onResult = useRef<() => void>(() => undefined);

  /** From the render that brings a new call, not from the effect that starts it: the old board must not take a tap. */
  const playing = animating || snapshot.calls.length > shown.calls.length;
  const waiting = !playing && isWaiting(shown);
  const board = useMemo(() => (waiting ? boardFor(shown, setup) : null), [waiting, shown, setup]);
  /** The pause on the table: the one play stopped at, or where the steps drawn so far lead. */
  const table = board?.sketch?.at ?? shown;
  const station = useMemo<Station>(() => {
    const rest = restingStation(table);
    const l = layoutOf(table.state);
    const man = l.carrier === null ? undefined : l.men.get(l.carrier);
    return setup.mode === "shoot" && table.state.phase.kind === "decision" && man !== undefined ? { at: "shooter", on: man } : rest;
  }, [table, setup.mode]);
  const view = useMemo(() => (vp.w === 0 ? null : makeView(cameraFor(station, vp), vp)), [station, vp]);
  const counts = useMemo(() => modeCounts(shown), [shown]);

  // ---- the table

  const hooks = useMemo(() => ({
    cue: (cue: Parameters<ReturnType<typeof sound>["play"]>[0], o: Parameters<ReturnType<typeof sound>["play"]>[1]): void => {
      const s = sound();
      if (cue === "hush" || cue === "unhush") s.hush(cue === "hush");
      s.play(cue, o);
    },
    progress: (k: number): void => {
      const c = clocks.current;
      if (c === null) return;
      const mix = (from: number, to: number): string => formatClock(Math.ceil(from + (to - from) * k));
      if (ppClock.current !== null) ppClock.current.textContent = mix(ppLeft(c.from), c.pp);
      if (periodClock.current !== null && c.from.state.clock.period === c.to.state.clock.period) periodClock.current.textContent = mix(periodLeft(c.from), periodLeft(c.to));
    },
    result: (): void => onResult.current(),
    replay: setReplay,
    resized: setVp,
  }), []);

  const onReady = useCallback((p: StagePlayer | null, size: Viewport): void => {
    player.current = p;
    if (p === null) return;
    setVp(size);
    const s = shownRef.current;
    p.hold(stillScene(s.state, numbersOf(s), s.machineState === "intro" ? 0 : 1), s.machineState === "intro" ? { at: "bench" } : restingStation(s), s.state.carrier.kind === "pp" ? s.state.carrier.id : null);
  }, []);

  /** Rest on a pause. */
  const settle = useCallback((s: RunSnapshot): void => {
    shownRef.current = s;
    setShown(s);
    setBoardAt(s);
    setPpAt(ppLeft(s));
    setSetup(freshSetup(s));
    setPlaying(false);
    aiming.current = false;
    player.current?.hold(stillScene(s.state, numbersOf(s), s.machineState === "intro" || s.machineState === "ended" ? 0 : 1), restingStation(s), s.state.carrier.kind === "pp" ? s.state.carrier.id : null, 1);
  }, []);

  // A snapshot with one more call in it is played out first; anything else is just shown. Before paint, so the last
  // call's report never flashes over the new one.
  useLayoutEffect(() => {
    const prev = shownRef.current;
    if (snapshot === prev) return;
    if (snapshot.calls.length <= prev.calls.length || snapshot.busy) {
      if (snapshot.machineState !== prev.machineState) settle(snapshot);
      return;
    }
    const call = snapshot.calls[snapshot.calls.length - 1];
    const events = snapshot.state.log.slice(prev.state.log.length);
    const p = player.current;
    if (call === undefined || p === null) { settle(snapshot); return; }
    const from = lastCallIndex(snapshot.state.log);
    const ctx = { players: snapshot.scenario.players, teams: snapshot.scenario.teams, spotName: (s: string) => { const key = `place.${s}`; return hasCopy(key) ? t(key) : ""; }, carrierId: snapshot.state.carrier.kind === "pp" ? snapshot.state.carrier.id : null };
    const review = snapshot.review;
    const better = review === null ? null : betterCall(review);
    const plain = { players: snapshot.scenario.players, goalie: snapshot.input.pk.goalie, detail: true };
    shownRef.current = snapshot;
    const pp = ppAfter(prev, snapshot);
    clocks.current = { from: prev, to: snapshot, pp };
    onResult.current = () => { setOutcome((o) => (o === null ? o : { ...o, shown: true })); setBoardAt(snapshot); setPpAt(pp); };
    setPlaying(true);
    setHot(null);
    const next: Outcome = {
      call: callWords(call, { ...plain, detail: false }), review, shown: false,
      better: better === null || review === null ? null : fillCopy("bench.better", { call: callWords(better, { ...plain, detail: true, unlike: call }), pts: ptsText(review.lossPts) }),
      narration: from < 0 ? null : narrate(snapshot.state.log, from, ctx),
    };
    setOutcome(next);
    const s = sound();
    if (review !== null) s.play(`grade${review.grade.charAt(0).toUpperCase()}${review.grade.slice(1)}` as "gradeBest", { delayS: 0.12 });
    void p.play(choreograph(prev.state, snapshot.state, events, { ...numbersOf(snapshot), aiming: aiming.current })).then(() => {
      if (player.current !== p) return;
      clocks.current = null;
      setMade((m) => [next, ...m]);
      setReplay(false);
      if (snapshot.machineState === "ended") { setShown(snapshot); setBoardAt(snapshot); setPpAt(pp); setPlaying(false); }
      else settle(snapshot);
      dock.current?.focus({ preventScroll: true });
    });
  }, [snapshot, settle, controls]);

  // A run saved in the middle of a celebration goes straight on to its faceoff.
  useEffect(() => {
    if (snapshot.machineState === "celebrating" && !playing && shownRef.current === snapshot) controls.continue();
  }, [snapshot, playing, controls]);

  // Picking a mode moves the camera; picking Shoot goes down the shooter's line.
  const stationKey = JSON.stringify(station);
  useEffect(() => {
    if (playing || !isWaiting(shownRef.current)) return;
    const want = station.at === "shooter";
    if (want === aiming.current) return;
    aiming.current = want;
    player.current?.go(station, GLIDE_MS);
    setGliding(true);
    const timer = window.setTimeout(() => setGliding(false), GLIDE_MS);
    return () => { window.clearTimeout(timer); setGliding(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stationKey is `station` by value
  }, [stationKey, playing]);

  // The man you pick for the draw is the man in the circle.
  const taker = shown.state.phase.kind === "faceoff" && board !== null ? (board.choices[0]?.call.type === "faceoff" ? board.choices[0].call.takerId : undefined) : undefined;
  useEffect(() => {
    if (taker === undefined || playing) return;
    const s = shownRef.current;
    player.current?.hold(stillScene(s.state, numbersOf(s), 1, taker), restingStation(s), null, 1);
  }, [taker, playing]);

  // ---- drawing a play: from any board but the shot's, which has its own camera, with the table standing still

  const still = waiting && !gliding && !walking && !snapshot.busy && shown.state.phase.kind === "decision";
  const skating = setup.mode === "skate", canDraw = still && setup.mode !== "shoot";
  const stroke = useRef<{ grab: Grab; before: readonly MoveLine[]; points: Vec2[] } | null>(null);
  const pen: Pen | null = !canDraw || view === null ? null : {
    grab: (x, y) => {
      const grab = grabAt(table, setup.lines, view, x, y);
      stroke.current = grab === null ? null : { grab, before: setup.lines, points: [] };
      return grab !== null;
    },
    draw: (x, y) => {
      const s = stroke.current, p = unproject(view, x, y);
      if (s === null || p === null) return;
      if (s.points.length === 0) { sound().play("rodSlide"); setHot(null); }
      s.points.push(p);
      const lines = withLine(table, s.before, s.grab, s.points);
      // Drawing on another board is asking for this one.
      setSetup((was) => (was.mode === "skate" ? { ...was, lines } : { ...FRESH_SETUP, mode: "skate", lines }));
    },
    drop: (kept) => {
      const s = stroke.current;
      stroke.current = null;
      if (s !== null && !kept) setSetup((was) => ({ ...was, lines: s.before }));
      if (kept && novice) { rememberDrawn(browserStore()); setNovice(false); }
    },
  };
  /** Pointing at a spot in the dock shows the way there. */
  const pointed = skating && board?.drawn === undefined ? board?.choices.find((c) => c.key === hot)?.at : undefined;
  const drawn = useMemo(() => {
    const at = pointed === undefined ? undefined : layoutOf(table.state).men.get(carrierOf(table)?.id ?? -1);
    return board?.drawn ?? (at === undefined || pointed === undefined ? null : { puck: strokesThrough([at, pointed]), others: [], then: [] });
  }, [board?.drawn, pointed, table]);
  useEffect(() => { player.current?.draw(walking ? null : drawn); }, [drawn, walking]);

  // Shown until something is on the ice: on this board every time, on the others until he has done it once.
  const lesson = still && drawn === null && (skating || (novice && setup.mode === "pass" && !goodLook(shown))) ? lessonFor(table) : null;
  const lessonKey = JSON.stringify(lesson);
  useEffect(() => {
    player.current?.coach(lesson);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lessonKey is `lesson` by value
  }, [lessonKey]);

  // Another step: the one just drawn is walked through, so the next is drawn from where it leaves everybody. One less: back there.
  const steps = useRef({ n: 0, state: shown.state });
  useLayoutEffect(() => {
    const was = steps.current, n = setup.before.length, p = player.current;
    steps.current = { n, state: table.state };
    if (n === was.n || playing || p === null) return;
    const rest = (): void => p.hold(stillScene(table.state, numbersOf(shown), 1), restingStation(table), table.state.carrier.kind === "pp" ? table.state.carrier.id : null, GLIDE_MS);
    if (n < was.n) { rest(); return; }
    onResult.current = () => undefined;
    setWalking(true);
    void p.play(choreograph(was.state, table.state, table.state.log, numbersOf(shown))).then(() => { if (steps.current.n === n) rest(); setWalking(false); });
  }, [setup.before, table, shown, playing]);

  // ---- calling

  const pick = useCallback((c: Choice): void => {
    if (snapshot.busy || playing) return;
    sound().play("tap");
    setHot(c.key);
    // A play of several steps is run from the top.
    if (c.call.type === "move" && c.call.more !== undefined) player.current?.hold(stillScene(shown.state, numbersOf(shown), 1), restingStation(shown), carrierOf(shown)?.id ?? null, 1);
    controls.call(c.call satisfies Call);
  }, [controls, playing, snapshot.busy, shown]);

  const onTap = (x: number, y: number): void => {
    if (playing || walking) { player.current?.skip(); return; }
    if (board === null || view === null || gliding) return;
    if (!skating || board.kind !== "decision") { const c = choiceAt(board.choices, view, x, y); if (c !== null) pick(c); return; }
    // While drawing, a tap says what he does at the end of his line: a teammate is a pass, the net is a shot. Open ice sends him there.
    const me = carrierOf(table), man = grabAt(table, [], view, x, y), net = project(view, GOAL.x, 0, GOAL.h / 2), ice = unproject(view, x, y);
    sound().play("tap");
    if (Math.hypot(net.x - x, net.y - y) < net.s * GOAL.halfW) setSetup((s) => ({ ...s, next: { act: "shoot", to: null } }));
    else if (man !== null && man.id !== me?.id) setSetup((s) => ({ ...s, next: { act: s.next === null || s.next.act === "shoot" ? "pass" : s.next.act, to: man.id } }));
    else if (man === null && me !== null && ice !== null) {
      const at = table.state.ppSpots.find((s) => s.id === me.id), line = setup.lines.find((l) => l.id === me.id);
      if (at !== undefined) { const lines = withLine(table, setup.lines, { id: me.id, from: posOf(at), base: line?.path ?? [] }, [ice]); setSetup((s) => ({ ...s, lines })); }
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (playing || walking) {
        if (e.key === " " || e.key === "Enter" || e.key === "Escape") { e.preventDefault(); player.current?.skip(); }
        return;
      }
      if (board === null) return;
      if (e.repeat) return;
      const n = Number(e.key);
      const c = Number.isInteger(n) && n >= 1 ? board.choices[n - 1] : undefined;
      if (c !== undefined) { e.preventDefault(); pick(c); return; }
      if (board.kind !== "decision") return;
      const m = e.key === "Escape" ? "pass" : MODES4.find((x) => ({ pass: "p", skate: "k", shoot: "s", set_play: "t" })[x] === e.key.toLowerCase());
      if (m !== undefined && counts[m] > 0) { e.preventDefault(); setSetup({ ...FRESH_SETUP, mode: m }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [board, counts, pick, playing, walking]);

  // ---- the building

  const left = ppAt;
  const live = snapshot.machineState !== "intro" && snapshot.machineState !== "ended";
  useEffect(() => {
    const s = sound();
    if (!live) { s.crowd(0.25, "calm"); s.tension(0); s.hush(false); return; }
    const tight = Math.max(0, 1 - left / TENSE_S);
    s.crowd(0.4 + 0.6 * (1 - Math.min(1, left / MINOR_S)), left <= TENSE_S ? "tense" : "calm");
    s.tension(left > 0 ? tight : 0);
  }, [live, left]);
  useEffect(() => {
    const onVisibility = (): void => { if (document.hidden) sound().suspend(); else sound().resume(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { document.removeEventListener("visibilitychange", onVisibility); sound().hush(false); sound().tension(0); sound().crowd(0); };
  }, []);

  const start = (): void => { sound().unlock(); controls.start(); dock.current?.focus({ preventScroll: true }); };
  const intro = shown.machineState === "intro";
  const ended = shown.machineState === "ended" && !playing;
  const resumed = outcome === null && !intro && !ended && shown.calls.length > 0;
  const goal = outcome?.shown === true && outcome.narration?.tone === "goal" && !replay && (playing || ended);
  const scorer = goal ? lastScorer(snapshot) : null;
  const carrier = carrierOf(table);
  const title = board === null ? "" : board.kind === "faceoff" ? fillCopy("bench.draw") : board.kind === "zone_entry" ? fillCopy("bench.entry") : board.kind === "breakout" ? fillCopy("bench.breakout")
    : carrier === null ? "" : fillCopy("bench.has.spot", { name: playerLabel(shown, carrier.id).lastName, spot: spotName(carrier.spot).toLowerCase() });
  const titleNum = board?.kind === "decision" && carrier !== null ? String(playerLabel(shown, carrier.id).number ?? "") : undefined;
  const read = (board?.sketch === undefined ? null : setup.before.length > 0 && setup.lines.length === 0 && carrier !== null ? fillCopy("bench.step.read", { name: playerLabel(shown, carrier.id).lastName }) : fillCopy("bench.drawn.read")) ?? (setup.mode === "skate" && board?.kind === "decision" ? drawRead(shown) : null)
    ?? (lesson !== null ? fillCopy("bench.coach") : null) ?? (setup.mode === "shoot" && board?.kind === "decision" ? shotRead(shown, setup.shot) : null) ?? benchRead(shown);

  return (
    <main className={FRAME} onPointerDown={() => sound().unlock()}>
      <h1 className="sr-only">{situationHeadline(shown.scenario)}</h1>
      <Scoreboard at={boardAt} pp={ppAt} ppRef={ppClock} periodRef={periodClock} />
      <Stage onReady={onReady} hooks={hooks} onTap={onTap} pen={pen} className={cx("min-h-0", (playing || walking) && "cursor-pointer")}>
        {/* On the draw board the ice is for drawing: only the play's own chance stands on it. */}
        {board !== null && view !== null && !gliding && !walking && !snapshot.busy && (!skating || board.kind !== "decision" || board.drawn !== undefined) ? (
          <IceTags choices={board.choices} view={view} hot={hot} disabled={false} onPick={pick} onHot={setHot} />
        ) : null}
        {playing && outcome !== null && !goal ? <Stamp outcome={outcome} /> : null}
        {goal ? (
          <div className={cx("pointer-events-none absolute inset-x-0 flex flex-col items-center gap-3", ended ? "bottom-4" : "top-[34%] -translate-y-1/2")}>
            <p className={cx("goal-word m-0", ended ? "text-[72px] side:text-[min(8vw,104px)]" : "text-[clamp(84px,26vw,220px)] side:text-[min(17vw,220px)]")}>{fillCopy("bench.goal")}</p>
            {scorer === null ? null : <p className="plate m-0 px-4 py-1.5 text-[19px] font-bold">{fillCopy("bench.goal.by", { name: scorer })}</p>}
          </div>
        ) : null}
        {replay ? <p className="plate-deep pointer-events-none absolute left-3 top-3 m-0 px-3 py-1 font-bold">{fillCopy("bench.replay")}</p> : null}
        {!playing && !intro && !ended && outcome !== null ? <Last outcome={outcome} /> : null}
      </Stage>
      <section ref={dock} tabIndex={-1} aria-label={fillCopy("play.sheet.aria")} aria-busy={playing || snapshot.busy} className={cx(DOCK, "outline-none")}>
        {intro ? <Intro snapshot={shown} onStart={start} />
          : ended ? <Ending snapshot={shown} outcome={outcome} mode={mode} />
            : board !== null ? (
              <Dock board={board} setup={setup} counts={counts} title={title} titleNum={titleNum} coat={kitsFor(shown.scenario).you} read={resumed && setup.mode === FRESH_SETUP.mode ? t("pause.resume.banner") : read} pressure={pressureOf(shown)} hot={hot} disabled={snapshot.busy || walking}
                onPick={pick} onHot={setHot} onSetup={(p) => { sound().play("rodSlide"); setHot(null); setSetup((s) => ({ ...s, ...p })); }}>
                <Made calls={made} />
              </Dock>
            ) : outcome !== null ? <Report outcome={outcome} onSkip={() => player.current?.skip()} /> : null}
      </section>
      <div className="sr-only" role="status" aria-live="polite">{spoken(outcome, board !== null ? `${title}. ${pressureOf(shown) === null ? "" : `${fillCopy(`bench.build.${pressureOf(shown) as 0 | 1 | 2 | 3}`)} `}${benchRead(shown)}` : "")}</div>
    </main>
  );
}

/** ft. The lesson's line: from the man with the puck halfway to the slot, or out of it when he is there already. */
const LESSON = { SLOT_X: 68, CLOSE: 16, OUT_X: 48 } as const;
function lessonFor(s: RunSnapshot): { from: Vec2; to: Vec2 } | null {
  const l = layoutOf(s.state), from = l.carrier === null ? undefined : l.men.get(l.carrier);
  if (from === undefined) return null;
  const far = Math.hypot(LESSON.SLOT_X - from.x, from.y) > LESSON.CLOSE;
  return { from: { x: from.x, y: from.y }, to: far ? { x: (from.x + LESSON.SLOT_X) / 2, y: from.y / 2 } : { x: LESSON.OUT_X, y: from.y >= 0 ? 20 : -20 } };
}

function lastScorer(s: RunSnapshot): string | null {
  for (let i = s.state.log.length - 1; i >= 0; i--) {
    const e = s.state.log[i];
    if (e?.kind === "goal") return typeof e.detail?.["shooterId"] === "number" ? playerLabel(s, e.detail["shooterId"]).lastName : null;
  }
  return null;
}

function spoken(o: Outcome | null, next: string): string {
  if (o === null) return next;
  if (!o.shown) return "";
  const grade = o.review === null ? "" : `${t(`grade.${o.review.grade}`)}. `;
  return `${grade}${o.better === null ? "" : `${o.better} `}${(o.narration?.lines ?? []).map((l) => `${l.text}.`).join(" ")} ${next}`.trim();
}

/** Which sweater goes with which name. The narrowest phones have no room for it beside the clocks. */
function Sweater({ coat }: { coat: Coat }) {
  return (
    <svg width="20" height="17" viewBox="0 0 20 17" className="mr-1.5 hidden align-[-2px] min-[380px]:inline-block" aria-hidden="true" stroke={PAINT.board} strokeLinejoin="round">
      <path d="M6 1h8l5 4.500-2.500 4-2-1.200V16h-9V8.300l-2 1.200L1 5.500z" fill={coat.base} strokeWidth="1.400" />
      <path d="M5.500 12.500h9" stroke={coat.trim} strokeWidth="2.600" />
    </svg>
  );
}

/** Teams and score, the power-play clock, the game clock. The clocks run while a call plays out (written by the stage). */
function Scoreboard({ at, pp, ppRef, periodRef }: { at: RunSnapshot; pp: number; ppRef: React.RefObject<HTMLSpanElement | null>; periodRef: React.RefObject<HTMLSpanElement | null> }) {
  const { teams } = at.scenario;
  const kits = kitsFor(at.scenario);
  const { score, clock } = at.state;
  const [muted, setMuted] = useState(false);
  // Read after mount: the server has no idea.
  useEffect(() => { const id = window.setTimeout(() => setMuted(sound().muted), 0); return () => window.clearTimeout(id); }, []);
  const label = fillCopy(muted ? "bench.unmute" : "bench.mute");
  return (
    <header className="flex min-h-14 items-center gap-2 border-b-2 border-ink bg-room-deep pl-1 pr-1 pt-[env(safe-area-inset-top)]">
      <Link href="/" aria-label={fillCopy("bench.leave")} className={cx("flex size-touch shrink-0 items-center justify-center rounded-part", FOCUS_RING)}>
        <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" aria-hidden="true"><path d="M4 4l12 12M16 4L4 16" /></svg>
      </Link>
      <p className="tnum m-0 flex min-w-0 grow flex-wrap items-baseline gap-x-3 text-[17px] font-bold leading-tight">
        <span className="whitespace-nowrap text-kick"><Sweater coat={kits.you} />{teams.pp} {score.pp}</span>
        <span className="whitespace-nowrap"><Sweater coat={kits.kill} />{teams.pk} {score.pk}</span>
      </p>
      <p className={cx("m-0 flex shrink-0 items-baseline gap-2 rounded-part px-2", pp <= TENSE_S && pp > 0 && "bg-kick text-ink")}>
        <span ref={ppRef} role="timer" className="type-wide tnum text-[30px]" aria-label={fillCopy("bench.clock.pp.aria", { clock: formatClock(pp) })}>{formatClock(pp)}</span>
        <span className="hidden text-[14px] font-medium lg:inline" aria-hidden="true">{fillCopy("bench.clock.pp")}</span>
      </p>
      <p className="tnum m-0 grow whitespace-nowrap text-right text-[14px] font-medium leading-tight text-ice-shade">
        <span ref={periodRef}>{formatClock(periodLeft(at))}</span>
        <span className="block">{periodWords(clock.period)}</span>
      </p>
      <button type="button" aria-label={label} aria-pressed={muted} onClick={() => { const next = !muted; setMuted(next); sound().setMuted(next); }} className={cx("flex size-touch shrink-0 cursor-pointer items-center justify-center rounded-part", FOCUS_RING)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 9.5h3.5L12 5.5v13l-4.500-4H4z" fill="currentColor" />
          {muted ? <path d="M16 9.500l5 5M21 9.500l-5 5" /> : <path d="M15.500 9a4 4 0 0 1 0 6M18.300 6.500a8 8 0 0 1 0 11" />}
        </svg>
      </button>
    </header>
  );
}

/** The grade, on the ice, while the puck is still moving. */
function Stamp({ outcome: o }: { outcome: Outcome }) {
  if (o.review === null) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
      <div className="plate-deep stamp px-4 py-2 text-[19px]"><GradeMark grade={o.review.grade} size={28} /></div>
    </div>
  );
}

/** The last call, in one line at the edge of the ice, until the next one. */
function Last({ outcome: o }: { outcome: Outcome }) {
  const line = o.narration?.lines[o.narration.lines.length - 1]?.text;
  if (line === undefined) return null;
  return (
    <div className="pointer-events-none absolute inset-x-2 top-2 flex justify-start" data-testid="last-call">
      <p className="plate-deep m-0 flex max-w-full items-center gap-2 px-2.5 py-1 text-[14px] font-semibold leading-snug">
        {o.review === null ? null : <GradeMark grade={o.review.grade} size={18} showWord={false} />}
        <span className="truncate">{line}</span>
      </p>
    </div>
  );
}

/** Beside the rink there is room for the calls so far. */
function Made({ calls }: { calls: readonly Outcome[] }) {
  if (calls.length === 0) return null;
  return (
    <div className="mt-4 hidden min-h-0 overflow-hidden border-t-2 border-ink pt-4 lg:block">
      <h3 className="m-0 mb-2 text-[13px] font-medium text-steel">{fillCopy("bench.made")}</h3>
      <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
        {calls.slice(0, MADE_SHOWN).map((o, i) => (
          <li key={calls.length - i} className="grid grid-cols-[22px_1fr] gap-x-2 leading-snug">
            {o.review === null ? <span /> : <GradeMark grade={o.review.grade} size={20} showWord={false} />}
            <span className="min-w-0"><span className="block truncate font-semibold">{o.call}</span><span className="line-clamp-2 text-[14px] text-ice-shade">{o.narration?.lines.map((l) => l.text).join(". ")}</span></span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const TONE = { good: "text-board", bad: "text-board", neutral: "text-board", goal: "text-kick", against: "text-board" } as const;

/** The dock while a call plays: what you called, how good it was, then what came of it. */
function Report({ outcome: o, onSkip }: { outcome: Outcome; onSkip?: () => void }) {
  return (
    <div className="flex h-full flex-col gap-3">
      <p className="type-wide m-0 text-[24px] leading-tight">{o.call}</p>
      {o.review === null ? null : (
        <div className="flex flex-col gap-1">
          {onSkip === undefined ? <GradeMark grade={o.review.grade} size={26} className="text-[18px]" /> : null}
          {o.better === null ? null : <p className="m-0 leading-snug text-ice-shade">{o.better}</p>}
        </div>
      )}
      {o.shown && o.narration !== null ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {o.narration.lines.map((l, i) => <li key={i} className={cx("text-[17px] font-semibold leading-snug", TONE[l.tone])}>{l.text}</li>)}
        </ul>
      ) : null}
      {onSkip === undefined ? null : (
        <button type="button" onClick={onSkip} className={cx("pick mt-auto max-w-28 grow-0", FOCUS_RING)}>{fillCopy("bench.skip")}</button>
      )}
    </div>
  );
}

function Intro({ snapshot, onStart }: { snapshot: RunSnapshot; onStart: () => void }) {
  const { scenario } = snapshot;
  const unit = snapshot.state.ppSpots.map((s) => playerLabel(snapshot, s.id).lastName);
  return (
    <div className="flex h-full flex-col gap-3">
      <p className="type-wide m-0 text-[26px] leading-[1.05] lg:text-[32px]">{situationHeadline(scenario)}</p>
      <p className="m-0 text-[16px] leading-snug">{matchupLine(scenario)}</p>
      <p className="m-0 text-[15px] leading-snug text-ice-shade">{fillCopy("bench.how")}</p>
      <p className="m-0 hidden text-[15px] leading-snug text-ice-shade lg:block">{fillCopy("bench.how.grade")}</p>
      {unit.length === 0 ? null : <p className="m-0 text-[15px] leading-snug"><span className="font-bold">{fillCopy("bench.unit")}:</span> {unit.join(", ")}</p>}
      <div className="mt-auto pt-1"><Button onClick={onStart}>{fillCopy("bench.start")}</Button></div>
    </div>
  );
}

function Ending({ snapshot, outcome, mode }: { snapshot: RunSnapshot; outcome: Outcome | null; mode: Mode }) {
  const gained = snapshot.state.score.pp - snapshot.scenario.score.pp, lost = snapshot.state.score.pk - snapshot.scenario.score.pk;
  const phase = snapshot.state.phase;
  const reason = phase.kind === "ended" ? phase.reason : null;
  const line = lost > 0 ? t("pause.end.shortie") : gained > 0 ? t("pause.end.goal") : reason === "cleared_out" ? t("pause.end.cleared") : t("pause.end.expired");
  return (
    <div className="flex h-full flex-col gap-3">
      {outcome === null ? <p className="type-wide m-0 text-[24px]">{fillCopy("bench.over")}</p> : <Report outcome={outcome} />}
      <p className="m-0 text-[17px] font-semibold leading-snug">{line}</p>
      <div className="mt-auto"><Button href={resultsHref(mode)}>{fillCopy("bench.results")}</Button></div>
    </div>
  );
}
