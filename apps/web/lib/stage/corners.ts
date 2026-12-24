import { GOAL } from "./net-art.ts";

/** Where a shot at a corner crosses the goal line (ft). Left = shooter's left = +y. O(1). */
export function cornerAt(corner: string): { y: number; z: number } {
  const y = GOAL.halfW - 1, hi = GOAL.h - 1, lo = 0.9;
  switch (corner) {
    case "top_left": return { y, z: hi };
    case "top_right": return { y: -y, z: hi };
    case "bottom_left": return { y, z: lo };
    case "bottom_right": return { y: -y, z: lo };
    default: return { y: 0, z: lo };
  }
}
