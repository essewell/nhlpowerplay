"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { t } from "../../lib/copy.ts";
import { cx, FOCUS_RING } from "./cx.ts";

/**
 * Modal plate. A native dialog opened with showModal() brings the focus trap, Escape, the inert page behind it and
 * focus restore. A press on the backdrop closes it. Sits at the bottom on a phone, in the middle on a desktop.
 */
export function Dialog({ open, onClose, title, className, children }: {
  open: boolean;
  onClose: () => void;
  title: string;
  className?: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = dialog.current;
    if (d === null) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
      className={cx(
        "plate mx-auto mb-0 mt-auto w-full max-w-[560px] overflow-auto p-0 text-board backdrop:bg-ink/75 sm:my-auto",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-4 pl-5 pr-2 pt-2">
        <h2 id={titleId} className="type-wide m-0 text-[22px]">{title}</h2>
        <button
          type="button"
          aria-label={t("action.close")}
          onClick={onClose}
          className={cx("flex size-touch shrink-0 cursor-pointer items-center justify-center rounded-part", FOCUS_RING)}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
            <path d="M4 4l12 12M16 4L4 16" />
          </svg>
        </button>
      </div>
      <div className="px-5 pb-5 pt-2">{children}</div>
    </dialog>
  );
}
