import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-gate-"));
});

import { prefilter, type Prefs } from "../../src/match/prefilter";
import { appliedToday, companyApplicationsLast30, gate, startOfLocalDay, type GateInput } from "../../src/match/gate";
import { run } from "../../src/db";
import { createApplication } from "../../src/applications";

const prefs: Prefs = { titles: ["engineer"], keywords: ["python", "typescript"], excludeKeywords: ["intern"], locations: ["denver", "colorado"], remoteOk: true, seniority: ["senior", "staff"], blocklist: ["evil corp"], maxAgeDays: 30 };
const now = new Date("2026-10-06T18:00:00Z");
const job = { title: "Senior Software Engineer", company: "Acme", location: "Denver, CO", remote: false, description: "Python services", postedAt: "2026-10-01T00:00:00Z" };

describe("prefilter", () => {
  it("passes a good match", () => expect(prefilter(job, prefs, now)).toEqual({ pass: true }));
  it.each([
    [{ company: "Evil Corp" }, /blocked/i],
    [{ postedAt: "2026-08-01T00:00:00Z" }, /days old/i],
    [{ title: "Senior Account Executive" }, /title/i],
    [{ title: "Senior Software Engineer Intern" }, /excluded/i],
    [{ title: "Software Engineer" }, /seniority/i],
    [{ location: "London, UK" }, /location/i],
    [{ description: "Go and Rust" }, /keyword/i],
  ])("rejects %o", (patch, reason) => {
    const r = prefilter({ ...job, ...patch }, prefs, now);
    expect(r.pass).toBe(false);
    if (!r.pass) expect(r.reason).toMatch(reason);
  });
  it("accepts remote jobs anywhere when remote_ok", () => {
    expect(prefilter({ ...job, location: "Remote - US", remote: true }, prefs, now)).toEqual({ pass: true });
  });
  it("empty preferences let everything through except age/blocklist", () => {
    const open: Prefs = { titles: [], keywords: [], excludeKeywords: [], locations: [], remoteOk: true, seniority: [], blocklist: [], maxAgeDays: 30 };
    expect(prefilter({ ...job, title: "Barista", location: "Paris" }, open, now)).toEqual({ pass: true });
  });
  it("matches keywords with punctuation: c++", () => {
    const prefs: Prefs = { titles: ["c++"], keywords: [], excludeKeywords: [], locations: [], remoteOk: true, seniority: [], blocklist: [], maxAgeDays: 30 };
    expect(prefilter({ title: "Senior C++ Engineer", company: "Acme", location: "Denver", remote: false, description: null, postedAt: now.toISOString() }, prefs, now)).toEqual({ pass: true });
  });
  it("matches keywords with punctuation: c#", () => {
    const prefs: Prefs = { titles: ["c#"], keywords: [], excludeKeywords: [], locations: [], remoteOk: true, seniority: [], blocklist: [], maxAgeDays: 30 };
    expect(prefilter({ title: "C# Developer", company: "Acme", location: "Denver", remote: false, description: null, postedAt: now.toISOString() }, prefs, now)).toEqual({ pass: true });
  });
  it("matches keywords with parentheses: (remote)", () => {
    const prefs: Prefs = { titles: [], keywords: ["(remote)"], excludeKeywords: [], locations: [], remoteOk: true, seniority: [], blocklist: [], maxAgeDays: 30 };
    expect(prefilter({ title: "Engineer (Remote)", company: "Acme", location: null, remote: true, description: null, postedAt: now.toISOString() }, prefs, now)).toEqual({ pass: true });
  });
  it("excludes keywords with punctuation: c++", () => {
    const prefs: Prefs = { titles: [], keywords: [], excludeKeywords: ["c++"], locations: [], remoteOk: true, seniority: [], blocklist: [], maxAgeDays: 30 };
    const r = prefilter({ title: "Senior C++ Engineer", company: "Acme", location: "Denver", remote: false, description: null, postedAt: now.toISOString() }, prefs, now);
    expect(r.pass).toBe(false);
    if (!r.pass) expect(r.reason).toMatch(/excluded/i);
  });
  it("does not match partial words: 'java' vs 'javascript'", () => {
    const prefs: Prefs = { titles: ["java"], keywords: [], excludeKeywords: [], locations: [], remoteOk: true, seniority: [], blocklist: [], maxAgeDays: 30 };
    const r = prefilter({ title: "Senior JavaScript Engineer", company: "Acme", location: "Denver", remote: false, description: null, postedAt: now.toISOString() }, prefs, now);
    expect(r.pass).toBe(false);
    if (!r.pass) expect(r.reason).toMatch(/title/i);
  });
});

