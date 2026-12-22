/** The formations the UI can name, and the one a run starts in. Pure. */
import type { PpFormationName } from "@powerplay/engine/sim-types.ts";
import { fillCopy } from "./strings.ts";

export const FORMATIONS: readonly PpFormationName[] = ["umbrella", "one_three_one", "overload", "spread"];

export const DEFAULT_FORMATION: PpFormationName = "one_three_one";

export const isFormationName = (x: unknown): x is PpFormationName => typeof x === "string" && (FORMATIONS as readonly string[]).includes(x);

/** Display name; null for a name this UI does not know (an engine addition), so callers can fall back. */
export function formationLabel(name: string): string | null {
  return isFormationName(name) ? fillCopy(`formation.${name}`) : null;
}
