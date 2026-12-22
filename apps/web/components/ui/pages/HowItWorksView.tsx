import { t } from "../../../lib/copy.ts";
import { GRADES } from "../../../lib/share/grade-art.ts";
import { HOW_CTA_HREF } from "../../../lib/site.ts";
import { Button } from "../Button.tsx";
import { GradeMark } from "../GradeMark.tsx";
import { FilmFigure } from "./FilmFigure.tsx";
import { PageShell, Prose, Section } from "./PageShell.tsx";

/** How it works: the rules in the order you meet them, what a grade is, and which numbers are measured. */
export function HowItWorksView() {
  return (
    <PageShell title={t("how.title")}>
      <Section title={t("how.start.title")}>
        <Prose>{t("how.start.body")}</Prose>
      </Section>
      <Section title={t("how.call.title")}>
        <Prose>{t("how.call.body")}</Prose>
      </Section>
      <Section title={t("how.end.title")}>
        <Prose>{t("how.end.body")}</Prose>
      </Section>
      <Section title={t("how.grades.title")}>
        <Prose>{t("how.grades.body")}</Prose>
        <ul className="m-0 mt-1 flex list-none flex-col gap-2.5 p-0">
          {GRADES.map((g) => (
            <li key={g} className="grid grid-cols-[120px_minmax(0,1fr)] items-start gap-3">
              <GradeMark grade={g} size={26} />
              <span>{t(`how.grades.${g}`)}</span>
            </li>
          ))}
        </ul>
      </Section>
      <FilmFigure />
      <Section title={t("how.percentile.title")}>
        <Prose>{t("how.percentile.body")}</Prose>
      </Section>
      <Section id="numbers" title={t("how.numbers.title")}>
        <Prose>{t("how.numbers.real")}</Prose>
        <Prose>{t("how.numbers.estimate")}</Prose>
      </Section>
      <Section title={t("how.modes.title")}>
        <Prose>{t("how.modes.daily")}</Prose>
        <Prose>{t("how.modes.endless")}</Prose>
        <Prose>{t("how.modes.board")}</Prose>
      </Section>
      <Button href={HOW_CTA_HREF} fullWidth={false} className="self-start">{t("how.cta")}</Button>
    </PageShell>
  );
}
