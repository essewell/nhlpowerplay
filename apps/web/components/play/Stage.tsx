"use client";

/** The canvas the whole run is played on, and the place for whatever sits over the ice. Never unmounts during a run. */
import { useEffect, useRef, type ReactNode } from "react";
import type { Viewport } from "../../lib/stage/camera.ts";
import { StagePlayer, type PlayerHooks } from "../../lib/stage/player.ts";
import { fillCopy } from "../../lib/play/strings.ts";
import { cx } from "../ui/cx.ts";

export function Stage({ onReady, hooks, onTap, className, children }: {
  /** Called once with the player, and with null when the canvas goes away. */
  onReady: (player: StagePlayer | null, vp: Viewport) => void;
  /** Read once, on mount: pass functions that go through refs. */
  hooks: PlayerHooks;
  onTap: (x: number, y: number) => void;
  className?: string;
  children?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const first = useRef({ onReady, hooks });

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
    <div className={cx("relative overflow-hidden bg-room", className)}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={fillCopy("bench.stage.aria")}
        className="absolute inset-0 block h-full w-full touch-manipulation"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onTap(e.clientX - r.left, e.clientY - r.top);
        }}
      />
      {children}
    </div>
  );
}
