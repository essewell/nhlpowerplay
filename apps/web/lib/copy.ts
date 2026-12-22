/**
 * Every string the app shows, except what lib/play/strings.ts keeps for the bench. docs/COPY.md is the same list
 * for reading and editing; lib/copy.test.ts fails if the two differ.
 *
 * `{name}` marks a variable. `{pct}` is a number without the percent sign, so templates write `{pct}%`; use pctValue().
 * Templates only: no game facts, years, player names or percentages are typed here.
 *
 * Ownership: pure module, no state, no DOM, no clock, no randomness. Safe in a worker or on the server.
 * Complexity: t() is O(length of the template).
 */
import { pct } from "@powerplay/engine/likelihood.ts";
import type { SpotName } from "@powerplay/engine/constants.ts";

export type CopyVars = Record<string, string | number>;

export const COPY = {
  // ---- Everywhere
  "app.name": "PowerPlay",
  "app.tagline":
    "You're behind the bench for a real NHL power play. When the puck reaches one of your men, the game stops and you make the call.",
  "nav.daily": "Daily",
  "nav.endless": "Endless",
  "nav.howItWorks": "How it works",
  "nav.about": "About",
  "nav.results": "Results",
  "footer.link.privacy": "Privacy",
  "footer.link.terms": "Terms",
  "footer.nav.label": "Site links",
  "footer.notice":
    "A fan game, not affiliated with the NHL or the NHLPA. Game data comes from public NHL play-by-play.",
  "action.back": "Back",
  "action.close": "Close",
  "a11y.backToHome": "PowerPlay home",
  "a11y.estimateInfo": "About this estimate",
  "genericError.title": "That didn't load",
  "genericError.body": "Your saved results are safe. Reload the page to try again.",
  "genericError.cta": "Reload",
  "common.dash": "—",

  // ---- Home
  "home.loading": "Setting up today's power play",
  "home.lead.tied": "Tied {pp}-{pk}",
  "home.lead.scoreless": "Scoreless",
  "home.lead.up": "Up {n}",
  "home.lead.down": "Down {n}",
  "home.headline": "{lead} in {period}",
  "home.headline.clock": "{lead}, {clock} left in {period}",
  "home.period.1": "the first",
  "home.period.2": "the second",
  "home.period.3": "the third",
  "home.period.4": "overtime",
  "home.period.5": "double overtime",
  "home.period.6": "triple overtime",
  "home.period.more": "overtime number {n}",
  "home.stage": "{stageName}.",
  "home.stage.game": "{stageName}, Game {gameNumber}.",
  "home.daily.number": "Daily No. {n}.",
  "home.matchup": "You coach {pp}, {ppSkaters}-on-{pkSkaters} against {pk}.",
  "home.daily.stage": "{stageName}, Game {gameNumber}",
  "home.daily.yourBench": "Your bench",
  "home.daily.killing": "Killing",
  "home.daily.cta": "Take the bench",
  "home.daily.cta.resume": "Back to the bench",
  "home.daily.played": "You've had your shift. The next one drops in {h}h {m}m.",
  "home.daily.played.cta": "See your result",
  "home.result.scored": "You scored.",
  "home.result.held": "The kill held.",
  "home.result.against": "They scored shorthanded.",
  "home.result.percentile": "{ordinal} percentile.",
  "home.week.title": "This week",
  "home.week.key": "Lamp on: you scored. The number is your coach percentile.",
  "home.week.scored": "{day}: you scored",
  "home.week.held": "{day}: no goal",
  "home.week.withPercentile": "{result}, {ordinal} percentile",
  "home.week.played": "{day}: played",
  "home.week.missed": "{day}: not played",
  "home.week.today": "{day}: today, not played yet",
  "home.week.ahead": "{day}: still to come",
  "home.streak": "{n}-day streak",
  "home.streak.none": "No streak yet",
  "home.best": "Best coaching night: {best} percentile. Average: {average}.",
  "home.tile.daily.title": "Daily",
  "home.tile.endless.title": "Endless",
  "home.endless.rate": "You're {goals} for {chances}, {pct}%",
  "home.endless.none": "Your power-play percentage starts here",
  "home.endless.body": "Endless deals you real power plays, one after another. Every one counts.",
  "home.endless.cta": "Play Endless",
  "home.empty.noDaily.title": "No Daily yet",
  "home.empty.noDaily.body": "Today's power play isn't up. Endless is open.",
  "home.empty.noDaily.cta": "Play Endless",
  "home.error.title": "Today's power play didn't load",
  "home.error.body": "Check your connection, then try again.",
  "home.error.cta": "Try again",

  // ---- Results
  "results.banner.goal": "Goal",
  "results.banner.goals": "{n} goals",
  "results.banner.noGoal": "Kill holds",
  "results.banner.shortie": "Shorthanded goal against",
  "results.banner.goal.sub": "At {clock} of {period}.",
  "results.banner.goal.sub.multi": "The last one at {clock} of {period}.",
  "results.end.expired": "The penalty ran out.",
  "results.end.cleared": "They cleared it, and there was no time to get back in.",
  "results.end.game": "The game ended before the power play did.",
  "results.end.emptyNet": "They found your empty net.",
  "results.end.shortie": "The kill took it the other way.",
  "results.context.daily": "Daily No. {n}. {headline}, {pp} against {pk}.",
  "results.context": "{headline}, {pp} against {pk}.",
  "results.realBench.goal": "The real bench scored at {clock}: {scorer} from {assists}.",
  "results.realBench.unassisted": "The real bench scored at {clock}: {scorer}, unassisted.",
  "results.realBench.goalPlain": "The real bench scored at {clock}: {scorer}.",
  "results.realBench.goalNoScorer": "The real bench scored at {clock}.",
  "results.realBench.assists": "{a} and {b}",
  "results.realBench.noGoal": "The real bench didn't score.",
  "results.realBench.shortie": "The real bench gave up a shorthanded goal.",
  "results.match.same": "So did you.",
  "results.match.better": "You got more out of it.",
  "results.match.worse": "They got this one.",
  "results.match.bothMissed": "Neither did you.",
  "results.luck.perfect.scored": "The best call every time, and it went in.",
  "results.luck.perfect.held": "The best call every time. The puck didn't care.",
  "results.luck.sharp.scored": "Sharp calls, and they paid off.",
  "results.luck.sharp.held": "Sharp calls, no luck.",
  "results.luck.sharp.against": "Sharp calls, cruel bounce.",
  "results.luck.fair.scored": "Ordinary calls, and one went in.",
  "results.luck.fair.held": "Ordinary calls, ordinary ending.",
  "results.luck.fair.against": "Ordinary calls, bad ending.",
  "results.luck.loose.scored": "It went in, but you left {pts} on the table.",
  "results.luck.loose.held": "You left {pts} on the table, and the kill held.",
  "results.luck.loose.against": "You left {pts} on the table, and they made you pay.",
  "results.points": "{n} points",
  "results.points.one": "1 point",
  "results.points.few": "less than a point",
  "results.percentile.title": "Coach percentile",
  "results.percentile.sub": "Better than {pct}% of {benches} simulated benches given the same pauses.",
  "results.percentile.subPlain": "Better than {pct}% of simulated benches given the same pauses.",
  "results.percentile.top": "Better than nearly all of {benches} simulated benches given the same pauses.",
  "results.percentile.bottom": "Nearly all of {benches} simulated benches did better with the same pauses.",
  "results.percentile.loss": "You gave up {yours} of goal chance, call by call. A typical bench gives up {typical}. The final score counts too, but less.",
  "results.percentile.low": "Worst bench",
  "results.percentile.high": "Best bench",
  "results.percentile.none": "Not enough calls to rank this one.",
  "results.cta.endless": "Play Endless",
  "results.cta.again": "Another power play",
  "results.loading.run": "Loading your result",
  "results.loading": "Going over the film",
  "results.error.title": "The film didn't load",
  "results.error.body": "Your calls are saved. Try again to grade them.",
  "results.error.cta": "Try again",
  "results.empty.noCalls": "Nothing to grade: it was over before the puck reached your men.",
  "results.empty.noGrades": "There are no grades for this one.",
  "results.noRun.title": "No result yet",
  "results.noRun.body": "Finish a power play and it shows up here.",
  "results.noRun.cta": "Take the bench",
  "results.inProgress.title": "Still playing",
  "results.inProgress.body": "That power play isn't over.",
  "results.word.scored": "Goal",
  "results.word.goals": "{n} goals",
  "results.word.killHeld": "Kill held",
  "results.word.against": "Shorthanded goal against",

  // ---- Film room
  "film.title": "Film room",
  "film.intro": "Every call you made, next to the best one that was on. Points are percentage points of goal chance.",
  "film.list.label": "Your calls",
  "film.yours": "Your call",
  "film.best": "Better call",
  "film.position": "Call {n} of {total}",
  "film.clock": "{clock} left in {period}",
  "film.prev": "Previous call",
  "film.next": "Next call",
  "film.loss": "-{pts}",
  "film.loss.aria": "{pts} lost",
  "film.loss.none": "Nothing lost",
  "film.nothingBetter": "Nothing better was on.",
  "film.nothingMuchBetter": "Nothing on was clearly better.",
  "film.odds": "The board gave it {pct}% to work.",
  "film.value":
    "Worth {value} points of goal chance over the rest of the power play. The better call was worth {best}.",
  "film.value.best": "Worth {value} points of goal chance over the rest of the power play.",
  "film.rink.aria": "The rink at {clock}, with your call drawn as a solid yellow line.",
  "film.rink.aria.best":
    "The rink at {clock}, with your call drawn as a solid yellow line and the better one as a dashed green line.",

  // ---- Calls in words
  "call.pass": "Pass to {name}",
  "call.pass.unknown": "Pass",
  "call.skate": "Skate to {place}",
  "call.shoot": "{shot}, {target}",
  "call.setPlay": "Set play: {play}",
  "call.shot.wrist": "Wrist shot",
  "call.shot.snap": "Snap shot",
  "call.shot.slap": "Slap shot",
  "call.shot.one_timer": "One-timer",
  "call.shot.backhand": "Backhand",
  "call.shot.tip": "Tip",
  "call.shot.wrap_around": "Wraparound",
  "call.target.high_glove": "high glove",
  "call.target.high_blocker": "high blocker",
  "call.target.low_glove": "low glove",
  "call.target.low_blocker": "low blocker",
  "call.target.five_hole": "five-hole",
  "call.play.point_one_timer": "point one-timer",
  "call.play.cross_seam_one_timer": "cross-seam one-timer",
  "call.play.bumper_one_timer": "bumper one-timer",
  "call.play.net_front_tip": "net-front tip",
  "call.faceoff.point": "Win the draw to the point",
  "call.faceoff.half_wall": "Win the draw to the half wall",
  "call.faceoff.back": "Win the draw straight back",
  "call.faceoff.taker": "{call}, {name} taking it",
  "call.entry.carry": "Carry it in, {lane}",
  "call.entry.drop": "Drop pass, {lane}",
  "call.entry.dump": "Dump it in, {lane}",
  "call.lane.left": "left side",
  "call.lane.middle": "up the middle",
  "call.lane.right": "right side",
  "call.setup": "{call}, into the {formation}",
  "call.formation.umbrella": "umbrella",
  "call.formation.one_three_one": "1-3-1",
  "call.formation.overload": "overload",
  "call.formation.spread": "spread",
  "call.breakout.carry": "Carry it out",
  "call.breakout.pass": "Pass it out",
  "call.breakout.rim": "Rim it out",
  "place.point_left": "the left point",
  "place.point_middle": "the middle of the point",
  "place.point_right": "the right point",
  "place.half_wall_left": "the left half wall",
  "place.half_wall_right": "the right half wall",
  "place.circle_top_left": "the top of the left circle",
  "place.circle_top_right": "the top of the right circle",
  "place.hash_left": "the left hash marks",
  "place.hash_right": "the right hash marks",
  "place.bumper_slot": "the high slot",
  "place.slot": "the slot",
  "place.net_front": "the front of the net",
  "place.goal_line_left": "the left side of the goal line",
  "place.goal_line_right": "the right side of the goal line",

  // ---- Sharing
  "share.cta": "Share",
  "share.dialog.title": "Share your result",
  "share.copy": "Copy text",
  "share.copied": "Copied",
  "share.copyFailed": "Couldn't copy. Save the image instead.",
  "share.save": "Save image",
  "share.image.alt": "Result card: {headline}. {result}.",
  "share.image.failed": "The image didn't draw. The text still works.",
  "share.daily": "PowerPlay No. {n}",
  "share.endless": "PowerPlay Endless",
  "share.line": "{headline}. {result}.",
  "share.percentile": "{ordinal} percentile",
  "share.filename": "powerplay-result.png",

  // ---- Grades
  "grade.best": "Best",
  "grade.close": "Close",
  "grade.costly": "Costly",
  "grade.miss": "Big miss",

  // ---- How it works
  "how.title": "How it works",
  "how.start.title": "You get a real power play",
  "how.start.body":
    "The teams, the score, the clock and the men on the ice are the ones from the game. Yours are always in yellow, the kill is always in blue.",
  "how.call.title": "The puck stops, you call it",
  "how.call.body":
    "Each time it reaches one of your men the game waits for you. Pass, skate, shoot or run a set play. Draws and zone entries are yours too. Every option shows its chance first, and a chance is all it is.",
  "how.end.title": "Until the penalty is over",
  "how.end.body":
    "You're done when you score and he comes out of the box, when the time runs out, when they clear it too late to get back in, or when they beat you shorthanded.",
  "how.grades.title": "What a grade means",
  "how.grades.body":
    "Every call is compared with the best one you had: how much each changes your chance of a goal over the rest of the power play, minus the chance of one against. The grade is about the call, so a good call that fails is still a good call.",
  "how.grades.best": "As good as anything on the board.",
  "how.grades.close": "A better one was there, barely.",
  "how.grades.costly": "You gave up a real piece of a goal.",
  "how.grades.miss": "The wrong play.",
  "how.figure.aria":
    "A pause on the rink. A solid yellow line shows the call that was made, a dashed green line the better one.",
  "how.figure.caption": "From the film room: solid yellow is the call you made, dashed green is the better one.",
  "how.percentile.title": "Coach percentile",
  "how.percentile.body":
    "We run simulated benches through the same pauses you faced and rank yours among them. Your calls do most of it. A goal for you moves you up some, and one against moves you down.",
  "how.numbers.title": "Where the numbers come from",
  "how.numbers.real": "From NHL play-by-play: shooting, goaltending and faceoffs.",
  "how.numbers.estimate":
    "Our estimates: passing, skating, how the goalie moves and what the kill does. Public data doesn't record those, so we never call them stats.",
  "how.numbers.noRange":
    "Shooting, goaltending and faceoff chances come from NHL play-by-play. Passing, skating, goalie movement and what the kill does are our estimates, because public data doesn't record them. Every percentage is a chance, not a promise.",
  "how.modes.title": "Daily and Endless",
  "how.modes.daily":
    "The Daily is one power play a day, the same one for everybody, one try. A new one drops at midnight Pacific.",
  "how.modes.endless": "Endless is real power plays back to back, and it keeps your power-play percentage.",
  "how.cta": "Take the bench",

  // ---- About
  "about.title": "About PowerPlay",
  "about.p1":
    "PowerPlay is a fan-made coaching game that looks like the table hockey set in somebody's basement. Every situation in it happened: it's rebuilt from the NHL's public play-by-play.",
  "about.p2":
    "What you do with it is up to you. The game prices each option, plays out your call and tells you afterwards whether it was a good one.",
  "about.p3": "Some of the chances are measured and some are our estimates. How it works says which is which.",
  "about.credits.title": "Data",
  "about.credits.body":
    "Game data comes from the NHL's public web endpoints, with thanks to the people who document them:",
  "about.credits.link": "the NHL API reference",
  "about.notice.title": "Not the NHL",
  "about.notice.body":
    "PowerPlay is not affiliated with, endorsed by or sponsored by the National Hockey League (NHL), the NHL Players' Association (NHLPA) or any team. Team and player names are used only to describe real games.",

  // ---- Privacy
  "privacy.title": "Privacy",
  "privacy.updated": "Last updated: {date}",
  "privacy.intro": "There are no accounts here. We don't ask for your name or your email.",
  "privacy.device.title": "What stays on your device",
  "privacy.device.body":
    "The power play you're on, your past results, your streak and your settings are kept in your browser's local storage. They never leave it. Clearing your browser data deletes them.",
  "privacy.share.title": "When you share",
  "privacy.share.body": "The picture and the text are made on your device and go only where you send them.",
  "privacy.host.title": "What our host sees",
  "privacy.host.body":
    "Like any website, our hosting provider handles standard technical data (such as your IP address and browser type) to deliver the page and keep it secure. We don't use it to identify you, and we don't sell it.",
  "privacy.never.title": "What we don't do",
  "privacy.never.body": "No ads. No tracking cookies. No selling or sharing of personal data.",
  "privacy.kids.title": "Kids",
  "privacy.kids.body":
    "PowerPlay isn't directed at children under 13 and doesn't knowingly collect their personal information.",
  "privacy.contact.title": "Changes and contact",
  "privacy.contact.body": "If this policy changes, the date above changes with it. Questions: {contactEmail}",

  // ---- Terms
  "terms.title": "Terms of use",
  "terms.updated": "Last updated: {date}",
  "terms.item1.title": "Free fan game.",
  "terms.item1.body":
    "PowerPlay is a free, non-commercial fan project. It is not affiliated with, endorsed by or sponsored by the National Hockey League (NHL), the NHL Players' Association (NHLPA) or any team.",
  "terms.item2.title": "Game data.",
  "terms.item2.body":
    "Scenarios are rebuilt from publicly available NHL game data. Data is provided as-is and may contain errors. Percentages are model estimates, not predictions or historical statistics, except where labelled.",
  "terms.item3.title": "Names and marks.",
  "terms.item3.body":
    "Team and player names are used only to describe real games. All trademarks belong to their owners.",
  "terms.item4.title": "Fair play.",
  "terms.item4.body": "Don't try to break, overload or reverse-engineer the game or its scoring.",
  "terms.item5.title": "No warranty.",
  "terms.item5.body":
    'The game is provided "as is", without warranties of any kind. We aren\'t liable for any loss from using it.',
  "terms.item6.title": "Changes.",
  "terms.item6.body": "We may update the game or these terms at any time; continued use means you accept the changes.",
  "terms.item7.title": "Contact:",
  "terms.item7.body": "{contactEmail}",
  "site.pending.date": "date to be added",
  "site.pending.email": "contact email to be added",

  // ---- Page metadata
  "meta.title.home": "PowerPlay: coach a real NHL power play",
  "meta.title.page": "{pageName} | PowerPlay",
  "meta.description":
    "Coach a real NHL power play. When the puck reaches one of your men, the game stops and you make the call. A new one every day.",
  "og.title.default": "PowerPlay",
  "og.description.default":
    "Coach a real NHL power play. When the puck reaches one of your men, the game stops and you make the call.",
  "og.image.alt": "A tin table-hockey rink with a power play set up in the offensive zone",
  "app.manifest.name": "PowerPlay",
  "app.manifest.short_name": "PowerPlay",
  "app.manifest.description": "Coach a real NHL power play.",

  // ---- At the bench: pauses (used by components/play)
  "pause.scoreboard.period": "{periodOrdinal} · {clock}",
  "pause.scoreboard.pp": "PP {clock} · {pp}-on-{pk}",
  "pause.chip.paused": "Paused · puck on {number}'s stick",
  "pause.chip.speed": "{n}×",
  "pause.sheet.title": "Your call · {lastName}",
  "pause.sheet.spot": "{spotName}",
  "pause.sheet.pkRead": "PK read: {pkRead}",
  "pause.tabs": "Pass · Skate · Shoot · Set play",
  "pause.tab.pass": "Pass",
  "pause.tab.skate": "Skate",
  "pause.tab.shoot": "Shoot",
  "pause.tab.setplay": "Set play",
  "pause.pass.row.title": "{lastName}",
  "pause.pass.row.sub": "{spotName} · {laneDescription}",
  "pause.pass.row.pct": "{pct}% connects",
  "pause.skate.row.title": "{spotName}",
  "pause.skate.row.sub": "{routeDescription}",
  "pause.skate.row.pct": "{pct}% keeps puck",
  "pause.setplay.row.pct": "{pct}% goal",
  "pause.tag.estimate": "Estimate",
  "pause.tag.lowSample": "League average",
  "pause.empty.pass": "No open passing lanes. Skate or shoot.",
  "pause.empty.skate": "No room to skate. Pass or shoot.",
  "pause.empty.setPlay": "No set play fits this spot.",
  "pause.loading.scenario": "Setting the lines…",
  "pause.loading.odds": "Reading the kill…",
  "pause.error.title": "Couldn't work out the chances",
  "pause.error.body": "Something went wrong with this play. Your run is saved.",
  "pause.error.cta": "Try again",
  "pause.end.goal": "Power-play goal",
  "pause.end.expired": "Penalty's over. Back to even strength.",
  "pause.end.cleared": "Cleared, and not enough time to get back in.",
  "pause.end.shortie": "Shorthanded goal against",
  "pause.resume.banner": "Picking up where you left off.",

  // ---- At the bench: shot picker (used by components/play)
  "shot.title": "Shoot · {lastName}",
  "shot.subtitle": "{spotName} · puck arriving from {passerNumber}",
  "shot.section.type": "Shot type",
  "shot.types": "Wrist · Snap · Slap · One-timer · Backhand · Tip",
  "shot.type.wrist": "Wrist",
  "shot.type.snap": "Snap",
  "shot.type.slap": "Slap",
  "shot.type.oneTimer": "One-timer",
  "shot.type.backhand": "Backhand",
  "shot.type.tip": "Tip",
  "shot.type.pct": "{pct}% goal",
  "shot.section.target": "Target",
  "shot.goalieHand": "Goalie catches {hand}",
  "shot.targets": "Top left · {side} · Top right · {side} · Low blocker · 5-hole · Low glove",
  "shot.target.topLeft": "Top left · {side}",
  "shot.target.topRight": "Top right · {side}",
  "shot.target.lowBlocker": "Low blocker",
  "shot.target.lowGlove": "Low glove",
  "shot.target.lowLeft": "Low left",
  "shot.target.lowRight": "Low right",
  "shot.target.fiveHole": "5-hole",
  "shot.target.topLeftPlain": "Top left",
  "shot.target.topRightPlain": "Top right",
  "shot.side.blocker": "blocker",
  "shot.side.glove": "glove",
  "shot.goalieHand.unknown": "Goalie's catching hand unknown",
  "shot.summary.selected": "{shotType} · {targetLabel}",
  "shot.summary.labels": "Goal · On net · Blocked",
  "shot.summary.goal": "Goal",
  "shot.summary.onNet": "On net",
  "shot.summary.blocked": "Blocked",
  "shot.footnote":
    "Built from real {firstYear}–{lastYearShort} playoff power-play shots by type and distance, {lastName}'s finishing and the goalie's record.",
  "shot.footnote.estimate": "Where the shot beats the goalie is an estimate.",
  "shot.cta": "Shoot",
  "shot.cta.disabled": "Pick a shot and a target",
  "shot.loading": "Lining it up…",
  "shot.error.title": "Couldn't load shot chances",
  "shot.error.body": "Try again, or go back and make a different call.",
  "shot.error.cta": "Try again",
  "shot.footnote.noRange":
    "Built from real playoff power-play shots by type and distance, {lastName}'s finishing and the goalie's record.",

  // ---- At the bench: draws, entries, goals (used by components/play)
  "faceoff.title": "Opening faceoff",
  "faceoff.body": "Pick who takes the draw and where it goes.",
  "faceoff.taker.label": "Taker",
  "faceoff.target.label": "Send it to",
  "faceoff.target.point": "Point",
  "faceoff.target.halfWall": "Half wall",
  "faceoff.target.back": "Back",
  "faceoff.row.title": "{lastName}",
  "faceoff.row.pct": "{pct}% wins the draw",
  "faceoff.target.pct": "{pct}% gets it there",
  "faceoff.cta": "Drop the puck",
  "faceoff.error.title": "Couldn't price the faceoff",
  "entry.title": "Zone entry",
  "entry.body": "How do you get over the blue line?",
  "entry.carry": "Carry in",
  "entry.carry.sub": "Skate it over the blue line",
  "entry.drop": "Drop pass",
  "entry.drop.sub": "Leave it for a trailing teammate",
  "entry.dump": "Dump in",
  "entry.dump.sub": "Chip it deep and chase",
  "entry.pct": "{pct}% gains the zone",
  "celebrate.title": "Goal",
  "celebrate.sub": "Power-play goal at {clock} of the {periodOrdinal}",
  "celebrate.continue": "Continue",
  "skate.row.engine": "Skate to {spotName} · {pct}% keeps puck",

  // ---- Set plays (used by components/play)
  "setplay.oneTimer.name": "One-timer",
  "setplay.oneTimer.sub": "Feed across to the shooter in the circle",
  "setplay.crossSeam.name": "Cross-seam",
  "setplay.crossSeam.sub": "Pass through the slot to the far circle",
  "setplay.bumper.name": "Bumper",
  "setplay.bumper.sub": "Hit the middle man in the slot",
  "setplay.pointShot.name": "Point shot",
  "setplay.pointShot.sub": "Shoot from the point with traffic in front",
  "setplay.netFrontTip.name": "Net-front tip",
  "setplay.netFrontTip.sub": "Low shot for the net-front player to redirect",
  "setplay.lowPlay.name": "Low play",
  "setplay.lowPlay.sub": "Work it below the goal line, then into the slot",
  "setplay.overload.name": "Half-wall overload",
  "setplay.overload.sub": "Cycle down the half-wall to pull the box over",
  "setplay.team.oneTimer": "{shooterLast} one-timer",
  "setplay.team.bumper": "{shooterLast} bumper",
  "setplay.team.netFront": "{shooterLast} net-front",
  "setplay.team.sub": "{teammateLast} to {shooterLast} · {spotName}",
  "tag.oneTimer.info":
    "One-timers aren't tracked in public NHL data, so this chance is estimated from real slap and snap shots taken from the same spot.",

  // ---- Spot names (used by components/play)
  "spot.point_left": "Left point",
  "spot.point_middle": "Middle point",
  "spot.point_right": "Right point",
  "spot.half_wall_left": "Left half-wall",
  "spot.half_wall_right": "Right half-wall",
  "spot.circle_top_left": "Left circle",
  "spot.circle_top_right": "Right circle",
  "spot.hash_left": "Left hash",
  "spot.hash_right": "Right hash",
  "spot.bumper_slot": "Bumper slot",
  "spot.slot": "Slot",
  "spot.net_front": "Net-front",
  "spot.goal_line_left": "Left goal line",
  "spot.goal_line_right": "Right goal line",
} as const;

