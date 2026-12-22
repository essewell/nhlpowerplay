/**
 * Playwright data prep: put the SYNTHETIC dev fixtures into apps/web/public/data-e2e before `next dev`
 * starts. The app reads that folder because NEXT_PUBLIC_DATA_BASE points at it; the real public/data is
 * never touched. Global teardown deletes the folder. Single-threaded CLI; O(fixture bytes).
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

export const WEB_ROOT = path.resolve(import.meta.dirname, "..");
const E2E_DIR = "data-e2e";
/** NEXT_PUBLIC_DATA_BASE for the server under test. */
export const E2E_DATA_BASE = `/${E2E_DIR}`;
export const E2E_DATA = path.join(WEB_ROOT, "public", E2E_DIR);

export function prepareSyntheticData(): number {
  const run = spawnSync(process.execPath, [path.join(WEB_ROOT, "scripts", "data-dev.ts"), "--to", E2E_DATA], {
    stdio: "inherit",
  });
  return run.status ?? 1;
}

if (import.meta.main) {
  process.exitCode = prepareSyntheticData();
}
