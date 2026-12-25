"use client";

/** The bench under the glass: the same calls as the tags on the ice, as real keys, plus what has to be picked first. */
import { useId } from "react";
import { BLANK } from "../../lib/play/draw.ts";
import { chance, FRESH_SETUP, MODES4, type Board, type Choice, type Mode4, type Setup } from "../../lib/play/choices.ts";
import { fillCopy } from "../../lib/play/strings.ts";
import { pctValue, t } from "../../lib/copy.ts";
import type { Coat } from "../../lib/stage/kits.ts";
import { cx, FOCUS_RING } from "../ui/cx.ts";
import { Num } from "./Num.tsx";

/** Letters that fit a quarter of a phone at the usual size. */
const LONG_LABEL = 9;
/** A word longer than this (Khusnutdinov, Nugent-Hopkins) is set smaller, and then gets a second line: never an ellipsis. */
const LONG_WORD = 11;
const fit = (text: string, smaller = "text-[12px]"): string => cx("[overflow-wrap:anywhere]", text.split(" ").some((w) => w.length > LONG_WORD) && `${smaller} tracking-tight`);
const MODE_COPY = { pass: "pause.tab.pass", skate: "pause.tab.skate", shoot: "pause.tab.shoot", set_play: "pause.tab.setplay" } as const;

/** How much of a phone's row a key takes. Beside the rink every key has its own row. */
type Share = "own" | "row" | "half" | "third";
const SHARE: Record<Share, string> = {
  own: "lg:col-span-2",
  row: "col-span-6 side:col-span-1",
  half: "col-span-3 side:col-span-1",
  third: "col-span-2 flex-col items-start justify-center gap-0.5 px-2 text-[15px] side:col-span-1 side:flex-row side:items-center side:justify-start side:gap-2 side:px-3 side:text-[16px]",
};
/** The net's own shape: two corners up, two down with the five-hole between them. Otherwise two to a row, an odd one first and alone. */
const shareOf = (i: number, count: number, net: boolean): Share => (net ? (i < 2 ? "half" : "third") : count % 2 === 1 && i === 0 ? "row" : "half");

/** One call: name on the left, chance on the right. */
function CallKey({ choice, n, coat, hot, disabled, share, onPick, onHot }: {
  choice: Choice; n: number; coat: Coat; hot: boolean; disabled: boolean; share: Share;
  onPick: (c: Choice) => void; onHot: (key: string | null) => void;
}) {
  const pct = pctValue(choice.p);
  // Half a phone is too narrow for a name beside its chance: the name gets the whole first line, the rest goes under it.
  const stacked = share === "half" && (choice.cut || choice.sub !== null);
  // His number stands beside his name, and a set play is called by the play.
  const num = <Num n={choice.num} coat={coat} />, byPlay = choice.call.type === "set_play";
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
      className={cx("call-key", FOCUS_RING, hot && "call-key-hot", SHARE[share], stacked && "grid grid-cols-[minmax(0,1fr)_auto] gap-x-1.5 gap-y-0 px-2 side:flex side:gap-2 side:px-3")}
    >
      <span className={cx("hidden w-4 shrink-0 text-sm font-semibold opacity-60", stacked ? "side:lg:inline" : "lg:inline")} aria-hidden="true">{n}</span>
      <span className={stacked ? "contents side:block side:min-w-0 side:grow" : "min-w-0 grow"}>
        <span className="col-span-2 flex min-w-0 items-center gap-1.5 text-left leading-[1.1]">{byPlay ? null : num}<span className={cx("min-w-0 font-bold", fit(choice.label, "text-[14px] side:text-[16px]"))}>{choice.label}</span></span>
        {choice.cut ? <span className="block text-left text-[13px] font-medium leading-tight">{fillCopy("bench.cut")}</span>
          : choice.sub === null ? null : <span className="flex min-w-0 items-center gap-1 text-left text-[13px] font-medium leading-tight">{byPlay ? num : null}<span className={cx("min-w-0 opacity-80", fit(choice.sub))}>{choice.sub}</span></span>}
      </span>
      <span className={cx("type-wide tnum shrink-0", stacked ? "text-[17px] leading-tight side:text-[20px]" : "text-[20px]")}>{chance(choice.p)}</span>
    </button>
  );
}

