/**
 * Pure helpers behind the UI primitives, split out so node:test can cover them without a DOM.
 * No state, no DOM, no clock. Each function is O(1) unless noted.
 */

/**
 * Roving-tabindex target for a tablist key press (WAI-ARIA tabs pattern). Arrow keys wrap.
 * Returns null for keys the tablist does not handle, an empty list, or a bad current index.
 */
export function nextTabIndex(current: number, key: string, count: number): number | null {
  if (!Number.isInteger(count) || count < 1) return null;
  if (!Number.isInteger(current) || current < 0 || current >= count) return null;
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
