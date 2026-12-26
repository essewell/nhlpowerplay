/**
 * What the player can choose at a pause, once. The tags on the ice, the keys in the dock and the number keys all read
 * the same list, so they can never disagree. Pure over a snapshot; every number is copied from an engine option.
 * Complexity: O(C x F) for C options and F filters, C is about 80.
 */
import type { EntryMethod, FaceoffTarget, PpFormationName } from "@powerplay/engine/sim-types.ts";
import type { Call, CallOption } from "@powerplay/engine/sim-types.ts";
import { BACK_DOOR, MOVE, NET, TEMPO, type ShotOption, type SpotName } from "@powerplay/engine/constants.ts";
import { posOf } from "@powerplay/engine/formation.ts";
import { buildOf, killStyleOf, setPlayReceiver, setPlayTarget } from "@powerplay/engine/tempo.ts";
import { zoneFor } from "@powerplay/engine/likelihood.ts";
import type { RunSnapshot } from "../contracts.ts";
import { pctValue, spotName, t } from "../copy.ts";
import { cornerAt } from "../stage/corners.ts";
import { layoutOf, spotFeet } from "../stage/layout.ts";
import { GOAL } from "../stage/net-art.ts";
import { MAN_FT } from "../stage/figure-art.ts";
import type { DrawnPlay } from "../stage/scene.ts";
import { another, BLANK, drawingOf, lastThen, undone, type Next, type Sketch } from "./draw.ts";
import { ENTRY_LANES, entryMethods, faceoffTakers, groupOptions, playerLabel, sortByChance, type GroupedOptions } from "./options.ts";
import { fillCopy } from "./strings.ts";

export type Mode4 = "pass" | "skate" | "shoot" | "set_play";
export const MODES4 = ["pass", "skate", "shoot", "set_play"] as const satisfies readonly Mode4[];

/** Where a choice sits on the table (feet). `head` is the top of the man standing there, for taps on the man himself: his tag hangs under his peg. */
export interface Anchor { x: number; y: number; z: number; head?: number }
export interface Choice {
  key: string;
  call: Call;
  label: string;
  sub: string | null;
  /** The number on the back of the man it is about. */
  num?: string;
  /** Said by screen readers in place of label + sub. */
  spoken: string;
  p: number;
  cut: boolean;
  at: Anchor;
  /** Printed on the ice instead of the chance, where the chance is the same everywhere. */
  tag?: string;
}

/** The parts of a call picked before the last tap. null = the best one on offer. */
export interface Setup extends Sketch {
  mode: Mode4;
  shot: ShotOption | null;
  taker: number | null;
  method: EntryMethod | null;
  formation: PpFormationName | null;
}
export const FRESH_SETUP: Setup = { mode: "pass", shot: null, taker: null, method: null, formation: null, ...BLANK };

/** `num`: the number on his back, where the label is a man's name. */
export interface Segment { id: string; label: string; num?: string; p: number | null; on: boolean; patch: Partial<Setup> }
export interface Board {
  kind: "decision" | "faceoff" | "zone_entry" | "breakout";
  /** One-tap calls. */
  choices: Choice[];
  /** Rows of "which one first": shot type, taker, method, set-up. */
  segments: { label: string; items: Segment[] }[];
  /** What the percentage on every choice means. */
  meaning: string;
  /** The drawn play, painted on the ice. */
  drawn?: DrawnPlay;
  sketch?: SketchBoard;
}
/** The steps of a drawn play, one for every man who gets the puck. */
export interface StepTile { who: string; num: string; act: string }
export interface SketchBoard {
  /** The pause the step being drawn starts from. */
  at: RunSnapshot;
  steps: StepTile[];
  /** Go on from the pass at the end of this step. null: there is none, or no more to add. */
  more: Partial<Setup> | null;
  /** Every step there is room for is on the ice. */
  full: boolean;
  undo: Partial<Setup>;
}

