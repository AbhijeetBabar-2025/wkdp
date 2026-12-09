import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-engine-"));
  process.env.JOB_HUNT_ALLOW_FILE_URLS = "1";
});

const llm = vi.hoisted(() => ({ json: vi.fn(async () => ({ answers: [] })), write: vi.fn(async () => "Because the work matches my RAG experience."), provider: vi.fn(() => "lmstudio") }));
vi.mock("../../src/llm", async (orig) => ({ ...(await orig<typeof import("../../src/llm")>()), ...llm }));

const adapterSpy = vi.hoisted(() => ({ submit: vi.fn(), override: null as null | Record<string, unknown> }));
vi.mock("../../src/apply/adapters", async (orig) => {
  const real = await orig<typeof import("../../src/apply/adapters")>();
  adapterSpy.submit.mockImplementation(real.submit);
  return {
    ...real,
    submit: adapterSpy.submit,
    pickAdapter: (ats: string) => (adapterSpy.override ? { ...real.pickAdapter(ats), ...adapterSpy.override } : real.pickAdapter(ats)),
  };
});

import fs from "node:fs";
import { chromium, type Page } from "playwright";
import path from "node:path";
import { applyPosting, isBlockedHost, isExpectedAtsHost, recoverInterruptedRuns } from "../../src/apply/engine";
import { getPosting, setPostingState, upsertPosting } from "../../src/discovery/postings";
import { setPref } from "../../src/engine/prefs";
import { setAnswer } from "../../src/apply/answers";
import { all, dataDir, get, run } from "../../src/db";
import { coreEvents } from "../../src/events";
import { seed } from "../helpers/seed";
import { fixtureUrl } from "../helpers/browser";
import type { BrowserDriver } from "../../src/browser/driver";
import { fixturePath } from "../helpers/fixtures";

let browser: Awaited<ReturnType<typeof chromium.launch>>;
const driver: BrowserDriver = {
  async newPage(): Promise<Page> {
    const page = await browser.newPage();
    await page.route("**/*", (r) => (r.request().url().startsWith("file:") ? r.continue() : r.abort()));
    return page;
  },
  async close() {},
};

function posting(name: string, ats: string, title = "AI Engineer", location = "Remote") {
  const { id } = upsertPosting({ source: "favorite", sourceRef: `t:${name}:${Math.random()}`, company: `Co ${name}`, title, location, remote: true, url: null, applyUrl: `${fixtureUrl(name)}?n=${Math.random()}`, ats, board: null, atsJobId: null, description: "LLM work", postedAt: null });
  const resumeId = get<{ id: number }>("SELECT id FROM resumes WHERE is_default = 1")!.id;
  setPostingState(id, "queued", null, { resume_id: resumeId, mode: "dry_run", match_score: 90 });
  return id;
}

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  await seed();
  setPref("dry_run_until", "2000-01-01T00:00:00.000Z"); // dry-run window over: live runs may submit (C1 re-checks this)
  for (const [k, v] of Object.entries({ first_name: "Ada", last_name: "Lovelace", email: "a@example.com", phone: "555-0100", needs_sponsorship_now: "No", needs_sponsorship_future: "No", work_auth_us: "Yes" })) setAnswer(k, v);
});
afterAll(() => browser.close());

