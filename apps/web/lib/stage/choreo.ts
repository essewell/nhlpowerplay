/**
 * The choreographer: turns one resolved call (state before, state after, the engine events between them) into a
 * timeline of tin men sliding on their pegs. It invents no outcome: every beat is an event the engine logged, drawn
 * where the engine says it happened. Clock time is compressed (a regroup takes about two seconds on screen).
 *
 * Pure and deterministic; no DOM, no clock. Building is O(E x M) for E events and M men; sampling a frame is O(M x K)
 * for K moves per man. Continuity (nobody teleports, the last frame is exactly the next pause) is tested in
 * choreo.test.ts over fuzzed runs.
 */
import { FACEOFF_DOTS, OZ_SPOTS, type KillStyle, type SpotName } from "@powerplay/engine/constants.ts";
import type { Vec2 } from "@powerplay/engine/likelihood.ts";
import { rimPath, roundNet } from "@powerplay/engine/path.ts";
import { afterGive, afterPass, afterPlay, readLines } from "@powerplay/engine/sim.ts";
import type { RunEvent, RunState, Then } from "@powerplay/engine/sim-types.ts";
import { giveAway, playMove } from "@powerplay/engine/tempo.ts";
import type { Cue as CueId, PlayOptions as PlayOpts } from "../sound/index.ts";
import { cornerAt } from "./corners.ts";
import { cutWay, nearestAlong, paintedPlay, wayLength, waysOf } from "./drawn.ts";
import { partAt, type SavePart, type TinGoalie, type TinMan } from "./figure-art.ts";
import type { Kits } from "./kits.ts";
import { bladeAt, bladeLeft, GOALIE_X, layoutOf, spotFeet, type Layout } from "./layout.ts";
import { GOAL } from "./net-art.ts";
import type { DrawnPlay, Scene, SceneMan, ShotFlight } from "./scene.ts";
import { shooterEye, type Station } from "./stations.ts";
import { Track, type Ease } from "./track.ts";

export type StageState = Pick<RunState, "phase" | "ppSpots" | "pkPos" | "carrier" | "puck" | "goalie">;

export interface CameraMove { t: number; ms: number; to: Station }
export interface TimedCue { t: number; cue: CueId; opts?: PlayOpts }
/** `result` is the moment the outcome is on screen: the scoreboard and the caption wait for it. */
export interface Timeline {
  duration: number;
  result: number;
  sample(t: number): Scene;
  camera: CameraMove[];
  cues: TimedCue[];
  /** A goal for you: play [from, to] again from behind the net. */
  replay: { from: number; to: number } | null;
}

type ManKey = "x" | "y" | "z" | "turn" | "lean" | "swing";
type PuckKey = "x" | "y" | "z" | "on";
type GoalieKey = "x" | "y" | "turn" | "reach" | "drop" | "high";
type LightKey = "lamp" | "house" | "cheer" | "bulge" | "by" | "bz" | "hush";

/** Screen milliseconds. Tuned by eye on the running game. */
const MS = {
  PASS_MIN: 230, PASS_PER_FT: 6.2, RIM_MIN: 420, RIM_PER_FT: 5.6, SKATE_MIN: 340, SKATE_PER_FT: 15, SETTLE: 460, SETTLE_PER_FT: 8.5, REACT: 90,
  LOOSE: 440, PK_HOLD: 200, CLEAR: 700, REGROUP: 800, ENTRY: 900, DRAW: 260, DIVE: 320, HOLD: 420,
  IN_NET: 380, GOAL_PARTY: 1900, AGAINST: 1500, BUZZER: 900, SHOT_PER_FT: 4.4, SHOT_MIN: 250,
} as const;
const WINDUP: Record<string, number> = { wrist: 240, snap: 170, slap: 480, one_timer: 210, backhand: 250, tip: 110, wrap_around: 420 };
const SHOT_CUE: Record<string, CueId> = {
  wrist: "shotWrist", snap: "shotWrist", slap: "shotSlap", one_timer: "oneTimer", backhand: "shotWrist", tip: "tip", wrap_around: "shotWrist",
};
/** Turned further than this a flat man is too thin to read. */
const TURN_MAX = 0.42;
/** Closer than this he has the puck, or is on the man who does: he looks up ice, not down at his feet. */
const AT_FEET_FT = 9;
/** ft. A loose puck draws men from this far, this much nearer, and no nearer than a stick. */
const CLOSE_IN = { FROM_FT: 45, FT: 5, STOP_FT: 9 } as const;
const DOWN_ICE: Vec2 = { x: -70, y: 0 };
const BENCH_DOOR: Vec2 = { x: -26, y: 40 };
const PARTY_SPINS = 2;
/** ft. How far off the shot a beaten goalie is, how far out of his net that may take him, and how far a miss goes by the post. */
const BEATEN_FT = 6.5, BEATEN_MAX_Y = 5, MISS_FT = 3.4;
/** Where a shot at `y` on the goal line, watched from behind it, passes the goalie. O(1). */
const atGoalie = (from: Vec2, y: number): number => { const e = shooterEye(from); return e.y + ((y - e.y) * (GOALIE_X - e.x)) / (GOAL.x - e.x); };
/** Share of the cut that is skated when the puck comes back in a give-and-go: it meets him in stride. */
const GIVE_BACK = 0.8;

const clampTurn = (a: number): number => Math.max(-TURN_MAX, Math.min(TURN_MAX, a));
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
/** You face up-ice at 0, the kill faces you at 0; both turn to look at the puck. */
const lookYou = (from: Vec2, at: Vec2): number =>
  dist(from, at) < AT_FEET_FT ? clampTurn(-from.y / 120) : clampTurn(Math.atan2(at.y - from.y, Math.max(1, at.x - from.x)) * 0.35);
const lookKill = (from: Vec2, at: Vec2): number =>
  dist(from, at) < AT_FEET_FT ? 0 : clampTurn(Math.atan2(from.y - at.y, Math.max(1, from.x - at.x)) * 0.35);
const num = (e: RunEvent, k: string): number | null => { const v = e.detail?.[k]; return typeof v === "number" ? v : null; };
const str = (e: RunEvent, k: string): string | null => { const v = e.detail?.[k]; return typeof v === "string" ? v : null; };
const at = (e: RunEvent): Vec2 | null => { const x = num(e, "x"), y = num(e, "y"); return x === null || y === null ? null : { x, y }; };
/** Sound pans with the ice: attackers' left is the left speaker. */
const pan = (p: Vec2): PlayOpts => ({ pan: Math.max(-0.8, Math.min(0.8, -p.y / 48)) });

