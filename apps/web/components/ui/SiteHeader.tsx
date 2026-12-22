import Link from "next/link";
import { t } from "../../lib/copy.ts";
import { cx, FOCUS_RING } from "./cx.ts";
import { Wordmark } from "./Wordmark.tsx";

const LINKS = [
  // A phone has room for one link beside the wordmark. The board is also on Home, on Results and in the footer.
  { href: "/leaderboard", key: "nav.board", wide: true },
  { href: "/how-it-works", key: "nav.howItWorks", wide: false },
] as const;

/** Top strip on every page outside the bench: the wordmark goes home, then the board and how the game works. */
export function SiteHeader() {
  return (
    <header className="mx-auto flex h-16 w-full max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6">
      <Link href="/" aria-label={t("a11y.backToHome")} className={cx("flex min-h-touch items-center rounded-part", FOCUS_RING)}>
        <Wordmark height={30} />
      </Link>
      <nav aria-label={t("nav.label")} className="flex gap-4">
        {LINKS.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className={cx("flex min-h-touch items-center whitespace-nowrap rounded-part px-1 font-semibold text-board no-underline hover:underline", FOCUS_RING, l.wide && "hidden sm:flex")}
          >
            {t(l.key)}
          </Link>
        ))}
      </nav>
    </header>
  );
}
