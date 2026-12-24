# PowerPlay design system

`docs/DIRECTION.md` is the art direction and wins over this file. This file says where each part of it lives in code
and how the pages outside the bench are put together. Wording: `docs/COPY.md`.

## Tokens
Source: `apps/web/lib/stage/paint.ts` (and `lib/share/grade-art.ts` for the four grades). `apps/web/app/globals.css`
mirrors them as `--color-<kebab-name>`; `test/tokens.test.ts` fails on a drifted hex, an invented colour or a text pair
under 4.5:1. `side:` is the layout for anything wider than tall: the bench beside the rink instead of under it.

| Class | What it is |
| --- | --- |
| `key`, `key-blue`, `key-small` | Enamel key: flat face, 2 px ink keyline, 4 px hard edge that goes when pressed. Use `<Button>`. |
| `plate`, `plate-deep` | Flat enamel panel, raised or sunk, ink keyline, 10 px corners. Use `<Panel>`. |
| `boards` | The near boards: red cap rail, white dasher, yellow kickplate, ink text. One per screen. |
| `type-wide` | Archivo at width 125, weight 850. Headlines and big numbers; the caller sets the size. |
| `tnum` | Tabular numerals. |
| `focus-ring` | 3 px white between two rings of ink; reads on cobalt, white and yellow. |
| `text-link` | Links inside running text. |
| `rounded-part`, `rounded-panel` | 4 px and 10 px. `rounded-full` only for pegs, puck and lamp. |
| `min-h-touch`, `size-touch` | 44 px. |
| `ease-peg` | Fast start, soft stop. |

Type: Archivo variable, loaded in `app/layout.tsx` with its width axis. Nothing else.

## The page idea
Every page outside the bench is the table seen from your side: the rink on top, then the near boards, and what the page
has to say is printed on the boards in ink. One yellow key per screen. Under the boards is the room: cobalt, plain text,
very few panels.

- **Home**: today's power play as a poster (men in their umbrella with the numbers they wore), the situation as the
  headline, who you coach, one key. Then the week as enamel pins and your power-play percentage. No data or an error
  keeps the rink and changes the boards.
- **Results**: how it ended (lamp and house lights up only for a goal), your percentile on a printed scale with a peg,
  one sentence that separates the calls from the bounce, the real bench, then the film room.
- **Leaderboard**: a league table on one sunk plate. Your row is painted yellow, the leader's is set larger, the lamp marks
  a bench that scored. On Results it is the top five beside the name field.
- **Film room**: the rink at the pause you select, your call as a solid yellow line (every line of a drawn play), the better one dashed green. It
  opens on the call that cost the most. Arrow keys, Home and End move through the calls.
- **Text pages**: title on the boards, one column, no cards.

## Marks
- The peg: the yellow base your men stand on; the kill stands on dark ones. It is the O in the wordmark, the favicon and the percentile marker.
- Wordmark: jersey block letters from `lib/share/wordmark.ts` (`<Wordmark>`, `paintWordmark`, `public/brand/wordmark.svg`).
- App icon: your man from behind, number 5. `public/brand/app-mark.svg`, and `app-mark-maskable.svg` with safe margins.
- Grades: enamel pins with a tick, a dot, a triangle or a cross, always with the word (`<GradeMark>`, `paintGrade`).
- Sweaters: each side wears its team's colours for the season shown, home in colour and road in white (`lib/stage/kits.ts`).
  Never a logo, crest or wordmark, share card included. The peg, not the sweater, says which side is yours.

## Stills
`lib/share/scenes.ts` builds and paints every still (poster, ending, film) from `lib/stage`; `<RinkCanvas paint>` shows
one. Line-ups for draws and rushes are illustrative, because the engine places men only inside the zone.

## Floor
320 px wide without sideways scroll, 44 px targets, visible focus, reduced motion respected, WCAG AA text.