/** What it takes to draw the table standing still. */
export interface StillOpts {
  /** Jersey number (or initial) printed on each of your men. */
  numberOf: (id: number) => string;
  /** His name, printed on the ice under him. Left out: no names. */
  nameOf?: (id: number) => string;
  gloveRight: boolean;
  kits: Kits;
}
export interface ChoreoOpts extends StillOpts {
  /** How this kill defends: they are drawn where the engine puts them while he skates. */
  kill: KillStyle;
  /** The camera is already behind the shooter (he was picking a target). */
  aiming?: boolean;
}

/** A still table for a state: the pause picture, and the first and last frame of every timeline. */
export function stillScene(s: StageState, o: StillOpts, hush = 0, taker?: number): Scene {
  return new Director(layoutOf(s, taker), o, hush).timeline(0, null).sample(0);
}

class Director {
  private readonly men = new Map<number, Track<ManKey>>();
  /** Men skating to the bench: gone after this time. */
  private readonly leaving = new Map<number, number>();
  private readonly kill: { track: Track<ManKey>; from: number; until: number }[] = [];
  private readonly goalie: Track<GoalieKey>;
  private readonly puck: Track<PuckKey>;
  private readonly light: Track<LightKey>;
  private readonly spot: Track<"x" | "y">;
  /** A drawn play stays on the ice until everybody is where it sent him. */
  readonly plays: { lines: DrawnPlay; from: number; until: number }[] = [];
  /** The shot, while it is on its way. */
  flight: { t0: number; t1: number; to: ShotFlight["to"] } | null = null;
  readonly camera: CameraMove[] = [];
  readonly cues: TimedCue[] = [];
  private readonly o: StillOpts;
  carrier: number | null;

  constructor(start: Layout, o: StillOpts, hush: number) {
    this.o = o;
    this.carrier = start.carrier;
    for (const [id, p] of start.men) this.men.set(id, new Track({ ...p, z: 0, turn: lookYou(p, start.puck), lean: 0, swing: 0 }));
    for (const p of start.kill) this.kill.push({ track: new Track({ ...p, z: 0, turn: lookKill(p, start.puck), lean: 0, swing: 0 }), from: -Infinity, until: Infinity });
    this.goalie = new Track({ x: GOALIE_X, y: start.goalie.y, turn: this.goalieTurn(start.goalie.y, start.puck), reach: 0, drop: start.goalie.late * 0.35, high: 0 });
    this.puck = new Track({ ...start.puck, z: 0, on: 1 });
    this.light = new Track({ lamp: 0, house: 0, cheer: 0, bulge: 0, by: 0, bz: 2, hush });
    this.spot = new Track(start.carrier === null ? { x: start.puck.x, y: start.puck.y } : { ...(start.men.get(start.carrier) ?? start.puck) });
  }

  private goalieTurn(y: number, puck: Vec2): number { return clampTurn(Math.atan2(y - puck.y, Math.max(6, GOALIE_X - puck.x)) * 0.8); }

  manAt(id: number, t: number): Vec2 { const p = this.men.get(id)?.at(t); return p === undefined ? { x: 60, y: 0 } : { x: p.x, y: p.y }; }
  killAt(i: number, t: number): Vec2 | null { const k = this.kill[i]; if (k === undefined) return null; const p = k.track.at(t); return { x: p.x, y: p.y }; }
  puckAt(t: number): Vec2 { const p = this.puck.at(t); return { x: p.x, y: p.y }; }
  nearestKill(p: Vec2, t: number): number {
    let best = -1, d = Infinity;
    this.kill.forEach((k, i) => { if (t > k.until) return; const q = k.track.at(t); const e = Math.hypot(q.x - p.x, q.y - p.y); if (e < d) { d = e; best = i; } });
    return best;
  }
  nearestMan(p: Vec2, t: number): number | null {
    let best: number | null = null, d = Infinity;
    for (const [id, tr] of this.men) { const q = tr.at(t); const e = Math.hypot(q.x - p.x, q.y - p.y); if (e < d) { d = e; best = id; } }
    return best;
  }

  man(id: number, t0: number, t1: number, to: Partial<Record<ManKey, number>>, e: Ease = "out"): void { this.men.get(id)?.move(t0, t1, to, e); }
  killer(i: number, t0: number, t1: number, to: Partial<Record<ManKey, number>>, e: Ease = "out"): void { this.kill[i]?.track.move(t0, t1, to, e); }
  puckTo(t0: number, t1: number, to: Partial<Record<PuckKey, number>>, e: Ease = "linear", bend = 0): void { this.puck.move(t0, t1, to, e, bend); }
  keeper(t0: number, t1: number, to: Partial<Record<GoalieKey, number>>, e: Ease = "out"): void { this.goalie.move(t0, t1, to, e); }
  lights(t0: number, t1: number, to: Partial<Record<LightKey, number>>, e: Ease = "out"): void { this.light.move(t0, t1, to, e); }
  spotTo(t0: number, t1: number, p: Vec2): void { this.spot.move(t0, t1, p, "inOut"); }
  /** The puck off his stick and in at a point `to`. */
  shotTo(t0: number, t1: number, to: ShotFlight["to"]): void { this.puckTo(t0, t1, to); this.flight = { t0, t1, to }; }
  /**
   * The keeper gets a part of himself in the way of `net`, late but there: his pose, and where it meets the puck.
   * He is posed first and then moved across, so the puck always ends on the part that stops it. `y`: where it gets to him.
   */
  stop(net: { y: number; z: number }, y: number, from: Vec2): { pose: Record<GoalieKey, number>; at: ShotFlight["to"]; part: SavePart } {
    const side = Math.sign(net.y), low = net.z < 2, gloveSide = (net.y < 0) === this.o.gloveRight;
    const part: SavePart = side === 0 ? "gap" : low ? "pad" : gloveSide ? "glove" : "blocker";
    const pose = { x: GOALIE_X, y: 0, turn: this.goalieTurn(y, from), reach: -side * 0.4, drop: low ? 1 : 0.25, high: 0 };
    const goalie: TinGoalie = { ...pose, gloveRight: this.o.gloveRight }, on = partAt(goalie, part, side > 0 ? -1 : 1);
    pose.y = y - on.y;
    return { pose, at: { x: Math.min(on.x, GOALIE_X) - 1.2, y, z: on.z }, part };
  }
  cue(t: number, cue: CueId, opts?: PlayOpts): void { this.cues.push(opts === undefined ? { t, cue } : { t, cue, opts }); }
  cam(t: number, ms: number, to: Station): void { this.camera.push({ t, ms, to }); }
  /** One thing along a way at a steady speed over `ms`. O(P). */
  along(way: readonly Vec2[], t0: number, ms: number, step: (t0: number, t1: number, p: Vec2) => void): void {
    const total = wayLength(way);
    if (total === 0) return;
    let done = 0;
    way.slice(1).forEach((p, i) => { const from = done; done += dist(way[i] ?? p, p); step(t0 + (ms * from) / total, t0 + (ms * done) / total, p); });
  }
  allMen(): number[] { return [...this.men.keys()]; }
  killCount(): number { return this.kill.length; }

