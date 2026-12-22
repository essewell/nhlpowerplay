import { ordinal, t } from "../../lib/copy.ts";
import type { BoardRow } from "../../lib/leaderboard/types.ts";
import { PAINT } from "../../lib/stage/paint.ts";
import { cx } from "../ui/cx.ts";

/** The goal lamp, lit: this bench scored. */
function Lamp() {
  return (
    <svg width="16" height="18" viewBox="0 0 16 18" role="img" aria-label={t("board.scored")} className="shrink-0" stroke={PAINT.ink} strokeWidth="2">
      <path d="M3 12V8a5 5 0 0 1 10 0v4z" fill={PAINT.lampOn} />
      <path d="M1.500 12h13v4h-13z" fill={PAINT.board} />
    </svg>
  );
}

const CELL = "border-t-2 border-ink px-3 py-2 lg:px-4";

function Row({ row, apart }: { row: BoardRow; apart?: boolean }) {
  const lead = row.rank === 1;
  return (
    <tr className={cx(row.you && "bg-kick text-ink", apart && "[&>*]:border-t-[6px]")}>
      <td className={cx(CELL, "type-wide w-0", lead ? "text-[34px]" : "text-[20px]")}>{row.rank}</td>
      <th scope="row" className={cx(CELL, "w-full max-w-0 text-left", lead ? "text-[20px] font-extrabold" : "text-[17px] font-semibold")}>
        <span className="flex items-center gap-2">
          <span className="truncate" title={row.name}><bdi>{row.name}</bdi></span>
          {row.scored ? <Lamp /> : null}
          {row.you ? <span className="shrink-0 text-[14px] font-bold">{t("board.you")}</span> : null}
        </span>
      </th>
      <td className={cx(CELL, "type-wide whitespace-nowrap text-right", lead ? "text-[28px]" : "text-[20px]")}>{ordinal(row.percentile)}</td>
      <td className={cx(CELL, "hidden whitespace-nowrap text-right sm:table-cell", row.you ? "" : "text-steel")}>{row.lossPts.toFixed(1)}</td>
    </tr>
  );
}

/** The standings, best first, like a league table. Your row is yellow; if it is further down than the list goes, it is added at the foot. O(rows). */
export function BoardTable({ rows, you, caption }: { rows: readonly BoardRow[]; you: BoardRow | null; caption: string }) {
  const below = you !== null && !rows.some((r) => r.you);
  const head = "px-3 py-2 text-[14px] font-semibold text-steel lg:px-4";
  return (
    <div className="plate-deep overflow-hidden">
      <table className="tnum w-full border-collapse">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={cx(head, "text-left")}>{t("board.col.rank")}</th>
            <th scope="col" className={cx(head, "text-left")}>{t("board.col.name")}</th>
            <th scope="col" className={cx(head, "text-right")}>{t("board.col.percentile")}</th>
            <th scope="col" className={cx(head, "hidden whitespace-nowrap text-right sm:table-cell")}>{t("board.col.loss")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => <Row key={i} row={r} />)}
          {below ? <Row row={you} apart /> : null}
        </tbody>
      </table>
    </div>
  );
}
