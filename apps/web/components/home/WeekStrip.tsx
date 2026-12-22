import { ordinal, t } from "../../lib/copy.ts";
import type { WeekDay } from "../../lib/history.ts";
import { percentileValue } from "../../lib/results-logic.ts";
import { PAINT } from "../../lib/stage/paint.ts";

const dayName = new Intl.DateTimeFormat("en-CA", { weekday: "long", timeZone: "UTC" });
const nameOf = (date: string): string => dayName.format(new Date(`${date}T00:00:00Z`));

function describe(d: WeekDay): string {
  const result = t(`home.week.${d.state}`, { day: nameOf(d.date) });
  const pct = percentileValue(d.percentile);
  return pct === null ? result : t("home.week.withPercentile", { result, ordinal: ordinal(pct) });
}

const FACE: Partial<Record<WeekDay["state"], { fill: string; ink: string }>> = {
  scored: { fill: PAINT.kick, ink: PAINT.ink },
  held: { fill: PAINT.kill, ink: PAINT.board },
  played: { fill: PAINT.steel, ink: PAINT.ink },
};

/** One day: an enamel pin with your percentile (a lit lamp on top if you scored), or the empty hole it goes in. */
function Pin({ day }: { day: WeekDay }) {
  const face = FACE[day.state];
  const pct = percentileValue(day.percentile);
  return (
    <svg viewBox="0 0 44 54" className="block w-full max-w-[52px]" aria-hidden="true">
      {face === undefined ? (
        <>
          <circle cx="22" cy="32" r="7" fill={PAINT.ink} />
          {day.state === "today" ? <circle cx="22" cy="32" r="15" fill="none" stroke={PAINT.kick} strokeWidth="3" /> : null}
        </>
      ) : (
        <>
          {day.state === "scored" ? (
            <path d="M15 14V10a7 7 0 0 1 14 0v4z" fill={PAINT.lampOn} stroke={PAINT.ink} strokeWidth="2.5" strokeLinejoin="round" />
          ) : null}
          <circle cx="22" cy="34.5" r="18" fill={PAINT.ink} />
          <circle cx="22" cy="32" r="17" fill={face.fill} stroke={PAINT.ink} strokeWidth="2.5" />
          {pct === null ? (
            <circle cx="22" cy="32" r="4" fill={face.ink} />
          ) : (
            <text
              x="22"
              y="32.5"
              textAnchor="middle"
              dominantBaseline="central"
              fill={face.ink}
              style={{ fontSize: pct === 100 ? 13 : 16, fontWeight: 850, fontStretch: "112%" }}
            >
              {pct}
            </text>
          )}
        </>
      )}
    </svg>
  );
}

/** Monday to Sunday of this week's Dailies. `days` null while the history is being read (a row of empty holes). */
export function WeekStrip({ days }: { days: readonly WeekDay[] | null }) {
  const row = days ?? [];
  return (
    <ol className="plate-deep m-0 grid list-none grid-cols-7 gap-1 px-2 pb-2 pt-3 sm:px-4">
      {row.length === 0
        ? Array.from({ length: 7 }, (_, i) => <li key={i} aria-hidden="true" className="h-[76px]" />)
        : row.map((d) => (
            <li key={d.date} className="flex flex-col items-center gap-1">
              <span className="sr-only">{describe(d)}</span>
              <Pin day={d} />
              <span aria-hidden="true" className={d.state === "today" ? "text-sm font-bold text-kick" : "text-sm text-steel"}>
                {nameOf(d.date).slice(0, 1)}
              </span>
            </li>
          ))}
    </ol>
  );
}