export type CopyKey = keyof typeof COPY;

const ALL: Readonly<Record<string, string>> = COPY;
const VAR = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

const isProduction = (): boolean => process.env.NODE_ENV === "production";

/** Raw template for a key, `{vars}` untouched. Throws on an unknown key outside production. */
export function rawCopy(key: CopyKey): string {
  const value = ALL[key];
  if (value === undefined) {
    if (isProduction()) return key;
    throw new Error(`copy: unknown key "${key}"`);
  }
  return value;
}

/**
 * Look up a string and fill `{var}` placeholders.
 * Unknown key: throws in dev/test, returns the key in production.
 * Missing variable: throws in dev/test, leaves the `{var}` text in production (never crashes a screen).
 */
export function t(key: CopyKey, vars?: CopyVars): string {
  const value = ALL[key];
  if (value === undefined) {
    if (isProduction()) return key;
    throw new Error(`copy: unknown key "${key}"`);
  }
  return value.replace(VAR, (whole, name: string) => {
    const v = vars?.[name];
    if (v === undefined) {
      if (isProduction()) return whole;
      throw new Error(`copy: key "${key}" needs variable "${name}"`);
    }
    return String(v);
  });
}

/** True when `key` is a known copy key (for guards on data-driven keys). */
export function hasCopy(key: string): key is CopyKey {
  return Object.hasOwn(ALL, key);
}

