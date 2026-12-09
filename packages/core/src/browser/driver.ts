import path from "node:path";
import { chromium, type Page } from "playwright";
import { coreConfig, dataDir } from "../config";

// One seam for the browser. M3 swaps this for Electron's Chromium (Playwright can drive it too).
export interface BrowserDriver {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}

export const BROWSER_SHIMS = "globalThis.__name = globalThis.__name || ((fn) => fn);";

export async function launchDriver(opts: { headless?: boolean; profileDir?: string } = {}): Promise<BrowserDriver> {
  const ctx = await chromium.launchPersistentContext(opts.profileDir ?? path.join(dataDir(), "browser-profile"), {
    headless: opts.headless ?? coreConfig().flags.headless,
    viewport: { width: 1280, height: 1000 },
    acceptDownloads: false,
  });
  // esbuild-based runners (tsx, Turbopack dev) wrap named functions in __name(); functions passed to
  // page.evaluate are serialized into the page, where that helper doesn't exist.
  await ctx.addInitScript(BROWSER_SHIMS);
  return { newPage: () => ctx.newPage(), close: () => ctx.close() };
}
