"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import type { Loadable } from "../../lib/contracts.ts";
import { ordinal, t } from "../../lib/copy.ts";
import { vancouverDate } from "../../lib/daily.ts";
import { historyStats, historyStreak, weekStrip } from "../../lib/history.ts";
import { matchupLine, situationHeadline, streakText, untilNextDaily } from "../../lib/home-logic.ts";
import { percentileValue, playHref, resultsHref } from "../../lib/results-logic.ts";
import { browserStore } from "../../lib/run/browser.ts";
import { dailyStatus } from "../../lib/run/plan.ts";
import { posterCamera, posterScene } from "../../lib/share/scenes.ts";
import type { Viewport } from "../../lib/stage/camera.ts";
import type { Ctx } from "../../lib/stage/paint.ts";
import { paintScene } from "../../lib/stage/scene.ts";
import { Button } from "../ui/Button.tsx";
import { RinkCanvas } from "../ui/RinkCanvas.tsx";
import { SiteHeader } from "../ui/SiteHeader.tsx";
import { useDaily, useHistory, type HomeDaily, type HomeHistory } from "./use-daily.ts";
import { WeekStrip } from "./WeekStrip.tsx";

const HEADLINE = "type-wide m-0 text-[clamp(30px,8.6vw,46px)] lg:text-[clamp(52px,4.9vw,70px)]";

/** Today's ice. Drawn at once with blank shirts, then with the numbers they wore when the data is in. */
function Poster({ daily }: { daily: Loadable<HomeDaily> }) {
  const value = daily.status === "ready" ? daily.value : null;
  const paint = useCallback(
    (ctx: Ctx, vp: Viewport) => {
      paintScene(ctx, posterCamera(vp), vp, posterScene(value));
    },
    [value],
  );
  return <RinkCanvas paint={paint} label={t("og.image.alt")} className="h-[300px] sm:h-[420px] lg:h-[min(60vh,620px)]" />;
}

/** The near boards: what today is, and the one thing to press. */
function Boards({ headline, children, action, busy, alert }: {
  headline: string;
  children?: ReactNode;
  action?: ReactNode;
  busy?: boolean;
  alert?: boolean;
}) {
  return (
    <section className="boards relative" aria-busy={busy} role={alert ? "alert" : undefined}>
      <div className="mx-auto flex min-h-[172px] w-full max-w-[1200px] flex-col justify-between gap-5 px-4 py-5 sm:px-6 lg:flex-row lg:items-end lg:gap-12 lg:py-7">
        <div className="flex max-w-[840px] flex-col gap-2.5 lg:gap-3.5">
          <h1 className={HEADLINE}>{headline}</h1>
          {children}
        </div>
        {action === undefined ? null : <div className="shrink-0 lg:w-[260px]">{action}</div>}
      </div>
    </section>
  );
}

const LINE = "m-0 text-[17px] font-medium leading-snug lg:text-[19px]";

function DailyBoards({ daily, history, now }: { daily: HomeDaily; history: HomeHistory | null; now: Date }) {
  const status = dailyStatus(browserStore(), daily.date);
  const firstVisit = status === "fresh" && history !== null && history.runs.length === 0 && history.finished.length === 0;
  const today = history?.runs.find((r) => r.mode === "daily" && r.date === daily.date);
  const pct = percentileValue(today?.percentile ?? null);
  const action =
    status === "done" ? <Button href={resultsHref("daily")}>{t("home.daily.played.cta")}</Button>
      : <Button href={playHref("daily")}>{t(status === "resume" ? "home.daily.cta.resume" : "home.daily.cta")}</Button>;
  return (
    <Boards headline={situationHeadline(daily.scenario)} action={action}>
      <p className={LINE}>{matchupLine(daily.scenario)} {t("home.daily.number", { n: daily.number })}</p>
      {firstVisit ? <p className={LINE}>{t("app.tagline")}</p> : null}
      {today !== undefined ? (
        <p className={`${LINE} font-bold`}>
          {t(today.goalsAgainst > 0 ? "home.result.against" : today.goalsFor > 0 ? "home.result.scored" : "home.result.held")}
          {pct === null ? null : ` ${t("home.result.percentile", { ordinal: ordinal(pct) })}`}
        </p>
      ) : null}
      {status === "done" ? <p className={LINE}>{t("home.daily.played", untilNextDaily(now))}</p> : null}
    </Boards>
  );
}