const FACEOFF_TARGETS = ["point", "half_wall", "back"] as const satisfies readonly FaceoffTarget[];
const SHOT_ORDER = ["one_timer", "wrist", "snap", "slap", "tip", "backhand", "wrap_around"] as const satisfies readonly ShotOption[];
const CORNER_ORDER = ["top_left", "top_right", "bottom_left", "five_hole", "bottom_right"] as const;
const FORMATIONS = ["one_three_one", "umbrella", "overload", "spread"] as const satisfies readonly PpFormationName[];
/** ft up the ice: where the three lanes cross the blue line. */
const BLUE_LINE = { x: 25, lane: 25 } as const;
const BEHIND_DOT_FT = 24;

const best = <T extends { p: number }>(rows: readonly T[]): T | null => rows.reduce<T | null>((b, r) => (b === null || r.p > b.p ? r : b), null);

const formationSegments = (chosen: PpFormationName): { label: string; items: Segment[] } => ({
  label: fillCopy("bench.setup"),
  items: FORMATIONS.map((f) => ({ id: f, label: fillCopy(`formation.${f}`), p: null, on: f === chosen, patch: { formation: f } })),
});

function shotBoard(g: GroupedOptions, s: Setup, snap: RunSnapshot): Pick<Board, "choices" | "segments"> {
  const types = SHOT_ORDER.filter((o) => g.shoot.some((x) => x.call.option === o));
  const top = best(g.shoot)?.call.option ?? null;
  const type = s.shot !== null && types.includes(s.shot as (typeof SHOT_ORDER)[number]) ? s.shot : top;
  const goalie = snap.input.pk.goalie;
  return {
    segments: [{
      label: fillCopy("bench.shot"),
      items: types.map((o) => ({
        id: o, label: t(`call.shot.${o}`), p: best(g.shoot.filter((x) => x.call.option === o))?.p ?? null, on: o === type, patch: { shot: o },
      })),
    }],
    choices: CORNER_ORDER.flatMap((corner): Choice[] => {
      const o = g.shoot.find((x) => x.call.option === type && x.call.corner === corner);
      if (o === undefined) return [];
      const words = t(`call.target.${zoneFor(corner, goalie)}`);
      const at = cornerAt(corner);
      const label = words.charAt(0).toUpperCase() + words.slice(1);
      return [{ key: corner, call: o.call, label, sub: null, spoken: label, p: o.p, cut: o.cutByClock, at: { x: GOAL.x, ...at } }];
    }),
  };
}

/** The word for a back door, by how far the kill has lost him; null when the play has none. */
function doorWords(o: CallOption): string | null {
  const open = o.breakdown["backDoor"];
  if (open === undefined) return null;
  return fillCopy(open === 0 ? "bench.door.seen" : open < BACK_DOOR.OPEN[TEMPO.BUILD_MAX] ? "bench.door.losing" : "bench.door.lost");
}

