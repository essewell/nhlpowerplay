import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Netlify sets CONTEXT at build time: "production", "deploy-preview", "branch-deploy" or "dev".
// Every non-production deploy must stay out of search engines (docs/LAUNCH.md, Deploy checklist).
const isProduction = process.env.CONTEXT === undefined || process.env.CONTEXT === "production";

/** The commit in the checkout itself, not the one the host says it is building: the two have differed on deploy previews. */
function checkedOut(): string {
  try {
    return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "unknown"; // no git (a source tarball): the page just says so
  }
}

const nextConfig: NextConfig = {
  // The dev badge sits in the bottom-left corner, on top of the dock's keys.
  devIndicators: false,
  env: {
    BUILD_COMMIT: checkedOut(),
    // Netlify gives these to the build, not to a running function, so they are fixed here. Nothing secret goes in this block.
    DEPLOY_ORIGIN: process.env.DEPLOY_URL ?? "",
    PRACTICE_BOARD: process.env.CONTEXT === "deploy-preview" ? "on" : (process.env.PRACTICE_BOARD ?? ""),
  },
  // Monorepo: trace files from the repo root so workspace packages are included.
  outputFileTracingRoot: repoRoot,
  // The engine ships as TypeScript source (.ts imports); Next must compile it.
  transpilePackages: ["@powerplay/engine"],
  // Netlify restores .next/cache between deploys, and a deploy on 2026-12-22 shipped the previous commit's pages from it.
  // Builds take under a minute without the cache, so correctness wins.
  experimental: { turbopackFileSystemCacheForBuild: false },
  async headers() {
    if (isProduction) return [];
    return [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex" }] }];
  },
};

export default nextConfig;
