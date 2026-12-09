import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

const BASE = inject("baseUrl");
let browser: Browser;

async function signIn(email: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const res = await ctx.request.post(`${BASE}/api/auth/test-login`, { form: { email }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  await page.goto(`${BASE}/`);
  return { ctx, page };
}

async function addApp(page: Page, company: string) {
  await page.goto(`${BASE}/`);
  await page.click("summary:has-text('Add application')");
  await page.fill('details input[name="company"]', company);
  await page.click("text=Add to board");
  await page.waitForURL(/\/applications\/\d+$/);
}

beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
afterAll(() => browser.close());

describe("two people on one install", { timeout: 90_000 }, () => {
  it("each account sees only its own applications, at the same time", async () => {
    const a = await signIn("ada@e2e.test");
    const b = await signIn("bob@e2e.test");
    await addApp(a.page, "Ada Only Inc");
    await addApp(b.page, "Bob Only LLC");
    await a.page.goto(`${BASE}/`);
    await b.page.goto(`${BASE}/`);
    expect(await a.page.content()).toContain("Ada Only Inc");
    expect(await a.page.content()).not.toContain("Bob Only LLC");
    expect(await b.page.content()).toContain("Bob Only LLC");
    expect(await b.page.content()).not.toContain("Ada Only Inc");
    await a.ctx.close();
    await b.ctx.close();
  });

  it("after logout, the old tab and Back show the login page; the other account keeps working", async () => {
    const a = await signIn("cleo@e2e.test");
    const b = await signIn("dan@e2e.test");
    await addApp(a.page, "Cleo Secret Co");
    const detailUrl = a.page.url();
    await a.page.goto(`${BASE}/`);
    await a.page.click("form[action='/api/auth/logout'] button");
    await a.page.waitForURL(/\/login/);
    await a.page.goBack();
    await a.page.waitForLoadState("load");
    expect(a.page.url()).toMatch(/\/login/);
    await expect.poll(() => a.page.content(), { timeout: 5000 }).not.toContain("Cleo Secret Co");
    await a.page.goto(detailUrl);
    expect(a.page.url()).toMatch(/\/login/);
    await addApp(b.page, "Dan Still Here");
    expect(await b.page.content()).toContain("Dan Still Here");
    await a.ctx.close();
    await b.ctx.close();
  });

  it("the test sign-in route only accepts @e2e.test addresses", async () => {
    const ctx = await browser.newContext();
    const res = await ctx.request.post(`${BASE}/api/auth/test-login`, { form: { email: "real.person@gmail.com" }, maxRedirects: 0 });
    expect(res.status()).toBe(400);
    await ctx.close();
  });
});
