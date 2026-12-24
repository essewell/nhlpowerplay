"use client";

/** The canvas the whole run is played on, and the place for whatever sits over the ice. Never unmounts during a run. */
import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import type { Viewport } from "../../lib/stage/camera.ts";
import { StagePlayer, type PlayerHooks } from "../../lib/stage/player.ts";
import { fillCopy } from "../../lib/play/strings.ts";
import { cx } from "../ui/cx.ts";

/** px a finger may wander and still be a tap. */
const TAP_SLOP = 8;
/** Drawing with a finger or a mouse. Points are CSS px from the corner of the stage. */
export interface Pen {
  /** The pointer came down here: true when there is something to pick up. */
  grab: (x: number, y: number) => boolean;
  draw: (x: number, y: number) => void;
  /** Let go; `kept` false when the browser took the gesture away. */
  drop: (kept: boolean) => void;
}

export function Stage({ onReady, hooks, onTap, pen, className, children }: {
  /** Called once with the player, and with null when the canvas goes away. */
  onReady: (player: StagePlayer | null, vp: Viewport) => void;
  /** Read once, on mount: pass functions that go through refs. */
  hooks: PlayerHooks;
  onTap: (x: number, y: number) => void;
  /** Given: a drag on the ice draws. A tap is still a tap, and the page does not scroll under the finger. */
  pen: Pen | null;
  className?: string;
  children?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const first = useRef({ onReady, hooks });
  const drag = useRef<{ id: number; x: number; y: number; drawing: boolean } | null>(null);
  /** The click a browser sends after a drag is not a tap. */
  const spent = useRef(false);
  const at = (e: { currentTarget: Element; clientX: number; clientY: number }): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    spent.current = false;
    if (pen === null || !e.isPrimary || e.button !== 0) return;
    const [x, y] = at(e);
    drag.current = pen.grab(x, y) ? { id: e.pointerId, x, y, drawing: false } : null;
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (d === null || pen === null || e.pointerId !== d.id) return;
    const [x, y] = at(e);
    if (!d.drawing) {
      if (Math.hypot(x - d.x, y - d.y) < TAP_SLOP) return;
      d.drawing = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    pen.draw(x, y);
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (d === null || e.pointerId !== d.id) return;
    drag.current = null;
    if (!d.drawing) return;
    spent.current = true;
    pen?.drop(e.type === "pointerup");
  };

  useEffect(() => {
    const el = canvas.current;
    if (el === null) return;
    const { onReady: ready, hooks: h } = first.current;
    const player = new StagePlayer(el, h);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = (): void => player.setReduced(motion.matches);
    sync();
    motion.addEventListener("change", sync);
    ready(player, player.size);
    return () => {
      motion.removeEventListener("change", sync);
      player.dispose();
      ready(null, { w: 0, h: 0 });
    };
  }, []);

  return (
    <div
      className={cx("relative overflow-hidden bg-room", pen !== null && "touch-none select-none", className)}
      onPointerDownCapture={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClickCapture={(e) => { if (spent.current) { spent.current = false; e.preventDefault(); e.stopPropagation(); } }}
    >
      <canvas
        ref={canvas}
        role="img"
        aria-label={fillCopy("bench.stage.aria")}
        className="absolute inset-0 block h-full w-full touch-manipulation"
        onClick={(e) => onTap(...at(e))}
      />
      {children}
    </div>
  );
}
