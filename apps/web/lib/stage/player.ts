/**
 * The live table: one canvas, one animation loop. Plays timelines from the choreographer, moves the camera between
 * stations, and keeps a little life in the table while it waits for your call. Main thread only; one per canvas.
 * Each frame is O(men) plus the table layer, which is cached while the camera is still.
 */
import type { Cue, PlayOptions } from "../sound/index.ts";
import { makeView, mixCamera, type Camera, type View, type Viewport } from "./camera.ts";
import type { Timeline } from "./choreo.ts";
import type { Ctx } from "./paint.ts";
import { paintAction, paintTable, type DrawnPlay, type Scene } from "./scene.ts";
import { cameraFor, type Station } from "./stations.ts";
import { ease } from "./track.ts";

export interface PlayerHooks {
  cue?(cue: Cue, o: PlayOptions): void;
  /** 0..1 through the current timeline, every frame. */
  progress?(k: number): void;
  /** The outcome is on screen. Once per timeline, also when it is skipped. */
  result?(): void;
  replay?(on: boolean): void;
  /** Frame size changed: anything placed over the ice has to move. */
  resized?(vp: Viewport): void;
}

/** Feel. Tuned by eye. */
const FEEL = {
  MAX_DPR: 2, MAX_STEP_MS: 50, SHOT_SLOW: 0.62, SHOT_SLOW_MS: 260, REPLAY_RATE: 0.4, REPLAY_TAIL_MS: 260,
  SHAKE_PX: 9, SHAKE_MS: 420, IDLE_LEAN: 0.012, DRIBBLE_FT: 1.1, DRIBBLE_HZ: 1.5, DRIBBLE_MS: 160, REDUCED_HOLD_MS: 650, LESSON_MS: 1900, FAR_CUE_MS: 400,
} as const;

interface Run { tl: Timeline; t: number; cue: number; cam: number; told: boolean; replaying: boolean; done: () => void }

