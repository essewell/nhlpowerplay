/**
 * The scoreboard's clocks. Pure; everything comes from the engine clock helpers (absS, ppEndS): the UI invents no time.
 * Complexity: O(period + K^3) for K penalties (ppEndS), K <= 4.
 */
import { absS, periodLengthS, ppEndS } from "@powerplay/engine/clock.ts";
import { err, ok, type Result } from "@powerplay/engine/result.ts";
import type { Clock, GameType, Penalty } from "@powerplay/engine/sim-types.ts";

const SECONDS_PER_MINUTE = 60;
const CLOCK_PLACEHOLDER = "--:--";

/** Seconds -> "m:ss" ("12:05"). Fractions floor; negatives clamp to 0:00; non-finite gives "--:--". */
export function formatClock(totalS: number): string {
  if (!Number.isFinite(totalS)) return CLOCK_PLACEHOLDER;
  const s = Math.max(0, Math.floor(totalS));
  const m = Math.floor(s / SECONDS_PER_MINUTE);
  return `${m}:${String(s % SECONDS_PER_MINUTE).padStart(2, "0")}`;
}

/** Time left in the period (what a scoreboard shows). Error if the clock is outside its period. */
export function periodClockLeftS(clock: Clock, gameType: GameType): Result<number> {
  const len = periodLengthS(clock.period, gameType);
  if (!len.ok) return len;
  if (!Number.isInteger(clock.elapsedS) || clock.elapsedS < 0 || clock.elapsedS > len.value) {
    return err(`elapsedS ${clock.elapsedS} out of range for period ${clock.period}`);
  }
  return ok(len.value - clock.elapsedS);
}

/** Seconds of power play left (engine ppEndS - now). null when no advantage is running. Never negative. */
export function ppRemainingS(
  penalties: readonly Penalty[],
  clock: Clock,
  gameType: GameType,
): Result<number | null> {
  const now = absS(clock, gameType);
  if (!now.ok) return now;
  const end = ppEndS(penalties);
  return ok(end === null ? null : Math.max(0, end - now.value));
}
