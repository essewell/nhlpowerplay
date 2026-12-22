/** Where the tags go on the ice and which one a tap means. Pure; feet in, px out. O(n^2) for n <= 14 choices. */
import { project, type View } from "../stage/camera.ts";
import { spreadTags, type Box, type Choice } from "./choices.ts";

export const TAG = { w: 54, h: 44 } as const;
/** Tags hang this far under a man's peg so his number stays readable. */
const UNDER_PX = 20;

export function placeTags(choices: readonly Choice[], view: View): Box[] {
  const at = choices.map((c) => {
    const p = project(view, c.at.x, c.at.y, c.at.z);
    return { x: p.x, y: p.y + (c.at.head === undefined ? 0 : UNDER_PX) };
  });
  return spreadTags(at, TAG, view.vp);
}

/** The choice a tap on the ice means: its tag, or the man himself, whichever is nearest. null when it is nowhere near. */
export function choiceAt(choices: readonly Choice[], view: View, x: number, y: number): Choice | null {
  const REACH_PX = 34;
  let found: Choice | null = null, d = REACH_PX;
  for (const c of choices) {
    const foot = project(view, c.at.x, c.at.y, c.at.z);
    const head = c.at.head === undefined ? foot : project(view, c.at.x, c.at.y, c.at.head);
    const near = Math.hypot(foot.x - x, Math.max(head.y, Math.min(foot.y, y)) - y);
    if (near < d) { d = near; found = c; }
  }
  return found;
}
