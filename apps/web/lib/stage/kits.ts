/**
 * What each side wears. The home team is in its coloured sweater and the road team in white, the league's usual split,
 * so two red teams (or two blue ones) are always one dark, one light: easy to tell apart, colour-blind or not.
 * Colours only: no logo, crest or wordmark is ever drawn.
 *
 * Which colour a team wore in which season was read off the pictures at nhluniforms.com (every season page, 2010-11 to
 * 2025-26, on 2026-12-22). Hex values follow designyourway.net/blog/nhl-team-color-codes where it lists the team.
 * ASSUMPTION: navy and black are printed lighter than the real thing, or the ink outline would vanish into them.
 * Burnt orange is one step darker than listed (#CF4520) so a white number on it can be read.
 * Special and alternate sweaters are left out, so a one-off worn in a given game will not show.
 */
import { contrast, mix, rgb } from "./colour.ts";
import { PAINT } from "./paint.ts";

export interface Coat {
  base: string; deep: string; trim: string; pants: string; helmet: string; sock: string; sockStripe: string;
  /** The team's own colour on a goalie's white pads. */
  mark: string;
  number: string;
}
/** `crowd`: the coats in the stands, one per seat in turn, as r, g, b. */
export interface Kits { you: Coat; kill: Coat; crowd: readonly (readonly [number, number, number])[] }

const C = {
  white: PAINT.board, black: "#26272D", charcoal: "#5A5F66", steel: "#4A555E", silver: "#A2AAAD",
  navy: "#143463", deepSea: "#0C3A52", royal: "#0B3FA8", blue: "#0072CE", slate: "#2F6C9E", sky: "#6CACE4", ice: "#9CDBD9",
  red: "#C8102E", habs: "#A6192E", brick: "#8C2633", burgundy: "#6F263D",
  orange: "#F74902", burnt: "#C9401C", gold: "#FFB81C", oldGold: "#B9975B", vegas: "#C69214", yellow: "#F1BE48", wheat: "#DDCBA4",
  green: "#00843D", forest: "#154734", teal: "#006272", purple: "#4B2E83",
} as const;
type Name = keyof typeof C;

/** [first season (its opening year), sweater, stripes, pants, helmet, stripes on the road sweater] */
type Era = readonly [from: number, body: Name, trim: Name, pants: Name, helmet: Name, road: Name];
const WARDROBE: Readonly<Record<string, readonly Era[]>> = {
  ANA: [[2010, "black", "oldGold", "black", "black", "oldGold"], [2014, "black", "orange", "black", "black", "orange"], [2024, "burnt", "black", "burnt", "burnt", "burnt"]],
  ARI: [[2010, "brick", "white", "brick", "brick", "brick"], [2015, "brick", "black", "black", "brick", "brick"], [2020, "black", "brick", "black", "black", "brick"]],
  BOS: [[2010, "black", "gold", "black", "black", "gold"], [2023, "black", "oldGold", "black", "black", "oldGold"], [2024, "black", "gold", "black", "black", "gold"]],
  BUF: [[2010, "navy", "gold", "navy", "navy", "navy"], [2020, "royal", "gold", "royal", "royal", "royal"]],
  CAR: [[2010, "red", "white", "red", "red", "red"], [2017, "red", "black", "red", "red", "red"], [2022, "black", "red", "black", "black", "red"]],
  CBJ: [[2010, "navy", "red", "red", "navy", "navy"]],
  CGY: [[2010, "red", "black", "black", "black", "red"], [2020, "red", "yellow", "red", "red", "red"]],
  CHI: [[2010, "red", "black", "black", "black", "red"]],
  COL: [[2010, "burgundy", "slate", "black", "black", "burgundy"], [2020, "burgundy", "slate", "slate", "slate", "burgundy"]],
  DAL: [[2010, "black", "vegas", "black", "black", "forest"], [2013, "green", "black", "black", "black", "green"]],
  DET: [[2010, "red", "white", "red", "red", "red"]],
  EDM: [[2010, "royal", "orange", "royal", "royal", "royal"], [2017, "orange", "navy", "navy", "navy", "orange"], [2022, "royal", "orange", "royal", "royal", "royal"]],
  FLA: [[2010, "navy", "red", "navy", "navy", "red"], [2011, "red", "navy", "navy", "navy", "red"]],
  LAK: [[2010, "black", "purple", "black", "black", "purple"], [2011, "black", "silver", "black", "black", "black"]],
  MIN: [[2010, "red", "forest", "forest", "forest", "forest"], [2017, "forest", "wheat", "forest", "forest", "forest"]],
  MTL: [[2010, "habs", "royal", "royal", "royal", "habs"]],
  NJD: [[2010, "red", "black", "black", "black", "red"]],
  NSH: [[2010, "navy", "silver", "navy", "navy", "navy"], [2011, "gold", "navy", "navy", "navy", "navy"], [2016, "gold", "navy", "navy", "gold", "gold"]],
  NYI: [[2010, "royal", "orange", "royal", "royal", "orange"]],
  NYR: [[2010, "royal", "red", "red", "royal", "royal"]],
  OTT: [[2010, "red", "black", "black", "black", "red"], [2020, "black", "red", "black", "black", "red"]],
  PHI: [[2010, "orange", "white", "black", "black", "orange"], [2023, "burnt", "white", "black", "black", "burnt"]],
  PHX: [[2010, "brick", "white", "brick", "brick", "brick"]],
  PIT: [[2010, "black", "oldGold", "black", "black", "oldGold"], [2016, "black", "gold", "black", "black", "gold"]],
  SEA: [[2021, "deepSea", "ice", "deepSea", "deepSea", "ice"]],
  SJS: [[2010, "teal", "black", "black", "black", "teal"], [2022, "teal", "white", "teal", "teal", "teal"]],
  STL: [[2010, "royal", "gold", "navy", "navy", "royal"], [2025, "blue", "gold", "blue", "blue", "blue"]],
  TBL: [[2010, "black", "royal", "black", "black", "royal"], [2011, "royal", "white", "royal", "royal", "royal"]],
  TOR: [[2010, "royal", "white", "royal", "royal", "royal"]],
  UTA: [[2024, "black", "sky", "black", "black", "sky"]],
  VAN: [[2010, "royal", "green", "royal", "royal", "royal"]],
  VGK: [[2017, "steel", "vegas", "black", "steel", "steel"], [2022, "vegas", "steel", "steel", "steel", "vegas"]],
  WPG: [[2011, "navy", "sky", "navy", "navy", "navy"]],
  WSH: [[2010, "red", "navy", "navy", "navy", "red"]],
};

