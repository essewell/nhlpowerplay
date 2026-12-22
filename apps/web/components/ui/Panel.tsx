import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx.ts";

type Props = Omit<HTMLAttributes<HTMLElement>, "className" | "children"> & {
  as?: "div" | "section" | "aside" | "li";
  /** "lit" sits on the room, "deep" is sunk into it. */
  tone?: "lit" | "deep";
  className?: string;
  children: ReactNode;
};

/** Flat enamel plate with the ink keyline. Padding is the caller's. */
export function Panel({ as: Tag = "div", tone = "lit", className, children, ...rest }: Props) {
  return (
    <Tag className={cx(tone === "lit" ? "plate" : "plate-deep", className)} {...rest}>
      {children}
    </Tag>
  );
}