/**
 * Engine pct() without the percent sign, for `{pct}%` templates:
 * 0.123 -> "12", 0.001 -> "<1", NaN -> "n/a". The templates add the "%" themselves.
 */
export function pctValue(p: number): string {
  const s = pct(p);
  return s.endsWith("%") ? s.slice(0, -1) : s;
}

/** Display name of an offensive-zone spot (e.g. point_left -> "Left point"). */
export function spotName(spot: SpotName): string {
  return t(`spot.${spot}`);
}

/** 1st, 2nd, 3rd, OT, 2OT, ... Invalid input throws (Result is the engine's job). */
export function periodOrdinal(period: number): string {
  if (!Number.isInteger(period) || period < 1) throw new Error(`copy: invalid period ${period}`);
  if (period === 1) return "1st";
  if (period === 2) return "2nd";
  if (period === 3) return "3rd";
  return period === 4 ? "OT" : `${period - 3}OT`;
}

/** 1 -> "1st", 2 -> "2nd", 11 -> "11th", 78 -> "78th". Rounds; non-finite input gives "n/a". O(1). */
export function ordinal(n: number): string {
  if (!Number.isFinite(n)) return "n/a";
  const v = Math.round(n), tens = Math.abs(v) % 100, ones = Math.abs(v) % 10;
  if (tens >= 11 && tens <= 13) return `${v}th`;
  return `${v}${ones === 1 ? "st" : ones === 2 ? "nd" : ones === 3 ? "rd" : "th"}`;
}
