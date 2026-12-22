import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { cx, FOCUS_RING } from "./cx.ts";

/** primary: yellow, 56 px, the one thing to do. compact: yellow, 48 px. secondary: blue, 48 px. */
export type ButtonVariant = "primary" | "compact" | "secondary";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "key",
  compact: "key key-small",
  secondary: "key key-blue key-small",
};

type CommonProps = { variant?: ButtonVariant; fullWidth?: boolean; className?: string; children: ReactNode };
type ButtonAsButton = CommonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children"> & { href?: undefined };
type ButtonAsLink = CommonProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children" | "href"> & {
    href: string;
    disabled?: undefined;
  };
export type ButtonProps = ButtonAsButton | ButtonAsLink;

/** Enamel key: a button, or a Next link drawn as one when `href` is set. Full width unless told otherwise. */
export function Button(props: ButtonProps) {
  const { variant = "primary", fullWidth = true, className, children, ...rest } = props;
  const classes = cx(VARIANT[variant], FOCUS_RING, fullWidth && "w-full", className);
  if (props.href !== undefined) {
    const { href, ...anchorRest } = rest as Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children">;
    return (
      <Link href={href ?? ""} className={classes} {...anchorRest}>
        {children}
      </Link>
    );
  }
  const { href: _unused, ...buttonRest } = rest as ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined };
  void _unused;
  return (
    <button type="button" className={classes} {...buttonRest}>
      {children}
    </button>
  );
}