/** Smallest contrast a printed number may have on its sweater (WCAG AA for text). */
const READABLE = 4.5;
const readableOn = (paper: string, inks: readonly string[]): string => inks.find((c) => contrast(c, paper) >= READABLE) ?? PAINT.ink;
/** How far the shaded side of a sweater goes toward ink. */
const SHADE = 0.32;

/** ASSUMPTION: tune by eye. How far a team's colour in the stands goes toward ink, so the crowd never out-shouts the ice. */
const FADE = { HOME: 0.08, ROAD: 0.2 } as const;
/** Half the house in the home sweater, one in ten in its trim, one in ten from out of town, the rest in whatever they own. O(1). */
function crowdOf(home: Coat, road: Coat): Kits["crowd"] {
  const fan = mix(home.base, PAINT.ink, FADE.HOME), late = mix(home.base, PAINT.ink, FADE.HOME + SHADE);
  return [fan, PAINT.board, late, PAINT.steelDeep, fan, mix(home.trim, PAINT.ink, FADE.HOME), PAINT.boardShade, fan, late, mix(road.mark, PAINT.ink, FADE.ROAD)].map(rgb);
}
/** The set with no team on it: an empty table, or a team this file does not know. */
export const PLAIN: Kits = {
  you: { base: PAINT.you, deep: PAINT.youDeep, trim: PAINT.youTrim, pants: PAINT.ink, helmet: PAINT.youTrim, sock: PAINT.you, sockStripe: PAINT.youTrim, mark: PAINT.you, number: PAINT.ink },
  kill: { base: PAINT.kill, deep: PAINT.killDeep, trim: PAINT.killTrim, pants: PAINT.killDeep, helmet: PAINT.killTrim, sock: PAINT.kill, sockStripe: PAINT.killTrim, mark: PAINT.kill, number: PAINT.board },
  crowd: [PAINT.kill, "#2442A8", PAINT.board, "#6080CE", PAINT.line, "#1C348A", "#A0B2D6"].map(rgb),
};

/** O(eras), at most 3. Null for a team or a season the wardrobe has no sweater for. */
function coatOf(team: string, season: number, home: boolean): Coat | null {
  const era = WARDROBE[team]?.filter(([from]) => from <= season).at(-1);
  if (era === undefined) return null;
  const [, body, trim, pants, helmet, road] = era;
  if (!home) {
    return {
      base: C.white, deep: PAINT.boardShade, trim: C[road], pants: C[pants], helmet: C.white, sock: C[road], sockStripe: C.white,
      mark: C[road], number: readableOn(C.white, [C[road], C[body], C[pants]]),
    };
  }
  return {
    base: C[body], deep: mix(C[body], PAINT.ink, SHADE), trim: C[trim], pants: C[pants], helmet: C[helmet], sock: C[body], sockStripe: C[trim],
    mark: C[body], number: readableOn(C[body], [C.white]),
  };
}

export interface Dressing { teams: { pp: string; pk: string }; season?: number; home?: "pp" | "pk" }
/** Both sides dressed for the game, or both plain: never one real sweater against a made-up one. O(1). */
export function kitsFor(game: Dressing | null): Kits {
  if (game?.season === undefined || game.home === undefined) return PLAIN;
  const you = coatOf(game.teams.pp, game.season, game.home === "pp");
  const kill = coatOf(game.teams.pk, game.season, game.home === "pk");
  if (you === null || kill === null) return PLAIN;
  return { you, kill, crowd: game.home === "pp" ? crowdOf(you, kill) : crowdOf(kill, you) };
}
