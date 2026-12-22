import { t } from "../../lib/copy.ts";
import { WORDMARK, WORDMARK_DROP, WORDMARK_STROKE, wordmarkPath } from "../../lib/share/wordmark.ts";
import { PAINT } from "../../lib/stage/paint.ts";

const D = wordmarkPath();

/** The jersey-letter wordmark with the empty peg for an O. `height` in px; width follows. */
export function Wordmark({ height = 30, className }: { height?: number; className?: string }) {
  const { w, h, peg } = WORDMARK;
  return (
    <svg
      role="img"
      aria-label={t("app.name")}
      height={height}
      width={Math.round((height * w) / h)}
      viewBox={`0 0 ${w} ${h}`}
      className={className}
    >
      {[WORDMARK_DROP, 0].map((dy) => (
        <g key={dy} transform={`translate(0 ${dy})`} fill={PAINT.ink} stroke={PAINT.ink} strokeWidth={WORDMARK_STROKE} strokeLinejoin="round">
          <path d={D} />
          <circle cx={peg.cx} cy={peg.cy} r={peg.r} />
        </g>
      ))}
      <path d={D} fill={PAINT.board} fillRule="evenodd" />
      <circle cx={peg.cx} cy={peg.cy} r={peg.r} fill={PAINT.kick} />
      <circle cx={peg.cx} cy={peg.cy} r={peg.slot} fill={PAINT.ink} />
    </svg>
  );
}
