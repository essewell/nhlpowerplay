/** Keyframed values on one clock (ms). Plain data builders for the choreographer; sampling is O(keys). */
export type Ease = "out" | "inOut" | "linear" | "in";
const EASE: Record<Ease, (t: number) => number> = {
  linear: (t) => t,
  in: (t) => t * t,
  out: (t) => 1 - (1 - t) ** 3,
  inOut: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
};
export const ease = (k: Ease, t: number): number => EASE[k](Math.min(1, Math.max(0, t)));

interface Leg<K extends string> { t0: number; t1: number; from: Record<K, number>; to: Record<K, number>; ease: Ease; bend: number }

/** A point that moves in legs. A new leg starting before the old one ends takes over from wherever the point is. */
export class Track<K extends string> {
  private readonly legs: Leg<K>[] = [];
  private readonly start: Record<K, number>;
  constructor(start: Record<K, number>) { this.start = { ...start }; }

  /** Glide to `to` over [t0, t1]. `bend` bows the path sideways by that share of its length (needs x and y). */
  move(t0: number, t1: number, to: Partial<Record<K, number>>, e: Ease = "out", bend = 0): this {
    const from = this.at(t0);
    this.legs.push({ t0, t1: Math.max(t0 + 1, t1), from, to: { ...from, ...to }, ease: e, bend });
    return this;
  }
  set(t: number, to: Partial<Record<K, number>>): this { return this.move(t, t + 1, to, "linear"); }

  at(t: number): Record<K, number> {
    let leg: Leg<K> | undefined;
    for (const l of this.legs) if (l.t0 <= t) leg = l;
    if (leg === undefined) return { ...this.start };
    const k = ease(leg.ease, (t - leg.t0) / (leg.t1 - leg.t0));
    const out = { ...leg.from };
    for (const key of Object.keys(out) as K[]) out[key] = leg.from[key] + (leg.to[key] - leg.from[key]) * k;
    if (leg.bend !== 0 && k > 0 && k < 1) {
      const f = leg.from as Record<string, number>, g = leg.to as Record<string, number>, o = out as Record<string, number>;
      const dx = (g.x ?? 0) - (f.x ?? 0), dy = (g.y ?? 0) - (f.y ?? 0), b = Math.sin(Math.PI * k) * leg.bend;
      if (o.x !== undefined && o.y !== undefined) { o.x += -dy * b; o.y += dx * b; }
    }
    return out;
  }
  get endsAt(): number { return this.legs.reduce((m, l) => Math.max(m, l.t1), 0); }
}
