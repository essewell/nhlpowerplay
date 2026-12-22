import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import { PlayAwareFooter } from "../components/play/PlayAwareFooter.tsx";
import { rawCopy, t } from "../lib/copy.ts";
import { isProductionDeploy, THEME_COLOR } from "../lib/site.ts";
import "./globals.css";

// docs/DIRECTION.md, Type: one family, the width axis does the talking. No weight given = the variable font.
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });

// The page-title template uses {pageName} for Next's %s.
const indexable = isProductionDeploy();
const OG_IMAGE = { url: "/brand/og.png", width: 1200, height: 630, alt: t("og.image.alt") };

export const metadata: Metadata = {
  // Netlify sets URL to the site's own address at build time; link previews need absolute image addresses.
  metadataBase: new URL(process.env.URL ?? "http://localhost:3000"),
  title: { default: t("meta.title.home"), template: rawCopy("meta.title.page").replace("{pageName}", "%s") },
  description: t("meta.description"),
  applicationName: t("app.name"),
  // Which commit this page was built from: the quickest way to tell a stale deploy from a fresh one.
  other: { build: process.env.BUILD_COMMIT ?? "unknown", "build-asked": (process.env.COMMIT_REF ?? "local").slice(0, 7) },
  openGraph: {
    type: "website",
    siteName: t("app.name"),
    title: t("og.title.default"),
    description: t("og.description.default"),
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: t("og.title.default"),
    description: t("og.description.default"),
    images: [OG_IMAGE],
  },
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/brand/apple-touch-icon-180.png", sizes: "180x180", type: "image/png" }],
  },
  // Production only; previews and branch deploys also send X-Robots-Tag: noindex (next.config.ts).
  robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: THEME_COLOR, // = --color-room in globals.css
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={archivo.variable}>
      <body className="flex min-h-dvh flex-col antialiased">
        <div className="flex flex-1 flex-col">{children}</div>
        <PlayAwareFooter />
      </body>
    </html>
  );
}