const ACTS = ["pass", "one_timer", "give_and_go", "shoot"] as const satisfies readonly Next["act"][];
const numOf = (snap: RunSnapshot, id: number): { num?: string } => { const n = playerLabel(snap, id).number; return n === null ? {} : { num: String(n) }; };
const targetOf = (o: CallOption): number | null => { const t = lastThen(o); return t === null || t.type === "shoot" ? null : t.to; };
/** The skate board once there is something on the ice: one call to make, and what he does at the end of this step. */
function drawnBoard(snap: RunSnapshot, s: Setup): Board | null {
  const d = drawingOf(snap, s), id = d?.at.state.carrier.kind === "pp" ? d.at.state.carrier.id : null;
  if (d === null || id === null) return null;
  const name = (who: number): string => playerLabel(snap, who).lastName;
  const ofAct = (act: Next["act"]): CallOption[] => sortByChance(d.then.filter((o) => lastThen(o)?.type === act));
  const chosen: Next | null = d.option === d.keep || s.next === null ? null : { act: s.next.act, to: targetOf(d.option) };
  const segments: Board["segments"] = [{
    label: fillCopy("bench.then", { name: name(id) }),
    items: [
      ...(d.keep === null ? [] : [{ id: "keep", label: fillCopy("bench.then.keep"), p: d.keep.p, on: chosen === null, patch: { next: null } }]),
      ...ACTS.flatMap((act) => {
        const top = ofAct(act)[0];
        return top === undefined ? [] : [{ id: act, label: fillCopy(`bench.then.${act}`), p: top.p, on: chosen?.act === act, patch: { next: { act, to: targetOf(top) } } }];
      }),
    ],
  }];
  if (chosen !== null && chosen.act !== "shoot") segments.push({
    label: fillCopy(chosen.act === "give_and_go" ? "bench.then.off" : "bench.then.to"),
    items: ofAct(chosen.act).map((o) => ({ id: String(targetOf(o)), label: name(targetOf(o) ?? 0), ...numOf(snap, targetOf(o) ?? 0), p: o.p, on: chosen.to === targetOf(o), patch: { next: { act: chosen.act, to: targetOf(o) } } })),
  });
  const scores = chosen !== null && chosen.act !== "pass";
  const label = fillCopy("bench.drawn.go"), door = doorWords(d.option);
  const meaning = fillCopy(scores ? "bench.meaning.drawn.score" : chosen === null && s.before.length === 0 ? "bench.meaning.skate" : "bench.meaning.drawn");
  const tile = (who: number, act: Next["act"] | null, moves: boolean): StepTile => ({
    who: name(who), num: numOf(snap, who).num ?? "", act: act === null ? fillCopy(moves ? "bench.then.keep" : "bench.step.now") : fillCopy(`bench.then.${act}`),
  });
  const c0 = snap.state.carrier, past = s.before.map((x, i) => {
    const prev = s.before[i - 1]?.then, who = prev?.type === "pass" ? prev.to : c0.kind === "pp" ? c0.id : 0;
    return tile(who, x.then?.type ?? null, true);
  });
  return {
    kind: "decision", segments, meaning: door === null ? meaning : `${door} ${meaning}`,
    choices: [{ key: "drawn", call: d.option.call, label, sub: fillCopy("bench.drawn.time", { s: d.option.durationS }), spoken: label, p: d.option.p, cut: d.option.cutByClock, at: { ...d.end, z: 0, head: 0 } }],
    drawn: d.painted,
    sketch: { at: d.at, steps: [...past, tile(id, chosen?.act ?? null, s.lines.length > 0)], more: another(snap, d), full: s.before.length + 1 >= MOVE.STEPS_MAX, undo: undone({ ...s, next: chosen }) },
  };
}

/** "14% shot": the best shot a move opens up, or null when the engine did not say or there is none. */
const opens = (o: CallOption): string | null => { const p = o.breakdown["nextShot"]; return p === undefined || p === 0 ? null : fillCopy("bench.opens", { chance: chance(p) }); };
/** ft. The tag of a rim hangs on the boards just past him, where it comes from. */
const RIM_TAG = { PAST: 14, X_MAX: 94, Y: 39 } as const;

