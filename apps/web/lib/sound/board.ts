/**
 * The mixer. Owns the AudioContext and the render worker; runs on the main thread. Every method is safe to call at any
 * time: with no AudioContext (server, old browser, blocked, not unlocked yet) it only remembers state and stays silent.
 *
 *   voices -> sfx --------------------------\
 *   beds -> hush low-pass -> hush duck -----> limiter -> master (mute) -> out
 */
import { mulberry32 } from "@powerplay/engine/modes.ts";
import { BEDS, CUES, render, specOf, type Cue, type Mood, type SoundId } from "./synth.ts";
import type { RenderReply, RenderRequest } from "./worker.ts";

export type { Cue, Mood } from "./synth.ts";
export interface PlayOptions { pan?: number; gain?: number; rate?: number; delayS?: number }
export interface SoundBoardOptions {
  /** Return null when the platform has no Web Audio. */
  createContext?: () => AudioContext | null;
  createWorker?: () => Worker | null;
  muted?: boolean;
  onMuted?: (muted: boolean) => void;
}

/** ASSUMPTION — tune. More than this at once is mush, and phones start to drop audio. */
export const MAX_VOICES = 20;
/** A cue asked for before it has been rendered still plays if it is ready this soon; later than this it would lie. */
const LATE_S = 0.25;
const RESUME_WAIT_MS = 400;
const OPEN_HZ = 9000, HUSHED_HZ = 340, HUSHED_GAIN = 0.35;
const CROWD_TAU_S = 0.5, HUSH_TAU_S = 0.12, UNHUSH_TAU_S = 0.3, MUTE_TAU_S = 0.02;
/** Browsers add make-up gain after a compressor; this takes it back out. */
const MASTER = 0.8;
const BPM_MIN = 64, BPM_MAX = 132;

interface Voice { sources: AudioBufferSourceNode[]; gain: GainNode; big: boolean }
interface Graph {
  ctx: AudioContext; sfx: GainNode; master: GainNode; hushFilter: BiquadFilterNode; hushGain: GainNode;
  beds: Map<Mood, { gain: GainNode; sources: AudioBufferSourceNode[] }>;
}

/** Clamp, with a default for undefined and NaN: AudioParams throw on non-finite numbers. */
const num = (v: number | undefined, fallback: number, lo: number, hi: number): number =>
  v === undefined || Number.isNaN(v) ? fallback : Math.min(hi, Math.max(lo, v));

function defaultContext(): AudioContext | null {
  const w = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  return Ctor ? new Ctor({ latencyHint: "interactive" }) : null;
}
function defaultWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  // The literal `new Worker(new URL(...))` form is what lets the bundler emit the worker chunk.
  return new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
}

/** Render order: stick-and-puck sounds, then the crowd, then the big moments (which cannot come first in a run). */
const CUE_IDS = Object.keys(CUES) as Cue[];
const isBig = (id: SoundId): boolean => { const s = specOf(id); return Boolean(s.tuned || s.half); };
const WARM_ORDER: readonly SoundId[] = [...CUE_IDS.filter((c) => !isBig(c)), ...(Object.keys(BEDS) as Mood[]), ...CUE_IDS.filter(isBig)];

export class SoundBoard {
  private readonly opts: SoundBoardOptions;
  private graph: Graph | null = null;
  private worker: Worker | null = null;
  private readonly buffers = new Map<SoundId, AudioBuffer>();
  private queue: SoundId[] = [];
  private rendering: SoundId | null = null;
  private readonly late = new Map<Cue, { at: number; o: PlayOptions }>();
  private readonly voices: Voice[] = [];
  private readonly rng = mulberry32(1);
  private beatTimer: ReturnType<typeof setTimeout> | null = null;
  private crowdLevel = 0;
  private crowdMood: Mood = "calm";
  private hushed = false;
  private tensionLevel = 0;
  private isMuted: boolean;
  private unlockAsked = false;
  private waking = false;
  private asleep = false;
  private dead = false;
  private warned = false;
  private workerFailed = false;

