import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FillError } from "../../src/apply/dom";
import { fillAll, pickAdapter, submit } from "../../src/apply/adapters";
import type { FillValue } from "../../src/apply/types";
import { openFixture } from "../helpers/browser";

const cv = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jh-ad-")), "resume.txt");
fs.writeFileSync(cv, "resume");
const v = (label: string, value: string | string[], key = label): FillValue => ({ key, label, value, source: "profile" });
const base = () => [
  v("First Name", "Ada"), v("Last Name", "Lovelace"), v("Email", "a@example.com"), v("Phone", "555-0100"),
  v("Country", "United States"), v("Resume/CV", cv),
  v("Will you now or will you in the future require employment visa sponsorship?", "No"), v("Why Acme?", "Because."),
];

describe("greenhouse adapter", { timeout: 60_000 }, () => {
  it("reads, enriches options from the questions API, fills, submits, confirms", async () => {
    const { page, close } = await openFixture("greenhouse.html");
    const api = { questions: [{ label: "Will you now…", fields: [{ name: "question_2", type: "multi_value_single_select", values: [{ label: "Yes", value: 1 }, { label: "No", value: 0 }] }] }] };
    const fetcher = async (url: string) => {
      expect(url).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs/123?questions=true");
      return new Response(JSON.stringify(api));
    };
    const gh = pickAdapter("greenhouse");
    const schema = await gh.readForm(page, { board: "acme", ats_job_id: "123" }, fetcher);
    expect(schema.submitSelector).toBe('#application-form button[type="submit"]');
    const sponsor = schema.fields.find((f) => f.key === "question_2")!;
    expect(sponsor).toMatchObject({ type: "combobox", required: true, options: ["Yes", "No"] });

    await fillAll(page, schema, [
      v("First Name", "Ada", "first_name"), v("Last Name", "Lovelace"), v("Email", "a@example.com"), v("Phone", "555-0100"),
      v("Country", "United States"), v("Resume/CV", cv),
      v("Will you now or will you in the future require employment visa sponsorship?", "No", "question_2"), v("Why Acme?", "Because."),
    ]);
    await page.evaluate((t) => { const p = document.createElement("p"); p.textContent = t; document.body.appendChild(p); }, "Thank you for applying");
    expect(await gh.confirmed(page)).toBe(false);
    await submit(page, schema);
    await page.waitForFunction(() => (window as unknown as { __submitted: unknown }).__submitted !== null);
    const sent = await page.evaluate(() => (window as unknown as { __submitted: Record<string, string> }).__submitted);
    expect(sent).toMatchObject({ first_name: "Ada", country: "United States", question_2: "No", resume: "resume.txt", question_3: "Because." });
    expect(await gh.confirmed(page)).toBe(true);
    await close();
  });

  it("fillAll rejects unknown labels and missing required values", async () => {
    const { page, close } = await openFixture("greenhouse.html");
    const gh = pickAdapter("greenhouse");
    const schema = await gh.readForm(page, { board: null, ats_job_id: null });
    await expect(fillAll(page, schema, [...base(), v("Not on form", "x")])).rejects.toThrow(FillError);
    await expect(fillAll(page, schema, [...base(), v("Not on form", "x")])).rejects.toThrow('No form field for "Not on form"');
    await expect(fillAll(page, schema, base().filter((x) => x.label !== "Why Acme?"))).rejects.toThrow('Required field not filled: "Why Acme?"');
    await close();
  });

  it("falls back to the generic adapter for unknown ATS", () => {
    expect(pickAdapter("unknown").name).toBe("generic");
    expect(pickAdapter("constructor").name).toBe("generic");
    expect(pickAdapter("__proto__").name).toBe("generic");
  });
});

describe("lever adapter", { timeout: 60_000 }, () => {
  it("handles full name, ✱-required labels, radio cards, and the button submit", async () => {
    const { page, close } = await openFixture("lever.html");
    const lever = pickAdapter("lever");
    const schema = await lever.readForm(page, { board: null, ats_job_id: null });
    expect(schema.submitSelector).toBe("#btn-submit");
    const labels = schema.fields.map((f) => [f.label, f.required]);
    expect(labels).toContainEqual(["Full name", true]);
    expect(labels).toContainEqual(["Are you legally authorized to work in the United States?", true]);
    expect(labels).toContainEqual(["Additional information", false]);
    await fillAll(page, schema, [v("Resume/CV", cv), v("Full name", "Ada Lovelace"), v("Email", "a@example.com"), v("Current location", "Denver, CO"), v("Are you legally authorized to work in the United States?", "Yes")]);
    await page.evaluate((t) => { const p = document.createElement("p"); p.textContent = t; document.body.appendChild(p); }, "application submitted");
    expect(await lever.confirmed(page)).toBe(false);
    await submit(page, schema);
    const sent = await page.evaluate(() => (window as unknown as { __submitted: Record<string, string> }).__submitted);
    expect(sent).toMatchObject({ name: "Ada Lovelace", "cards[abc][field0]": "Yes", resume: "resume.txt" });
    expect(await lever.confirmed(page)).toBe(true);
    await close();
  });
});