const base: GateInput = { score: 80, minScore: 75, ageDays: 5, maxAgeDays: 30, alreadyApplied: false, companyLast30: 0, perCompanyCap: 2, paused: false, appliedToday: 0, dailyCap: 15, dryRun: false };

describe("gate", () => {
  it("applies when everything passes", () => expect(gate(base).action).toBe("apply"));
  it("dry-runs during the dry-run window", () => expect(gate({ ...base, dryRun: true }).action).toBe("dry_run"));
  it.each([
    [{ alreadyApplied: true }, "skip"],
    [{ score: 74 }, "skip"],
    [{ ageDays: 31 }, "skip"],
    [{ companyLast30: 2 }, "skip"],
    [{ paused: true }, "hold"],
    [{ appliedToday: 15 }, "hold"],
  ] as const)("%o → %s", (patch, action) => expect(gate({ ...base, ...patch }).action).toBe(action));
  it("unknown age is allowed", () => expect(gate({ ...base, ageDays: null }).action).toBe("apply"));
});

describe("counts (Review Focus #5)", () => {
  it("daily count includes dry runs and live, from local midnight", () => {
    const midnight = startOfLocalDay(now);
    run("INSERT INTO postings(id, source, source_ref, company, company_key, title, ats) VALUES(1, 'favorite', 'r1', 'Acme', 'acme', 'Eng', 'greenhouse')");
    const ins = (at: Date, result: string) => run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(1, ?, 'live', ?)", at.toISOString(), result);
    ins(new Date(midnight.getTime() - 60_000), "submitted"); // yesterday
    ins(new Date(midnight.getTime() + 60_000), "submitted");
    ins(new Date(midnight.getTime() + 120_000), "dry_run_ok");
    ins(new Date(midnight.getTime() + 180_000), "needs_you"); // doesn't count
    expect(appliedToday(now)).toBe(2);
  });
  it("company count uses board applications from the last 30 days", () => {
    createApplication({ company: "Acme Inc", role: "A", status: "applied", source: "manual", at: "2026-09-20T00:00:00.000Z" });
    createApplication({ company: "Acme", role: "B", status: "applied", source: "manual", at: "2026-08-01T00:00:00.000Z" });
    expect(companyApplicationsLast30("acme", now)).toBe(1);
  });
  it("check_manually runs count toward the daily cap", () => {
    const before = appliedToday(now);
    run("INSERT INTO postings(id, source, source_ref, company, company_key, title, ats) VALUES(2, 'favorite', 'r2', 'Uncertain', 'uncertain', 'Eng', 'greenhouse')");
    run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(2, ?, 'live', 'check_manually')", new Date(startOfLocalDay(now).getTime() + 240_000).toISOString());
    expect(appliedToday(now)).toBe(before + 1);
  });
  it("company count includes uncertain live attempts but not dry runs or old ones", () => {
    const at = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
    expect(companyApplicationsLast30("uncertain", now)).toBe(1); // the check_manually run above
    run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(2, ?, 'live', 'submitting')", at(1));
    run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(2, ?, 'dry_run', 'check_manually')", at(1));
    run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(2, ?, 'live', 'check_manually')", at(40));
    run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(2, ?, 'live', 'submitted')", at(1));
    expect(companyApplicationsLast30("uncertain", now)).toBe(2);
  });
});
