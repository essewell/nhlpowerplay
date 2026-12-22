import { ordinal, t } from "../../lib/copy.ts";

const TICKS = Array.from({ length: 21 }, (_, i) => i * 5);
const isMajor = (n: number): boolean => n % 25 === 0;

/**
 * Your percentile the way a table game keeps score: a printed scale with a slot in it, and your peg pushed along.
 * `value` null shows the scale with no peg.
 */
export function PercentileScale({ value }: { value: number | null }) {
  return (
    <div
      role="img"
      aria-label={value === null ? t("results.percentile.none") : `${t("results.percentile.title")}: ${ordinal(value)}`}
      className="rounded-panel border-2 border-ink bg-board px-7 pb-3 pt-6 text-ink"
    >
      <div className="relative h-3 rounded-full bg-ink">
        {value === null ? null : (
          <span
            className="absolute top-1/2 flex size-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-[3px] border-ink bg-kick shadow-[0_4px_0_var(--color-ink)] motion-safe:animate-[peg-in_700ms_var(--ease-peg)]"
            style={{ left: `${value}%` }}
          >
            <span className="size-3 rounded-full bg-ink" />
          </span>
        )}
      </div>
      <div className="relative mt-5 h-9">
        {TICKS.map((n) => (
          <span key={n} className="absolute top-0 flex -translate-x-1/2 flex-col items-center" style={{ left: `${n}%` }}>
            <span className={isMajor(n) ? "h-3 w-[3px] bg-ink" : "h-2 w-0.5 bg-steel-deep"} />
            {isMajor(n) ? <span className="tnum mt-0.5 text-sm font-bold leading-none">{n}</span> : null}
          </span>
        ))}
      </div>
      <div className="-mx-4 flex justify-between text-sm font-medium">
        <span>{t("results.percentile.low")}</span>
        <span>{t("results.percentile.high")}</span>
      </div>
    </div>
  );
}
