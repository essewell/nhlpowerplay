"use client";

/**
 * Data for the Home screen. Main thread only.
 *  - useDaily: today's Daily plus the numbers the men on the ice wore (for the poster), and a retry.
 *  - useHistory: this device's finished runs, read on the client only so the server HTML matches.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { DailyInfo, Loadable } from "../../lib/contracts.ts";
import { getDaily } from "../../lib/daily.ts";
import { defaultSource } from "../../lib/data.ts";
import { HISTORY_KEY, readHistory, type HistoryEntry } from "../../lib/history.ts";
import { browserStore } from "../../lib/run/browser.ts";
import { readDailyHistory, STORAGE_KEYS } from "../../lib/run/persistence.ts";

export interface HomeDaily extends DailyInfo {
  /** Jersey numbers of your men on the ice, in on-ice order. */
  numbers: (number | null)[];
}

const LOADING: Loadable<HomeDaily> = { status: "loading" };

/** getDaily has already fetched the scenario, so the second read comes from the source's cache. */
async function loadDaily(): Promise<Loadable<HomeDaily>> {
  const source = defaultSource();
  const daily = await getDaily(source);
  if (daily.status !== "ready") return daily;
  const sc = await source.scenario(daily.value.scenario.id);
  if (!sc.ok) return { status: "error", message: sc.error };
  const numbers = sc.value.pp.skaters.slice(0, daily.value.scenario.strength.pp).map((s) => s.number);
  return { status: "ready", value: { ...daily.value, numbers } };
}

export function useDaily(): [Loadable<HomeDaily>, () => void] {
  const [state, setState] = useState<Loadable<HomeDaily>>(LOADING);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void loadDaily().then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = (): void => {
    setState(LOADING);
    setAttempt((n) => n + 1);
  };
  return [state, retry];
}

export interface HomeHistory {
  runs: HistoryEntry[];
  /** Dates of finished Dailies known from the run store, even if their result was never opened. */
  finished: string[];
}

const subscribe = (onChange: () => void): (() => void) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};
const rawHistory = (): string => {
  const store = browserStore();
  return `${store.get(HISTORY_KEY) ?? ""}\n${store.get(STORAGE_KEYS.history) ?? ""}`;
};

/** null on the server and on the first client render. Unreadable history reads as none and is reported once. */
export function useHistory(): HomeHistory | null {
  const raw = useSyncExternalStore(subscribe, rawHistory, () => null);
  return useMemo(() => {
    if (raw === null) return null;
    const store = browserStore();
    const runs = readHistory(store);
    const finished = readDailyHistory(store);
    if (!runs.ok) console.warn(`PowerPlay: past results are unreadable: ${runs.error}`);
    if (!finished.ok) console.warn(`PowerPlay: finished Dailies are unreadable: ${finished.error}`);
    return { runs: runs.ok ? runs.value : [], finished: finished.ok ? finished.value : [] };
  }, [raw]);
}
