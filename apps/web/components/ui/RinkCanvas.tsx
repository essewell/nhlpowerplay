"use client";

import { useEffect, useRef } from "react";
import type { Viewport } from "../../lib/stage/camera.ts";
import type { Ctx } from "../../lib/stage/paint.ts";
import { cx } from "./cx.ts";

/** Sharper than this costs paint time nobody can see. */
const MAX_DPR = 2;

/**
 * A still of the table. `paint` draws one frame in CSS pixels and runs again when the box changes size or `paint`
 * itself changes, so memoise it. Give the element its height with a class. Main thread only; no animation loop.
 */
export function RinkCanvas({ paint, label, className }: {
  paint: (ctx: Ctx, vp: Viewport) => void;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (canvas === null) return;
    const draw = (): void => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const ctx = canvas.getContext("2d");
      if (ctx === null || w === 0 || h === 0) return;
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paint(ctx, { w, h });
    };
    const watch = new ResizeObserver(draw);
    watch.observe(canvas);
    return () => watch.disconnect();
  }, [paint]);

  return <canvas ref={ref} role="img" aria-label={label} className={cx("block w-full bg-room", className)} />;
}
