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
  "nav.label": "Main links",
  "nav.board": "Leaderboard",
  "nav.results": "Results",
  "footer.link.privacy": "Privacy",
  "footer.link.terms": "Terms",
  "footer.nav.label": "Site links",
  "footer.notice":
    "A fan game, not affiliated with the NHL or the NHLPA. Game data comes from public NHL play-by-play.",
  "action.close": "Close",
  "a11y.backToHome": "PowerPlay home",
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

  // ---- Leaderboard
  "board.title": "Leaderboard",
  "board.intro":
    "Everybody gets the same power play, so the board ranks the calls and not the bounces. Coach percentile comes first. A tie goes to the bench that gave up less chance.",
  "board.day.today": "Today, {date}",
  "board.day.before": "The day before",
  "board.day.after": "The day after",
  "board.count": "{n} benches",
  "board.count.one": "1 bench",
  "board.col.rank": "Rank",
  "board.col.name": "Bench",
  "board.col.percentile": "Percentile",
  "board.col.loss": "Chance given up",
  "board.scored": "Scored",
  "board.you": "You",
  "board.loading": "Getting the board",
  "board.empty.title": "Nobody yet",
  "board.empty.today": "Finish the Daily, post it, and you're first.",
  "board.empty.past": "No scores were posted for this one.",
  "board.empty.cta": "Take the bench",
  "board.off.title": "The board isn't up yet",
  "board.off.body": "The game plays the same without it.",
  "board.error.title": "The board didn't load",
  "board.error.body": "Your own results are safe on this device. Check your connection, then try again.",
  "board.error.cta": "Try again",
  "board.practice": "You're on a preview of the site. This is a practice board, and it clears itself.",
  "board.post.title": "Put it on the board",
  "board.post.label": "Name for the board",
  "board.post.hint": "Everyone can see it. A nickname is best.",
  "board.post.cta": "Post my score",
  "board.post.busy": "Checking your calls",
  "board.post.note": "This sends the name and your calls. Our server plays them back and works out the score itself.",
  "board.post.privacy": "What we keep",
  "board.standing": "{rank} of {players}",
  "board.standing.only": "First on the board",
  "board.again": "You were on this board already, and your first score stands.",
  "board.see": "See the whole board",
  "board.problem.off": "The board isn't up yet.",
  "board.problem.closed": "That Daily is over, so its board is closed.",
  "board.problem.version": "The game has changed since you played this one, so it can't be scored any more.",
  "board.problem.run": "The server couldn't play these calls back, so nothing was posted.",
  "board.problem.flood": "Too many scores came from your connection today. Try again tomorrow.",
  "board.problem.unreachable": "The board can't be reached. Your result is safe on this device. Try again in a minute.",
  "board.problem.name_short": "Use at least {min} characters.",
  "board.problem.name_long": "Use {max} characters at most.",
  "board.problem.name_letters": "Use letters, numbers, spaces, hyphens and apostrophes.",
  "board.problem.name_rude": "Pick a different name.",
  "board.remove.cta": "Take my name down",
  "board.remove.title": "Take your name down?",
  "board.remove.body": "This deletes your name and every score you've posted, on every day. You can't get them back.",
  "board.remove.yes": "Delete my scores",
  "board.remove.no": "Keep them",
  "board.remove.failed": "They're still up: the board can't be reached. Try again in a minute.",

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
  "call.rim": "Rim it to {name}",
  "call.skate": "Skate to {place}",
  "call.move": "{name} to {place}",
  "call.move.more": "{move}, {n} more moving",
  "call.move.then": "{move}, then {then}",
  "call.giveAndGo": "Give-and-go: {name} off {to}, to {place}",
  "call.then.pass": "a pass to {name}",
  "call.then.oneTimer": "a one-timer for {name}",
  "call.then.shoot": "a shot",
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
  "call.play.low_feed": "feed from behind the net",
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
  "place.behind_net": "the ice behind the net",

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
    "The teams, the score, the clock and the men on the ice are the ones from the game. The home team wears its colour, the road team wears white. Yours are the men on yellow pegs.",
  "how.call.title": "The puck stops, you call it",
  "how.call.body":
    "Each time it reaches one of your men the game waits for you. Pass, skate, shoot or run a set play, or draw where your men go and run them all at once. Draws and zone entries are yours too. Every option shows its chance first, and a chance is all it is.",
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
    "Our estimates: passing, skating, how the goalie moves and what the kill does. Public data doesn't record those, so we never call them stats. We also tilt the odds your way: pucks go in more often here than they do in the NHL.",
  "how.modes.title": "Daily and Endless",
  "how.modes.daily":
    "The Daily is one power play a day, the same one for everybody, one try. A new one drops at midnight Pacific.",
  "how.modes.endless": "Endless is real power plays back to back, and it keeps your power-play percentage.",
  "how.modes.board":
    "When your Daily is over you can post it to the leaderboard. That ranks your coach percentile, so a good night with no luck still counts.",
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
  "privacy.intro":
    "There are no accounts here, and we don't ask for your email. The only thing you can send us is a leaderboard score, and only if you post one.",
  "privacy.device.title": "What stays on your device",
  "privacy.device.body":
    "The power play you're on, your past results, your streak and your settings are kept in your browser's local storage. They stay there unless you post a score. Clearing your browser data deletes them, and with them the key that lets you take a posted score down. Without that key we can't tell which scores are yours, so take them down first.",
  "privacy.share.title": "When you share",
  "privacy.share.body": "The picture and the text are made on your device and go only where you send them.",
  "privacy.board.title": "When you post a score",
  "privacy.board.body":
    "Posting sends the name you typed, the calls you made and a random key made on your device. We keep the name, the calls, the score our server works out from them, and a scrambled copy of the key so we know which scores are yours. The name and the score are public. The rest isn't. It is all stored with Supabase, our database host, until you delete it with Take my name down on the leaderboard.",
  "privacy.connection.title": "Stopping floods",
  "privacy.connection.body":
    "So that one connection can't fill the board, each score also carries a scrambled form of your IP address for that day. It can't be turned back into the address without our server's own key, and it is wiped when scores come in for a later day.",
  "privacy.host.title": "What our host sees",
  "privacy.host.body":
    "Like any website, our hosting provider handles standard technical data (such as your IP address and browser type) to deliver the page and keep it secure. We don't use it to identify you, and we don't sell it.",
  "privacy.never.title": "What we don't do",
  "privacy.never.body":
    "No ads. No tracking cookies. No selling your data, and no sharing it beyond what this page says.",
  "privacy.kids.title": "Kids",
  "privacy.kids.body":
    "PowerPlay isn't directed at children under 13 and doesn't knowingly collect their personal information. If a child has posted a name, use Take my name down on the leaderboard, on the device it was posted from.",
  "privacy.changes.title": "Changes",
  "privacy.changes.body": "If this policy changes, the date above changes with it.",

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
  "terms.item4.body":
    "Don't try to break, overload or reverse-engineer the game or its scoring. On the leaderboard, use a name you'd say out loud at a rink. We can take any name or score down.",
  "terms.item5.title": "No warranty.",
  "terms.item5.body":
    'The game is provided "as is", without warranties of any kind. We aren\'t liable for any loss from using it.',
  "terms.item6.title": "Changes.",
  "terms.item6.body": "We may update the game or these terms at any time; continued use means you accept the changes.",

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

  // ---- At the bench (with lib/play/strings.ts)
  "pause.tab.pass": "Pass",
  "pause.tab.skate": "Draw",
  "pause.tab.shoot": "Shoot",
  "pause.tab.setplay": "Set play",
  "pause.loading.scenario": "Setting the lines…",
  "pause.error.title": "Couldn't work out the chances",
  "pause.error.body": "Something went wrong with this play. Your run is saved.",
  "pause.error.cta": "Try again",
  "pause.end.goal": "Power-play goal",
  "pause.end.expired": "Penalty's over. Back to even strength.",
  "pause.end.cleared": "Cleared, and not enough time to get back in.",
  "pause.end.shortie": "Shorthanded goal against",
  "pause.resume.banner": "Picking up where you left off.",
  "entry.carry": "Carry in",
  "entry.drop": "Drop pass",
  "entry.dump": "Dump in",

  // ---- Spot names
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
  "spot.behind_net": "Behind the net",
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

/** 1 -> "1st", 2 -> "2nd", 11 -> "11th", 78 -> "78th". Rounds; non-finite input gives "n/a". O(1). */
export function ordinal(n: number): string {
  if (!Number.isFinite(n)) return "n/a";
  const v = Math.round(n), tens = Math.abs(v) % 100, ones = Math.abs(v) % 10;
  if (tens >= 11 && tens <= 13) return `${v}th`;
  return `${v}${ones === 1 ? "st" : ones === 2 ? "nd" : ones === 3 ? "rd" : "th"}`;
}
