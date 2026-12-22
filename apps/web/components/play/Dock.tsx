"use client";

/** The bench under the glass: the same calls as the tags on the ice, as real keys, plus what has to be picked first. */
import { useId } from "react";
import { chance, FRESH_SETUP, MODES4, type Board, type Choice, type Mode4, type Setup } from "../../lib/play/choices.ts";
import { fillCopy } from "../../lib/play/strings.ts";
import { pctValue, t } from "../../lib/copy.ts";
import { cx, FOCUS_RING } from "../ui/cx.ts";

/** Letters that fit a quarter of a phone at the usual size. */
const LONG_LABEL = 9;
const MODE_COPY = { pass: "pause.tab.pass", skate: "pause.tab.skate", shoot: "pause.tab.shoot", set_play: "pause.tab.setplay" } as const;

/** One call: name on the left, chance on the right. */
function CallKey({ choice, n, hot, disabled, wide, onPick, onHot }: {
  choice: Choice; n: number; hot: boolean; disabled: boolean; wide: boolean;
  onPick: (c: Choice) => void; onHot: (key: string | null) => void;
}) {
  const pct = pctValue(choice.p);
  return (
    <button
      type="button"
      data-call={choice.key}
      disabled={disabled}
      aria-label={fillCopy(choice.cut ? "bench.choice.aria.cut" : "bench.choice.aria", { call: choice.spoken, pct })}
      onClick={() => onPick(choice)}
      onFocus={() => onHot(choice.key)}
      onBlur={() => onHot(null)}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") onHot(choice.key); }}
      onPointerLeave={() => onHot(null)}
      className={cx("call-key", FOCUS_RING, hot && "call-key-hot", wide && "col-span-2 side:col-span-1")}
    >
      <span className="hidden w-4 shrink-0 text-sm font-semibold opacity-60 lg:inline" aria-hidden="true">{n}</span>
      <span className="min-w-0 grow text-left leading-[1.1]">
        <span className="block truncate font-bold">{choice.label}</span>
        {choice.cut ? <span className="block text-[13px] font-medium leading-tight">{fillCopy("bench.cut")}</span>
          : choice.sub === null ? null : <span className="block truncate text-[13px] font-medium leading-tight opacity-80">{choice.sub}</span>}
      </span>
      <span className="type-wide tnum shrink-0 text-[20px]">{chance(choice.p)}</span>
    </button>
  );
}

function Segments({ label, items, disabled, onPatch }: Board["segments"][number] & { disabled: boolean; onPatch: (p: Partial<Setup>) => void }) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className="flex flex-col gap-1">
      <span id={id} className="text-[13px] font-medium leading-tight text-steel">{label}</span>
      <div className="flex gap-1.5">
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            role="radio"
            aria-checked={it.on}
            data-pick={it.id}
            disabled={disabled}
            onClick={() => onPatch(it.patch)}
            className={cx("pick", FOCUS_RING, it.on && "pick-on", (items.length > 4 || items.some((x) => x.label.length > LONG_LABEL)) && "px-0.5 text-[13px]")}
          >
            <span className="block w-full truncate">{it.label}</span>
            {it.p === null ? null : <span className="tnum block text-[13px] font-medium leading-none">{chance(it.p)}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Dock({ board, setup, counts, title, read, hot, disabled, onPick, onHot, onSetup, children }: {
  board: Board;
  setup: Setup;
  counts: Record<Mode4, number>;
  title: string;
  read: string;
  hot: string | null;
  disabled: boolean;
  onPick: (c: Choice) => void;
  onHot: (key: string | null) => void;
  onSetup: (patch: Partial<Setup>) => void;
  children?: React.ReactNode;
}) {
  const wide = board.choices.length % 2 === 1;
  return (
    <div className="flex flex-col gap-2.5 lg:h-full">
      <div className="flex flex-col gap-0.5">
        <h2 className="type-wide m-0 text-[20px] leading-tight lg:text-[23px]">{title}</h2>
        <p className="m-0 text-[15px] leading-snug text-ice-shade">{read}</p>
      </div>
      {board.kind === "decision" ? (
        <div role="group" aria-label={fillCopy("play.sheet.aria")} className="grid grid-cols-4 gap-1.5">
          {MODES4.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={setup.mode === m}
              data-mode={m}
              disabled={disabled || counts[m] === 0}
              onClick={() => onSetup({ ...FRESH_SETUP, mode: m })}
              className={cx("pick pick-mode side:text-[15px]", FOCUS_RING, setup.mode === m && "pick-on")}
            >
              {t(MODE_COPY[m])}
            </button>
          ))}
        </div>
      ) : null}
      {board.segments.map((s) => <Segments key={s.label} {...s} disabled={disabled} onPatch={onSetup} />)}
      {board.choices.length === 0 ? <p className="m-0">{fillCopy("bench.none")}</p> : (
        <div className="grid grid-cols-2 gap-1.5 side:grid-cols-1 side:gap-2">
          {board.choices.map((c, i) => (
            <CallKey key={c.key} choice={c} n={i + 1} hot={hot === c.key} disabled={disabled} wide={wide && i === (board.kind === "decision" && setup.mode === "shoot" ? board.choices.length - 1 : 0)} onPick={onPick} onHot={onHot} />
          ))}
        </div>
      )}
      <p className="m-0 text-[13px] leading-tight text-steel">{board.meaning}</p>
      {children}
    </div>
  );
}
