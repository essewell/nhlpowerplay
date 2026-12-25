import type { Coat } from "../../lib/stage/kits.ts";
import { PAINT } from "../../lib/stage/paint.ts";

/** The number on his back, cut out of his sweater: the same colours as on the ice, beside his name. */
export function Num({ n, coat }: { n: string | undefined; coat: Coat }) {
  if (n === undefined || n === "") return null;
  return (
    <span className="tnum inline-block shrink-0 rounded-[3px] px-1 text-center text-[13px] font-extrabold leading-[1.25]" style={{ background: coat.base, color: coat.number, boxShadow: `0 0 0 1.5px ${PAINT.ink}`, minWidth: "1.7em" }}>{n}</span>
  );
}
