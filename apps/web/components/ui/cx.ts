/** Join class names, skipping falsy values. O(n). */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** Keyboard focus ring shared by every interactive part (the focus-ring utility in app/globals.css). */
export const FOCUS_RING = "focus-ring";
