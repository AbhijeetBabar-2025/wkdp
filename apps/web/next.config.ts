import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";
import path from "node:path";
import { repoRoot } from "./lib/root";

const ROOT = repoRoot(import.meta.dirname);
// Secrets and settings live in the repo-root .env, not in apps/web.
// Next already ran loadEnvConfig(apps/web) and @next/env caches that result, so force a reload for
// ROOT. Keys present in the original process.env (command-line overrides) are never overridden.
loadEnvConfig(ROOT, process.env.NODE_ENV !== "production", undefined, true);
// Pages rendered where instrumentation hasn't run (e.g. build-time page-data collection) fall back
// to env; keep them on the same folder instrumentation configures.
process.env.JOB_HUNT_DATA ??= path.join(ROOT, "data");

const SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
];

const nextConfig: NextConfig = {
  // `npm run demo` builds into its own folder so it can run next to your normal dev server.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // pdfjs (inside pdf-parse) loads a worker file at runtime; keep it out of the bundle.
  // The workspace core ships TypeScript source; compile it with the app.
  transpilePackages: ["@offerward/core"],
  turbopack: { root: ROOT },
  serverExternalPackages: ["pdf-parse", "playwright", "playwright-core"],
  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Signed-in pages must never be served from the browser cache (Back after logout shows nothing).
      { source: "/((?!_next/).*)", headers: [{ key: "Cache-Control", value: "no-store" }] },
    ];
  },
};

export default nextConfig;
