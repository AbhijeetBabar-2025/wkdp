import { beforeEach, describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-safety-"));
});

const m = vi.hoisted(() => ({ applyPosting: vi.fn() }));
vi.mock("../../src/apply/engine", async (orig) => ({ ...(await orig<typeof import("../../src/apply/engine")>()), applyPosting: m.applyPosting }));

import { drainQueue } from "../../src/engine/pipeline";
import { siteOf, siteRunsLastHour } from "../../src/engine/pacing";
import { listRuns } from "../../src/engine/history";
import { acceptTerms, TERMS, TERMS_VERSION, termsAccepted } from "../../src/terms";
import { upsertPosting } from "../../src/discovery/postings";
import { NUMERIC_BOUNDS, getPref, setPref } from "../../src/engine/prefs";
import { savePrefs } from "../../src/engine/actions";
import { run } from "../../src/db";

const driver = { newPage: vi.fn(), close: vi.fn(async () => {}) };
const noSleep = async () => {};
let n = 0;
const queue = (applyUrl: string, company = `Co${++n}`, score = 90) => {
  const id = upsertPosting({ source: "favorite", sourceRef: `s:${++n}`, company, title: `Engineer ${n}`, location: null, remote: true, url: null, applyUrl, ats: "greenhouse", board: "x", atsJobId: String(n), description: "x", postedAt: new Date().toISOString() }).id;
  run("UPDATE postings SET state = 'queued', match_score = ?, mode = 'dry_run', resume_id = 1 WHERE id = ?", score, id);
  return id;
};
const applied: number[] = [];

beforeEach(() => {
  run("UPDATE postings SET state = 'skipped' WHERE state = 'queued'");
  run("DELETE FROM apply_runs");
  setPref("daily_cap", "100");
  setPref("per_company_cap", "20");
  setPref("paused", "0");
  setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
  applied.length = 0;
  m.applyPosting.mockReset();
  m.applyPosting.mockImplementation(async (id: number) => {
    applied.push(id);
    run("INSERT INTO apply_runs(posting_id, started_at, finished_at, mode, result) VALUES(?, ?, ?, 'dry_run', 'dry_run_ok')", id, new Date().toISOString(), new Date().toISOString());
    run("UPDATE postings SET state = 'dry_run' WHERE id = ?", id);
    return { result: "dry_run_ok", reason: "", runId: 1 };
  });
});

describe("the usage agreement", () => {
  it("is plain, versioned and not accepted on a new account", () => {
    expect(TERMS.points.length).toBeGreaterThanOrEqual(5);
    expect(TERMS.points.join(" ")).toMatch(/terms/i);
    expect(TERMS.points.join(" ")).toMatch(/warranty/i);
    expect(termsAccepted()).toBe(false);
  });

  it("nothing is submitted, not even a dry run, until it is accepted", async () => {
    const id = queue("https://job-boards.greenhouse.io/a/jobs/1");
    await drainQueue({ driver, sleep: noSleep });
    expect(m.applyPosting).not.toHaveBeenCalled();
    acceptTerms();
    expect(termsAccepted()).toBe(true);
    expect(getPref("terms_accepted")).toBe(TERMS_VERSION);
    await drainQueue({ driver, sleep: noSleep });
    expect(applied).toEqual([id]);
  });

  it("a newer notice asks again", () => {
    setPref("terms_accepted", "2000-01-01");
    expect(termsAccepted()).toBe(false);
    acceptTerms();
  });

  it("can't be accepted through the general preferences form", () => {
    setPref("terms_accepted", "");
    savePrefs({ terms_accepted: TERMS_VERSION });
    expect(termsAccepted()).toBe(false);
    acceptTerms();
  });
});

describe("per-site pacing", () => {
  it("names a site by its registrable domain", () => {
    expect(siteOf("https://job-boards.greenhouse.io/acme/jobs/1")).toBe("greenhouse.io");
    expect(siteOf("https://boards.greenhouse.io/acme/jobs/1")).toBe("greenhouse.io");
    expect(siteOf("https://acme.wd5.myworkdayjobs.com/en-US/x/job/1")).toBe("myworkdayjobs.com");
    expect(siteOf("https://jobs.lever.co/acme/1")).toBe("lever.co");
    expect(siteOf("https://careers.acme.co.uk/jobs/1")).toBe("acme.co.uk");
    expect(siteOf("not a url")).toBeNull();
    expect(siteOf(null)).toBeNull();
  });

  it("is a bounded preference, 4 an hour by default", () => {
    expect(getPref("site_hourly_cap")).toBe("4");
    expect(NUMERIC_BOUNDS.site_hourly_cap).toEqual([1, 20]);
    savePrefs({ site_hourly_cap: "2" });
    expect(getPref("site_hourly_cap")).toBe("2");
    savePrefs({ site_hourly_cap: "500" }); // out of range: keeps the old value
    expect(getPref("site_hourly_cap")).toBe("2");
  });

  it("skips a site at its hourly limit and moves on to other sites, leaving those jobs queued", async () => {
    acceptTerms();
    setPref("site_hourly_cap", "2");
    const gh = [queue("https://job-boards.greenhouse.io/a/jobs/1", "A", 99), queue("https://boards.greenhouse.io/b/jobs/2", "B", 98), queue("https://job-boards.greenhouse.io/c/jobs/3", "C", 97)];
    const lever = queue("https://jobs.lever.co/d/4", "D", 80);
    await drainQueue({ driver, sleep: noSleep });
    expect(applied).toEqual([gh[0], gh[1], lever]);
    expect(siteRunsLastHour("greenhouse.io")).toBe(2);
    await drainQueue({ driver, sleep: noSleep }); // still within the hour: the third greenhouse job waits
    expect(applied).toHaveLength(3);
    // An hour later the window has moved on.
    run("UPDATE apply_runs SET started_at = ?", new Date(Date.now() - 61 * 60_000).toISOString());
    await drainQueue({ driver, sleep: noSleep });
    expect(applied.at(-1)).toBe(gh[2]);
  });
});

describe("history", () => {
  it("lists runs newest first with the posting's company, role and site", async () => {
    acceptTerms();
    const a = queue("https://jobs.lever.co/h/1", "HistoryCo", 90);
    await drainQueue({ driver, sleep: noSleep });
    run("UPDATE apply_runs SET reason = 'filled', verdict = 'unknown' WHERE posting_id = ?", a);
    const rows = listRuns(10);
    expect(rows[0]).toMatchObject({ postingId: a, company: "HistoryCo", site: "lever.co", mode: "dry_run", result: "dry_run_ok", reason: "filled", verdict: "unknown" });
    expect(listRuns(1)).toHaveLength(1);
  });
});
