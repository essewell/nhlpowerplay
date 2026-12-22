/**
 * The rink's own paint: ice, blue line, red line and the yellow kickplate. Every colour in the game comes
 * from here (globals.css mirrors the UI ones; test/tokens.test.ts keeps them equal).
 * `you` and `kill` are the plain set, for a table with no game on it; real games are dressed by kits.ts.
 */
export const PAINT = {
  room: "#122C86",        // the room the table sits in: page ground
  roomDeep: "#0B1C5C",    // sunk panels
  roomLit: "#1D3FAE",     // raised panels
  casing: "#0E2470",
  ice: "#F3F8FA",
  iceShade: "#D5E4EC",
  line: "#D3202E",        // red line, goal line, circles
  blue: "#1C49C2",        // blue line
  crease: "#8FC6EE",
  kick: "#FFC61A",        // kickplate yellow: your bench, primary action
  kickDeep: "#D99400",
  board: "#FBFBF6",
  boardShade: "#C9D3DC",
  ink: "#0A1238",         // keyline on every tin part
  you: "#FFC61A",
  youDeep: "#E09A00",
  youTrim: "#D3202E",
  kill: "#2A5BE0",
  killDeep: "#183C9F",
  killTrim: "#FBFBF6",
  steel: "#C8D2DC",
  steelDeep: "#7D8B9C",
  lampOff: "#6E0E18",
  lampOn: "#FF2B3A",
  enamelFace: "#F4D9B8",
} as const;
export type Paint = keyof typeof PAINT;

/** The subset of the 2D context the stage uses; satisfied by the browser and by node canvas in the lab. */
export type Ctx = CanvasRenderingContext2D;
