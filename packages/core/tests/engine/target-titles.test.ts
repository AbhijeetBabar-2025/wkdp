import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-titles-"));
});

import { run } from "../../src/db";
import { headlineTitle, setPref, targetTitles } from "../../src/engine/prefs";
import { loadPrefs } from "../../src/match/prefilter";

describe("headlineTitle", () => {
  it.each([
    ["AI Architect · 8+ yrs · Denver, CO", "ai architect"],
    ["Senior AI Engineer | LLMs | RAG", "ai engineer"],
    ["Staff Software Engineer @ Acme", "software engineer"],
    ["Forward Deployed Engineer at Acme", "forward deployed engineer"],
    ["Sr. Data Scientist - Fintech", "data scientist"],
  ])("%s → %s", (headline, title) => expect(headlineTitle(headline)).toBe(title));
  it.each([null, "", "   ", "· 8+ yrs"])("returns null for %j", (h) => expect(headlineTitle(h)).toBeNull());
});

describe("targetTitles", () => {
  it("is 'any' with no settings titles and no profile", () => {
    expect(targetTitles()).toEqual({ titles: [], source: "any" });
  });
  it("falls back to the profile headline when settings titles are blank", () => {
    run("INSERT INTO user(name, headline) VALUES('Ada', 'AI Architect · 8+ yrs')");
    expect(targetTitles()).toEqual({ titles: ["ai architect"], source: "profile" });
    expect(loadPrefs().titles).toEqual(["ai architect"]);
  });
  it("prefers settings titles over the headline", () => {
    setPref("titles", "AI Engineer, Forward Deployed Engineer");
    expect(targetTitles()).toEqual({ titles: ["ai engineer", "forward deployed engineer"], source: "settings" });
    expect(loadPrefs().titles).toEqual(["ai engineer", "forward deployed engineer"]);
  });
});
