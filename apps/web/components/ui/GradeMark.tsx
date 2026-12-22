import type { GradeWord } from "../../lib/contracts.ts";
import { t } from "../../lib/copy.ts";
import { GLYPH_STROKE, GRADE_FACE, GRADE_GLYPH, PIN } from "../../lib/share/grade-art.ts";
import { PAINT } from "../../lib/stage/paint.ts";
import { cx } from "./cx.ts";

/**
 * Enamel grade pin (tick, dot, triangle, cross) with its word. Shape and word carry the grade, colour only helps.
 * `showWord={false}` keeps the word for screen readers.
 */
export function GradeMark({ grade, size = 24, showWord = true, className }: {
  grade: GradeWord;
  size?: number;
  showWord?: boolean;
  className?: string;
}) {
  const g = GRADE_GLYPH[grade];
  return (
    <span className={cx("inline-flex items-center gap-2", className)}>
      <svg width={size} height={size} viewBox={`0 0 ${PIN.box} ${PIN.box}`} aria-hidden="true" className="block shrink-0">
        <circle cx="12" cy="12" r={PIN.r} fill={GRADE_FACE[grade]} stroke={PAINT.ink} strokeWidth={PIN.keyline} />
        {g.strokes?.map((line, i) => (
          <polyline
            key={i}
            points={line.map((p) => p.join(",")).join(" ")}
            fill="none"
            stroke={g.ink}
            strokeWidth={GLYPH_STROKE}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {g.fill ? <polygon points={g.fill.map((p) => p.join(",")).join(" ")} fill={g.ink} /> : null}
        {g.dot ? <circle cx="12" cy="12" r={g.dot} fill={g.ink} /> : null}
      </svg>
      <span className={showWord ? "font-semibold" : "sr-only"}>{t(`grade.${grade}`)}</span>
    </span>
  );
}