function TodayBoards({ daily, history, now, onRetry }: {
  daily: Loadable<HomeDaily>;
  history: HomeHistory | null;
  now: Date;
  onRetry: () => void;
}) {
  switch (daily.status) {
    case "ready":
      return <DailyBoards daily={daily.value} history={history} now={now} />;
    case "loading":
      return <Boards headline={t("home.loading")} busy />;
    case "empty":
      return (
        <Boards
          headline={t("home.empty.noDaily.title")}
          action={<Button href={playHref("endless")}>{t("home.empty.noDaily.cta")}</Button>}
        >
          <p className={LINE}>{t("home.empty.noDaily.body")}</p>
        </Boards>
      );
    case "error":
      return (
        <Boards headline={t("home.error.title")} alert action={<Button onClick={onRetry}>{t("home.error.cta")}</Button>}>
          <p className={LINE}>{t("home.error.body")}</p>
        </Boards>
      );
  }
}

const SUBHEAD = "type-wide m-0 text-[22px] lg:text-[26px]";

function Week({ history, today }: { history: HomeHistory | null; today: string }) {
  const days = history === null ? null : weekStrip(history.runs, history.finished, today);
  const stats = history === null ? null : historyStats(history.runs);
  const best = percentileValue(stats?.bestPercentile ?? null);
  const average = percentileValue(stats?.averagePercentile ?? null);
  const anyPin = days?.some((d) => d.state === "scored" || d.state === "held") === true;
  return (
    <section aria-labelledby="week-h" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="week-h" className={SUBHEAD}>{t("home.week.title")}</h2>
        {history === null ? null : (
          <p className="tnum m-0 font-semibold">{streakText(historyStreak(history.runs, history.finished, today))}</p>
        )}
      </div>
      <WeekStrip days={days} />
      {anyPin ? <p className="m-0 text-[15px] text-steel">{t("home.week.key")}</p> : null}
      {best !== null && average !== null ? (
        <p className="tnum m-0 text-[15px] text-steel">{t("home.best", { best: ordinal(best), average: ordinal(average) })}</p>
      ) : null}
      <Button href="/leaderboard" variant="secondary" fullWidth={false} className="mt-1 self-start">{t("nav.board")}</Button>
    </section>
  );
}

function Endless({ history }: { history: HomeHistory | null }) {
  const stats = history === null ? null : historyStats(history.runs);
  const line = stats === null || stats.ppPct === null ? t("home.endless.none")
    : t("home.endless.rate", { goals: stats.converted, chances: stats.chances, pct: stats.ppPct.toFixed(1) });
  return (
    <section aria-labelledby="endless-h" className="flex flex-col items-start gap-3">
      <h2 id="endless-h" className={`tnum ${SUBHEAD}`}>{line}</h2>
      <p className="m-0 max-w-[44ch] text-steel">{t("home.endless.body")}</p>
      <Button href={playHref("endless")} variant="secondary" fullWidth={false}>{t("home.endless.cta")}</Button>
    </section>
  );
}

/**
 * Home: the table with today's power play set up on it, the situation printed on the near boards, one key.
 * The Daily comes from getDaily, everything about you from localStorage. Every state keeps the rink on screen.
 */
export function HomeView() {
  const [daily, retry] = useDaily();
  const history = useHistory();
  // Only read after the client has its data, so the server HTML never depends on it.
  const [now] = useState(() => new Date());
  const dailyDate = daily.status === "ready" ? daily.value.date : null;
  const today = useMemo(() => dailyDate ?? vancouverDate(now), [dailyDate, now]);
  return (
    <>
      <SiteHeader />
      <main className="flex w-full flex-col">
        <Poster daily={daily} />
        <TodayBoards daily={daily} history={history} now={now} onRetry={retry} />
        <div className="mx-auto grid w-full max-w-[1200px] gap-10 px-4 pt-8 sm:px-6 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)] lg:gap-20 lg:pt-12">
          <Week history={history} today={today} />
          <Endless history={history} />
        </div>
      </main>
    </>
  );
}
