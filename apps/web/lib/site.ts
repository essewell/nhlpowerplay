/**
 * Site-wide launch config. Ownership: pure constants, no state.
 * There is no contact address: Emmett chose to launch without one (2026-12-22).
 */

export interface SiteConfig {
  /** "Last updated" date for Privacy and Terms ({date} in COPY.md), as YYYY-MM-DD. Launch day; change it with either page. */
  readonly legalUpdated: string;
  /** Public documentation link credited on About (COPY.md section 3). */
  readonly nhlApiDocsUrl: string;
}

export const SITE_CONFIG: SiteConfig = {
  legalUpdated: "2026-12-22",
  nhlApiDocsUrl: "https://github.com/Zmalski/NHL-API-Reference",
};

/** Format a YYYY-MM-DD date for display; null/invalid -> null. O(1). */
export function formatLegalDate(iso: string | null): string | null {
  if (iso === null || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { dateStyle: "long", timeZone: "UTC" }).format(d);
}

/** Where "Take the bench" on How it works goes: today's Daily. */
export const HOW_CTA_HREF = "/play/daily";

/** = --color-room in globals.css; used for the browser theme colour and the PWA manifest. */
export const THEME_COLOR = "#122C86";

/**
 * Same rule as next.config.ts: Netlify sets CONTEXT ("production", "deploy-preview", ...).
 * Only production is indexable; previews and branch deploys are not.
 */
export function isProductionDeploy(env: Record<string, string | undefined> = process.env): boolean {
  return env.CONTEXT === undefined || env.CONTEXT === "production";
}
