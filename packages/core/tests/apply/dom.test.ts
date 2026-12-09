import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright";
import { FillError, fillField, hasVisibleChallenge, looksClosed, readFields } from "../../src/apply/dom";
import { launchDriver } from "../../src/browser/driver";
import { fixtureUrl, openFixture } from "../helpers/browser";

describe("dom reader/filler", { timeout: 60_000 }, () => {
  let page: Page;
  let close: () => Promise<void>;
  beforeAll(async () => ({ page, close } = await openFixture("basic.html")));
  afterAll(() => close());

  it("reads labelled fields, groups radios/checkboxes, skips hidden ones", async () => {
    const fields = await readFields(page, "form");
    const byLabel = Object.fromEntries(fields.map((f) => [f.label, f]));
    expect(Object.keys(byLabel)).toEqual(["First Name", "Email", "Why us?", "Resume", "Gender", "Authorized to work in the US?", "Languages", "I acknowledge the privacy notice", "Country", "City"]);
    expect(byLabel["First Name"]).toMatchObject({ type: "text", required: true, selector: "#first_name" });
    expect(byLabel["Email"]).toMatchObject({ type: "email", required: true, selector: 'input[name="email"]' });
    expect(byLabel["Gender"].options).toEqual(["Male", "Female", "Decline To Self Identify"]);
    expect(byLabel["Authorized to work in the US?"]).toMatchObject({ type: "radio", required: true, options: ["Yes", "No"] });
    expect(byLabel["Languages"]).toMatchObject({ type: "checkboxes", options: ["English", "Spanish"] });
    expect(byLabel["I acknowledge the privacy notice"].type).toBe("checkbox");
    expect(byLabel["Country"]).toMatchObject({ type: "combobox", required: true });
  });

  it("fills every field type", async () => {
    const fields = await readFields(page, "form");
    const get = (l: string) => fields.find((f) => f.label === l)!;
    const cv = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jh-dom-")), "cv.txt");
    fs.writeFileSync(cv, "resume");
    await fillField(page, get("First Name"), "Ada");
    await fillField(page, get("Resume"), cv);
    await fillField(page, get("Gender"), "Decline To Self Identify");
    await fillField(page, get("Authorized to work in the US?"), "Yes");
    await fillField(page, get("Languages"), ["English", "Spanish"]);
    await fillField(page, get("I acknowledge the privacy notice"), "Yes");
    await fillField(page, get("Country"), "United");
    expect(await page.inputValue("#first_name")).toBe("Ada");
    expect(await page.$eval("#cv", (e) => (e as HTMLInputElement).files?.[0]?.name)).toBe("cv.txt");
    expect(await page.$eval("#gender", (e) => (e as HTMLSelectElement).selectedOptions[0].text)).toBe("Decline To Self Identify");
    expect(await page.isChecked('input[name="auth"][value="y"]')).toBe(true);
    expect(await page.isChecked('input[name="lang"][value="es"]')).toBe(true);
    expect(await page.isChecked("#privacy")).toBe(true);
    expect(await page.$eval("#country", (e) => (e as HTMLElement).dataset.selected)).toBe("United States");
  });

  it("throws FillError when no radio/checkbox option matches", async () => {
    const fields = await readFields(page, "form");
    const get = (l: string) => fields.find((f) => f.label === l)!;
    await expect(fillField(page, get("Authorized to work in the US?"), "Maybe")).rejects.toBeInstanceOf(FillError);
    await expect(fillField(page, get("Languages"), ["German"])).rejects.toBeInstanceOf(FillError);
  });

  it("selects a combobox suggestion and rejects when none matches", async () => {
    const fields = await readFields(page, "form");
    const city = fields.find((f) => f.label === "City")!;
    await fillField(page, city, "Denver");
    expect(await page.inputValue("#city")).toBe("Denver, CO");
    await expect(fillField(page, city, "Boston")).rejects.toBeInstanceOf(FillError);
  });

  it("detects closed postings", async () => {
    await page.setContent("<h1>This job is no longer accepting applications</h1>");
    expect(await looksClosed(page)).toBe(true);
  });
});

describe("untargetable fields (M2)", { timeout: 60_000 }, () => {
  it("keeps a required field with no id/name as untargetable; drops optional ones", async () => {
    const c = await openFixture("untargetable.html");
    const fields = await readFields(c.page, "#application-form");
    expect(fields.map((f) => f.label)).toEqual(["First Name", "Portfolio passphrase"]);
    expect(fields[1]).toMatchObject({ key: "", selector: "", required: true, untargetable: true });
    expect(fields[0].untargetable).toBeUndefined();
    await c.close();
  });
});

describe("challenge detection", { timeout: 60_000 }, () => {
  it("flags a visible reCAPTCHA challenge, not an ordinary page", async () => {
    const c = await openFixture("challenge.html");
    expect(await hasVisibleChallenge(c.page)).toBe(true);
    await c.page.goto(fixtureUrl("basic.html"));
    expect(await hasVisibleChallenge(c.page)).toBe(false);
    await c.close();
  });
});

describe("launchDriver", { timeout: 60_000 }, () => {
  it("opens pages in a persistent profile", async () => {
    const d = await launchDriver({ headless: true, profileDir: fs.mkdtempSync(path.join(os.tmpdir(), "jh-prof-")) });
    const p = await d.newPage();
    await p.goto(fixtureUrl("basic.html"));
    expect(await p.title()).toBe("basic");
    await d.close();
  });
});
