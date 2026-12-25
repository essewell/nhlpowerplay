/** Hex colour sums, "#RRGGBB" in and out. All O(1). */
export const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

const channel = (v: number): number => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** WCAG relative luminance, 0 (black) .. 1 (white). */
export const luminance = (hex: string): number => {
  const [r, g, b] = rgb(hex);
  return 0.2126 * channel(r / 255) + 0.7152 * channel(g / 255) + 0.0722 * channel(b / 255);
};
/** WCAG contrast ratio, 1..21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** `a` with `share` (0..1) of `b` mixed in. */
export function mix(a: string, b: string, share: number): string {
  const p = rgb(a), q = rgb(b);
  return `#${p.map((v, i) => Math.round(v + ((q[i] ?? v) - v) * share).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}
