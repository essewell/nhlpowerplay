/**
 * The 1200 x 630 result card: today's ice as it ended, and the result printed on the near boards. Pure canvas
 * painter: any 2D context, no DOM. `renderCard` is the browser wrapper that loads Archivo and returns a PNG.
 * No team names, logos or colours beyond the abbreviations in the headline's own words. O(men + grades).
 */
import { err, ok, type Result } from "@powerplay/engine/result.ts";
import type { GradeWord } from "../contracts.ts";
import { ordinal, t } from "../copy.ts";
import type { Viewport } from "../stage/camera.ts";
import { PAINT, type Ctx } from "../stage/paint.ts";
import { paintScene, type Scene } from "../stage/scene.ts";
import { paintGrade } from "./grade-art.ts";
import { posterCamera } from "./scenes.ts";
import { paintWordmark } from "./wordmark.ts";

export const CARD = { w: 1200, h: 630 } as const;
const RINK_H = 384;
const RAIL_H = 12;
const KICK_H = 20;
const PAD = 48;
const PIN_MAX = 46;
/** A long run's pins shrink to fit this width, or the room the percentile leaves. */
const PIN_ROW_W = 700;

export interface CardData {
  scene: Scene;
  /** "PowerPlay No. 12": only the part after the name is drawn, the wordmark says the rest. */
  number: number | null;
  headline: string;
  result: string;
  grades: readonly GradeWord[];
  percentile: number | null;
}

/** Largest size (px, down to `min`) at which `text` fits `maxW`. O(max - min). */
function fitText(ctx: Ctx, text: string, maxW: number, max: number, min: number, font: (px: number) => string): void {
  for (let px = max; px >= min; px -= 2) {
    ctx.font = font(px);
    if (ctx.measureText(text).width <= maxW) return;
  }
}

/** `family` is a CSS family list; the wide cut is asked for with the `expanded` keyword (Archivo's wdth 125). */
export function paintCard(ctx: Ctx, d: CardData, family: string): void {
  const wide = (weight: number) => (px: number): string => `${weight} expanded ${px}px ${family}`;
  const rink: Viewport = { w: CARD.w, h: RINK_H };
  ctx.save();
  ctx.fillStyle = PAINT.room;
  ctx.fillRect(0, 0, CARD.w, CARD.h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, CARD.w, RINK_H);
  ctx.clip();
  paintScene(ctx, posterCamera(rink), rink, d.scene);
  ctx.restore();

  // Near boards.
  ctx.fillStyle = PAINT.ink;
  ctx.fillRect(0, RINK_H - 4, CARD.w, CARD.h);
  ctx.fillStyle = PAINT.line;
  ctx.fillRect(0, RINK_H, CARD.w, RAIL_H);
  ctx.fillStyle = PAINT.board;
  ctx.fillRect(0, RINK_H + RAIL_H, CARD.w, CARD.h - RINK_H - RAIL_H - KICK_H);
  ctx.fillStyle = PAINT.kick;
  ctx.fillRect(0, CARD.h - KICK_H, CARD.w, KICK_H);

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  paintWordmark(ctx, PAD - 6, 30, 58);
  if (d.number !== null) {
    ctx.fillStyle = PAINT.board;
    ctx.textAlign = "right";
    ctx.font = wide(800)(34);
    // Keylined like the wordmark: the crowd behind it is white when the house lights are up.
    ctx.lineWidth = 10;
    ctx.lineJoin = "round";
    ctx.strokeStyle = PAINT.ink;
    ctx.strokeText(`No. ${d.number}`, CARD.w - PAD, 72);
    ctx.fillText(`No. ${d.number}`, CARD.w - PAD, 72);
    ctx.textAlign = "left";
  }

  // The percentile first: whatever it leaves is the room for the words.
  let textW = CARD.w - PAD * 2;
  if (d.percentile !== null) {
    const place = ordinal(d.percentile);
    ctx.fillStyle = PAINT.ink;
    ctx.textAlign = "right";
    ctx.font = wide(900)(120);
    ctx.fillText(place, CARD.w - PAD, 504);
    textW -= ctx.measureText(place).width + PAD;
    ctx.font = wide(700)(28);
    ctx.fillText(t("results.percentile.title"), CARD.w - PAD, 556);
    ctx.textAlign = "left";
  }
  ctx.fillStyle = PAINT.ink;
  fitText(ctx, d.result, textW, 84, 32, wide(900));
  ctx.fillText(d.result, PAD - 3, 478);
  fitText(ctx, d.headline, textW, 34, 20, wide(700));
  ctx.fillText(d.headline, PAD, 522);

  const step = Math.min(PIN_MAX + 8, Math.min(PIN_ROW_W, textW) / Math.max(1, d.grades.length));
  d.grades.forEach((g, i) => paintGrade(ctx, g, PAD + PIN_MAX / 2 + i * step, 568, Math.min(PIN_MAX, step - 2)));
  ctx.restore();
}

/** Draw the card in the browser and encode it. Err (never a throw) when the canvas or the encoder refuses. */
export async function renderCard(d: CardData): Promise<Result<Blob>> {
  try {
    const family = getComputedStyle(document.body).fontFamily;
    // Ask for the exact cuts the card uses; a failed load falls back to the next family, which still reads.
    await Promise.all([700, 800, 900].map((w) => document.fonts.load(`${w} expanded 40px ${family}`))).catch((e: unknown) => {
      console.warn(`PowerPlay: share card font: ${e instanceof Error ? e.message : String(e)}`);
    });
    const canvas = document.createElement("canvas");
    canvas.width = CARD.w;
    canvas.height = CARD.h;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return err("share card: no 2D canvas");
    paintCard(ctx, d, family);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob === null ? err("share card: the browser could not encode the image") : ok(blob);
  } catch (e) {
    return err(`share card: ${e instanceof Error ? e.message : String(e)}`);
  }
}
