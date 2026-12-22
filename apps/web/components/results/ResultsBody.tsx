"use client";

import { useCallback, useMemo } from "react";
import type { GradeReport, Mode, RunSnapshot } from "../../lib/contracts.ts";
import { ordinal, t } from "../../lib/copy.ts";
import { situationHeadline } from "../../lib/home-logic.ts";
import {
  luckSentence, percentileValue, playHref, pointsText, realBenchLine, resultWord, selectBanner, shareText, standingText, summarizeRun,
} from "../../lib/results-logic.ts";
import type { CardData } from "../../lib/share/card.ts";
import { endingScene, posterCamera } from "../../lib/share/scenes.ts";
import type { Viewport } from "../../lib/stage/camera.ts";
import type { Ctx } from "../../lib/stage/paint.ts";
import { paintScene } from "../../lib/stage/scene.ts";
import { Button } from "../ui/Button.tsx";
import { cx } from "../ui/cx.ts";
import { RinkCanvas } from "../ui/RinkCanvas.tsx";
import { SiteHeader } from "../ui/SiteHeader.tsx";
import { SkeletonBlock } from "../ui/Skeleton.tsx";
import { StateCard } from "../ui/StateCard.tsx";
import { BoardPost } from "./BoardPost.tsx";
import { FilmRoom } from "./FilmRoom.tsx";
import { useDailyNumber, useGrade, useRecordRun } from "./hooks.ts";
import { PercentileScale } from "./PercentileScale.tsx";
import { ShareButton } from "./ShareButton.tsx";

/** "Shorthanded goal against" needs a smaller cut than "Goal". */
const LONG_TITLE = 12;

function Coach({ report }: { report: GradeReport }) {
  const pct = percentileValue(report.percentile);
  if (report.status === "loading") {
    return (
      <div aria-busy="true" className="flex flex-col gap-4">
        <p className="m-0 text-steel" role="status">{t("results.loading")}</p>
        <SkeletonBlock className="h-[88px] w-full" />
        <SkeletonBlock className="h-[132px] w-full" radius={10} />
      </div>
    );
  }
  if (pct === null) return <p className="m-0 text-steel">{t("results.percentile.none")}</p>;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <span className="type-wide tnum text-[clamp(64px,21vw,84px)] leading-[0.82] lg:text-[128px]">{ordinal(pct)}</span>
        <h2 className="type-wide m-0 text-[22px] lg:text-[28px]">{t("results.percentile.title")}</h2>
      </div>
      <PercentileScale value={pct} />
      <p className="tnum m-0 text-steel">
        {standingText(pct, report.benches)}{" "}
        {t("results.percentile.loss", { yours: pointsText(report.yourLossPts), typical: pointsText(report.typicalLossPts) })}
      </p>
    </div>
  );
}

/**
 * A finished run, in this order: what happened, how you coached, decisions apart from luck, what the real bench did,
 * then the film room. Reads only the run snapshot, the scenario view and the GradeReport.
 */
export function ResultsBody({ mode, run }: { mode: Mode; run: RunSnapshot }) {
  const [report, retry] = useGrade(run);
  useRecordRun(run, report);
  const dailyNumber = useDailyNumber(mode, run.date);

  const summary = summarizeRun(run);
  const banner = selectBanner(summary);
  const headline = situationHeadline(run.scenario);
  const luck = luckSentence(banner.ending, report);
  const bench = realBenchLine(run.scenario, banner.ending);
  const scene = useMemo(() => endingScene(run, selectBanner(summarizeRun(run)).ending), [run]);
  const paint = useCallback((ctx: Ctx, vp: Viewport) => void paintScene(ctx, posterCamera(vp), vp, scene), [scene]);

  const grades = report.reviews.map((r) => r.grade);
  const result = resultWord(banner.ending, summary.ppGoals);
  const card: CardData = { scene, number: dailyNumber, headline, result, grades, percentile: percentileValue(report.percentile) };
  const context = { headline, pp: run.scenario.teams.pp, pk: run.scenario.teams.pk };
  const settled = report.status !== "loading";

  return (
    <>
      <SiteHeader />
      <main className="flex w-full flex-col">
        <RinkCanvas paint={paint} label={banner.title} className="h-[230px] sm:h-[320px] lg:h-[440px]" />
        <section className="boards relative">
          <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 px-4 py-5 sm:px-6 lg:py-7">
            <h1 className={cx("type-wide m-0", banner.title.length > LONG_TITLE ? "text-[clamp(34px,9.4vw,72px)]" : "text-[clamp(52px,15vw,112px)]")}>
              {banner.title}
            </h1>
            <p className="tnum m-0 text-[17px] font-medium leading-snug lg:text-[19px]">
              {banner.sub === "" ? null : `${banner.sub} `}
              {dailyNumber === null ? t("results.context", context) : t("results.context.daily", { n: dailyNumber, ...context })}
            </p>
          </div>
        </section>

        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-12 px-4 pt-8 sm:px-6 lg:gap-16 lg:pt-12">
          {report.status === "error" ? (
            <StateCard
              kind="error"
              size="screen"
              title={t("results.error.title")}
              body={t("results.error.body")}
              action={{ label: t("results.error.cta"), onClick: retry }}
            />
          ) : null}
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-16">
            {report.status === "error" ? null : <Coach report={report} />}
            <div className="flex flex-col gap-5">
              {luck === null ? null : <p className="type-wide m-0 text-[24px] leading-[1.12] lg:text-[32px]">{luck}</p>}
              {bench === null ? null : <p className="tnum m-0 text-[17px]">{bench}</p>}
              <div className="flex flex-col gap-3 sm:max-w-[320px]">
                {settled ? (
                  <ShareButton
                    card={card}
                    text={(url) => shareText({ mode, dailyNumber, headline, result, grades, percentile: report.percentile, url })}
                  />
                ) : null}
                <Button href={playHref("endless")} variant="secondary">
                  {t(mode === "endless" ? "results.cta.again" : "results.cta.endless")}
                </Button>
              </div>
            </div>
          </div>

          {mode === "daily" && run.date !== null && percentileValue(report.percentile) !== null ? <BoardPost date={run.date} /> : null}
          {report.reviews.length > 0 ? <FilmRoom run={run} reviews={report.reviews} /> : null}
          {settled && report.status !== "error" && report.reviews.length === 0 ? (
            <StateCard kind="empty" body={t(run.calls.length === 0 ? "results.empty.noCalls" : "results.empty.noGrades")} />
          ) : null}
        </div>
      </main>
    </>
  );
}