export class StagePlayer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: Ctx | null;
  private readonly table: HTMLCanvasElement;
  private readonly tableCtx: Ctx | null;
  private readonly hooks: PlayerHooks;
  private readonly watch: ResizeObserver;
  private vp: Viewport = { w: 0, h: 0 };
  private dpr = 1;
  private reduced = false;
  private frame = 0;
  private last = 0;
  private clock = 0;
  private scene: Scene | null = null;
  private carrierId: number | null = null;
  /** Whose hands the puck was last at rest in, and since when. */
  private dribbler: number | null = null;
  private restAt = 0;
  /** The play being drawn over the pause on screen. */
  private drawn: DrawnPlay | null = null;
  /** Showing how it is done: out of this man, to there. */
  private lesson: { from: { x: number; y: number }; to: { x: number; y: number } } | null = null;
  private lessonAt = 0;
  private station: Station = { at: "bench" };
  private from: { cam: Camera; aim: number } | null = null;
  /** Where the last shot is lined up from. */
  private aimFrom: { x: number; y: number } | null = null;
  private move = { t0: 0, ms: 1 };
  private run: Run | null = null;
  private tableKey = "";
  /** Long over. Must be finite: the shake goes into setTransform, and a canvas ignores a transform that holds NaN. */
  private shakeAt: number = -FEEL.SHAKE_MS;
  private dead = false;

  constructor(canvas: HTMLCanvasElement, hooks: PlayerHooks) {
    this.canvas = canvas;
    this.hooks = hooks;
    this.ctx = canvas.getContext("2d");
    this.table = document.createElement("canvas");
    this.tableCtx = this.table.getContext("2d");
    this.watch = new ResizeObserver(() => this.resize());
    this.watch.observe(canvas);
    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  dispose(): void {
    this.dead = true;
    cancelAnimationFrame(this.frame);
    this.watch.disconnect();
    this.run?.done();
    this.run = null;
  }

  setReduced(on: boolean): void { this.reduced = on; }
  get size(): Viewport { return this.vp; }
  get playing(): boolean { return this.run !== null; }
  viewAt(s: Station): View { return makeView(cameraFor(s, this.vp), this.vp); }

  private resize(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    this.dpr = Math.min(FEEL.MAX_DPR, window.devicePixelRatio || 1);
    if (w === this.vp.w && h === this.vp.h && this.canvas.width === Math.round(w * this.dpr)) return;
    this.vp = { w, h };
    for (const c of [this.canvas, this.table]) { c.width = Math.round(w * this.dpr); c.height = Math.round(h * this.dpr); }
    this.tableKey = "";
    this.paint();
    this.hooks.resized?.(this.vp);
  }

  /** Hold a picture. The camera glides there, or cuts when ms is 0 or motion is reduced. */
  hold(scene: Scene, station: Station, carrierId: number | null, ms = 0): void {
    if (this.scene === null || this.run !== null || carrierId !== this.carrierId) this.restAt = this.clock;
    this.scene = scene;
    this.carrierId = this.dribbler = carrierId;
    this.go(station, ms);
  }

  /** Show a play being drawn, or take it off the ice. */
  draw(play: DrawnPlay | null): void { this.drawn = play; }

  /** Show how a line is drawn, over the pause, until it is told to stop. */
  coach(lesson: { from: { x: number; y: number }; to: { x: number; y: number } } | null): void { this.lesson = lesson; this.lessonAt = this.clock; }

  go(station: Station, ms: number): void {
    this.from = ms <= 1 || this.reduced ? null : { cam: this.camera(), aim: this.aim() };
    this.station = station;
    this.move = { t0: this.clock, ms: Math.max(1, ms) };
  }

  /** Play one call through. Resolves when the table is at rest again (or straight away without a canvas). */
  play(tl: Timeline): Promise<void> {
    this.run?.done();
    return new Promise((resolve) => {
      if (this.ctx === null || this.dead) { this.hooks.result?.(); resolve(); return; }
      this.carrierId = null;
      this.run = { tl, t: this.reduced ? tl.result : 0, cue: 0, cam: 0, told: false, replaying: false, done: resolve };
    });
  }

  /** Straight to the end. A goal still shows its result first. */
  skip(): void {
    const r = this.run;
    if (r === null) return;
    if (r.replaying) { this.finish(r); return; }
    r.t = r.t < r.tl.result ? r.tl.result : r.tl.duration;
    // Everything that would have sounded in between stays quiet; the moment itself does not.
    while ((r.tl.cues[r.cue]?.t ?? Infinity) < r.t - 1) r.cue++;
  }

  private finish(r: Run): void {
    if (r.replaying) this.hooks.replay?.(false);
    this.scene = r.tl.sample(r.tl.duration);
    this.dribbler = null;
    this.run = null;
    r.done();
  }

  private readonly tick = (now: number): void => {
    if (this.dead) return;
    const dt = Math.min(FEEL.MAX_STEP_MS, this.last === 0 ? 16 : now - this.last);
    this.last = now;
    this.clock += dt;
    if (this.run !== null) this.step(this.run, dt);
    this.paint();
    this.frame = requestAnimationFrame(this.tick);
  };

  private step(r: Run, dt: number): void {
    const { tl } = r;
    if (r.replaying && tl.replay !== null) {
      r.t += dt * FEEL.REPLAY_RATE;
      if (r.t >= tl.replay.to + FEEL.REPLAY_TAIL_MS * FEEL.REPLAY_RATE) this.finish(r);
      return;
    }
    if (this.reduced) { this.stepReduced(r, dt); return; }
    const closing = this.station.at === "shooter" && r.t < tl.result && r.t > tl.result - FEEL.SHOT_SLOW_MS;
    r.t += dt * (closing ? FEEL.SHOT_SLOW : 1);
    for (let m = tl.camera[r.cam]; m !== undefined && m.t <= r.t; m = tl.camera[++r.cam]) this.go(m.to, m.ms);
    for (let c = tl.cues[r.cue]; c !== undefined && c.t <= r.t; c = tl.cues[++r.cue]) {
      if (r.t - c.t < FEEL.FAR_CUE_MS) this.hooks.cue?.(c.cue, c.opts ?? {});
      if (c.cue === "goalHorn") this.shakeAt = this.clock;
    }
    if (!r.told && r.t >= tl.result) { r.told = true; this.hooks.result?.(); }
    this.hooks.progress?.(Math.min(1, r.t / tl.duration));
    if (r.t < tl.duration) return;
    if (tl.replay !== null) {
      r.replaying = true;
      r.t = tl.replay.from;
      this.go({ at: "goal", on: { x: 60, y: tl.sample(tl.result).bulge.y } }, 0);
      this.hooks.replay?.(true);
      return;
    }
    this.finish(r);
  }

  /** No camera moves, no slides: the outcome, held long enough to read, then the next pause. */
  private stepReduced(r: Run, dt: number): void {
    if (!r.told) {
      r.told = true;
      this.hooks.result?.();
      this.hooks.progress?.(1);
      for (const c of r.tl.cues) if (Math.abs(c.t - r.tl.result) < FEEL.FAR_CUE_MS) this.hooks.cue?.(c.cue, c.opts ?? {});
    }
    r.t += dt;
    if (r.t < r.tl.result + FEEL.REDUCED_HOLD_MS) return;
    const end = r.tl.camera[r.tl.camera.length - 1];
    if (end !== undefined) this.go(end.to, 0);
    this.finish(r);
  }

  private camera(): Camera {
    const to = cameraFor(this.station, this.vp);
    if (this.from === null) return to;
    const k = ease("inOut", (this.clock - this.move.t0) / this.move.ms);
    if (k >= 1) this.from = null;
    return this.from === null ? to : mixCamera(this.from.cam, to, k);
  }
  private aim(): number {
    const to = this.station.at === "shooter" ? 1 : 0;
    return this.from === null ? to : this.from.aim + (to - this.from.aim) * ease("inOut", (this.clock - this.move.t0) / this.move.ms);
  }

  private now(): Scene | null {
    const r = this.run;
    if (r !== null) {
      if (this.reduced) return r.replaying ? r.tl.sample(r.t) : r.tl.sample(r.tl.result + 80);
      return this.alive(r.tl.sample(r.t), r.replaying ? 0 : 1 - r.t / FEEL.DRIBBLE_MS);
    }
    const l = this.lesson, k = this.reduced ? 1 : ((this.clock - this.lessonAt) % FEEL.LESSON_MS) / FEEL.LESSON_MS;
    const s = this.scene === null ? null : { ...this.scene, ...(this.drawn === null ? {} : { play: this.drawn }), ...(l === null ? {} : { coach: { ...l, k } }) };
    if (s === null || this.reduced) return s;
    return { ...this.alive(s, (this.clock - this.restAt) / FEEL.DRIBBLE_MS), ring: this.carrierId !== null };
  }

  /**
   * Everyone shifts his weight, always, and the man with the puck stickhandles while he waits: `dribble` (cut to 0..1)
   * lets that start and stop without a jump of the puck. O(men).
   */
  private alive(s: Scene, dribble: number): Scene {
    const w = this.clock / 1000, k = Math.min(1, Math.max(0, dribble)), beat = Math.sin(w * Math.PI * 2 * FEEL.DRIBBLE_HZ) * k;
    return {
      ...s,
      men: s.men.map((m, i) => ({ ...m, lean: (m.lean ?? 0) + Math.sin(w * 1.7 + i * 2.1) * FEEL.IDLE_LEAN, swing: (m.swing ?? 0) + (m.id === this.dribbler ? beat * 0.16 : 0) })),
      puck: s.puck === null || this.dribbler === null ? s.puck : { ...s.puck, y: s.puck.y + beat * FEEL.DRIBBLE_FT },
    };
  }

  private paint(): void {
    const { ctx, tableCtx, vp, dpr } = this;
    const base = this.now();
    if (ctx === null || tableCtx === null || base === null || vp.w === 0) return;
    const aim = this.aim();
    if (this.station.at === "shooter") this.aimFrom = this.station.on;
    const scene = aim > 0 ? { ...base, aim, ...(this.aimFrom === null ? {} : { aimFrom: this.aimFrom }) } : base;
    const cam = this.camera();
    const view = makeView(cam, vp);
    const since = this.clock - this.shakeAt;
    const shake = this.reduced || since > FEEL.SHAKE_MS ? 0 : FEEL.SHAKE_PX * (1 - since / FEEL.SHAKE_MS) ** 2;
    ctx.setTransform(dpr, 0, 0, dpr, Math.sin(since * 0.09) * shake * dpr, Math.cos(since * 0.13) * shake * dpr);
    if (this.from !== null || scene.cheer > 0.01) {
      this.tableKey = "";
      paintTable(ctx, view, scene);
    } else {
      const key = `${this.station.at}|${JSON.stringify(cam)}|${scene.house.toFixed(2)}|${scene.kits.crowd.join()}`;
      if (key !== this.tableKey) {
        this.tableKey = key;
        tableCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintTable(tableCtx, view, scene);
      }
      ctx.drawImage(this.table, 0, 0, vp.w, vp.h);
    }
    paintAction(ctx, view, scene);
  }
}
