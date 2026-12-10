import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";

const BASE = inject("baseUrl");
let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`${BASE}/login`);
  await page.click("text=Continue locally");
  await page.waitForLoadState("networkidle");
});
afterAll(() => browser.close());

const go = async (p: string) => {
  await page.goto(`${BASE}${p}`);
  await page.waitForLoadState("networkidle");
};

/** Adds an application through the real form and lands on its detail page. */
const addApp = async (company: string, role: string) => {
  await go("/");
  await page.click("summary:has-text('Add application')");
  await page.fill('details input[name="company"]', company);
  await page.fill('details input[name="role"]', role);
  await page.click("text=Add to board");
  await page.waitForURL(/\/applications\/\d+$/);
};

describe("UI ↔ backend flows", { timeout: 90_000 }, () => {
  it("board renders seeded applications with status colors", async () => {
    await go("/");
    expect(await page.locator("a.st-applied").count()).toBeGreaterThan(0);
    expect(await page.locator("a.st-interviewing").count()).toBeGreaterThan(0);
    expect(await page.locator("a.st-ghosted").count()).toBeGreaterThan(0); // Figma, 45 days old
  });

  it("add application → detail → manual status → graveyard filter", async () => {
    await addApp("Umbrella Corp", "Staff Engineer");
    await page.click("button:has-text('Buried')");
    // New cards already say "You set this", so wait for the card itself to flip.
    await page.waitForSelector("section.st-rejected");
    expect(await page.locator("section.st-rejected").count()).toBe(1);
    await go("/?f=graveyard");
    expect(await page.locator("a:has-text('Umbrella Corp')").count()).toBe(1);
  });

  it("interview notes persist across reloads", async () => {
    await addApp("Notes Inc", "Designer");
    await page.fill('input[name="round"]', "Onsite");
    await page.fill('textarea[name="notes"]', "System design went well.");
    await page.click("text=Add note");
    await page.waitForSelector("text=System design went well.");
    await page.reload();
    // The note also appears in the activity timeline, so assert on the note body itself.
    expect(await page.locator("p:has-text('System design went well.')").count()).toBe(1);
  });

  it("answers bank saves and reloads", async () => {
    await go("/profile");
    await page.fill('#answers input[name="phone"]', "555-0199");
    await page.selectOption('#answers select[name="work_auth_us"]', "Yes");
    await page.click("text=Save answers");
    await page.waitForSelector("text=Answers saved");
    await page.reload();
    expect(await page.inputValue('#answers input[name="phone"]')).toBe("555-0199");
  });

  it("settings shows the AI usage card", async () => {
    await go("/settings");
    expect(await page.textContent("body")).toMatch(/AI usage \(last 30 days\)[\s\S]*No AI calls in the last 30 days/);
  });

  it("a monthly AI limit saves and shows against this month's spend", async () => {
    await go("/settings");
    await page.fill('input[name="ai_monthly_cap_usd"]', "25");
    await page.click("text=Save limit");
    await page.waitForSelector("text=Limit saved: $25.00 a month.");
    await page.reload();
    expect(await page.inputValue('input[name="ai_monthly_cap_usd"]')).toBe("25");
    expect(await page.textContent("body")).toMatch(/This month: \$0\.00 of \$25\.00 limit/);
    await page.fill('input[name="ai_monthly_cap_usd"]', "");
    await page.click("text=Save limit");
    await page.waitForSelector("text=No monthly AI limit.");
  });

  it("auto-apply preferences save and reload", async () => {
    await go("/settings");
    await page.fill('input[name="daily_cap"]', "7");
    // savePrefsAction shows no confirmation message, so wait for its POST to finish.
    await Promise.all([page.waitForResponse((r) => r.request().method() === "POST"), page.click("text=Save preferences")]);
    await page.waitForLoadState("networkidle");
    await page.reload();
    expect(await page.inputValue('input[name="daily_cap"]')).toBe("7");
  });

  it("preference bounds: blank and out-of-range values keep the old ones", async () => {
    const save = async () => {
      await Promise.all([page.waitForResponse((r) => r.request().method() === "POST"), page.click("text=Save preferences")]);
      await page.waitForLoadState("networkidle");
    };
    await go("/settings");
    await page.fill('input[name="min_score"]', "80");
    await page.fill('input[name="daily_cap"]', "9");
    await save();
    await page.reload();
    expect(await page.inputValue('input[name="min_score"]')).toBe("80");
    // Bypass the browser's own min/max/required checks so the server's validation is what's tested.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("input")) for (const a of ["min", "max", "required"]) el.removeAttribute(a);
    });
    await page.fill('input[name="min_score"]', "");
    await page.fill('input[name="daily_cap"]', "500");
    await save();
    await page.reload();
    expect(await page.inputValue('input[name="min_score"]')).toBe("80");
    expect(await page.inputValue('input[name="daily_cap"]')).toBe("9");
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("input")) for (const a of ["min", "max"]) el.removeAttribute(a);
    });
    await page.fill('input[name="daily_cap"]', "0");
    await save();
    await page.reload();
    expect(await page.inputValue('input[name="daily_cap"]')).toBe("9");
  });

  it("postings: Skip records the reason and Queue stays queued", async () => {
    await go("/postings");
    const skip = page.locator("li:has-text('Skipco')");
    await skip.locator("button:has-text('Skip')").click();
    await page.waitForSelector("li:has-text('Skipco'):has-text('Skipped by you')");
    await page.reload();
    expect(await page.locator("li:has-text('Skipco'):has-text('skipped'):has-text('Skipped by you')").count()).toBe(1);
    expect(await page.locator("li:has-text('Skipco') button:has-text('Skip')").count()).toBe(0);

    await go("/postings");
    await page.locator("li:has-text('Queueco') button:has-text('Queue')").click();
    await page.waitForSelector("li:has-text('Queueco'):has-text('Queued by you')");
    await page.reload();
    // Engine is off in e2e, so nothing picks it up: it must still be queued.
    expect(await page.locator("li:has-text('Queueco'):has-text('queued'):has-text('Queued by you')").count()).toBe(1);
    expect(await page.locator("li:has-text('Queueco') button:has-text('Queue')").count()).toBe(0);
    await go("/postings?state=queued");
    expect(await page.locator("li:has-text('Queueco')").count()).toBe(1);
  });

  it("favorites: add by ATS URL (no network) and remove", async () => {
    await go("/favorites");
    await page.fill('input[name="company"]', "Ramp");
    await page.fill('input[name="careers_url"]', "https://jobs.lever.co/ramp");
    await page.click("text=Follow company");
    await page.waitForSelector("text=Following Ramp on lever");
    await page.reload();
    expect(await page.locator("li:has-text('Ramp')").count()).toBe(1);
    await page.click("button[aria-label='Remove Ramp']");
    await page.waitForLoadState("networkidle");
    expect(await page.locator("li:has-text('Ramp')").count()).toBe(0);
  });

  it("the usage agreement comes first; accepting it shows the auto-apply panel, and History is listed", async () => {
    await go("/");
    const notice = page.locator("section[aria-label='Before Offerward applies for you']");
    await notice.waitFor();
    expect(await page.locator("section[aria-label='Auto-apply']").count()).toBe(0);
    await notice.locator("button:has-text('I understand and accept')").click();
    await page.waitForSelector("section[aria-label='Auto-apply']");
    await page.reload();
    expect(await page.locator("section[aria-label='Before Offerward applies for you']").count()).toBe(0);
    await go("/history");
    await page.waitForSelector("h1:has-text('HISTORY')");
  });

  it("engine panel pause/resume round-trips through the server", async () => {
    await go("/");
    await page.click("section[aria-label='Auto-apply'] button:has-text('Pause')");
    await page.waitForSelector("section[aria-label='Auto-apply'] .tag:has-text('Paused')");
    await page.reload();
    expect(await page.locator("section[aria-label='Auto-apply'] .tag:has-text('Paused')").count()).toBe(1);
    await page.click("section[aria-label='Auto-apply'] button:has-text('Resume')");
    await page.waitForSelector("section[aria-label='Auto-apply'] .tag:has-text('Running')");
    await page.reload();
    expect(await page.locator("section[aria-label='Auto-apply'] .tag:has-text('Running')").count()).toBe(1);
    expect(await page.locator("section[aria-label='Auto-apply'] .tag:has-text('Paused')").count()).toBe(0);
  });

  it("Needs you → 'I applied' creates a board card", async () => {
    await go("/");
    const item = page.locator("li:has-text('Initech')");
    expect(await item.locator("text=Agreement to Arbitrate").count()).toBe(1);
    await item.locator("button:has-text('I applied')").click();
    await page.waitForLoadState("networkidle");
    await go("/");
    expect(await page.locator("a.st-applied:has-text('Initech')").count()).toBe(1);
    expect(await page.locator("li:has-text('Initech') button:has-text('I applied')").count()).toBe(0);
  });

  it("Needs you → check_manually rows offer 'Not submitted — dismiss' instead of Skip (M5)", async () => {
    await go("/");
    const item = page.locator("section[aria-label='Auto-apply'] li:has-text('Checkco')");
    expect(await item.locator("button:has-text('Skip')").count()).toBe(0);
    await item.locator("button:has-text('Not submitted — dismiss')").click();
    await page.waitForLoadState("networkidle");
    await go("/");
    expect(await page.locator("section[aria-label='Auto-apply'] li:has-text('Checkco')").count()).toBe(0);
    await go("/postings?state=skipped");
    expect(await page.locator("li:has-text('Checkco'):has-text(\"You confirmed it wasn't submitted\")").count()).toBe(1);
  });

  it("drafts: send asks for confirmation and fails safely without Gmail", async () => {
    await go("/drafts");
    await page.click("button:has-text('Send…')");
    await page.waitForSelector("text=Send this email now?");
    await page.click("button:has-text('Yes, send')");
    await page.waitForSelector("[role=status]:has-text('Gmail is not connected')");
    await go("/drafts");
    expect(await page.locator("text=Waiting for you").count()).toBe(1);
  });

  it("key pages have no horizontal overflow at phone width", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const p of ["/", "/postings", "/favorites", "/profile", "/settings", "/drafts"]) {
      await go(p);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), p).toBe(false);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  });
});