describe("applyPosting", { timeout: 90_000 }, () => {
  it("emits apply:outcome once for a dry run", async () => {
    const events: Array<{ postingId: number; result: string }> = [];
    const fn = (e: { postingId: number; result: string }) => events.push(e);
    coreEvents.on("apply:outcome", fn as never);
    try {
      const id = posting("greenhouse.html", "greenhouse");
      await applyPosting(id, { driver, mode: "dry_run" });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ accountId: 0, result: "dry_run_ok", postingId: id });
    } finally { coreEvents.off("apply:outcome", fn as never); }
  });

  it("dry run fills everything, screenshots, never submits", async () => {
    const id = posting("greenhouse.html", "greenhouse");
    const out = await applyPosting(id, { driver, mode: "dry_run" });
    expect(out.result).toBe("dry_run_ok");
    expect(getPosting(id)!.state).toBe("dry_run");
    const r = get<{ screenshot_path: string; ai_answers_json: string; fields_json: string }>("SELECT * FROM apply_runs WHERE id = ?", out.runId!)!;
    expect(fs.existsSync(r.screenshot_path)).toBe(true);
    expect(JSON.parse(r.ai_answers_json)[0].label).toBe("Why Acme?");
    expect(all("SELECT * FROM applications WHERE origin = 'auto_apply'")).toHaveLength(0);
    expect(adapterSpy.submit).not.toHaveBeenCalled();
    expect(all("SELECT * FROM apply_runs WHERE posting_id = ? AND result IN ('submitting','submitted')", id)).toHaveLength(0);
  });

  it("live submit creates a green card with origin auto_apply", async () => {
    const id = posting("lever.html", "lever", "Forward Deployed Engineer");
    setAnswer("city", "Denver, CO");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out).toMatchObject({ result: "submitted" });
    const app = get<{ status: string; origin: string; posting_id: number; role: string }>("SELECT * FROM applications WHERE id = ?", out.applicationId!)!;
    expect(app).toMatchObject({ status: "applied", origin: "auto_apply", posting_id: id, role: "Forward Deployed Engineer" });
    expect(getPosting(id)!.state).toBe("applied");
  });

  it("is idempotent: a submitted posting is never submitted again", async () => {
    const id = get<{ id: number }>("SELECT id FROM postings WHERE state = 'applied'")!.id;
    setPostingState(id, "queued");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out.result).toBe("skipped");
    expect(all("SELECT * FROM apply_runs WHERE posting_id = ? AND result = 'submitted'", id)).toHaveLength(1);
  });

  it("visible challenge → needs_you, nothing submitted", async () => {
    adapterSpy.submit.mockClear();
    const id = posting("challenge.html", "generic");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out).toMatchObject({ result: "needs_you" });
    expect(out.reason).toMatch(/verification/i);
    expect(adapterSpy.submit).not.toHaveBeenCalled();
    expect(all("SELECT * FROM apply_runs WHERE posting_id = ? AND result IN ('submitting','submitted')", id)).toHaveLength(0);
  });

  it("a throwing apply:outcome listener leaves the result unchanged", async () => {
    const bad = vi.fn(() => { throw new Error("listener bug"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    coreEvents.on("apply:outcome", bad);
    try {
      const id = posting("challenge.html", "generic");
      const out = await applyPosting(id, { driver, mode: "live" });
      expect(bad).toHaveBeenCalledTimes(1);
      expect(out.result).toBe("needs_you");
      expect(getPosting(id)!.state).toBe("needs_you");
    } finally { coreEvents.off("apply:outcome", bad); spy.mockRestore(); }
  });

  it("generic adapter on a local model fills but parks in Needs you", async () => {
    const id = posting("basic.html", "unknown");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out.result).toBe("needs_you");
    expect(out.reason).toMatch(/review/i);
  });

  it("a required field the answer bank can't fill → needs_you, nothing submitted (FillError)", async () => {
    setAnswer("city", "");
    try {
      const id = posting("lever.html", "lever", "Missing City Engineer");
      const out = await applyPosting(id, { driver, mode: "live" });
      expect(out.result).toBe("needs_you");
      expect(out.reason).toMatch(/Missing:|Couldn't fill:/);
      expect(getPosting(id)!.state).toBe("needs_you");
      expect(all("SELECT * FROM apply_runs WHERE posting_id = ? AND result IN ('submitted','submitting')", id)).toHaveLength(0);
      expect(all("SELECT * FROM applications WHERE posting_id = ?", id)).toHaveLength(0);
      const r = get<{ result: string; screenshot_path: string }>("SELECT * FROM apply_runs WHERE id = ?", out.runId!)!;
      expect(r.result).toBe("needs_you");
      expect(fs.existsSync(r.screenshot_path)).toBe(true);
    } finally {
      setAnswer("city", "Denver, CO");
    }
  });

  it("text-valued cover letter field does not crash the run", async () => {
    setPref("ai_free_text", "1");
    try {
      const id = posting("cover-text.html", "unknown");
      const out = await applyPosting(id, { driver, mode: "dry_run" });
      expect(["dry_run_ok", "needs_you"]).toContain(out.result);
      expect(out.result).not.toBe("failed");
      expect(JSON.parse(get<{ fields_json: string }>("SELECT fields_json FROM apply_runs WHERE id = ?", out.runId!)!.fields_json).values.some((v: { source: string }) => v.source === "cover_letter")).toBe(true);
    } finally {
      setPref("ai_free_text", "0");
    }
  });

  it("an error after the Submit click is check_manually, never failed/queued", async () => {
    adapterSpy.submit.mockClear();
    adapterSpy.override = { confirmed: async () => { throw new Error("boom"); } };
    try {
      const id = posting("lever.html", "lever", "Boom Engineer");
      const out = await applyPosting(id, { driver, mode: "live" });
      expect(out.result).toBe("check_manually");
      expect(out.reason).toMatch(/Error after Submit: boom/);
      expect(getPosting(id)!.state).toBe("check_manually");
      expect(adapterSpy.submit).toHaveBeenCalledTimes(1);
    } finally {
      adapterSpy.override = null;
    }
  });

  it("apply:outcome carries a sanitised reason; the stored reason is unchanged (P2 d)", async () => {
    const events: Array<{ reason: string }> = [];
    const fn = (e: { reason: string }) => events.push(e);
    coreEvents.on("apply:outcome", fn as never);
    adapterSpy.override = { confirmed: async () => { throw new Error("boom at /Users/alice/x for bob@example.com"); } };
    try {
      const id = posting("lever.html", "lever", "Leaky Engineer");
      const out = await applyPosting(id, { driver, mode: "live" });
      expect(out.reason).toContain("bob@example.com");
      expect(events.at(-1)!.reason).toBe("Error after Submit: boom at ~/x for [email]");
    } finally {
      coreEvents.off("apply:outcome", fn as never);
      adapterSpy.override = null;
    }
  });

  it("pre-submit screenshot is kept alongside the -after one", async () => {
    const id = posting("lever.html", "lever", "Shot Engineer");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out.result).toBe("submitted");
    const r = get<{ screenshot_path: string }>("SELECT screenshot_path FROM apply_runs WHERE id = ?", out.runId!)!;
    expect(r.screenshot_path).toMatch(/-after\.png$/);
    expect(fs.existsSync(r.screenshot_path.replace("-after", ""))).toBe(true);
  });

  it("redirect to a job board host → needs_you, nothing driven", async () => {
    expect(isBlockedHost("https://www.linkedin.com/jobs/view/1")).toBe(true);
    expect(isBlockedHost("https://uk.indeed.com/x")).toBe(true);
    expect(isBlockedHost("https://notlinkedin.com/x")).toBe(false);
    const id = posting("lever.html", "lever", "Board Engineer");
    run("UPDATE postings SET apply_url = ? WHERE id = ?", "https://www.linkedin.com/jobs/view/1", id);
    const boardDriver: BrowserDriver = {
      async newPage(): Promise<Page> {
        const page = await browser.newPage();
        await page.route("**/*", (r) => (r.request().url().startsWith("https://www.linkedin.com/") ? r.fulfill({ contentType: "text/html", body: "<html><body>board</body></html>" }) : r.abort()));
        return page;
      },
      async close() {},
    };
    adapterSpy.submit.mockClear();
    const out = await applyPosting(id, { driver: boardDriver, mode: "live" });
    expect(out).toMatchObject({ result: "needs_you", reason: "Redirected to a job board — apply manually" });
    expect(adapterSpy.submit).not.toHaveBeenCalled();
  });

  it("crash after Submit → check_manually, never retried (Review Focus #1)", () => {
    const id = posting("ashby.html", "ashby");
    run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(?, ?, 'live', 'submitting')", id, new Date().toISOString());
    expect(recoverInterruptedRuns()).toBe(1);
    expect(getPosting(id)!.state).toBe("check_manually");
  });

  it("refuses non-https URLs outside tests", async () => {
    process.env.JOB_HUNT_ALLOW_FILE_URLS = "0";
    const id = posting("ashby.html", "ashby");
    const out = await applyPosting(id, { driver, mode: "dry_run" });
    expect(out.result).toBe("failed");
    process.env.JOB_HUNT_ALLOW_FILE_URLS = "1";
  });

  it("C1: Pause pressed during filling → no submit; posting back to matched for re-gating", async () => {
    setPref("ai_free_text", "1");
    adapterSpy.submit.mockClear();
    llm.write.mockImplementationOnce(async () => {
      setPref("paused", "1"); // user hits Pause while the AI writes "Why Acme?"
      return "Because the work matches my RAG experience.";
    });
    try {
      const id = posting("greenhouse.html", "greenhouse", "Pause Engineer");
      const out = await applyPosting(id, { driver, mode: "live" });
      expect(out).toMatchObject({ result: "skipped", reason: "Paused before submit" });
      expect(adapterSpy.submit).not.toHaveBeenCalled();
      expect(getPosting(id)).toMatchObject({ state: "matched", state_reason: "Paused before submit" });
      expect(all("SELECT * FROM apply_runs WHERE posting_id = ? AND result IN ('submitting','submitted')", id)).toHaveLength(0);
      expect(get<{ result: string }>("SELECT result FROM apply_runs WHERE id = ?", out.runId!)!.result).toBe("skipped");
    } finally {
      setPref("paused", "0");
      setPref("ai_free_text", "0");
    }
  });

  it("C1: user skips the posting during filling → no submit, the user's state stays", async () => {
    setPref("ai_free_text", "1");
    adapterSpy.submit.mockClear();
    let id = 0;
    llm.write.mockImplementationOnce(async () => {
      setPostingState(id, "skipped", "Skipped by you");
      return "Because.";
    });
    try {
      id = posting("greenhouse.html", "greenhouse", "Skip Engineer");
      const out = await applyPosting(id, { driver, mode: "live" });
      expect(out).toMatchObject({ result: "skipped", reason: "Changed by you during the run" });
      expect(adapterSpy.submit).not.toHaveBeenCalled();
      expect(getPosting(id)).toMatchObject({ state: "skipped", state_reason: "Skipped by you" });
    } finally {
      setPref("ai_free_text", "0");
    }
  });

  it("C1: dry-run window re-opened during filling → dry_run_ok, no submit", async () => {
    setPref("ai_free_text", "1");
    adapterSpy.submit.mockClear();
    llm.write.mockImplementationOnce(async () => {
      setPref("dry_run_until", new Date(Date.now() + 86_400_000).toISOString());
      return "Because.";
    });
    try {
      const id = posting("greenhouse.html", "greenhouse", "Dry Engineer");
      const out = await applyPosting(id, { driver, mode: "live" });
      expect(out.result).toBe("dry_run_ok");
      expect(adapterSpy.submit).not.toHaveBeenCalled();
      expect(getPosting(id)!.state).toBe("dry_run");
    } finally {
      setPref("dry_run_until", "2000-01-01T00:00:00.000Z");
      setPref("ai_free_text", "0");
    }
  });

  it("C1: a non-submit outcome never overwrites a state the user set mid-run", async () => {
    setPref("ai_free_text", "1");
    setAnswer("phone", ""); // the run will end in needs_you
    let id = 0;
    llm.write.mockImplementationOnce(async () => {
      setPostingState(id, "skipped", "Skipped by you");
      return "Because.";
    });
    try {
      id = posting("greenhouse.html", "greenhouse", "Overwrite Engineer");
      const out = await applyPosting(id, { driver, mode: "live" });
      expect(out.result).toBe("needs_you");
      expect(getPosting(id)).toMatchObject({ state: "skipped", state_reason: "Skipped by you" });
    } finally {
      setAnswer("phone", "555-0100");
      setPref("ai_free_text", "0");
    }
  });

  it("M7: the generic adapter is needs_you even on Claude", async () => {
    llm.provider.mockReturnValue("claude");
    try {
      adapterSpy.submit.mockClear();
      const id = posting("basic.html", "unknown");
      const out = await applyPosting(id, { driver, mode: "live" });
      expect(out.result).toBe("needs_you");
      expect(out.reason).toMatch(/review/i);
      expect(adapterSpy.submit).not.toHaveBeenCalled();
    } finally {
      llm.provider.mockReturnValue("lmstudio");
    }
  });

  it("I2: a greenhouse page without #application-form → needs_you (no generic fallback)", async () => {
    const id = posting("greenhouse-noform.html", "greenhouse", "No Form Engineer");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out).toMatchObject({ result: "needs_you", reason: "No application form found on the page" });
  });

  it("I2: no submit button → needs_you, no submitting run", async () => {
    adapterSpy.submit.mockClear();
    const id = posting("lever-nosubmit.html", "lever", "No Button Engineer");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out).toMatchObject({ result: "needs_you", reason: "Submit button not found" });
    expect(adapterSpy.submit).not.toHaveBeenCalled();
    expect(all("SELECT * FROM apply_runs WHERE posting_id = ? AND result IN ('submitting','submitted')", id)).toHaveLength(0);
  });

  it("I2: expected ATS hosts only", () => {
    expect(isExpectedAtsHost("greenhouse", "https://boards.greenhouse.io/acme/jobs/1")).toBe(true);
    expect(isExpectedAtsHost("greenhouse", "https://job-boards.greenhouse.io/acme/jobs/1")).toBe(true);
    expect(isExpectedAtsHost("greenhouse", "https://job-boards.eu.greenhouse.io/acme/jobs/1")).toBe(true);
    expect(isExpectedAtsHost("greenhouse", "https://careers.acme.com/jobs?gh_jid=1")).toBe(false);
    expect(isExpectedAtsHost("greenhouse", "https://greenhouse.io.evil.com/x")).toBe(false);
    expect(isExpectedAtsHost("greenhouse", "http://boards.greenhouse.io/acme")).toBe(false);
    expect(isExpectedAtsHost("lever", "https://jobs.lever.co/acme/1/apply")).toBe(true);
    expect(isExpectedAtsHost("lever", "https://acme.com/apply")).toBe(false);
    expect(isExpectedAtsHost("ashby", "https://jobs.ashbyhq.com/acme/1/application")).toBe(true);
    expect(isExpectedAtsHost("ashby", "https://ashbyhq.com/acme")).toBe(false);
    expect(isExpectedAtsHost("ashby", "not a url")).toBe(false);
    expect(isExpectedAtsHost("generic", "https://anything.example")).toBe(true); // generic never submits (M7)
  });

  it("I2: an ATS posting that lands on the company site → needs_you, nothing filled", async () => {
    const id = posting("lever.html", "lever", "Company Site Engineer");
    run("UPDATE postings SET apply_url = ? WHERE id = ?", "https://careers.acme.example/apply/1", id);
    const html = fs.readFileSync(fixturePath("forms/lever.html"), "utf8");
    const siteDriver: BrowserDriver = {
      async newPage(): Promise<Page> {
        const page = await browser.newPage();
        await page.route("**/*", (r) => (r.request().url().startsWith("https://careers.acme.example/") ? r.fulfill({ contentType: "text/html", body: html }) : r.abort()));
        return page;
      },
      async close() {},
    };
    adapterSpy.submit.mockClear();
    const out = await applyPosting(id, { driver: siteDriver, mode: "live" });
    expect(out).toMatchObject({ result: "needs_you", reason: "Application form is on the company site — needs you" });
    expect(adapterSpy.submit).not.toHaveBeenCalled();
  });

  it("I1: a non-US posting sends eligibility to needs_you instead of US bank answers", async () => {
    adapterSpy.submit.mockClear();
    const id = posting("lever.html", "lever", "London Engineer", "London, UK");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out.result).toBe("needs_you");
    expect(out.reason).toContain("Eligibility for a non-US location — needs you");
    expect(adapterSpy.submit).not.toHaveBeenCalled();
  });

  it("M3: the per-posting work dir is removed after the run; screenshots stay", async () => {
    setPref("ai_free_text", "1");
    try {
      const id = posting("cover-text.html", "unknown");
      const out = await applyPosting(id, { driver, mode: "dry_run" });
      expect(fs.existsSync(path.join(dataDir(), "apply-tmp", String(id)))).toBe(false);
      const shot = get<{ screenshot_path: string }>("SELECT screenshot_path FROM apply_runs WHERE id = ?", out.runId!)!.screenshot_path;
      expect(fs.existsSync(shot)).toBe(true);
      // the cover letter text was captured for the review before the dir went away
      expect(get<{ ai_answers_json: string }>("SELECT ai_answers_json FROM apply_runs WHERE id = ?", out.runId!)!.ai_answers_json).toContain("Because");
    } finally {
      setPref("ai_free_text", "0");
    }
  });

  it("N2: a failing work-dir cleanup never replaces the outcome", async () => {
    const spy = vi.spyOn(fs, "rmSync").mockImplementationOnce(() => {
      throw new Error("EBUSY");
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    setPref("ai_free_text", "1");
    try {
      const id = posting("greenhouse.html", "greenhouse", "Cleanup Engineer");
      const out = await applyPosting(id, { driver, mode: "dry_run" });
      expect(out.result).toBe("dry_run_ok");
      expect(getPosting(id)!.state).toBe("dry_run");
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      err.mockRestore();
      setPref("ai_free_text", "0");
    }
  });
});
