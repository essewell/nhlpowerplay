"use client";

/**
 * The calls, on the ice: a tag at every teammate, peg, lane or corner of the net. They are the dock's keys drawn where
 * they happen, so they stay out of the tab order and the accessibility tree; the dock carries both.
 */
import { useMemo } from "react";
import type { Choice } from "../../lib/play/choices.ts";
import { spreadTags, type Box } from "../../lib/play/choices.ts";
import { pctValue } from "../../lib/copy.ts";
import { project, type View } from "../../lib/stage/camera.ts";
import { cx } from "../ui/cx.ts";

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

export function IceTags({ choices, view, hot, disabled, onPick, onHot }: {
  choices: readonly Choice[];
  view: View;
  hot: string | null;
  disabled: boolean;
  onPick: (c: Choice) => void;
  onHot: (key: string | null) => void;
}) {
  const boxes = useMemo(() => placeTags(choices, view), [choices, view]);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {choices.map((c, i) => {
        const b = boxes[i];
        if (b === undefined) return null;
        return (
          <button
            key={c.key}
            type="button"
            tabIndex={-1}
            disabled={disabled}
            data-tag={c.key}
            onClick={() => onPick(c)}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") onHot(c.key); }}
            onPointerLeave={() => onHot(null)}
            style={{ left: b.x - TAG.w / 2, top: b.y - TAG.h / 2, width: TAG.w, height: TAG.h }}
            className="pointer-events-auto absolute flex cursor-pointer touch-manipulation items-center justify-center"
          >
            <span className={cx("ice-tag tnum", hot === c.key && "ice-tag-hot", c.cut && "ice-tag-cut")}>{pctValue(c.p)}%</span>
          </button>
        );
      })}
    </div>
  );
}
