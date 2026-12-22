"use client";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import { ordinal, t } from "../../lib/copy.ts";
import { daysBetween, vancouverDate } from "../../lib/daily.ts";
import { postRun, readPlayer } from "../../lib/leaderboard/client.ts";
import { cleanName, NAME_MAX, NAME_MIN } from "../../lib/leaderboard/names.ts";
import { LATE_DAYS, type BoardProblem } from "../../lib/leaderboard/types.ts";
import { browserStore } from "../../lib/run/browser.ts";
import { readRun } from "../../lib/run/persistence.ts";
import { BoardTable } from "../board/BoardTable.tsx";
import { useBoard } from "../board/use-board.ts";
import { Button } from "../ui/Button.tsx";
import { cx, FOCUS_RING } from "../ui/cx.ts";

/** Rows shown here; the board's own page has the rest. */
const TOP = 5;
const problemText = (p: BoardProblem): string => t(`board.problem.${p}`, { min: NAME_MIN, max: NAME_MAX });

/**
 * A finished Daily and the board of its day: put it up under a name, or see where it stands. Nothing is sent until the
 * key is pressed. With no board to talk to this whole section is absent, and the result above it is untouched.
 */
export function BoardPost({ date }: { date: string }) {
  const { board, put } = useBoard(date);
  const [name, setName] = useState(() => readPlayer(browserStore())?.name ?? "");
  const [problem, setProblem] = useState<BoardProblem | null>(null);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const field = useId(), hint = useId(), alert = useId();
  const [open] = useState(() => (daysBetween(date, vancouverDate(new Date())) ?? 0) <= LATE_DAYS);
  if (board === null || (!board.ok && board.problem === "off")) return null;
  if (!open && (!board.ok || board.value.you === null)) return null;

  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const clean = cleanName(name);
    if (!clean.ok) return setProblem(`name_${clean.problem}`);
    const run = readRun(browserStore(), "daily");
    if (!run.ok || run.value === null || run.value.date !== date) return setProblem("run");
    setBusy(true);
    setProblem(null);
    const r = await postRun(browserStore(), clean.name, run.value);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setAgain(r.value.status === "again");
    put(r.value.board);
  };

  const rows = board.ok ? board.value.rows : [], you = board.ok ? board.value.you : null, players = board.ok ? board.value.players : 0;
  return (
    <section aria-labelledby="board-h" className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:gap-16">
      <div className="flex flex-col gap-3" aria-live="polite">
        <h2 id="board-h" className="type-wide tnum m-0 text-[24px] lg:text-[32px]">
          {you === null ? t("board.post.title") : players === 1 ? t("board.standing.only") : t("board.standing", { rank: ordinal(you.rank), players })}
        </h2>
        {you === null && !again ? (
          <form onSubmit={(e) => void send(e)} noValidate className="flex flex-col gap-3 sm:max-w-[420px]">
            <label htmlFor={field} className="font-semibold">{t("board.post.label")}</label>
            <input
              id={field} value={name} maxLength={NAME_MAX * 2} autoComplete="nickname" enterKeyHint="send" spellCheck={false}
              aria-describedby={problem === null ? hint : alert} aria-invalid={problem?.startsWith("name_") === true}
              onChange={(e) => { setName(e.target.value); setProblem(null); }}
              className={cx("min-h-[48px] w-full rounded-part border-2 border-ink bg-board px-3 text-[18px] font-semibold text-ink", FOCUS_RING)}
            />
            {problem === null ? <p id={hint} className="m-0 text-[15px] text-steel">{t("board.post.hint")}</p>
              : <p id={alert} role="alert" className="m-0 font-bold">{problemText(problem)}</p>}
            <Button type="submit" variant="secondary" disabled={busy}>{t(busy ? "board.post.busy" : "board.post.cta")}</Button>
            <p className="m-0 text-[15px] text-steel">
              {t("board.post.note")}{" "}
              <Link href="/privacy#board" className={cx("text-link rounded-part text-board", FOCUS_RING)}>{t("board.post.privacy")}</Link>
            </p>
          </form>
        ) : null}
        {again ? <p className="m-0">{t("board.again")}</p> : null}
        <Button href="/leaderboard" variant="secondary" fullWidth={false} className="self-start">{t("board.see")}</Button>
      </div>
      {rows.length === 0 ? null : <div><BoardTable rows={rows.slice(0, TOP)} you={you} caption={t("board.title")} /></div>}
    </section>
  );
}
