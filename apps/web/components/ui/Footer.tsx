import Link from "next/link";
import { t } from "../../lib/copy.ts";
import { FOCUS_RING } from "./cx.ts";

const LINKS = [
  { href: "/leaderboard", key: "nav.board" },
  { href: "/how-it-works", key: "nav.howItWorks" },
  { href: "/about", key: "nav.about" },
  { href: "/privacy", key: "footer.link.privacy" },
  { href: "/terms", key: "footer.link.terms" },
] as const;

/** Site footer: the board, the four static pages and the non-affiliation notice (docs/LAUNCH.md). */
export function Footer() {
  return (
    <footer className="mx-auto w-full max-w-[1200px] px-4 pb-8 pt-10 text-[15px] sm:px-6">
      <nav aria-label={t("footer.nav.label")}>
        <ul className="-ml-2 m-0 flex list-none flex-wrap p-0">
          {LINKS.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                className={`flex min-h-touch min-w-touch items-center rounded-part px-2 text-board no-underline hover:underline ${FOCUS_RING}`}
              >
                {t(link.key)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <p className="m-0 mt-1 max-w-[62ch] text-sm text-steel">{t("footer.notice")}</p>
    </footer>
  );
}
