import { defineConfig } from "@playwright/test";
import { E2E_DATA_BASE } from "./e2e/prepare-data.ts";

const PORT = 3300;
const CI = Boolean(process.env.CI);
/**
 * Escape hatch for a machine that already runs `next dev` in apps/web (Next allows one dev server per
 * project dir, so a second one on port 3300 cannot start): E2E_BASE_URL=http://localhost:3000 runs the
 * tests against it instead. Start that server with NEXT_PUBLIC_DATA_BASE=/data-e2e so it reads the
 * synthetic data, which is still synced and deleted afterwards. Unset in CI.
 */
const EXTERNAL = process.env.E2E_BASE_URL;

/**
 * Mobile-first e2e (docs/KICKOFF.md Step 4 gate). Chromium at 390x844 / DPR 3, touch; `screens.spec.ts`
 * also sets its own sizes and runs in WebKit.
 * `next dev` on a dedicated port serves SYNTHETIC fixtures synced into public/data-e2e; teardown deletes them.
 * The real public/data is never touched.
 * Each test gets a fresh browser context, so localStorage starts empty.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: EXTERNAL ?? `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "mobile",
      use: {
        browserName: "chromium",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
      },
    },
    /** iPhones: only what a second engine can draw differently, to keep the run short. */
    { name: "webkit", testMatch: "**/screens.spec.ts", use: { browserName: "webkit", hasTouch: true } },
  ],
  webServer: EXTERNAL
    ? undefined
    : {
        command: `node e2e/prepare-data.ts && pnpm exec next dev -p ${PORT}`,
        url: `http://localhost:${PORT}`,
        env: { NEXT_PUBLIC_DATA_BASE: E2E_DATA_BASE, PRACTICE_BOARD: "on" },
        reuseExistingServer: false,
        timeout: 180_000,
        stdout: "pipe",
        stderr: "pipe",
      },
});
