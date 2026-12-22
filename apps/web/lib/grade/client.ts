/**
 * gradeRun(run): the finished run's report, worked out in a worker so the page stays live. Falls back to the main
 * thread where workers are blocked. Never rejects: a run that cannot be graded comes back with status "error".
 */
import type { Result } from "@powerplay/engine/result.ts";
import type { Call, RunInput } from "@powerplay/engine/sim-types.ts";
import type { GradeReport, RunSnapshot } from "../contracts.ts";
import { NO_REPORT, reportFor } from "./review.ts";

export interface GradeJob { input: RunInput; calls: Call[] }
export type GradeReply = Result<GradeReport>;

function failed(why: string): GradeReport {
  console.warn(`PowerPlay: could not grade this run: ${why}`);
  return { ...NO_REPORT, status: "error" };
}

export function gradeRun(run: Pick<RunSnapshot, "input" | "calls">): Promise<GradeReport> {
  const job: GradeJob = { input: run.input, calls: run.calls };
  const here = (): GradeReport => { const r = reportFor(job.input, job.calls); return r.ok ? r.value : failed(r.error); };
  if (typeof Worker === "undefined") return Promise.resolve().then(here);
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      // The literal `new Worker(new URL(...))` form is what lets the bundler emit the worker chunk.
      worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    } catch {
      resolve(here());
      return;
    }
    worker.onmessage = (e: MessageEvent<GradeReply>) => { worker.terminate(); resolve(e.data.ok ? e.data.value : failed(e.data.error)); };
    worker.onerror = () => { worker.terminate(); resolve(here()); };
    worker.postMessage(job);
  });
}
