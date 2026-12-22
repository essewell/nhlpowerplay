"use client";

import { useCallback } from "react";
import type { PauseStill } from "../../../lib/contracts.ts";
import { t } from "../../../lib/copy.ts";
import { paintFilm } from "../../../lib/share/scenes.ts";
import type { Viewport } from "../../../lib/stage/camera.ts";
import type { Ctx } from "../../../lib/stage/paint.ts";
import { RinkCanvas } from "../RinkCanvas.tsx";

/** An invented pause with blank shirts, only to show how a call is drawn. Nobody real, no numbers. */
const STILL: PauseStill = {
  phase: "decision",
  ppSpots: [
    { id: 1, spot: "half_wall_left" }, { id: 2, spot: "point_middle" }, { id: 3, spot: "half_wall_right" },
    { id: 4, spot: "bumper_slot" }, { id: 5, spot: "net_front" },
  ],
  pkPos: [{ x: 62, y: 27 }, { x: 53, y: 2 }, { x: 76, y: 16 }, { x: 76, y: -4 }],
  puck: { x: 58, y: 36 },
  goalie: { y: 1.6, late: 0 },
  carrierId: 1,
};
type Roster = Parameters<typeof paintFilm>[3];
const NOBODY = {
  scenario: { players: {}, strength: { pp: 5, pk: 4 } },
  input: { pk: { goalie: { catchesLeft: true } } },
} as unknown as Roster;

export function FilmFigure() {
  const paint = useCallback((ctx: Ctx, vp: Viewport) => {
    paintFilm(ctx, vp, STILL, NOBODY, { type: "pass", to: 2 }, { type: "set_play", id: "cross_seam_one_timer" });
  }, []);
  return (
    <figure className="m-0 -mx-4 sm:mx-0">
      <RinkCanvas paint={paint} label={t("how.figure.aria")} className="h-[290px] border-y-2 border-ink sm:h-[420px] sm:border-2" />
      <figcaption className="px-4 pt-2 text-[15px] text-steel sm:px-0">{t("how.figure.caption")}</figcaption>
    </figure>
  );
}
