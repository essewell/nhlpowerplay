/** Synthetic data must never remain in public/ (the production prebuild guard would fail the build). */
import { rmSync } from "node:fs";
import { E2E_DATA } from "./prepare-data.ts";

export default function globalTeardown(): void {
  rmSync(E2E_DATA, { recursive: true, force: true });
}