  constructor(opts: SoundBoardOptions = {}) {
    this.opts = opts;
    this.isMuted = opts.muted ?? false;
  }

  get muted(): boolean { return this.isMuted; }

  /** Call from a tap or key press. Builds the context once; later calls only wake it if the browser put it to sleep. */
  async unlock(): Promise<void> {
    if (this.dead) return;
    this.unlockAsked = true;
    if (this.isMuted) return; // nothing is created until they turn the sound on
    this.asleep = false;
    this.safely(() => { this.graph ??= this.build(); });
    const ctx = this.graph?.ctx;
    if (!ctx) return;
    this.warm();
    this.applyCrowd();
    if (ctx.state === "running") return;
    this.waking = true;
    // resume() can stay pending for ever when the browser is not satisfied it was a gesture; never hang the caller on it.
    await Promise.race([
      ctx.resume().catch((e: unknown) => this.warn(e)),
      new Promise((r) => setTimeout(r, RESUME_WAIT_MS)),
    ]);
    this.waking = false;
  }

  play(cue: Cue, o: PlayOptions = {}): void {
    const g = this.graph;
    if (!g || this.dead || this.isMuted || this.asleep || (g.ctx.state !== "running" && !this.waking)) return;
    const buffer = this.buffers.get(cue);
    if (!buffer) {
      this.late.set(cue, { at: g.ctx.currentTime, o });
      this.request(cue);
      return;
    }
    this.safely(() => this.start(g, cue, buffer, o));
  }

  /** How loud the building is (0..1) and whether it is chatting or leaning in. Ramps; call it as often as you like. */
  crowd(level: number, mood: Mood = this.crowdMood): void {
    this.crowdLevel = num(level, 0, 0, 1);
    this.crowdMood = mood;
    this.applyCrowd();
  }

  /** The room holds its breath: crowd bed only. The lamp's own sounds are the "hush" and "unhush" cues. */
  hush(on: boolean): void {
    this.hushed = on;
    this.applyHush();
  }

  tension(level: number): void {
    this.tensionLevel = num(level, 0, 0, 1);
    if (this.tensionLevel === 0) this.stopBeat();
    else if (this.beatTimer === null && !this.dead) this.beat();
  }

  setMuted(m: boolean): void {
    if (m === this.isMuted) return;
    this.isMuted = m;
    this.opts.onMuted?.(m);
    const g = this.graph;
    if (g) this.safely(() => g.master.gain.setTargetAtTime(m ? 0 : MASTER, g.ctx.currentTime, MUTE_TAU_S));
    if (!m && this.unlockAsked) void this.unlock(); // the toggle press is itself the gesture
  }

  suspend(): void {
    this.asleep = true;
    this.graph?.ctx.suspend().catch((e: unknown) => this.warn(e));
  }

  resume(): void {
    this.asleep = false;
    if (!this.isMuted) this.graph?.ctx.resume().catch((e: unknown) => this.warn(e));
  }

  dispose(): void {
    if (this.dead) return;
    this.dead = true;
    this.stopBeat();
    this.worker?.terminate();
    this.worker = null;
    this.queue = [];
    this.late.clear();
    this.voices.length = 0;
    this.buffers.clear();
    // Closing the context stops and releases every node in it.
    this.graph?.ctx.close().catch((e: unknown) => this.warn(e));
    this.graph = null;
  }

  // ---- internals -------------------------------------------------------------------------------------------

  private warn(e: unknown): void {
    if (this.warned) return;
    this.warned = true;
    console.warn(`PowerPlay: sound trouble, playing on without it: ${e instanceof Error ? e.message : String(e)}`);
  }
  /** Sound must never take the game down with it. */
  private safely(fn: () => void): void {
    try { fn(); } catch (e) { this.warn(e); }
  }

