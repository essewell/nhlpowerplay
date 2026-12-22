import { t } from "../../../lib/copy.ts";
import { SITE_CONFIG } from "../../../lib/site.ts";
import { cx, FOCUS_RING } from "../cx.ts";
import { PageShell, Prose, Section } from "./PageShell.tsx";

/** About, with the non-affiliation notice (docs/LAUNCH.md). */
export function AboutView() {
  return (
    <PageShell title={t("about.title")}>
      <div className="flex flex-col gap-4">
        <Prose>{t("about.p1")}</Prose>
        <Prose>{t("about.p2")}</Prose>
        <Prose>{t("about.p3")}</Prose>
      </div>
      <Section title={t("about.credits.title")}>
        <Prose>
          {t("about.credits.body")}{" "}
          <a href={SITE_CONFIG.nhlApiDocsUrl} className={cx("text-link rounded-part", FOCUS_RING)}>{t("about.credits.link")}</a>.
        </Prose>
      </Section>
      <Section title={t("about.notice.title")}>
        <Prose>{t("about.notice.body")}</Prose>
      </Section>
    </PageShell>
  );
}
