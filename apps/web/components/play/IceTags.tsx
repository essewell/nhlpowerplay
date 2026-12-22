"use client";

/**
 * The calls, on the ice: a tag at every teammate, peg, lane or corner of the net. They are the dock's keys drawn where
 * they happen, so they stay out of the tab order and the accessibility tree; the dock carries both.
 */
import { useMemo } from "react";
import type { Choice } from "../../lib/play/choices.ts";
import { chance } from "../../lib/play/choices.ts";
import { placeTags, TAG } from "../../lib/play/ice-tags.ts";
import type { View } from "../../lib/stage/camera.ts";
import { cx } from "../ui/cx.ts";

export { choiceAt } from "../../lib/play/ice-tags.ts";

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
            <span className={cx("ice-tag tnum", hot === c.key && "ice-tag-hot", c.cut && "ice-tag-cut")}>{c.tag ?? chance(c.p)}</span>
          </button>
        );
      })}
    </div>
  );
}
