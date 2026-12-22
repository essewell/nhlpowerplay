/**
 * Strings the play screens need that docs/COPY.md and lib/copy.ts do not have yet.
 * draft — pending COPY.md, owner Cowork. Templates only: no game facts, years, names or percentages.
 * When Cowork adds them, move them into lib/copy.ts PENDING_COPY (and lib/PENDING_COPY.md) and delete this file.
 * Pure; no state. fillCopy is O(template length).
 */
import { rawCopy, type CopyKey, type CopyVars } from "../copy.ts";

export const PLAY_COPY = {
  // The bench: everything the play screen says between the opening draw and the horn.
  "bench.start": "Take the bench",
  "bench.resume": "Back to the bench",
  "bench.leave": "Leave, your run is saved",
  "bench.mute": "Turn sound off",
  "bench.unmute": "Turn sound on",
  "bench.unit": "Your unit",
  "bench.how": "When the puck reaches one of your men, play stops. Tap a teammate to pass, a spot to skate, the net to shoot.",
  "bench.how.grade": "Every call is graded before you see how it turns out. A good call can still hit a post.",
  "bench.has": "{name} has it",
  "bench.has.spot": "{name} has it, {spot}",
  "bench.draw": "Win the draw",
  "bench.entry": "Bring it in",
  "bench.breakout": "Get it out",
  "bench.setup": "Set up in",
  "bench.shot": "Shot",
  "bench.taker": "Who takes it",
  "bench.method": "How",
  "bench.draw.point": "To the point",
  "bench.draw.half_wall": "To the half wall",
  "bench.draw.back": "Straight back",
  "bench.draw.tag.point": "Point",
  "bench.draw.tag.half_wall": "Wall",
  "bench.draw.tag.back": "Back",
  "bench.lane.left": "Left side",
  "bench.lane.middle": "Up the middle",
  "bench.lane.right": "Right side",
  "bench.meaning.pass": "Chance the pass connects, our estimate",
  "bench.meaning.skate": "Chance he keeps the puck, our estimate",
  "bench.meaning.shoot": "Chance it goes in, our estimate",
  "bench.meaning.set_play": "Chance the whole play scores, our estimate",
  "bench.meaning.faceoff": "Chance he wins the draw, our estimate",
  "bench.meaning.entry": "Chance you gain the zone, our estimate",
  "bench.meaning.breakout": "Chance it gets out, our estimate",
  "bench.read.beaten": "The goalie is still coming across. Shoot before he's set.",
  "bench.read.behind": "The goalie is a step behind the pass.",
  "bench.read.rebound": "Loose in front and the goalie is down.",
  "bench.read.set.box": "Goalie's set. The box gives you the outside, so make it move.",
  "bench.read.set.diamond": "Goalie's set. The diamond takes the point, so look low.",
  "bench.read.set.press": "Goalie's set and they're pressing. Move it quickly.",
  "bench.read.kill.box": "They kill in a tight box.",
  "bench.read.kill.diamond": "They kill in a diamond.",
  "bench.read.kill.press": "They press the puck. You'll have less time.",
  "bench.read.entry.left": "They're shading the left, where you set up last.",
  "bench.read.entry.right": "They're shading the right, where you set up last.",
  "bench.cut": "The clock runs out on this one",
  "bench.made": "Your calls so far",
  "bench.none": "Nothing on from here.",
  "bench.better": "Better: {call}. {pts} more goals in 100 tries.",
  "bench.choice.aria": "{call}, {pct} percent",
  "bench.choice.aria.cut": "{call}, {pct} percent, the clock would run out first",
  "bench.skip": "Skip",
  "bench.replay": "Replay",
  "bench.goal": "Goal",
  "bench.goal.by": "{name} scores",
  "bench.over": "That's the power play",
  "bench.results": "See how you called it",
  "bench.clock.pp": "left on the power play",
  "bench.clock.pp.aria": "{clock} left on the power play",
  "bench.period": "{clock} in {period}",
  "bench.stage.aria": "The rink. Your men are yellow, the kill is blue, the net is at the top.",
  "bench.wait": "Play on",
  "play.pass.aria": "Pass to {lastName}, {number}",
  "play.pass.aria.noNumber": "Pass to {lastName}",
  "play.carrier.aria": "{lastName}, {number}, has the puck",
  "play.carrier.aria.noNumber": "{lastName} has the puck",
  "play.rink.aria": "Offensive zone. Your skaters are blue, the penalty kill is grey, the net is at the top.",
  "play.skate.more": "Show {n} more spots",
  "play.skate.fewer": "Show fewer spots",
  "play.shoot.open": "Choose shot and target",
  "play.cut": "Not enough time left",
  "play.ended": "Taking you to your result…",
  "play.sheet.aria": "Your call",
  // Formations (lib/play/formations.ts). One-line descriptions describe the shape only, never an effect.
  "formation.title": "Power-play setup",
  "formation.intro.body": "How your skaters line up when the puck is in the zone. You can change it on every entry.",
  "formation.group.aria": "Power-play setup",
  "formation.umbrella": "Umbrella",
  "formation.umbrella.sub": "A point man up top, a skater on each half wall, a net-front screen.",
  "formation.one_three_one": "1-3-1",
  "formation.one_three_one.sub": "One at the point, three across the middle, one low.",
  "formation.overload": "Overload",
  "formation.overload.sub": "Stack one side of the ice, mirrored with the play.",
  "formation.spread": "Spread",
  "formation.spread.sub": "Skaters spread wide to stretch the kill.",
  "formation.side.left": "left",
  "formation.side.right": "right",
  "formation.chip.side": "{formation}, {side}",
  "formation.chip.aria": "Power-play setup: {setup}",
  "formation.diagram.aria": "{formation} layout",
  "formation.entry.label": "Setup after entry",
  "formation.faceoff.label": "Setup if you win the draw",
  "entry.lane.label": "Lane",
  "entry.lane.left": "Left",
  "entry.lane.middle": "Middle",
  "entry.lane.right": "Right",
  "entry.lane.best": "{pct}% best",
  "entry.methods.label": "How to enter",
  "breakout.title": "Breakout",
  "breakout.body": "How do you get the puck out of your end?",
  "breakout.carry": "Carry out",
  "breakout.carry.sub": "Skate it through the neutral zone",
  "breakout.pass": "Pass out",
  "breakout.pass.sub": "Hit a teammate on the way up",
  "breakout.rim": "Rim it",
  "breakout.rim.sub": "Bank it around the boards",
  "breakout.pct": "{pct}% gets out",
  // Outcome narration (lib/play/narrate.ts). Templates only; names and team codes come from the scenario.
  "narrate.title": "What just happened",
  "narrate.elapsed": "-{clock}",
  "narrate.elapsed.aria": "{clock} off the clock",
  "narrate.tone.good": "Good",
  "narrate.tone.bad": "Setback",
  "narrate.tone.neutral": "Play",
  "narrate.tone.goal": "Goal",
  "narrate.tone.against": "Against",
  "narrate.unknown": "Play continues",
  "narrate.more": "{n} more plays",
  "narrate.pass.ok": "Pass to {name} connects",
  "narrate.pass.ok.set": "Set play: pass to {name} connects",
  "narrate.pass.picked": "Pass picked off",
  "narrate.pass.loose": "Pass off target, puck loose",
  "narrate.skate.ok": "{name} skates to the {spot}",
  "narrate.skate.ok.noName": "Skate to the {spot} works",
  "narrate.skate.stopped": "Skate stopped, puck loose",
  "narrate.faceoff.won": "Faceoff won by {name}",
  "narrate.faceoff.won.noName": "Faceoff won",
  "narrate.faceoff.lost": "Faceoff lost, {team} wins it back",
  "narrate.entry.ok": "Zone entry works, {team} set up",
  "narrate.entry.carry.fail": "Carry-in stopped at the blue line",
  "narrate.entry.drop.fail": "Drop pass stopped at the blue line",
  "narrate.entry.dump.fail": "Dump-in lost to {team}",
  "narrate.entry.lane.left": "on the left",
  "narrate.entry.lane.middle": "up the middle",
  "narrate.entry.lane.right": "on the right",
  "narrate.entry.in.carry": "Carry-in {lane}",
  "narrate.entry.in.drop": "Drop pass {lane}",
  "narrate.entry.in.dump": "Dump-in {lane}",
  "narrate.entry.in.other": "Zone entry {lane}",
  "narrate.entry.fail.carry": "Carry-in {lane} stopped at the blue line",
  "narrate.entry.fail.drop": "Drop pass {lane} stopped at the blue line",
  "narrate.entry.fail.dump": "Dump-in {lane} lost to {team}",
  "narrate.entry.fail.other": "Zone entry {lane} stopped",
  "narrate.setup": "{formation} set up",
  "narrate.setup.side": "{formation} set up on the {side}",
  "narrate.entry.in.drop.to": "Drop pass {lane} to {name}",
  "narrate.join": "{first}, {second}",
  "narrate.breakout.ok": "Breakout works",
  "narrate.breakout.fail": "Breakout stopped",
  "narrate.block": "Shot blocked",
  "narrate.block.keep": "Shot blocked, {name} gets the puck back",
  "narrate.block.keep.noName": "Shot blocked, {team} keep the puck",
  "narrate.block.lose": "Shot blocked, {team} take the puck",
  "narrate.save": "Save",
  "narrate.save.freeze": "Save, whistle for a faceoff",
  "narrate.save.rebound": "Save, rebound to {name}",
  "narrate.save.rebound.noName": "Save, rebound stays with {team}",
  "narrate.save.lost": "Save, {team} gets the rebound",
  "narrate.miss": "Shot misses the net",
  "narrate.miss.keep": "Shot misses the net, {team} keep it",
  "narrate.miss.lose": "Shot misses the net, {team} get the puck",
  "narrate.goal.pp": "GOAL! {name} scores",
  "narrate.goal.pp.noName": "GOAL! {team} score",
  "narrate.goal.pk": "Shorthanded goal against, {team} score",
  "narrate.loose.won": "{name} picks up the loose puck",
  "narrate.loose.won.noName": "{team} win the loose puck",
  "narrate.loose.lost": "{team} get the loose puck",
  "narrate.pk.regain": "{name} strips it right back",
  "narrate.pk.regain.noName": "{team} strip it right back",
  "narrate.pk.chance": "{team} get a shorthanded chance",
  "narrate.clear": "{team} clear the zone",
  "narrate.regroup": "Regroup, {clock} off the clock",
  "narrate.cut": "Not enough time left",
  "narrate.period": "End of period {n}",
  "narrate.end.cleared": "Not enough time to re-enter, power play over",
  "narrate.end.expired": "Power play over",
  "narrate.end.game": "Game over",
} as const;

export type PlayCopyKey = keyof typeof PLAY_COPY;

/** Fill `{var}` placeholders of one of the PLAY_COPY templates; a missing variable throws (caller bug). */
export function fillCopy(key: PlayCopyKey, vars?: CopyVars): string {
  return PLAY_COPY[key].replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (_whole, name: string) => {
    const v = vars?.[name];
    if (v === undefined) throw new Error(`play copy: key "${key}" needs variable "${name}"`);
    return String(v);
  });
}

/**
 * The words after the percentage in a "{pct}% label" template ("{pct}% connects" -> "connects"),
 * for OptionRow's valueLabel. Throws if the template does not start with "{pct}%".
 */
export function labelAfterPct(template: string): string {
  const m = /^\{pct\}%\s*(.+)$/.exec(template);
  if (m === null || m[1] === undefined) throw new Error(`copy: "${template}" is not a "{pct}% label" template`);
  return m[1];
}

/** labelAfterPct for a lib/copy.ts key. */
export function pctLabel(key: CopyKey): string {
  return labelAfterPct(rawCopy(key));
}

/** labelAfterPct for a PLAY_COPY key. */
export function playPctLabel(key: PlayCopyKey): string {
  return labelAfterPct(PLAY_COPY[key]);
}