describe("ashby adapter", { timeout: 60_000 }, () => {
  it("reads a form-less container and confirms submission", async () => {
    const { page, close } = await openFixture("ashby.html");
    const ashby = pickAdapter("ashby");
    const schema = await ashby.readForm(page, { board: null, ats_job_id: null });
    expect(schema.submitSelector).toBe(".ashby-application-form-submit-button");
    expect(schema.fields.map((f) => f.label)).toEqual(["Name", "Email", "Resume", "LinkedIn Profile", "What's the most recent thing you've built or shipped?", "What gender do you identify as?"]);
    await fillAll(page, schema, [v("Name", "Ada Lovelace"), v("Email", "a@example.com"), v("Resume", cv), v("LinkedIn Profile", "https://linkedin.com/in/a"), v("What's the most recent thing you've built or shipped?", "A RAG eval harness."), v("What gender do you identify as?", "I prefer not to answer")]);
    await submit(page, schema);
    const sent = await page.evaluate(() => (window as unknown as { __submitted: Record<string, string> }).__submitted);
    expect(sent).toMatchObject({ _systemfield_name: "Ada Lovelace", g: "x", _systemfield_resume: "resume.txt" });
    expect(await ashby.confirmed(page)).toBe(true);
    await close();
  });

  it("scopes to the ashby container, not an earlier field elsewhere in main", async () => {
    const { page, close } = await openFixture("ashby-wrapped.html");
    const schema = await pickAdapter("ashby").readForm(page, { board: null, ats_job_id: null });
    expect(schema.fields.map((f) => f.label)).not.toContain("Newsletter email");
    expect(schema.fields).toHaveLength(6);
    await close();
  });
});

describe("ATS scope and confirmation (I2, M1)", { timeout: 60_000 }, () => {
  it("ATS adapters read only their own container: none → zero fields", async () => {
    const { page, close } = await openFixture("greenhouse-noform.html");
    expect((await pickAdapter("greenhouse").readForm(page, { board: null, ats_job_id: null })).fields).toEqual([]);
    expect((await pickAdapter("lever").readForm(page, { board: null, ats_job_id: null })).fields).toEqual([]);
    expect((await pickAdapter("ashby").readForm(page, { board: null, ats_job_id: null })).fields).toEqual([]);
    expect((await pickAdapter("generic").readForm(page, { board: null, ats_job_id: null })).fields.length).toBeGreaterThan(0);
    await close();
  });

  it("greenhouse confirms on a /confirmation path, not on the word anywhere in the URL", async () => {
    const gh = pickAdapter("greenhouse");
    const fake = (url: string, text = "") => ({
      url: () => url,
      locator: () => ({ filter: () => ({ count: async () => 1 }), innerText: async () => text }),
    }) as unknown as import("playwright").Page;
    expect(await gh.confirmed(fake("https://job-boards.greenhouse.io/acme/jobs/1/confirmation"))).toBe(true);
    expect(await gh.confirmed(fake("https://job-boards.greenhouse.io/acme/jobs/1?step=confirmation"))).toBe(false);
    expect(await gh.confirmed(fake("https://job-boards.greenhouse.io/acme/jobs/confirmationless"))).toBe(false);
    expect(await gh.confirmed(fake("not a url"))).toBe(false);
  });
});

describe("greenhouse remix markup (from the 2026-10-07 live dry run)", { timeout: 60_000 }, () => {
  it("ignores react-select validation proxies and labels the Attach upload as the resume", async () => {
    const { page, close } = await openFixture("greenhouse-remix.html");
    const schema = await pickAdapter("greenhouse").readForm(page, { board: null, ats_job_id: null });
    expect(schema.fields.some((f) => f.untargetable || f.key === "")).toBe(false);
    expect(schema.fields.find((f) => f.key === "resume")).toMatchObject({ label: "Resume/CV", required: true, type: "file" });
    expect(schema.fields.map((f) => f.key)).toEqual(["first_name", "resume", "q1"]);
    await close();
  });
});