  swing(id: number, t: number, windup: number): void {
    this.man(id, t, t + windup, { swing: -1, lean: 0.05 }, "out");
    this.man(id, t + windup, t + windup + 90, { swing: 1, lean: -0.08 }, "in");
    this.man(id, t + windup + 240, t + windup + 520, { swing: 0, lean: 0 }, "inOut");
  }

  /** Long enough that the man with the farthest to go still slides. */
  settleMs(t: number, to: Layout, least: number): number {
    let far = 0;
    for (const [id, p] of to.men) far = Math.max(far, dist(this.men.has(id) ? this.manAt(id, t) : { x: BENCH_DOOR.x, y: -BENCH_DOOR.y }, p));
    to.kill.forEach((p, i) => { far = Math.max(far, dist(this.killAt(i, t) ?? BENCH_DOOR, p)); });
    return Math.max(least, far * MS.SETTLE_PER_FT);
  }

  /** Both benches slide to where the next pause needs them. Everyone who joins or leaves uses the bench door. */
  settle(t0: number, ms: number, to: Layout, e: Ease = "inOut", keepPuck = false): void {
    for (const [id, p] of to.men) {
      const pose = { ...p, z: 0, turn: lookYou(p, to.puck), lean: 0, swing: 0 };
      const track = this.men.get(id);
      if (track === undefined) {
        const joined = new Track<ManKey>({ x: BENCH_DOOR.x, y: -BENCH_DOOR.y, z: 0, turn: 0, lean: 0, swing: 0 });
        this.men.set(id, joined);
        joined.move(t0, t0 + ms, pose, e);
      } else track.move(t0, t0 + ms, pose, e);
    }
    for (const [id, track] of this.men) {
      if (to.men.has(id) || this.leaving.has(id)) continue;
      track.move(t0, t0 + ms, { x: BENCH_DOOR.x - 20, y: -BENCH_DOOR.y, z: 0 }, "linear");
      this.leaving.set(id, t0 + ms);
    }
    to.kill.forEach((p, i) => {
      const pose = { ...p, z: 0, turn: lookKill(p, to.puck), lean: 0, swing: 0 };
      const k = this.kill[i];
      if (k === undefined) {
        const track = new Track<ManKey>({ x: BENCH_DOOR.x, y: BENCH_DOOR.y, z: 0, turn: 0, lean: 0, swing: 0 });
        track.move(t0, t0 + ms, pose, e);
        this.kill.push({ track, from: t0, until: Infinity });
      } else k.track.move(t0, t0 + ms, pose, e);
    });
    this.kill.forEach((k, i) => {
      if (i < to.kill.length || k.until !== Infinity) return;
      k.track.move(t0, t0 + ms, { x: BENCH_DOOR.x - 20, y: BENCH_DOOR.y }, "linear");
      k.until = t0 + ms;
    });
    this.keeper(t0, t0 + ms, { x: GOALIE_X, y: to.goalie.y, turn: this.goalieTurn(to.goalie.y, to.puck), reach: 0, drop: to.goalie.late * 0.35, high: 0 }, "out");
    if (!keepPuck) this.puckTo(t0, t0 + ms, { ...to.puck, z: 0, on: 1 }, e);
    this.carrier = to.carrier;
    this.spotTo(t0, t0 + ms, to.carrier === null ? to.puck : (to.men.get(to.carrier) ?? to.puck));
  }

  timeline(duration: number, replay: Timeline["replay"], result = duration): Timeline {
    const { men, leaving, kill, goalie, puck, light, spot, o, plays, flight } = this;
    return {
      duration, result, replay, camera: this.camera, cues: this.cues,
      sample: (t) => {
        const T = Math.max(0, t);
        const p = puck.at(T), l = light.at(T), g = goalie.at(T), sp = spot.at(T);
        const play = plays.find((x) => T >= x.from && T < x.until);
        const you: SceneMan[] = [...men].flatMap(([id, tr]) => {
          if (T >= (leaving.get(id) ?? Infinity)) return [];
          const m = tr.at(T);
          return { id, ...m, kit: "you", number: o.numberOf(id), left: bladeLeft(m), ...(o.nameOf === undefined ? {} : { name: o.nameOf(id) }) } satisfies SceneMan;
        });
        const them = kill.flatMap((k, i): SceneMan[] => {
          if (T < k.from || T >= k.until) return [];
          const m = k.track.at(T);
          return [{ id: -1 - i, ...m, kit: "kill" satisfies TinMan["kit"], number: "", left: m.y > 0 }];
        });
        const trail: [number, number, number][] = [];
        for (let i = 6; i >= 0; i--) { const q = puck.at(Math.max(0, T - i * 16)); if (q.on > 0.5) trail.push([q.x, q.y, q.z + 0.3]); }
        const head = trail[trail.length - 1], tail = trail[0];
        const moving = head !== undefined && tail !== undefined && Math.hypot(head[0] - tail[0], head[1] - tail[1]) > 5;
        return {
          kits: o.kits, men: [...them, ...you],
          goalie: { x: g.x, y: g.y, turn: g.turn, gloveRight: o.gloveRight, reach: g.reach, drop: g.drop, high: g.high },
          puck: p.on < 0.5 ? null : {
            x: p.x, y: p.y, z: p.z, ...(moving ? { trail } : {}),
            ...(flight !== null && T >= flight.t0 && T < flight.t1 ? { shot: { k: (T - flight.t0) / (flight.t1 - flight.t0), to: flight.to } } : {}),
          },
          lamp: l.lamp, house: l.house, cheer: l.cheer, cheerPhase: T / 1000,
          bulge: { amount: l.bulge, y: l.by, z: l.bz }, hush: l.hush, spot: { x: sp.x, y: sp.y },
          ...(play === undefined ? {} : { play: play.lines }),
        };
      },
    };
  }
}

