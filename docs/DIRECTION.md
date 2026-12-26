# PowerPlay: direction

Supersedes the look in DESIGN.md (dark navy scoreboard). Read this before touching anything a player sees or hears.

## The idea
A tin table-hockey game from somebody's rec room that takes itself as seriously as Game 7. The rink is an enamelled
tray, the skaters are flat lithographed tin men on pegs, the crowd is a printed sheet behind the glass, and one lamp
hangs over the ice. When the puck reaches your man's stick, the lamp comes down, the room goes quiet, and it is your
call. When you score, the whole toy lights up.

Why it fits: men slide on pegs between spots or along a drawn line, never on fake legs. Table men gliding and spinning reads
as charming and true, where fake-realistic skating would read as cheap.

## What the reference game gets right, and what the old build got wrong
- 2 Minute Drill: the field is always on screen, a call takes one or two taps, every call is graded at once against the
  best option, a good call that fails is still a good call, and everyone gets the same spot every day.
- Old PowerPlay: the rink vanished between calls, faceoffs and entries were web forms, a list of rows stood in for the
  ice, nothing told you whether a call was any good, and random calls out-scored sensible ones.

## Rules of the table
1. **The rink never leaves the screen** from the opening draw to the final horn. No screen swaps during a run.
2. **Calls are made on the ice.** Tap a teammate to pass, a peg to skate, the net to shoot. The dock under the rink holds
   the same calls as real buttons for keyboard, screen readers and anyone who prefers a list.
   Drag any of your men, from any board but Shoot, to draw his line: yellow for the puck, white for the rest, dashed for
   what he does when he gets there. Time stops while you draw, then everybody goes at once. A step that ends in a pass can
   be followed by another, up to four: the table plays the step through, and you draw on from there.
   Until you have drawn once, a fingertip on the ice shows how.
3. **One thing is loud at a time.** Play is quiet cobalt and ice. Yellow means "yours / do this". Red is saved for the
   goal lamp, lines, and against.
4. **Every number is the engine's.** Modeled numbers are labelled as estimates.
5. **Good call, bad bounce.** The grade lands before the result and never changes because of it.
6. **Good build-up shows.** Three lamps say how far the kill has come apart, a pass says what shot it opens, and a shot says
   why it is good or bad. All of it is the engine's own reasoning, in words. The bench says "Shoot" only when the shot
   beats everything else on the board, so somebody who doesn't know hockey can trust it.
7. **A fighting chance.** The game is easier than the NHL on purpose (Emmett's decision, 2026-12-26): somebody who doesn't know
   hockey and taps what looks sensible scores on about one power play in three, and good calls about twice that. A Daily's
   luck depends on the calls as well as the day, so no day is one nobody can win. How it works says the odds are tilted.

## Paint (apps/web/lib/stage/paint.ts is the source; globals.css mirrors it)
The rink's own paint: ice white, blue-line cobalt, red-line red, kickplate yellow. Page ground is cobalt `room #122C86`,
never near-black. Panels are flat enamel (`roomLit`, `roomDeep`) with a 2 px `ink #0A1238` keyline like the tin parts.
No gradients on UI, no soft card shadows, no glass. Shadows are hard and offset (a tin part sitting on another).
Both sides wear their own team's colours for that season (Emmett's decision, 2026-12-22; before that you were always
yellow and the kill always blue). Home in colour, road in white, so any two teams stay easy to tell apart. Your men stand
on yellow pegs, theirs on dark ones. `lib/stage/kits.ts`
Your men have their names under them, and every name in the dock carries the number on his sweater.
The crowd leans to the home team (`kits.ts`): half the seats in its sweater, a few in its trim, a few road fans, the rest
in white and grey. It sits dim until a goal, so it never competes with the ice. The dock is plain `room`, and yellow there
means you can press it. A table with no game on it keeps a blue and white crowd.
Grades: best `#1FA971` tick, close `#FFC61A` dot, costly `#F07A24` triangle, miss `#D3202E` cross. Always icon + word.

## Type
**Archivo** variable (width 62-125, weight 100-900), one family, width does the talking: expanded 125/800-900 for
headlines, buttons and the clock; normal width 450-600 for reading. Sentence case. No tracked-out caps labels, no
eyebrow over every heading, no middle-dot meta strings, no arrows on buttons. Jersey numerals come from digits.ts.
Numbers that change use `font-variant-numeric: tabular-nums`.

## Shape
Corners: 4 px on small parts, 10 px on panels, full round only for things that are round on a real table (pegs, puck,
lamp). Buttons are enamel keys: flat face, ink keyline, 4 px hard bottom edge that disappears when pressed.
Touch targets >= 44 px. Focus ring: 3 px white outside a 2 px ink gap.

## Layout
Phone (390 x 844): scoreboard strip, rink (about half the height, full bleed), dock. Nothing scrolls during a run.
Desktop: rink fills the left, the dock is a fixed 380 px column on the right. Same components.

## Motion
Things slide on pegs: fast start, soft stop (`cubic-bezier(.2,.9,.25,1)`), 120-240 ms for UI. No fade-and-rise entrances.
The one big moment is the goal. Reduced motion: no camera moves, no shake, no hops; positions cut, the lamp still lights.

## Voice
A sharp assistant coach: short, concrete, hockey words used correctly, never a stat we don't have. "Seam's open" yes;
"Unleash your inner coach" never. No exclamation marks except the goal call.