/** Everything on offer at this pause, with the player's setup applied. null when the run is not waiting for a call. */
export function boardFor(snap: RunSnapshot, s: Setup): Board | null {
  if (snap.options.length === 0) return null;
  const g = groupOptions(snap.options);
  const phase = snap.state.phase.kind;
  const formation = s.formation ?? snap.state.formation;
  if (phase === "faceoff") {
    const dot = snap.state.puck;
    const takers = sortByChance(faceoffTakers(g.faceoff));
    const taker = takers.find((x) => x.takerId === s.taker)?.takerId ?? takers[0]?.takerId ?? null;
    const at: Record<FaceoffTarget, Anchor> = {
      point: { x: Math.max(33, dot.x - 36), y: 0, z: 0 },
      half_wall: { x: dot.x - 12, y: dot.y >= 0 ? 37 : -37, z: 0 },
      back: { x: dot.x - BEHIND_DOT_FT, y: dot.y, z: 0 },
    };
    if (dot.x < BLUE_LINE.x) { at.point = { x: dot.x - 30, y: 0, z: 0 }; at.half_wall = { x: dot.x - 14, y: 30, z: 0 }; at.back = { x: dot.x - 14, y: -14, z: 0 }; }
    return {
      kind: "faceoff",
      choices: FACEOFF_TARGETS.flatMap((target): Choice[] => {
        const o = g.faceoff.find((x) => x.call.takerId === taker && x.call.target === target);
        if (o === undefined) return [];
        return [{ key: target, call: { ...o.call, formation }, label: fillCopy(`bench.draw.${target}`), sub: null, spoken: t(`call.faceoff.${target}`), p: o.p, cut: o.cutByClock, at: at[target], tag: fillCopy(`bench.draw.tag.${target}`) }];
      }),
      segments: [
        { label: fillCopy("bench.taker"), items: takers.map((x) => ({ id: String(x.takerId), label: playerLabel(snap, x.takerId).lastName, ...numOf(snap, x.takerId), p: x.p, on: x.takerId === taker, patch: { taker: x.takerId } })) },
        formationSegments(formation),
      ],
      meaning: fillCopy("bench.meaning.faceoff"),
    };
  }
  if (phase === "zone_entry") {
    const methods = entryMethods(g.zoneEntry);
    const fallback = best(g.zoneEntry)?.call.method ?? methods[0] ?? "carry";
    const method = s.method !== null && methods.includes(s.method) ? s.method : fallback;
    return {
      kind: "zone_entry",
      choices: ENTRY_LANES.flatMap((lane): Choice[] => {
        const o = g.zoneEntry.find((x) => x.call.method === method && (x.call.lane ?? "middle") === lane);
        if (o === undefined) return [];
        const y = lane === "left" ? BLUE_LINE.lane : lane === "right" ? -BLUE_LINE.lane : 0;
        return [{ key: lane, call: { ...o.call, formation }, label: fillCopy(`bench.lane.${lane}`), sub: null, spoken: t(`call.entry.${method}`, { lane: t(`call.lane.${lane}`) }), p: o.p, cut: o.cutByClock, at: { x: BLUE_LINE.x, y, z: 0 } }];
      }),
      segments: [
        { label: fillCopy("bench.method"), items: methods.map((m) => ({ id: m, label: t(`entry.${m}`), p: best(g.zoneEntry.filter((x) => x.call.method === m))?.p ?? null, on: m === method, patch: { method: m } })) },
        formationSegments(formation),
      ],
      meaning: fillCopy("bench.meaning.entry"),
    };
  }
  if (phase === "breakout") {
    return {
      kind: "breakout", segments: [], meaning: fillCopy("bench.meaning.breakout"),
      choices: g.breakout.map((o) => { const label = t(`call.breakout.${o.call.method}`); return { key: o.call.method, call: o.call, label, sub: null, spoken: label, p: o.p, cut: o.cutByClock, at: { x: 10, y: 0, z: 0 } }; }),
    };
  }
  const men = layoutOf(snap.state).men;
  const spotOf = (id: number): SpotName | null => snap.state.ppSpots.find((x) => x.id === id)?.spot ?? null;
  const meaning = fillCopy(`bench.meaning.${s.mode}`);
  switch (s.mode) {
    case "pass":
      return {
        kind: "decision", segments: [], meaning,
        choices: sortByChance(g.pass).map((o) => {
          const who = playerLabel(snap, o.call.to), spot = spotOf(o.call.to), at = men.get(o.call.to) ?? { x: 60, y: 0 };
          if (o.call.rim === true) {
            const label = t("call.rim", { name: who.lastName });
            return { key: `rim-${o.call.to}`, call: o.call, label, ...numOf(snap, o.call.to), sub: opens(o), spoken: label, p: o.p, cut: o.cutByClock, at: { x: Math.min(RIM_TAG.X_MAX, at.x + RIM_TAG.PAST), y: Math.sign(at.y) * RIM_TAG.Y, z: 0 }, tag: fillCopy("bench.rim.tag") };
          }
          return {
            key: String(o.call.to), call: o.call, label: who.lastName, ...numOf(snap, o.call.to), sub: opens(o) ?? (spot === null ? null : spotName(spot)), spoken: t("call.pass", { name: who.lastName }),
            p: o.p, cut: o.cutByClock, at: { ...at, z: 0, head: MAN_FT },
          };
        }),
      };
    case "skate": {
      const drawn = drawnBoard(snap, s);
      return drawn ?? {
        kind: "decision", segments: [], meaning,
        choices: sortByChance(g.skate).map((o) => ({
          key: o.call.to, call: o.call, label: spotName(o.call.to), sub: opens(o), spoken: t("call.skate", { place: t(`place.${o.call.to}`) }),
          p: o.p, cut: o.cutByClock, at: { ...spotFeet(o.call.to), z: 0 },
        })),
      };
    }
    case "shoot":
      return { kind: "decision", meaning, ...shotBoard(g, s, snap) };
    case "set_play": {
      const holder = snap.state.carrier, spot = holder.kind === "pp" ? snap.state.ppSpots.find((x) => x.id === holder.id) : undefined;
      const from = spot === undefined ? undefined : posOf(spot);
      return {
        kind: "decision", segments: [], meaning,
        choices: sortByChance(g.setPlay).map((o) => {
          const words = t(`call.play.${o.call.id}`);
          const label = words.charAt(0).toUpperCase() + words.slice(1);
          const target = from === undefined ? null : setPlayTarget(o.call.id, from);
          const id = target === null || snap.state.carrier.kind !== "pp" ? null : setPlayReceiver(snap.state.ppSpots, snap.state.carrier.id, target.spot);
          // Standing on the spot already: the tag is his. Otherwise it is where he will meet the puck.
          const man = id === null || spotOf(id) !== target?.spot ? undefined : men.get(id);
          return {
            key: o.call.id, call: o.call, label, sub: id === null ? null : playerLabel(snap, id).lastName, ...(id === null ? {} : numOf(snap, id)), spoken: t("call.setPlay", { play: words }), p: o.p, cut: o.cutByClock,
            at: man !== undefined ? { ...man, z: 0, head: MAN_FT } : { ...(target === null ? { x: 60, y: 0 } : spotFeet(target.spot)), z: 0 },
          };
        }),
      };
    }
  }
}

