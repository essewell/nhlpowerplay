import Link from "next/link";
import { t } from "../../lib/copy.ts";
import { cx, FOCUS_RING } from "./cx.ts";
import { Wordmark } from "./Wordmark.tsx";

/** Top strip on every page outside the bench: the wordmark goes home, one link explains the game. */
export function SiteHeader() {
  return (
    <header className="mx-auto flex h-16 w-full max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6">
      <Link href="/" aria-label={t("a11y.backToHome")} className={cx("flex min-h-touch items-center rounded-part", FOCUS_RING)}>
        <Wordmark height={30} />
      </Link>
      <Link
        href="/how-it-works"
        className={cx("flex min-h-touch items-center rounded-part px-1 font-semibold text-board no-underline hover:underline", FOCUS_RING)}
      >
        {t("nav.howItWorks")}
      </Link>
    </header>
  );
}