type Pause = StageState & Pick<RunState, "arrival">;
/** Build the timeline for the events of one call. `events[0]` is the "call" event; a play of several steps has a "next" for every one after it. */
export function choreograph(prev: Pause, next: StageState, events: readonly RunEvent[], o: ChoreoOpts): Timeline {
  let call = events[0];
  const kind = call === undefined ? "" : (str(call, "type") ?? "");
  const taker = call === undefined ? null : num(call, "takerId");
  const start = layoutOf(prev, taker ?? undefined);
  const goalTo = layoutOf(next);
  const d = new Director(start, o, 1);
  d.lights(0, 260, { hush: 0 });
  d.cue(0, "unhush");
  let t = o.aiming === true ? 60 : 120;
  let shot: { id: number; release: number; net: { y: number; z: number }; option: string } | null = null;
  let replay: Timeline["replay"] = null;
  let result: number | null = null;
  let settled = false;
  let flipped = false;
  const inZone = next.phase.kind === "decision";
  let corner = call === undefined ? null : str(call, "corner");
  let option = call === undefined ? "" : (str(call, "option") ?? "");
  /** What the step on the ice starts from, and what the pass at the end of it leads to when another one follows. */
  let now: Pause = prev, men = start.men;
  let upNext = nextPause(now, events, 0, o.kill);
  /** Where everybody is going: the next step's start, or the next pause. */
  let goal: Layout | null = upNext !== null ? layoutOf(upNext) : inZone ? goalTo : null;

  const kick = (id: number, ms: number): void => { d.man(id, t, t + ms * 0.5, { swing: 0.5 }, "out"); d.man(id, t + ms * 0.5, t + ms, { swing: 0 }, "inOut"); };
  const passTo = (to: Vec2, missed: boolean): number => {
    const from = d.puckAt(t), way = [from, ...roundNet(from, to), to];
    const ms = MS.PASS_MIN + wayLength(way) * MS.PASS_PER_FT;
    if (d.carrier !== null) kick(d.carrier, 240);
    d.cue(t, "pass", pan(from));
    if (way.length > 2) d.along(way, t, ms, (t0, t1, p) => d.puckTo(t0, t1, { ...p, z: 0 }));
    else d.puckTo(t, t + ms, { ...to, z: 0 }, "linear", missed ? 0 : 0.02);
    d.spotTo(t, t + ms, to);
    return ms;
  };
  /** Everybody along his way at once, up to `share` of it; the puck goes with `withPuck`. */
  const skateAll = (ways: ReadonlyMap<number, Vec2[]>, ms: number, share = 1, withPuck: number | null = null): void => {
    for (const [who, whole] of ways) {
      const way = cutWay(whole, wayLength(whole) * share), end = way[way.length - 1], home = way[0];
      if (end === undefined || home === undefined) continue;
      const pose = { turn: lookYou(home, end), lean: Math.max(-0.2, Math.min(0.2, (home.y - end.y) * 0.01)) };
      d.along(way, t, ms, (t0, t1, p) => {
        d.man(who, t0, t1, { ...p, ...pose }, "linear");
        if (who === withPuck) { d.puckTo(t0, t1, { ...bladeAt(p), z: 0 }); d.spotTo(t0, t1, p); }
      });
      d.man(who, t + ms, t + ms + 160, { lean: 0 });
    }
  };
  /** The kill and goalie chase the puck to their next places while it is still moving: late, never early. */
  const chase = (ms: number, to: Layout | null = goal): void => {
    if (to === null) return;
    to.kill.forEach((p, i) => d.killer(i, t + MS.REACT, t + ms + 220, { ...p, turn: lookKill(p, to.puck), lean: (p.y - (d.killAt(i, t)?.y ?? p.y)) * -0.012 }, "inOut"));
    d.keeper(t + MS.REACT, t + ms + 260, { y: to.goalie.y, drop: to.goalie.late * 0.35, reach: 0 }, "inOut");
  };
  /** When the camera is down behind the shooter. One move: a second one on top of it would jerk. */
  let inPlace: number | null = null;
  const dive = (from: number, on: Vec2): void => { d.cam(from, MS.DIVE, { at: "shooter", on }); inPlace = from + MS.DIVE; };
  const shoot = (id: number, opt: string, net: { y: number; z: number }): void => {
    const p = d.manAt(id, t);
    if (o.aiming === true) d.cam(t, 1, { at: "shooter", on: p });
    else if (inPlace === null) dive(t, p);
    const w = WINDUP[opt] ?? WINDUP["wrist"] ?? 240;
    // He lets go once it can be seen from where the camera is going.
    t = Math.max(t, (inPlace ?? t) - w);
    d.man(id, t, t + w, { turn: 0 }, "out");
    d.swing(id, t, w);
    d.cue(t + w + 40, SHOT_CUE[opt] ?? "shotWrist", pan(p));
    shot = { id, release: t + w + 50, net, option: opt };
    t += w + 50;
  };
  const flight = (to: Vec2): number => MS.SHOT_MIN + dist(d.puckAt(t), to) * MS.SHOT_PER_FT;
  const backToBench = (at_: number, on?: Vec2): void => d.cam(at_, 520, on === undefined ? { at: "bench" } : { at: "pause", on });
  const battle = (p: Vec2): void => {
    const mine = d.nearestMan(p, t), theirs = d.nearestKill(p, t);
    if (mine !== null) { d.man(mine, t, t + 260, { x: p.x - 3, y: p.y + 3.4, turn: 0.3 }); d.man(mine, t + 260, t + MS.LOOSE, { lean: 0.14, swing: 0.6 }); }
    if (theirs >= 0) { d.killer(theirs, t, t + 260, { x: p.x + 3.4, y: p.y - 3.2, turn: 0.3 }); d.killer(theirs, t + 260, t + MS.LOOSE, { lean: -0.14 }); }
    d.puckTo(t + 200, t + 330, { x: p.x + 1.4, y: p.y + 1.6 }, "out");
    d.puckTo(t + 340, t + MS.LOOSE, { x: p.x - 0.8, y: p.y - 1.4 }, "out");
    // Nobody stands and watches: everyone near enough to matter closes in on it.
    const close = (from: Vec2 | null, step: (to: Vec2) => void): void => {
      const far = from === null ? 0 : dist(from, p);
      if (from !== null && far < CLOSE_IN.FROM_FT && far > CLOSE_IN.STOP_FT) { const k = Math.min(CLOSE_IN.FT, far - CLOSE_IN.STOP_FT) / far; step({ x: from.x + (p.x - from.x) * k, y: from.y + (p.y - from.y) * k }); }
    };
    for (const id of d.allMen()) if (id !== mine) close(d.manAt(id, t), (to) => d.man(id, t + MS.REACT, t + MS.LOOSE, { ...to, turn: lookYou(to, p) }, "inOut"));
    for (let i = 0; i < d.killCount(); i++) if (i !== theirs) close(d.killAt(i, t), (to) => d.killer(i, t + MS.REACT, t + MS.LOOSE, { ...to, turn: lookKill(to, p) }, "inOut"));
    d.cue(t + 240, "skate", pan(p));
    d.cue(t + 330, "boards", { ...pan(p), gain: 0.35 });
    t += MS.LOOSE;
  };
  const killTakes = (i: number, p: Vec2): void => {
    const who = i >= 0 && i < d.killCount() ? i : d.nearestKill(p, t);
    const from = who >= 0 ? d.killAt(who, t) : null;
    const ms = Math.max(200, dist(d.puckAt(t), p) * 7, (from === null ? 0 : dist(from, p)) * 9);
    if (who >= 0) d.killer(who, t, t + ms, { x: Math.min(88, p.x + 1.2), y: p.y - 4.4, lean: 0, turn: 0 });
    d.puckTo(t, t + ms * 0.8, { ...p, z: 0, on: 1 }, "out");
    t += ms;
  };

  for (let i = 1; i < events.length; i++) {
    const e = events[i];
    if (e === undefined) continue;
    const hit = e.detail?.["hit"] === true;
    switch (e.kind) {
      case "next":
        if (upNext === null) break;
        call = e; corner = str(e, "corner"); option = str(e, "option") ?? "";
        now = upNext; men = layoutOf(now).men;
        upNext = nextPause(now, events, i, o.kill);
        goal = upNext !== null ? layoutOf(upNext) : inZone ? goalTo : null;
        // Nothing is settled until the last step is.
        result = null;
        break;
      case "draw:faceoff": {
        const dot = prev.phase.kind === "faceoff" ? FACEOFF_DOTS[prev.phase.dot] : FACEOFF_DOTS.centre;
        d.cue(t, "puckDrop", pan(dot));
        d.puckTo(t, t + 40, { ...dot, z: 5 }); d.puckTo(t + 40, t + 230, { z: 0 }, "in");
        if (taker !== null) { d.man(taker, t, t + 200, { swing: -0.4 }); d.man(taker, t + 200, t + 300, { swing: 0.8 }, "in"); }
        d.killer(0, t + 200, t + 300, { swing: 0.6, lean: -0.1 }, "in");
        t += 300;
        d.cue(t, "receive", pan(dot));
        if (hit) { const ms = d.settleMs(t, goalTo, 560); d.settle(t, ms, goalTo, "inOut", true); d.puckTo(t, t + 420, { ...goalTo.puck }, "out"); settled = true; result ??= t + 200; t += ms; }
        else { const k = d.killAt(0, t) ?? dot; result ??= t; d.puckTo(t, t + 260, { x: k.x + 5, y: k.y + 7 }, "out"); t += 260; }
        break;
      }
      case "draw:pass": {
        const toId = num(e, "to");
        if (e.detail?.["give"] === true && toId !== null && d.carrier !== null && call !== undefined) {
          // Everybody goes while the puck is on its way to the man who gives it back.
          const id = d.carrier, lines = readLines(str(call, "lines") ?? "");
          const play = giveAway(now.ppSpots, { ...ANYBODY, id, pos: now.puck }, lines, o.kill, now.arrival);
          if (!play.ok) break;
          const ways = waysOf(men, now.ppSpots, play.value, lines, id), wall = ways.get(toId)?.at(-1) ?? d.manAt(toId, t);
          const between = afterGive(now as RunState, play.value, id, toId, o.kill);
          const ms = MS.SKATE_MIN + Math.max(...[...ways.values()].map(wayLength)) * MS.SKATE_PER_FT;
          d.plays.push({ lines: paintedPlay(men, ways, id, thenOf(call)), from: d.plays.length === 0 ? 0 : t, until: t + ms });
          skateAll(ways, ms);
          d.cue(t, "skate", pan(d.manAt(id, t)));
          const stop = hit ? bladeAt(wall) : events.slice(i + 1).map(at).find((p) => p !== null) ?? midpoint(d.puckAt(t), wall);
          const passMs = passTo(stop, !hit);
          chase(ms, between.ok ? layoutOf(between.value) : undefined);
          if (hit) { d.cue(t + passMs, "receive", pan(stop)); d.carrier = toId; t += Math.max(passMs, ms * GIVE_BACK); }
          else { t += passMs * 0.92; d.cue(t, "block", { ...pan(stop), gain: 0.6 }); }
          break;
        }
        const target = toId === null ? null : goal?.men.get(toId) ?? d.manAt(toId, t);
        if (e.detail?.["rim"] === true && target !== null) {
          // Round the boards and behind the net, and onto his stick if he gets there first.
          const from = d.puckAt(t), stop = hit ? bladeAt(target) : (at(e) ?? target), way = [from, ...rimPath(from, stop), stop];
          const ms = MS.RIM_MIN + wayLength(way) * MS.RIM_PER_FT;
          if (d.carrier !== null) kick(d.carrier, 240);
          d.cue(t, "pass", pan(from)); d.cue(t + ms * 0.2, "boards", { ...pan(from), gain: 0.45 }); d.cue(t + ms * 0.8, "boards", { ...pan(stop), gain: 0.45 });
          d.along(way, t, ms, (t0, t1, p) => d.puckTo(t0, t1, { ...p, z: 0 }));
          d.spotTo(t, t + ms, target);
          if (hit) { chase(ms); d.cue(t + ms, "receive", pan(stop)); d.carrier = toId; }
          t += ms;
          result ??= t;
        } else if (hit && toId !== null && target !== null) {
          const blade = bladeAt(target);
          if (e.detail?.["setPlay"] === true) {
            // He is moving into the shot: slide him to the spot the play is drawn up for.
            const spot = str(e, "spot");
            const at2 = spot === null ? target : layoutSpot(spot, target);
            const b2 = bladeAt(at2);
            const ms = passTo(b2, false);
            d.man(toId, t, t + ms, { ...at2, turn: lookYou(at2, { x: GOAL.x, y: 0 }) }, "inOut");
            d.man(toId, t + ms * 0.4, t + ms, { swing: -1 }, "out");
            d.keeper(t + MS.REACT, t + ms + 260, { y: at2.y * 0.05 }, "inOut");
            // The pass is watched home from the bench; the dive starts as it lands.
            dive(t + ms - 80, at2);
            t += ms - 40;
            d.carrier = toId;
            shoot(toId, option, cornerAt(corner ?? ""));
          } else {
            const ms = passTo(blade, false);
            chase(ms);
            d.cue(t + ms, "receive", pan(blade));
            d.man(toId, t + ms - 60, t + ms + 160, { ...target, turn: lookYou(target, { x: GOAL.x, y: 0 }), swing: 0 });
            t += ms;
            result ??= t;
            d.carrier = toId;
          }
        } else if (toId !== null) {
          const stop = events.slice(i + 1).map(at).find((p) => p !== null) ?? midpoint(d.puckAt(t), d.manAt(toId, t));
          t += passTo(stop, true) * 0.92;
          d.cue(t, "block", { ...pan(stop), gain: 0.6 });
        }
        break;
      }
      case "draw:intercept": {
        const p = at(e) ?? d.puckAt(t);
        result ??= t;
        if (hit) killTakes(num(e, "pkIndex") ?? -1, p);
        break;
      }
      case "draw:skate": {
        const id = d.carrier;
        if (id === null) break;
        const from = d.manAt(id, t), spot = str(e, "to") ?? "", to = Object.hasOwn(OZ_SPOTS, spot) ? OZ_SPOTS[spot as SpotName] : from;
        const text = call === undefined ? null : str(call, "lines");
        const lines = text === null ? [{ id, path: [[to.x, to.y] as const] }] : readLines(text), then = call === undefined ? null : thenOf(call);
        // Only the odds need to know who he is, and they were drawn already.
        const play = playMove(now.ppSpots, { ...ANYBODY, id, pos: now.puck }, lines, now.pkPos, o.kill, now.arrival);
        if (!play.ok) break;
        const ways = waysOf(men, now.ppSpots, play.value, lines, id), mine = ways.get(id) ?? [from];
        const far = Math.max(...[...ways.values()].map(wayLength)), lost = hit ? null : (at(e) ?? from);
        const share = lost === null || wayLength(mine) === 0 ? 1 : nearestAlong(mine, lost) / wayLength(mine);
        const ms = (MS.SKATE_MIN + far * MS.SKATE_PER_FT) * Math.max(0.2, share);
        skateAll(ways, ms, share, id);
        if (text !== null) d.plays.push({ lines: paintedPlay(men, ways, id, then), from: d.plays.length === 0 ? 0 : t, until: t + ms });
        d.cue(t, "skate", pan(from)); d.cue(t + ms * 0.5, "skate", pan(mine[mine.length - 1] ?? from));
        const after = afterPlay(now as RunState, play.value, id, o.kill, then?.type === "shoot");
        chase(ms, after.ok ? layoutOf(after.value) : undefined);
        t += ms;
        result ??= then === null || !hit ? t : null;
        if (lost !== null) killTakes(num(e, "pkIndex") ?? -1, lost);
        break;
      }
      case "draw:block": {
        const id = num(e, "shooterId");
        if (shot === null && id !== null) shoot(id, option, cornerAt(corner ?? ""));
        if (hit) {
          // He steps into it well short of the net, so watch it from the bench.
          const p = at(e) ?? { x: 70, y: 0 };
          d.cam(Math.max(0, t - 60), 160, { at: "bench" });
          const k = num(e, "pkIndex") ?? d.nearestKill(p, t);
          d.killer(k, Math.max(0, t - 220), t + 90, { x: p.x, y: p.y, lean: 0.35, z: 0 });
          const ms = Math.max(120, flight(p) * 0.8);
          d.puckTo(t, t + ms, { ...p, z: 1.4 });
          t += ms;
          d.cue(t, "block", pan(p));
          result = t;
          d.puckTo(t, t + 260, { x: p.x - 7, y: p.y + (p.y > 0 ? 7 : -7), z: 0 }, "out");
          t += 300;
        }
        break;
      }
      case "save": {
        const s = shot as { net: { y: number; z: number } } | null;
        const net = s?.net ?? { y: 0, z: 1 };
        const { pose, at: at3, part } = d.stop(net, atGoalie(d.puckAt(t), net.y), d.puckAt(t)), ms = flight(at3);
        d.shotTo(t, t + ms, at3);
        d.keeper(t + ms * 0.3, t + ms, pose, "inOut");
        t += ms;
        result = t;
        d.cue(t, part === "glove" ? "glove" : "save", pan(at3));
        d.cue(t + 40, "ohh");
        const nextKind = events[i + 1];
        const frozen = nextKind?.kind === "draw:freeze" && nextKind.detail?.["hit"] === true;
        if (frozen) {
          // In the glove it stays there, held up for everyone to see. Off anything else he smothers it where it drops.
          if (part !== "glove") {
            d.puckTo(t, t + 170, { x: GOALIE_X - 2.6, z: 0 }, "in");
            d.keeper(t + 90, t + 300, { drop: 1, reach: pose.reach * 0.4 }, "inOut");
          }
          d.cue(t + 320, "whistle");
          t += MS.HOLD + 180;
          backToBench(t - 40);
        } else {
          // Out it comes: the camera is already on its way back to see where to.
          backToBench(t + 60);
          d.puckTo(t, t + 360, { x: 81, y: net.y * 1.3 + (net.y >= 0 ? 6 : -6), z: 0 }, "out");
          t += 360;
        }
        break;
      }
      case "miss": {
        const s = shot as { net: { y: number; z: number } } | null;
        const net = s?.net ?? { y: 3, z: 5 };
        const side = net.y === 0 ? 1 : Math.sign(net.y);
        // Past the post with ice in between, whatever he was aiming at, so nobody takes it for a goal.
        const wide = { y: side * (GOAL.halfW + MISS_FT), z: net.z > 2 ? net.z : 1.2 };
        const ms = flight({ x: GOAL.x, y: wide.y });
        d.keeper(t + ms * 0.3, t + ms, { y: 0, reach: -side * 0.15, drop: net.z < 2 ? 0.7 : 0.2, high: 0 }, "inOut");
        d.shotTo(t, t + ms, { x: GOAL.x, ...wide });
        d.puckTo(t + ms, t + ms + 90, { x: 99, y: wide.y * 1.15, z: wide.z });
        t += ms;
        result = t;
        d.cue(t + 80, "miss", pan({ x: 99, y: wide.y }));
        d.cue(t + 100, "boards", pan({ x: 99, y: wide.y }));
        backToBench(t + 120);
        // Off the boards and round, where the race for it is.
        d.puckTo(t + 90, t + 480, { x: 92, y: side * 20, z: 0 }, "out");
        t += 480;
        break;
      }
      case "draw:rebound": case "draw:miss_recover": case "draw:blocked_recover": case "draw:loose": {
        const p = e.kind === "draw:loose" ? (at(e) ?? d.puckAt(t)) : d.puckAt(t);
        if (e.kind !== "draw:loose" || dist(p, d.puckAt(t)) > 2) d.puckTo(t, t + 120, { ...p, z: 0, on: 1 }, "out");
        battle(p);
        const by = num(e, "byId");
        if (hit && by !== null) { const m = d.manAt(by, t); d.puckTo(t, t + 200, bladeAt({ x: (m.x + p.x) / 2, y: (m.y + p.y) / 2 }), "out"); d.man(by, t, t + 200, { x: (m.x + p.x) / 2, y: (m.y + p.y) / 2 }); d.cue(t + 120, "receive", pan(p)); t += 200; d.carrier = by; }
        else if (!hit) killTakes(num(e, "pkIndex") ?? -1, p);
        break;
      }
      case "draw:pk_possession": {
        const p = at(e) ?? d.puckAt(t);
        killTakes(num(e, "pkIndex") ?? -1, p);
        result ??= t;
        t += MS.PK_HOLD * 0.5;
        if (num(e, "outcome") === 2) {
          const by = num(e, "byId");
          if (by !== null) { d.man(by, t, t + 260, { x: p.x - 3, y: p.y + 3 }, "in"); d.cue(t + 230, "boards", { ...pan(p), gain: 0.5 }); d.carrier = by; t += 300; }
        }
        break;
      }
      case "clear": {
        const later = events.slice(i + 1).some((x) => x.kind === "clear");
        const from = d.puckAt(t);
        const side = from.y >= 0 ? 1 : -1;
        const k = d.nearestKill(from, t);
        if (k >= 0) { d.killer(k, t, t + 120, { swing: 1 }, "in"); d.killer(k, t + 180, t + 400, { swing: 0 }); }
        d.cue(t + 80, "clear", pan(from));
        result ??= t + 100;
        d.puckTo(t + 100, t + 100 + MS.CLEAR, { x: DOWN_ICE.x, y: side * 14, z: 0 }, "out", side * 0.05);
        d.cam(t + 180, 700, { at: "rush" });
        for (const id of d.allMen()) { const m = d.manAt(id, t); d.man(id, t + 160, t + 1000, { x: m.x - 40, y: m.y * 0.8, turn: 0 }, "in"); }
        t += later ? 500 : MS.CLEAR;
        break;
      }
      case "draw:breakout":
        if (hit) {
          d.puckTo(t, t + 30, { x: DOWN_ICE.x, y: 0 });
          if (next.phase.kind === "zone_entry" || next.phase.kind === "breakout") { const ms = d.settleMs(t, goalTo, MS.REGROUP); d.settle(t, ms, goalTo, "inOut"); settled = true; d.cue(t + 200, "skate"); d.cue(t + 520, "skate"); t += ms; }
        }
        break;
      case "draw:entry": {
        const id = d.carrier;
        if (id === null) break;
        const lane = str(e, "lane");
        const y = lane === "left" ? 24 : lane === "right" ? -24 : 0;
        const from = d.manAt(id, t);
        const line = { x: 24, y };
        const method = str(e, "method");
        d.cue(t, "skate"); d.cue(t + 330, "skate");
        d.man(id, t, t + MS.ENTRY * 0.62, { ...line, turn: lookYou(from, line), lean: -y * 0.004 }, "inOut");
        d.puckTo(t, t + MS.ENTRY * 0.62, bladeAt(line, bladeLeft(line)), "inOut");
        d.spotTo(t, t + MS.ENTRY * 0.62, line);
        for (const other of d.allMen()) if (other !== id) { const m = d.manAt(other, t); d.man(other, t, t + MS.ENTRY * 0.62, { x: Math.min(20, m.x + 16) }, "inOut"); }
        t += MS.ENTRY * 0.62;
        if (method === "drop") { d.cue(t - 160, "pass"); d.puckTo(t - 160, t + 60, { x: 8, y: y * 0.5 }, "out"); }
        if (method === "dump") { d.cue(t, "shotWrist"); d.puckTo(t, t + 420, { x: 92, y: y === 0 ? 26 : y * 1.2, z: 0 }, "out"); d.cue(t + 380, "boards"); t += 420; }
        if (hit) { d.cam(t - 120, 760, { at: "bench" }); result ??= t; }
        else { const p = events.slice(i + 1).map(at).find((q) => q !== null) ?? d.puckAt(t); result ??= t; killTakes(-1, p); d.cam(t, 600, { at: "bench" }); }
        break;
      }
      case "setup":
        if (str(e, "trigger") === "entry" && inZone) { const ms = d.settleMs(t, goalTo, 700); d.settle(t, ms, goalTo, "inOut"); settled = true; d.cue(t + ms * 0.5, "receive"); t += ms; }
        break;
      case "sh_chance": {
        // Your end is off the table: he goes past the camera with it.
        const p = at(e) ?? d.puckAt(t);
        const k = d.nearestKill(p, t);
        if (k >= 0) d.killer(k, t, t + 900, { x: -40, y: p.y * 0.3, turn: 0 }, "in");
        d.puckTo(t, t + 860, { x: -44, y: p.y * 0.3 }, "in");
        d.cam(t, 800, { at: "rush" });
        d.cue(t, "skate"); d.cue(t + 300, "skate"); d.cue(t + 620, "skate");
        t += 1100;
        result = t;
        break;
      }
      case "goal": {
        if (e.detail?.["side"] === "pk") {
          d.cue(t, "against");
          d.lights(t, t + 120, { house: 0.25 });
          for (const id of d.allMen()) d.man(id, t, t + 500, { lean: 0.16 });
          result = t;
          t += MS.AGAINST;
          break;
        }
        const s = shot as { id: number; release: number; net: { y: number; z: number } } | null;
        const net = s?.net ?? { y: 3, z: 4 };
        const ms = flight({ x: GOAL.x, y: net.y });
        d.shotTo(t, t + ms, { x: GOAL.x + 0.1, y: net.y, z: net.z });
        // He is beaten: caught on whichever side of the shot he need not go far for, so the way in is open to see.
        const by = atGoalie(d.puckAt(t), net.y), away = by > 0 || (by === 0 && prev.goalie.y < 0) ? -1 : 1;
        d.keeper(t + ms * 0.3, t + ms + 60, { y: Math.max(-BEATEN_MAX_Y, Math.min(BEATEN_MAX_Y, by + away * BEATEN_FT)), reach: -away * 0.35, drop: net.z < 2 ? 0.8 : 0.35, high: 0 }, "inOut");
        const release = s?.release ?? t;
        t += ms;
        result = t;
        // Into the twine, down to the ice, and there it stays for all to see.
        d.puckTo(t, t + 80, { x: GOAL.x + 3.4, y: net.y * 0.92, z: net.z }, "out");
        d.puckTo(t + 80, t + 300, { x: GOAL.x + 2, y: net.y * 0.55, z: 0 }, "in");
        d.puckTo(t + 300, t + 370, { z: 0.7 }, "out"); d.puckTo(t + 370, t + 440, { z: 0 }, "in");
        d.lights(t, t + 60, { bulge: 1, by: net.y, bz: net.z, lamp: 1 }); d.lights(t + 70, t + 420, { bulge: 0.12, house: 1, cheer: 1.6 });
        d.cue(t, "goalHorn"); d.cue(t, "goalRoar");
        // From where the puck comes into the picture: nobody waits for a wind-up twice.
        replay = { from: Math.max(0, release - 90, t - 300), to: t + 440 };
        const party = t + 420;
        d.cam(t + MS.IN_NET + 220, 560, { at: "bench" });
        d.allMen().forEach((id, k) => {
          const base = party + k * 55;
          const m = d.manAt(id, base);
          const turn = Math.PI * 2 * PARTY_SPINS;
          d.man(id, base, base + 1300, { turn, z: 0, swing: -0.6, x: m.x, y: m.y }, "inOut");
          d.man(id, base + 1300, base + 1301, { turn: 0 }, "linear");
        });
        for (let k = 0; k < d.killCount(); k++) d.killer(k, party, party + 500, { lean: 0.12 * (k % 2 === 0 ? 1 : -1) });
        t = party + MS.GOAL_PARTY - 420;
        break;
      }
      case "cut_by_clock": {
        // It never got there.
        result ??= t + 260;
        d.puckTo(t, t + 520, { x: Math.min(84, d.puckAt(t).x + 9) }, "out");
        t += 420;
        break;
      }
      case "period_end": d.cue(t, "buzzer"); result ??= t; t += MS.BUZZER; break;
      case "end": {
        const reason = str(e, "reason");
        if (reason === "pp_expired" || reason === "cleared_out") d.cue(t, "penaltyOver");
        else if (reason === "game_end" && str(e, "detail") !== "ot_goal") d.cue(t, "buzzer");
        result ??= t;
        flipped = true;
        // The horn is seen from the bench, wherever the last call was being watched from.
        if (replay === null) d.cam(t, 520, { at: "bench" });
        t += reason === "sh_goal" || str(e, "detail") === "ot_goal" ? 200 : MS.BUZZER;
        break;
      }
      default: break;
    }
  }

  if (!flipped) {
    if (!settled) {
      if (goalTo.up === "draw") { d.puckTo(t, t + 1, { on: 0 }); }
      const ms = d.settleMs(t, goalTo, MS.SETTLE);
      d.settle(t, ms, goalTo, "inOut", goalTo.up === "draw");
      t += ms;
      if (goalTo.up === "draw") { d.puckTo(t, t + 1, { ...goalTo.puck, z: 0, on: 0 }); d.puckTo(t + 1, t + 2, { on: 1 }); t += 2; }
    }
    const on = goalTo.carrier === null ? goalTo.puck : (goalTo.men.get(goalTo.carrier) ?? goalTo.puck);
    d.cam(Math.max(0, t - 380), 420, stationFor(next, on));
    // The lamp comes down as play stops, so the next pause starts dark.
    d.lights(Math.max(0, t - 260), t, { hush: 1, lamp: 0, house: 0, cheer: 0, bulge: 0 });
    d.cue(t - 200, "hush");
  }
  return d.timeline(t + 30, replay, Math.min(result ?? t, t));
}

