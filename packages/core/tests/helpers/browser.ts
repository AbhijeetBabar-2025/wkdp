import path from "node:path";
import { chromium, type Page } from "playwright";

/** Open a local fixture with all network access blocked (tests never touch the internet). */
export async function openFixture(name: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.route("**/*", (route) => (route.request().url().startsWith("file:") ? route.continue() : route.abort()));
  await page.goto(fixtureUrl(name));
  return { page, close: () => browser.close() };
}

export const fixtureUrl = (name: string) => "file://" + path.join(import.meta.dirname, "..", "fixtures", "forms", name);