  private build(): Graph | null {
    const ctx = (this.opts.createContext ?? defaultContext)();
    if (!ctx) return null;
    const master = ctx.createGain();
    master.gain.value = MASTER;
    master.connect(ctx.destination);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 4;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.14;
    limiter.connect(master);
    const sfx = ctx.createGain();
    sfx.connect(limiter);
    const hushGain = ctx.createGain();
    hushGain.gain.value = this.hushed ? HUSHED_GAIN : 1;
    hushGain.connect(limiter);
    const hushFilter = ctx.createBiquadFilter();
    hushFilter.type = "lowpass";
    hushFilter.frequency.value = this.hushed ? HUSHED_HZ : OPEN_HZ;
    hushFilter.connect(hushGain);
    return { ctx, sfx, master, hushFilter, hushGain, beds: new Map() };
  }

  /** O(voices). */
  private start(g: Graph, cue: Cue, buffer: AudioBuffer, o: PlayOptions): void {
    const spec = specOf(cue);
    const at = g.ctx.currentTime + num(o.delayS, 0, 0, 60);
    // Two hits never sound identical: a little pitch and level drift, except on anything that is in tune.
    const vary = spec.tuned ? 0 : this.rng() * 2 - 1;
    const rate = num(o.rate, 1, 0.25, 4) * (1 + 0.035 * vary);
    const gain = g.ctx.createGain();
    gain.gain.value = num(o.gain, 1, 0, 4) * spec.gain * (spec.tuned ? 1 : 0.92 + 0.16 * this.rng());
    gain.connect(g.sfx);
    const pan = num(o.pan, 0, -1, 1);
    const sides = spec.wide ? [[-0.65, 1], [0.65, 0.965]] as const : [[pan, 1]] as const;
    const sources = sides.map(([p, r]) => this.source(g, buffer, p, rate * r, gain));
    const voice: Voice = { sources, gain, big: isBig(cue) };
    this.makeRoom(g);
    this.voices.push(voice);
    sources[0]!.onended = () => {
      const i = this.voices.indexOf(voice);
      if (i >= 0) this.voices.splice(i, 1);
    };
    for (const s of sources) s.start(at);
  }

  private source(g: Graph, buffer: AudioBuffer, pan: number, rate: number, to: AudioNode): AudioBufferSourceNode {
    const src = g.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    // Safari before 14.1 has no StereoPannerNode: play it centred.
    const p = typeof g.ctx.createStereoPanner === "function" ? g.ctx.createStereoPanner() : null;
    if (p) { p.pan.value = pan; src.connect(p); p.connect(to); } else src.connect(to);
    return src;
  }

  /** At the cap, the oldest stick-and-puck sound goes first; the horn and the crowd go only if nothing else can. */
  private makeRoom(g: Graph): void {
    if (this.voices.length < MAX_VOICES) return;
    const i = Math.max(0, this.voices.findIndex((v) => !v.big));
    const [v] = this.voices.splice(i, 1);
    if (!v) return;
    const now = g.ctx.currentTime;
    v.gain.gain.setTargetAtTime(0, now, 0.008);
    for (const s of v.sources) s.stop(now + 0.05);
  }

  private applyCrowd(): void {
    const g = this.graph;
    if (!g) return;
    this.safely(() => {
      for (const mood of Object.keys(BEDS) as Mood[]) {
        const target = mood === this.crowdMood ? this.crowdLevel * BEDS[mood].gain : 0;
        let bed = g.beds.get(mood);
        if (!bed && target > 0) {
          const buffer = this.buffers.get(mood);
          if (!buffer) { this.request(mood); continue; } // comes back here when it is rendered
          const gain = g.ctx.createGain();
          gain.gain.value = 0;
          gain.connect(g.hushFilter);
          // One mono loop becomes a wide room: two copies half a loop apart, at speeds that never line up again.
          const sources = ([[-0.75, 1, 0], [0.75, 0.983, buffer.duration / 2]] as const).map(([pan, rate, offset]) => {
            const s = this.source(g, buffer, pan, rate, gain);
            s.loop = true;
            s.start(g.ctx.currentTime, offset);
            return s;
          });
          bed = { gain, sources };
          g.beds.set(mood, bed);
        }
        bed?.gain.gain.setTargetAtTime(target, g.ctx.currentTime, CROWD_TAU_S);
      }
    });
  }