const SMALL = 0.0995;
/** "46%", and "4.2%" where whole numbers would make different shots look the same. O(1). */
export const chance = (p: number): string => (p < SMALL ? `${(p * 100).toFixed(1)}%` : `${pctValue(p)}%`);

/** Modes with nothing on offer are shown disabled. O(C). */
export function modeCounts(snap: RunSnapshot): Record<Mode4, number> {
  const g = groupOptions(snap.options);
  return { pass: g.pass.length, skate: g.skate.length, shoot: g.shoot.length, set_play: g.setPlay.length };
}

/** How far the kill has come apart, 0 (set) to 3 (scrambling): moves in a row it has been chasing. null when nobody has the puck in the zone. O(1). */
export function pressureOf(snap: RunSnapshot): number | null {
  const s = snap.state;
  return s.phase.kind !== "decision" ? null : s.arrival?.how === "rebound" ? TEMPO.BUILD_MAX : buildOf(s.arrival);
}

/** What to say about drawing: the far post too, once the kill has been pulled away from it. O(1). */
export function drawRead(snap: RunSnapshot): string {
  const { puck } = snap.state, away = puck.x <= NET.x && Math.abs(puck.y) >= BACK_DOOR.PUCK_FT;
  return fillCopy(away && buildOf(snap.state.arrival) >= DOOR_AJAR ? "bench.read.draw.door" : "bench.read.draw");
}
/** Moves in a row from which a back door is worth drawing. */
const DOOR_AJAR = 2;

/** Far enough from 1 to be worth a word. ASSUMPTION — tune. */
const WHY = { UP: 1.2, DOWN: 0.8, SCREEN: 1 } as const;
/** Why the best shot on the board is as good or bad as it is: the engine's own factors, in words. null with nothing to say. O(C). */
export function shotRead(snap: RunSnapshot, shot: ShotOption | null): string | null {
  const shots = groupOptions(snap.options).shoot, top = best(shots.filter((o) => shot === null || o.call.option === shot)) ?? best(shots);
  if (top === null) return null;
  const f = (k: string): number => top.breakdown[k] ?? 1;
  const good = [...(f("whyGoalie") >= WHY.UP ? ["goalie" as const] : []), ...(f("whyScreen") > WHY.SCREEN ? ["screen" as const] : [])];
  const bad = [...(f("whyGoalie") < WHY.UP ? ["set" as const] : []), ...(f("whyCrowd") <= WHY.DOWN ? ["crowd" as const] : []), ...(f("whyAngle") <= WHY.DOWN ? ["angle" as const] : [])];
  const list = (keys: readonly (typeof good[number] | typeof bad[number])[]): string => keys.map((k) => fillCopy(`bench.why.${k}`)).join(", ");
  const parts = [...(good.length === 0 ? [] : [fillCopy("bench.why.for", { list: list(good) })]), ...(bad.length === 0 ? [] : [fillCopy("bench.why.against", { list: list(bad) })])];
  return parts.length === 0 ? null : parts.join(" ");
}

