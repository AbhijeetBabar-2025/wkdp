import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { configureCore } from "@offerward/core/config";
import { withAccount } from "@offerward/core/account";
import { findOrCreateAccount } from "@offerward/core/accounts";
import { upsertPosting } from "@offerward/core/discovery/postings";
import { closeAllDbsForTests, closeAccountsDbForTests } from "@offerward/core/db";

const APP = path.resolve(import.meta.dirname, "../..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "wu-launch-"));
let app: ElectronApplication;
let page: Page;
const problems: string[] = [];

beforeAll(async () => {
  expect(fs.existsSync(path.join(APP, "dist", "main.cjs")), "build first: npm run test:desktop").toBe(true);
  // A posting already in the app's database, written the way the app will find it: the same data folder and local account.
  configureCore({ dataDir: path.join(home, "data"), skillsDirs: [], resumeFolder: null });
  const acct = findOrCreateAccount({ email: "local@desktop", provider: "guest" });
  withAccount(acct, () => upsertPosting({ source: "favorite", sourceRef: "launch:1", company: "Launchco", title: "Seeded AI Engineer", location: null, remote: true, url: null, applyUrl: "https://job-boards.greenhouse.io/launchco/jobs/1", ats: "greenhouse", board: "launchco", atsJobId: "1", description: null, postedAt: null }));
  closeAllDbsForTests();
  closeAccountsDbForTests();

  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("JOB_HUNT_") && !k.startsWith("ANTHROPIC_")));
  app = await electron.launch({ args: [APP], env: { ...env, OFFERWARD_DESKTOP_HOME: home, AUTO_APPLY_ENABLED: "0", OFFERWARD_LOCAL_AI: "off", ANTHROPIC_CONFIG_DIR: "/nonexistent/anthropic-config" } });
  page = await app.firstWindow();
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
});

afterAll(async () => {
  await app?.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the desktop app", () => {
  it("asks for the usage agreement first, then opens on Setup, with its data in its own folder", async () => {
    const notice = page.getByRole("region", { name: "Before Offerward applies for you" });
    await notice.waitFor();
    expect(await page.getByRole("navigation", { name: "Screens" }).isVisible()).toBe(true);
    expect(await page.getByRole("button", { name: "Check jobs now" }).count()).toBe(0); // no engine controls until accepted
    if (process.env.WU_SHOTS) await page.screenshot({ path: path.join(process.env.WU_SHOTS, "agreement.png") });
    await notice.getByRole("button", { name: "I understand and accept" }).click();
    await page.getByRole("heading", { name: "Set up Offerward" }).waitFor();
    // The licenses of every bundled package ship with the app, and Setup links to them, Privacy and Responsible use.
    const lic = fs.readFileSync(path.join(APP, "dist", "THIRD_PARTY_LICENSES.txt"), "utf8");
    for (const name of ["googleapis", "react", "zod", "@anthropic-ai/sdk"]) expect(lic).toMatch(new RegExp(`^${name.replace("/", "\\/")} \\d`, "m"));
    const legal = page.getByRole("region", { name: "Legal" });
    for (const b of ["Open-source licenses", "Privacy", "Responsible use"]) expect(await legal.getByRole("button", { name: b }).isVisible()).toBe(true);
    expect(await page.getByRole("region", { name: "Choose your AI" }).textContent()).toContain("To do");
    expect(fs.existsSync(path.join(home, "data", "guest", "app.db"))).toBe(true);
  });

  it("offers Gmail as an optional step, with Connect waiting for a Google client", async () => {
    const step = page.getByRole("region", { name: "Connect Gmail (optional)" });
    await step.getByRole("button", { name: "Connect Gmail" }).waitFor();
    expect(await step.getByRole("button", { name: "Connect Gmail" }).isDisabled()).toBe(true);
    expect(await step.getByLabel(/Client ID/).isVisible()).toBe(true);
    if (process.env.WU_SHOTS) {
      await step.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(process.env.WU_SHOTS, "setup-gmail.png"), fullPage: true });
    }
  });

  it("gives the page no Node, no require and no Electron", async () => {
    expect(await page.evaluate(() => [typeof (window as unknown as { require?: unknown }).require, typeof (globalThis as unknown as { process?: unknown }).process, Object.keys(window.offerward).sort().join(",")])).toEqual(["undefined", "undefined", "call,onChanged"]);
    expect(await page.evaluate(() => window.offerward.call("nope" as never))).toEqual({ ok: false, message: "Unknown request." });
  });

  it("saves answers and lists a posting", async () => {
    await page.getByRole("button", { name: "Answers", exact: true }).click();
    await page.getByLabel("Email *").fill("me@example.test");
    await page.getByRole("button", { name: "Save answers" }).click();
    await page.getByText("Answers saved").waitFor();
    await page.getByRole("button", { name: "Postings", exact: true }).click();
    await page.getByText("Seeded AI Engineer").waitFor();
    expect(await page.getByRole("row", { name: /Seeded AI Engineer/ }).textContent()).toContain("Launchco");
  });

  it("shows History, empty until something is filled", async () => {
    await page.getByRole("button", { name: "History", exact: true }).click();
    await page.getByRole("heading", { name: "History" }).waitFor();
    await page.getByText("Nothing has been filled or sent yet").waitFor();
  });

  it("closing the window keeps the app running in the menu bar", async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))).toEqual([false]);
    await app.evaluate(({ app: a }) => a.emit("activate"));
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(true);
  });

  it("shows no errors in the window", () => {
    expect(problems).toEqual([]);
  });
});
