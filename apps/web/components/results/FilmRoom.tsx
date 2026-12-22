"use client";

import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { CallReview, RunSnapshot } from "../../lib/contracts.ts";
import { pctValue, t } from "../../lib/copy.ts";
import { betterCall, callWords, clockLeft, filmClock, pointsText, ptsText, sameCall } from "../../lib/results-logic.ts";
import { CALL_INK, paintFilm } from "../../lib/share/scenes.ts";
import type { Viewport } from "../../lib/stage/camera.ts";
import { PAINT, type Ctx } from "../../lib/stage/paint.ts";
import { Button } from "../ui/Button.tsx";
import { cx, FOCUS_RING } from "../ui/cx.ts";
import { GradeMark } from "../ui/GradeMark.tsx";
import { nextTabIndex } from "../ui/logic.ts";
import { RinkCanvas } from "../ui/RinkCanvas.tsx";

/** Sample of the painted line, as drawn on the ice: solid for yours, dashed for the better one. */
function LineSample({ which }: { which: "yours" | "best" }) {
  const dash = which === "best" ? "9 6" : undefined;
  return (
    <svg width="42" height="12" viewBox="0 0 42 12" aria-hidden="true" className="mt-1.5 shrink-0">
      <path d="M2 6h38" stroke={PAINT.ink} strokeWidth="11" strokeDasharray={dash} />
      <path d="M2 6h38" stroke={CALL_INK[which]} strokeWidth="6" strokeDasharray={dash} />
    </svg>
  );
}

function CallLine({ which, label, children, mark }: { which: "yours" | "best"; label: string; children: ReactNode; mark?: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <LineSample which={which} />
      <div className="min-w-0 grow leading-snug">
        <p className="m-0 text-sm text-steel">{label}</p>
        <p className="m-0 font-semibold">{children}</p>
      </div>
      {mark}
    </div>
  );
}

/** Opens on the call that cost the most: that is the one worth watching. O(n). */
export function worstCall(reviews: readonly CallReview[]): number {
  let at = 0;
  reviews.forEach((r, i) => {
    if (r.lossPts > (reviews[at]?.lossPts ?? 0)) at = i;
  });
  return at;
}

const NEXT_KEYS: Readonly<Record<string, string>> = {
  ArrowDown: "ArrowRight", ArrowRight: "ArrowRight", ArrowUp: "ArrowLeft", ArrowLeft: "ArrowLeft", Home: "Home", End: "End",
};

/**
 * The film room: every graded call, and the rink as it was when you made the selected one. The rink stays in view
 * while the list scrolls. Arrow keys, Home and End move through the calls.
 */