/** The engine's own lateness from which the goalie is on the move. ASSUMPTION — tune. */
const LATE_FROM = 0.2;

/**
 * Is this the shot to take? It is when it is worth at least what any other call on the board leads to: the chance a pass
 * or a carry works times the shot it sets up, or a whole set play. The grader agrees 9 times in 10 (choices.test.ts);
 * going by how late the goalie was, it agreed 1 time in 3. O(C).
 */
export function goodLook(snap: RunSnapshot): boolean {
  let shot = 0, other = 0;
  for (const o of snap.options) {
    if (o.cutByClock) continue;
    if (o.call.type === "shoot") shot = Math.max(shot, o.p);
    else other = Math.max(other, o.call.type === "set_play" ? o.p : o.p * (o.breakdown["nextShot"] ?? 0));
  }
  return shot > 0 && shot >= other;
}

/** So little time that a shot is the only call that beats the horn. O(C). */
export function lastShot(snap: RunSnapshot): boolean {
  const fits = (shot: boolean): boolean => snap.options.some((o) => (o.call.type === "shoot") === shot && !o.cutByClock);
  return snap.state.phase.kind === "decision" && fits(true) && !fits(false);
}

/** What a pause opens on: the pass, or the shot when there is time for nothing else. O(C). */
export const freshSetup = (snap: RunSnapshot): Setup => (lastShot(snap) ? { ...FRESH_SETUP, mode: "shoot" } : FRESH_SETUP);

/** One line from the bench about what is in front of the man with the puck. Only what the engine models. O(C). */
export function benchRead(snap: RunSnapshot): string {
  const s = snap.state;
  if (s.phase.kind === "zone_entry") return fillCopy(`bench.read.entry.${s.formationSide}`);
  if (s.phase.kind === "faceoff") return fillCopy(`bench.read.kill.${killStyleOf(snap.input)}`);
  if (lastShot(snap)) return fillCopy("bench.read.last");
  if (goodLook(snap)) return fillCopy(s.arrival?.how === "rebound" ? "bench.read.rebound" : "bench.read.shoot");
  if (s.puck.x > NET.x + 1) return fillCopy("bench.read.low");
  if (s.goalie.late >= LATE_FROM) return fillCopy("bench.read.moving");
  return fillCopy(`bench.read.set.${killStyleOf(snap.input)}`);
}

export interface Box { x: number; y: number }
/**
 * Slide overlapping tags apart (px) and keep them inside the frame. Deterministic; a few passes over all pairs,
 * O(P x n^2) with n <= 14 tags.
 */
export function spreadTags(at: readonly Box[], size: { w: number; h: number }, frame: { w: number; h: number }): Box[] {
  const PASSES = 24;
  const out = at.map((p) => ({ ...p }));
  const inside = (): void => {
    for (const p of out) {
      p.x = Math.max(size.w / 2 + 2, Math.min(frame.w - size.w / 2 - 2, p.x));
      p.y = Math.max(size.h / 2 + 2, Math.min(frame.h - size.h / 2 - 2, p.y));
    }
  };
  inside(); // before the first look: two tags can meet at the edge
  for (let pass = 0; pass < PASSES; pass++) {
    let moved = false;
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      if (a === undefined || b === undefined) continue;
      const ox = size.w - Math.abs(a.x - b.x), oy = size.h - Math.abs(a.y - b.y);
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      if (ox < oy) { const d = (ox / 2 + 0.5) * (a.x <= b.x ? 1 : -1); a.x -= d; b.x += d; }
      else { const d = (oy / 2 + 0.5) * (a.y <= b.y ? 1 : -1); a.y -= d; b.y += d; }
    }
    if (!moved) break;
    inside();
  }
  return out;
}
