/** Renders cues off the main thread so the first whistle never costs a frame. One message in, one PCM buffer out. */
import { render, type SoundId } from "./synth.ts";

export interface RenderRequest { id: SoundId; ctxRate: number }
export interface RenderReply { id: SoundId; pcm: Float32Array<ArrayBuffer>; rate: number }

self.onmessage = (e: MessageEvent<RenderRequest>) => {
  const { id, ctxRate } = e.data;
  const reply: RenderReply = { id, ...render(id, ctxRate) };
  self.postMessage(reply, { transfer: [reply.pcm.buffer] });
};
