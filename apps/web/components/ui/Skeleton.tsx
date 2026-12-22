import type { CSSProperties } from "react";
import { cx } from "./cx.ts";

/** One placeholder bar or box in the skeleton colour. Pulses unless the user prefers reduced motion. */
export function SkeletonBlock({
  width,
  height,
  radius = 4,
  className,
  style,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      aria-hidden="true"
      className={cx("shrink-0 bg-casing motion-safe:animate-pulse", className)}
      style={{ width, height, borderRadius: radius, ...style }}
    />
  );
}
