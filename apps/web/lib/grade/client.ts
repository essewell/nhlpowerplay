/** Placeholder until the grader lands: reports "empty", never invented grades. The Results screen is built on this signature. */
import type { GradeReport, RunSnapshot } from "../contracts.ts";

export function gradeRun(run: RunSnapshot): Promise<GradeReport> {
  void run;
  return Promise.resolve({ status: "empty", reviews: [], percentile: null, yourLossPts: 0, typicalLossPts: 0, benches: 0 });
}
