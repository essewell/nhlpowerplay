import type { ReactNode } from "react";
import { Button } from "./Button.tsx";
import { cx } from "./cx.ts";

type Action = { label: string; onClick?: () => void; href?: string };

type Props = {
  kind: "empty" | "error";
  /** "inline" sits inside another panel; "screen" is the only thing on the page. */
  size?: "inline" | "screen";
  title?: string;
  body?: string;
  action?: Action;
  className?: string;
  children?: ReactNode;
};

/** Empty and error states: what happened, and the key that fixes it. Copy comes from the caller. */
export function StateCard({ kind, size = "inline", title, body, action, className, children }: Props) {
  const screen = size === "screen";
  return (
    <div
      role={kind === "error" ? "alert" : undefined}
      className={cx("plate-deep flex flex-col items-start gap-2", screen ? "p-6" : "p-4", className)}
    >
      {title ? <div className={screen ? "type-wide text-[28px]" : "text-[17px] font-bold"}>{title}</div> : null}
      {body ? <p className="m-0 text-steel">{body}</p> : null}
      {children}
      {action ? (
        action.href !== undefined ? (
          <Button href={action.href} variant={screen ? "primary" : "compact"} fullWidth={false} className="mt-2">
            {action.label}
          </Button>
        ) : (
          <Button onClick={action.onClick} variant={screen ? "primary" : "compact"} fullWidth={false} className="mt-2">
            {action.label}
          </Button>
        )
      ) : null}
    </div>
  );
}