  private applyHush(): void {
    const g = this.graph;
    if (!g) return;
    const tau = this.hushed ? HUSH_TAU_S : UNHUSH_TAU_S;
    this.safely(() => {
      g.hushFilter.frequency.setTargetAtTime(this.hushed ? HUSHED_HZ : OPEN_HZ, g.ctx.currentTime, tau);
      g.hushGain.gain.setTargetAtTime(this.hushed ? HUSHED_GAIN : 1, g.ctx.currentTime, tau);
    });
  }

  private beat(): void {
    this.play("heartbeat", { gain: 0.35 + 0.65 * this.tensionLevel });
    const bpm = BPM_MIN + (BPM_MAX - BPM_MIN) * this.tensionLevel;
    this.beatTimer = setTimeout(() => this.beat(), 60_000 / bpm);
  }
  private stopBeat(): void {
    if (this.beatTimer !== null) clearTimeout(this.beatTimer);
    this.beatTimer = null;
  }

  private warm(): void {
    if (this.queue.length > 0 || this.buffers.size > 0 || this.rendering) return;
    this.queue = [...WARM_ORDER];
    this.pump();
  }
  /** Move one sound to the front of the render queue. O(queue). */
  private request(id: Cue | Mood): void {
    if (this.rendering === id) return;
    // A bed takes as long as thirty puck sounds, so it waits its turn; warm() already queued it.
    if (id in BEDS && this.queue.includes(id)) return;
    this.queue = [id, ...this.queue.filter((q) => q !== id)];
    this.pump();
  }

  /** One render in flight at a time, so an urgent request waits for one cue at most. */
  private pump(): void {
    const ctx = this.graph?.ctx;
    if (this.rendering || this.dead || !ctx) return;
    const id = this.queue.shift();
    if (!id) {
      this.worker?.terminate(); // everything is rendered and kept; the thread has no more work
      this.worker = null;
      return;
    }
    this.rendering = id;
    this.safely(() => { this.worker ??= this.makeWorker(); });
    if (this.worker) {
      const req: RenderRequest = { id, ctxRate: ctx.sampleRate };
      this.worker.postMessage(req);
      return;
    }
    const inline = (): void => { if (!this.dead) this.safely(() => this.ready({ id, ...render(id, ctx.sampleRate) })); };
    if (typeof requestIdleCallback === "function") requestIdleCallback(inline, { timeout: 200 });
    else setTimeout(inline, 0);
  }

  private makeWorker(): Worker | null {
    if (this.workerFailed) return null;
    const w = (this.opts.createWorker ?? defaultWorker)();
    if (!w) return null;
    w.onmessage = (e: MessageEvent<RenderReply>) => this.safely(() => this.ready(e.data));
    w.onerror = () => {
      // Blocked or failed to load: render on this thread instead, one cue per idle slot.
      this.workerFailed = true;
      w.terminate();
      this.worker = null;
      if (this.rendering) this.queue.unshift(this.rendering);
      this.rendering = null;
      this.pump();
    };
    return w;
  }

  private ready({ id, pcm, rate }: RenderReply): void {
    const g = this.graph;
    this.rendering = null;
    if (!g || this.dead) return;
    try {
      const buffer = g.ctx.createBuffer(1, pcm.length, rate);
      buffer.copyToChannel(pcm, 0);
      this.buffers.set(id, buffer);
      if (id in BEDS) this.applyCrowd();
      else this.playLate(g, id as Cue);
    } finally {
      this.pump(); // one bad buffer must not stall the rest of the queue
    }
  }
  private playLate(g: Graph, cue: Cue): void {
    const want = this.late.get(cue);
    this.late.delete(cue);
    if (!want) return;
    const waited = g.ctx.currentTime - want.at, delay = want.o.delayS ?? 0;
    if (waited - delay < LATE_S) this.play(cue, { ...want.o, delayS: Math.max(0, delay - waited) });
  }
}
