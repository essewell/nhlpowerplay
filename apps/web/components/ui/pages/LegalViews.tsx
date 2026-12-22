import type { ReactNode } from "react";
import { rawCopy, t } from "../../../lib/copy.ts";
import type { CopyKey } from "../../../lib/copy.ts";
import { formatLegalDate, SITE_CONFIG } from "../../../lib/site.ts";
import { cx, FOCUS_RING } from "../cx.ts";
import { PageShell, Prose, Section } from "./PageShell.tsx";
import { TemplateText, TodoValue } from "./TemplateText.tsx";

/** {date} and {contactEmail} slots. Unset values render a visible TODO from lib/copy.ts, never an invented value. */
function legalSlots(): Record<string, ReactNode> {
  const date = formatLegalDate(SITE_CONFIG.legalUpdated);
  const email = SITE_CONFIG.contactEmail;
  return {
    date: date ?? <TodoValue>{t("site.pending.date")}</TodoValue>,
    contactEmail: email ? (
      <a href={`mailto:${email}`} className={cx("text-link rounded-part", FOCUS_RING)}>{email}</a>
    ) : (
      <TodoValue>{t("site.pending.email")}</TodoValue>
    ),
  };
}

const PRIVACY = ["device", "share", "board", "connection", "host", "never", "kids", "contact"] as const;

/** Privacy. Accurate only while there are no accounts, analytics or ads, and the leaderboard keeps what supabase/migrations says. */
export function PrivacyView() {
  const slots = legalSlots();
  return (
    <PageShell title={t("privacy.title")}>
      <div className="flex flex-col gap-2">
        <Prose>{t("privacy.intro")}</Prose>
        <p className="m-0 text-[15px] text-steel"><TemplateText copyKey="privacy.updated" slots={slots} /></p>
      </div>
      {PRIVACY.map((s) => (
        <Section key={s} id={s} title={t(`privacy.${s}.title`)}>
          <Prose><TemplateText copyKey={`privacy.${s}.body`} slots={slots} /></Prose>
        </Section>
      ))}
    </PageShell>
  );
}

const TERM_ITEMS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Terms of use. Numbered because terms get cited by number. Includes the non-affiliation notice as item 1. */
export function TermsView() {
  const slots = legalSlots();
  return (
    <PageShell title={t("terms.title")}>
      <p className="m-0 text-[15px] text-steel"><TemplateText copyKey="terms.updated" slots={slots} /></p>
      <ol className="m-0 flex list-decimal flex-col gap-4 pl-6 text-[17px] leading-[1.55] marker:font-bold">
        {TERM_ITEMS.map((n) => {
          const body: CopyKey = `terms.item${n}.body`;
          return (
            <li key={n} className="pl-1">
              <strong className="font-bold">{t(`terms.item${n}.title`)}</strong>{" "}
              {rawCopy(body).includes("{") ? <TemplateText copyKey={body} slots={slots} /> : t(body)}
            </li>
          );
        })}
      </ol>
    </PageShell>
  );
}
