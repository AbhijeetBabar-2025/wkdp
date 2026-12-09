import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-store-"));
});

import { all, run } from "../../src/db";
import { ensureDryRunWindow, getPref, isDryRun, isPaused, prefList, prefNum, setPref, dryRunDaysLeft } from "../../src/engine/prefs";
import { getAnswers, missingEssentials, seedAnswersFromProfile, setAnswer } from "../../src/apply/answers";

describe("schema", () => {
  it("creates engine tables and new application columns", () => {
    const tables = all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'").map((t) => t.name);
    for (const t of ["favorites", "postings", "answers", "preferences", "apply_runs"]) expect(tables).toContain(t);
    const cols = all<{ name: string }>("PRAGMA table_info(applications)").map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["posting_id", "origin"]));
  });
});

describe("preferences", () => {
  it("has spec defaults", () => {
    expect(prefNum("min_score")).toBe(75);
    expect(prefNum("daily_cap")).toBe(15);
    expect(prefNum("per_company_cap")).toBe(2);
    expect(prefNum("max_age_days")).toBe(30);
    expect(getPref("ai_free_text")).toBe("1");
    expect(isPaused()).toBe(false);
  });
  it("splits lists on commas and newlines, lowercased", () => {
    setPref("titles", "Senior AI Engineer,\n Staff Engineer ,,");
    expect(prefList("titles")).toEqual(["senior ai engineer", "staff engineer"]);
  });
  it("is dry-run until the 7-day window has passed", () => {
    const start = new Date("2026-10-06T12:00:00Z");
    expect(isDryRun(start)).toBe(true); // no window yet → safe default
    ensureDryRunWindow(start);
    expect(dryRunDaysLeft(start)).toBe(7);
    expect(isDryRun(new Date("2026-10-12T12:00:00Z"))).toBe(true);
    expect(isDryRun(new Date("2026-10-13T12:00:01Z"))).toBe(false);
    ensureDryRunWindow(new Date("2026-11-01T00:00:00Z")); // never moves an existing window
    expect(getPref("dry_run_until")).toBe("2026-10-13T12:00:00.000Z");
  });
});

describe("answers bank", () => {
  it("returns defaults for EEO and how-did-you-hear", () => {
    const a = getAnswers();
    expect(a.gender).toBe("Decline to self-identify");
    expect(a.veteran_status).toBe("Decline to self-identify");
    expect(a.how_did_you_hear).toBe("Company website");
    expect(a.country).toBe("United States");
  });
  it("seeds name/email from the profile without overwriting", () => {
    run("INSERT INTO user(name, email) VALUES('Ada Lovelace', 'a@example.com')");
    setAnswer("email", "kept@example.com");
    seedAnswersFromProfile();
    const a = getAnswers();
    expect(a.first_name).toBe("Ada");
    expect(a.last_name).toBe("Lovelace");
    expect(a.email).toBe("kept@example.com");
  });
  it("lists missing essentials", () => {
    expect(missingEssentials()).toEqual(expect.arrayContaining(["phone", "work_auth_us", "needs_sponsorship_now", "needs_sponsorship_future"]));
    setAnswer("phone", "555-0100");
    expect(missingEssentials()).not.toContain("phone");
  });
});