/** The pause the step that starts at `events[i]` leads to, when there is another step after it. O(S + D). */
function nextPause(from: Pause, events: readonly RunEvent[], i: number, kill: KillStyle): Pause | null {
  const call = events[i], then = call === undefined ? null : thenOf(call), id = from.carrier.kind === "pp" ? from.carrier.id : null;
  if (call === undefined || then?.type !== "pass" || id === null || !events.slice(i + 1).some((e) => e.kind === "next")) return null;
  const lines = readLines(str(call, "lines") ?? "");
  const play = lines.length === 0 ? null : playMove(from.ppSpots, { ...ANYBODY, id, pos: from.puck }, lines, from.pkPos, kill, from.arrival);
  const there = play === null ? from as RunState : play.ok ? afterPlay(from as RunState, play.value, id, kill) : null;
  const s = there === null ? null : "ok" in there ? (there.ok ? there.value : null) : there;
  const next = s === null ? null : afterPass(s, then.to, kill);
  return next?.ok === true ? { ...next.value, phase: { kind: "decision" } } : null;
}

const ANYBODY = { name: "", playmakingMult: 1, finishingMult: 1, puckControlMult: 1, accuracy: 1, shootsLeft: true } as const;
/** The preset action of a logged drawn play. */
function thenOf(call: RunEvent): Then | null {
  const to = num(call, "to") ?? -1, corner = (str(call, "corner") ?? "five_hole") as Extract<Then, { type: "shoot" }>["corner"];
  switch (str(call, "then")) {
    case "pass": return { type: "pass", to };
    case "one_timer": case "give_and_go": return { type: str(call, "then") === "one_timer" ? "one_timer" : "give_and_go", to, corner };
    case "shoot": return { type: "shoot", option: (str(call, "option") ?? "wrist") as Extract<Then, { type: "shoot" }>["option"], corner };
    default: return null;
  }
}
const midpoint = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const layoutSpot = (spot: string, fallback: Vec2): Vec2 => (Object.hasOwn(OZ_SPOTS, spot) ? spotFeet(spot as SpotName) : fallback);

export function stationFor(s: Pick<StageState, "phase">, on: Vec2): Station {
  switch (s.phase.kind) {
    case "faceoff": return { at: "draw", on };
    case "zone_entry": case "breakout": return { at: "rush" };
    default: return { at: "pause", on };
  }
}
