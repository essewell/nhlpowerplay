"use client";

import { useState, type ReactNode } from "react";
import { t } from "../../lib/copy.ts";
import { vancouverDate } from "../../lib/daily.ts";
import { shiftDate } from "../../lib/home-logic.ts";
import { removeMe } from "../../lib/leaderboard/client.ts";
import type { Board, Reply } from "../../lib/leaderboard/types.ts";
import { playHref } from "../../lib/results-logic.ts";
import { browserStore } from "../../lib/run/browser.ts";
import { dailyStatus } from "../../lib/run/plan.ts";
import { formatLegalDate } from "../../lib/site.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { PageShell, Prose } from "../ui/pages/PageShell.tsx";
import { SkeletonBlock } from "../ui/Skeleton.tsx";
import { StateCard } from "../ui/StateCard.tsx";
import { BoardTable } from "./BoardTable.tsx";
import { useBoard } from "./use-board.ts";

/** Your way off the board: one key, one question, then everything you posted is gone. */
function TakeDown({ onGone }: { onGone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const remove = async (): Promise<void> => {
    setBusy(true);
    const r = await removeMe(browserStore());
    setBusy(false);
    setFailed(!r.ok);
    if (!r.ok) return;
    setAsking(false);
    onGone();
  };
  return (
    <>
      <Button variant="secondary" fullWidth={false} className="self-start" onClick={() => setAsking(true)}>{t("board.remove.cta")}</Button>
      <Dialog open={asking} onClose={() => setAsking(false)} title={t("board.remove.title")}>
        <p className="m-0">{t("board.remove.body")}</p>
        {failed ? <p role="alert" className="m-0 mt-3 font-bold">{t("board.remove.failed")}</p> : null}
        <div className="mt-4 flex flex-wrap gap-3">
          <Button variant="compact" fullWidth={false} className="grow" disabled={busy} onClick={() => void remove()}>{t("board.remove.yes")}</Button>
          <Button variant="secondary" fullWidth={false} className="grow" onClick={() => setAsking(false)}>{t("board.remove.no")}</Button>
        </div>
      </Dialog>
    </>
  );
}

function Standings({ reply, isToday, onReload }: { reply: Reply<Board>; isToday: boolean; onReload: () => void }) {
  if (!reply.ok) {
    return reply.problem === "off" ? <StateCard kind="empty" title={t("board.off.title")} body={t("board.off.body")} />
      : <StateCard kind="error" title={t("board.error.title")} body={t("board.error.body")} action={{ label: t("board.error.cta"), onClick: onReload }} />;
  }
  const { date, rows, you, players, practice } = reply.value;
  const open = isToday && dailyStatus(browserStore(), date) !== "done";
  return (
    <>
      {rows.length === 0 ? (
        <StateCard
          kind="empty" title={t("board.empty.title")} body={t(isToday ? "board.empty.today" : "board.empty.past")}
          action={open ? { label: t("board.empty.cta"), href: playHref("daily") } : undefined}
        />
      ) : (
        <>
          <p className="tnum m-0 text-steel">{players === 1 ? t("board.count.one") : t("board.count", { n: players })}</p>
          <BoardTable rows={rows} you={you} caption={t("board.title")} />
        </>
      )}
      {practice ? <p className="m-0 text-[15px] text-steel">{t("board.practice")}</p> : null}
      {you === null ? null : <TakeDown onGone={onReload} />}
    </>
  );
}

function DayKey({ to, onGo, children }: { to: string | null; onGo: (date: string) => void; children: ReactNode }) {
  return (
    <Button variant="secondary" fullWidth={false} className="grow sm:grow-0" disabled={to === null} onClick={() => { if (to !== null) onGo(to); }}>
      {children}
    </Button>
  );
}

/** The Daily's standings, one day at a time. Everything here comes from the site's server; the game never waits for it. */
export function BoardView() {
  // Nothing dated is drawn before the first answer, so the server's HTML never has to agree with this clock.
  const [today] = useState(() => vancouverDate(new Date()));
  const [date, setDate] = useState(today);
  const { board, reload } = useBoard(date);
  const [drawn, setDrawn] = useState(false);
  if (board !== null && !drawn) setDrawn(true);
  const isToday = date === today, day = formatLegalDate(date) ?? date;
  const off = board !== null && !board.ok && board.problem === "off";
  return (
    <PageShell title={t("board.title")}>
      <Prose>{t("board.intro")}</Prose>
      <section aria-labelledby="board-day" aria-busy={board === null} className="flex flex-col gap-4">
        <h2 id="board-day" className="type-wide m-0 min-h-[28px] text-[22px] lg:text-[26px]">
          {!drawn ? t("board.loading") : isToday ? t("board.day.today", { date: day }) : day}
        </h2>
        {board === null ? <SkeletonBlock className="h-[220px] w-full" radius={10} /> : <Standings reply={board} isToday={isToday} onReload={reload} />}
        {!drawn || off ? null : (
          <div className="flex flex-wrap gap-3">
            <DayKey to={shiftDate(date, -1)} onGo={setDate}>{t("board.day.before")}</DayKey>
            <DayKey to={isToday ? null : shiftDate(date, 1)} onGo={setDate}>{t("board.day.after")}</DayKey>
          </div>
        )}
      </section>
    </PageShell>
  );
}
