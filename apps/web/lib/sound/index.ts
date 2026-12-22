/** The one SoundBoard the browser shares. On the server this is a board with no audio device: every call is a no-op. */
import { SoundBoard } from "./board.ts";

export { SoundBoard, type Cue, type Mood, type PlayOptions } from "./board.ts";

export const SOUND_KEY = "powerplay.sound";

let board: SoundBoard | null = null;

function readMuted(): boolean {
  try { return window.localStorage.getItem(SOUND_KEY) === "off"; } catch { return false; } // storage blocked: default on
}
function writeMuted(muted: boolean): void {
  try { window.localStorage.setItem(SOUND_KEY, muted ? "off" : "on"); } catch { /* storage blocked: lasts for this visit only */ }
}

export function sound(): SoundBoard {
  board ??= typeof window === "undefined"
    ? new SoundBoard({ createContext: () => null })
    : new SoundBoard({ muted: readMuted(), onMuted: writeMuted });
  return board;
}
