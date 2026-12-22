import { t } from "../../../lib/copy.ts";
import { formatLegalDate, SITE_CONFIG } from "../../../lib/site.ts";
import { PageShell, Prose, Section } from "./PageShell.tsx";

const updated = { date: formatLegalDate(SITE_CONFIG.legalUpdated) ?? SITE_CONFIG.legalUpdated };

const PRIVACY = ["device", "share", "board", "connection", "host", "never", "kids", "changes"] as const;

/** Privacy. Accurate only while there are no accounts, analytics or ads, and the leaderboard keeps what supabase/migrations says. */
export function PrivacyView() {
  return (
    <PageShell title={t("privacy.title")}>
      <div className="flex flex-col gap-2">
        <Prose>{t("privacy.intro")}</Prose>
        <p className="m-0 text-[15px] text-steel">{t("privacy.updated", updated)}</p>
      </div>
      {PRIVACY.map((s) => (
        <Section key={s} id={s} title={t(`privacy.${s}.title`)}>
          <Prose>{t(`privacy.${s}.body`)}</Prose>
        </Section>
      ))}
    </PageShell>
  );
}

const TERM_ITEMS = [1, 2, 3, 4, 5, 6] as const;

/** Terms of use. Numbered because terms get cited by number. Includes the non-affiliation notice as item 1. */
export function TermsView() {
  return (
    <PageShell title={t("terms.title")}>
      <p className="m-0 text-[15px] text-steel">{t("terms.updated", updated)}</p>
      <ol className="m-0 flex list-decimal flex-col gap-4 pl-6 text-[17px] leading-[1.55] marker:font-bold">
        {TERM_ITEMS.map((n) => (
          <li key={n} className="pl-1">
            <strong className="font-bold">{t(`terms.item${n}.title`)}</strong> {t(`terms.item${n}.body`)}
          </li>
        ))}
      </ol>
    </PageShell>
  );
}