function Segments({ label, items, coat, disabled, onPatch }: Board["segments"][number] & { coat: Coat; disabled: boolean; onPatch: (p: Partial<Setup>) => void }) {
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
            <span className={cx("block w-full leading-tight", fit(it.label))}>{it.label}</span>
            {it.p === null ? null : <span className="tnum flex items-center gap-1 text-[13px] font-medium leading-none"><Num n={it.num} coat={coat} />{chance(it.p)}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The most the kill can come apart. */
const PRESSURE_STEPS = [1, 2, 3] as const;
/** How far the kill has come apart: three lamps and a word for it. */
function Pressure({ level }: { level: number }) {
  const n = Math.min(PRESSURE_STEPS.length, Math.max(0, level)) as 0 | 1 | 2 | 3;
  return (
    <p className="m-0 flex items-center gap-2 text-[15px] font-semibold leading-snug" data-pressure={n}>
      <span className="flex gap-1" aria-hidden="true">
        {PRESSURE_STEPS.map((k) => <span key={k} className={cx("size-3 rounded-full border-2 border-ink", k <= n ? "bg-kick" : "bg-room-deep")} />)}
      </span>
      {fillCopy(`bench.build.${n}`)}
    </p>
  );
}

/** With more tiles than this in the row, a name needs all of its own. */
const ROOMY_STEPS = 2;
/** The play so far, a tile for every man who gets the puck, and the key that adds the next one. */
function Steps({ sketch, coat, disabled, onNext }: { sketch: NonNullable<Board["sketch"]>; coat: Coat; disabled: boolean; onNext: () => void }) {
  const { steps, more, full } = sketch;
  return (
    <div className="flex gap-1.5">
      <ol aria-label={fillCopy("bench.steps.aria")} className="m-0 flex min-w-0 list-none gap-1.5 p-0" style={{ flex: steps.length }}>
        {steps.map((s, i) => (
          <li key={i} aria-current={i === steps.length - 1 ? "step" : undefined} className={cx("flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-part border-2 px-1 leading-none", i === steps.length - 1 ? "border-board" : "border-ink bg-room-deep")}>
            <span className="flex w-full min-w-0 items-center justify-center gap-1 text-[14px]">{steps.length > ROOMY_STEPS ? null : <Num n={s.num} coat={coat} />}<span className={cx("min-w-0 text-center font-bold leading-tight", fit(s.who))}>{s.who}</span></span>
            <span className="truncate text-[13px] font-medium leading-tight text-ice-shade">{s.act}</span>
          </li>
        ))}
      </ol>
      {full ? null : (
        <button type="button" data-next-step disabled={disabled || more === null} onClick={onNext} className={cx("pick", more !== null && "pick-go", FOCUS_RING)}>
          <span className="block font-extrabold">+ {fillCopy("bench.step.more")}</span>
          {more === null ? <span className="block text-[13px] font-medium leading-none">{fillCopy("bench.step.after")}</span> : null}
        </button>
      )}
    </div>
  );
}

export function Dock({ board, setup, counts, title, titleNum, coat, read, pressure, hot, disabled, onPick, onHot, onSetup, children }: {
  /** Your sweater: every number in the dock is cut out of it. */
  coat: Coat;
  titleNum: string | undefined;
  board: Board;
  setup: Setup;
  counts: Record<Mode4, number>;
  title: string;
  read: string;
  pressure: number | null;
  hot: string | null;
  disabled: boolean;
  onPick: (c: Choice) => void;
  onHot: (key: string | null) => void;
  onSetup: (patch: Partial<Setup>) => void;
  children?: React.ReactNode;
}) {
  const { sketch } = board, drawn = sketch !== undefined;
  const net = board.kind === "decision" && setup.mode === "shoot" && board.choices.length === 5;
  return (
    <div className="flex flex-col gap-2.5 lg:h-full">
      <div className="flex flex-col gap-0.5">
        {/* A drawn play needs the room on a phone, and the ice shows who has the puck. */}
        <h2 className={cx("type-wide m-0 text-[20px] leading-tight lg:text-[23px]", drawn && "sr-only side:not-sr-only")}>{titleNum === undefined ? null : <><Num n={titleNum} coat={coat} />{" "}</>}{title}</h2>
        {pressure === null || drawn ? null : <Pressure level={pressure} />}
        {drawn && board.segments.length > 1 ? null : <p className="m-0 text-[15px] leading-snug text-ice-shade">{read}</p>}
      </div>
      {sketch !== undefined ? <Steps sketch={sketch} coat={coat} disabled={disabled} onNext={() => { if (sketch.more !== null) onSetup(sketch.more); }} /> : board.kind === "decision" ? (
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
      {board.segments.map((s) => <Segments key={s.label} {...s} coat={coat} disabled={disabled} onPatch={onSetup} />)}
      {board.choices.length === 0 ? <p className="m-0">{fillCopy("bench.none")}</p> : (
        <div className={cx("gap-1.5 side:gap-2", drawn ? "grid grid-cols-[minmax(0,1fr)_auto_auto] lg:grid-cols-2" : "grid grid-cols-6 side:grid-cols-1")}>
          {board.choices.map((c, i) => (
            <CallKey key={c.key} choice={c} coat={coat} n={i + 1} hot={hot === c.key} disabled={disabled} share={drawn ? "own" : shareOf(i, board.choices.length, net)} onPick={onPick} onHot={onHot} />
          ))}
          {sketch !== undefined ? (
            <>
              <button type="button" data-undo disabled={disabled} onClick={() => onSetup(sketch.undo)} className={cx("pick min-w-16", FOCUS_RING)}>{fillCopy("bench.drawn.undo")}</button>
              <button type="button" data-clear disabled={disabled} onClick={() => onSetup(BLANK)} className={cx("pick min-w-16", FOCUS_RING)}>{fillCopy("bench.drawn.clear")}</button>
            </>
          ) : null}
        </div>
      )}
      <p className="m-0 text-[13px] leading-tight text-steel">{board.meaning}</p>
      {children}
    </div>
  );
}
