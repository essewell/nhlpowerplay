"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import type { Mode } from "../../lib/contracts.ts";
import { t } from "../../lib/copy.ts";
import { parseMode, playHref } from "../../lib/results-logic.ts";
import { useRun } from "../../lib/run/use-run.ts";
import { SiteHeader } from "../ui/SiteHeader.tsx";
import { StateCard } from "../ui/StateCard.tsx";
import { useStoredRun } from "./hooks.ts";
import { ResultsBody } from "./ResultsBody.tsx";

function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main className="flex w-full flex-col">
        <div className="mx-auto w-full max-w-[640px] px-4 pt-6 sm:pt-12">{children}</div>
      </main>
    </>
  );
}

/** Same boxes as the finished page, so nothing jumps when the run has been replayed. */
function ResultsSkeleton() {
  return (
    <>
      <SiteHeader />
      <main className="flex w-full flex-col">
        <div className="h-[230px] sm:h-[320px] lg:h-[440px]" />
        <section className="boards relative" aria-busy="true">
          <p role="status" className="mx-auto m-0 min-h-[120px] w-full max-w-[1200px] px-4 py-5 text-[17px] font-medium sm:px-6">
            {t("results.loading.run")}
          </p>
        </section>
      </main>
    </>
  );
}

function NoRun({ mode, inProgress }: { mode: Mode; inProgress: boolean }) {
  return (
    <Shell>
      <StateCard
        kind="empty"
        size="screen"
        title={t(inProgress ? "results.inProgress.title" : "results.noRun.title")}
        body={inProgress ? t("results.inProgress.body") : t("results.noRun.body")}
        action={{ label: inProgress ? t("home.daily.cta.resume") : t("results.noRun.cta"), href: playHref(mode) }}
      />
    </Shell>
  );
}

/** Mounted only when a finished run is saved, so useRun never plans (and never saves) a fresh run here. */
function EndedRun({ mode, date }: { mode: Mode; date: string | null }) {
  const [state] = useRun(mode, null, date === null ? {} : { date });
  if (state.status === "loading") return <ResultsSkeleton />;
  if (state.status === "error") {
    return (
      <Shell>
        <StateCard
          kind="error"
          size="screen"
          title={t("genericError.title")}
          body={t("genericError.body")}
          action={{ label: t("genericError.cta"), onClick: () => window.location.reload() }}
        />
      </Shell>
    );
  }
  if (state.status === "empty") return <NoRun mode={mode} inProgress={false} />;
  // The save replayed to a run that is not over (for example the data changed): send the player back to it.
  if (state.value.phase.kind !== "ended") return <NoRun mode={mode} inProgress />;
  return <ResultsBody mode={mode} run={state.value} />;
}

/** Results route body. `?mode=daily|endless`; anything else reads as the Daily. */
export function ResultsView() {
  const mode = parseMode(useSearchParams().get("mode")) ?? "daily";
  const stored = useStoredRun(mode);
  if (!stored.ready) return <ResultsSkeleton />;
  if (stored.access === "ended") return <EndedRun key={mode} mode={mode} date={stored.date} />;
  return <NoRun mode={mode} inProgress={stored.access === "in_progress"} />;
}
