"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchBoard } from "../../lib/leaderboard/client.ts";
import type { Board, Reply } from "../../lib/leaderboard/types.ts";
import { browserStore } from "../../lib/run/browser.ts";

/** One day's board; null while it loads. `put` swaps in a newer one, `reload` asks again. Main thread only. */
export function useBoard(date: string | null): { board: Reply<Board> | null; put: (b: Board) => void; reload: () => void } {
  const [got, setGot] = useState<{ date: string; reply: Reply<Board> } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (date === null) return;
    let gone = false;
    void fetchBoard(browserStore(), date).then((reply) => { if (!gone) setGot({ date, reply }); });
    return () => { gone = true; };
  }, [date, attempt]);
  const put = useCallback((b: Board) => setGot({ date: b.date, reply: { ok: true, value: b } }), []);
  const reload = useCallback(() => { setGot(null); setAttempt((n) => n + 1); }, []);
  return { board: got !== null && got.date === date ? got.reply : null, put, reload };
}