export function FilmRoom({ run, reviews }: { run: RunSnapshot; reviews: readonly CallReview[] }) {
  const [index, setIndex] = useState(() => worstCall(reviews));
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const at = Math.min(index, reviews.length - 1);
  const review = reviews[at];
  const better = review === undefined ? null : betterCall(review);

  const paint = useCallback(
    (ctx: Ctx, vp: Viewport) => {
      if (review !== undefined) paintFilm(ctx, vp, review.still, run, review.call, better);
    },
    [review, better, run],
  );
  if (review === undefined) return null;

  const gameType = run.scenario.gameType;
  const words = { players: run.scenario.players, goalie: run.input.pk.goalie };
  const clock = filmClock(review.clock, gameType);
  const onKeyDown = (e: KeyboardEvent): void => {
    const next = nextTabIndex(at, NEXT_KEYS[e.key] ?? "", reviews.length);
    if (next === null || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    setIndex(next);
    if (rows.current.includes(document.activeElement as HTMLButtonElement)) rows.current[next]?.focus();
  };

  return (
    <section aria-labelledby="film-h" onKeyDown={onKeyDown} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <h2 id="film-h" className="type-wide m-0 text-[28px] lg:text-[36px]">{t("film.title")}</h2>
        <p className="m-0 max-w-[60ch] text-steel">{t("film.intro")}</p>
      </div>

      <div className="grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] lg:items-start">
        <div className="sticky top-0 z-10 -mx-4 bg-room sm:mx-0 lg:top-4">
          <RinkCanvas
            paint={paint}
            label={t(better === null ? "film.rink.aria" : "film.rink.aria.best", { clock })}
            className="h-[250px] border-y-2 border-ink sm:h-[400px] sm:border-2 lg:h-[480px]"
          />
          <div className="flex flex-col gap-2.5 border-b-2 border-ink bg-room-deep px-4 py-3 sm:border-x-2">
            <div className="flex flex-col gap-2.5" aria-live="polite">
              <CallLine which="yours" label={`${t("film.yours")}, ${clock}`} mark={<GradeMark grade={review.grade} className="text-sm" />}>
                {callWords(review.call, { ...words, detail: true })}
              </CallLine>
              {better === null ? null : (
                <CallLine
                  which="best"
                  label={t("film.best")}
                  mark={<span className="tnum shrink-0 text-sm font-semibold">{t("film.loss", { pts: ptsText(review.lossPts) })}</span>}
                >
                  {callWords(better, { ...words, detail: true, unlike: review.call })}
                </CallLine>
              )}
            </div>
            <div className="flex items-center justify-between gap-3">
              <StepButton label={t("film.prev")} disabled={at === 0} onClick={() => setIndex(at - 1)} path="M12 4L6 10l6 6" />
              <span className="tnum text-sm text-steel">{t("film.position", { n: at + 1, total: reviews.length })}</span>
              <StepButton label={t("film.next")} disabled={at === reviews.length - 1} onClick={() => setIndex(at + 1)} path="M8 4l6 6-6 6" />
            </div>
          </div>
        </div>

        <ol aria-label={t("film.list.label")} className="m-0 flex list-none flex-col p-0">
          {reviews.map((r, i) => (
            <li key={r.callIndex} className={cx("border-b-2 border-ink", i === 0 && "border-t-2")}>
              <button
                ref={(el) => {
                  rows.current[i] = el;
                }}
                type="button"
                aria-current={i === at}
                onClick={() => setIndex(i)}
                className={cx(
                  "grid min-h-[52px] w-full cursor-pointer grid-cols-[46px_minmax(0,1fr)_auto_38px] items-center gap-x-2.5 border-l-[6px] py-2 pl-2 pr-2 text-left leading-snug",
                  i === at ? "border-kick bg-room-lit" : "border-transparent hover:bg-casing",
                  FOCUS_RING,
                  "focus-visible:relative focus-visible:z-20",
                )}
              >
                <span className="tnum text-[15px] text-steel">{clockLeft(r.clock, gameType)}</span>
                <span className="font-medium">{callWords(r.call, words)}</span>
                <GradeMark grade={r.grade} showWord={false} size={26} />
                <span className="tnum text-right text-[15px] font-semibold">
                  <span aria-hidden="true">{ptsText(r.lossPts) === ptsText(0) ? ptsText(0) : t("film.loss", { pts: ptsText(r.lossPts) })}</span>
                  <span className="sr-only">{r.lossPts > 0 ? t("film.loss.aria", { pts: pointsText(r.lossPts) }) : t("film.loss.none")}</span>
                </span>
              </button>
              {i === at ? (
                <p className="tnum m-0 border-l-[6px] border-kick bg-room-lit px-2 pb-3 text-[15px] text-ice-shade">
                  {t("film.odds", { pct: pctValue(r.p) })}{" "}
                  {better === null
                    ? `${t("film.value.best", { value: ptsText(r.valuePts) })} ${t(sameCall(r.call, r.best) ? "film.nothingBetter" : "film.nothingMuchBetter")}`
                    : t("film.value", { value: ptsText(r.valuePts), best: ptsText(r.bestPts) })}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function StepButton({ label, disabled, onClick, path }: { label: string; disabled: boolean; onClick: () => void; path: string }) {
  return (
    <Button variant="secondary" fullWidth={false} aria-label={label} disabled={disabled} onClick={onClick} className="w-16 min-h-touch! px-0!">
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={path} />
      </svg>
    </Button>
  );
}
