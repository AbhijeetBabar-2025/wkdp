import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setAnswer } from "../../src/apply/answers";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-engine-agent-"));
  process.env.JOB_HUNT_ALLOW_FILE_URLS = "1";
});

// Local model by default: the agent then needs an injected model (tests never call a real AI).
const llm = vi.hoisted(() => ({ json: vi.fn(async () => ({ answers: [] })), write: vi.fn(async () => "x"), provider: vi.fn(() => "lmstudio") }));
vi.mock("../../src/llm", async (orig) => ({ ...(await orig<typeof import("../../src/llm")>()), ...llm }));

import { chromium, type Page } from "playwright";
import { agentGuideFor, applyPosting } from "../../src/apply/engine";
import { getPosting, setPostingState, upsertPosting } from "../../src/discovery/postings";
import { setPref } from "../../src/engine/prefs";
import { get } from "../../src/db";
import { AiLimitError, recordUsage, runCost } from "../../src/usage";
import { seed } from "../helpers/seed";
import { fixtureUrl } from "../helpers/browser";
import { fillsAgentForm, lastResult, reply, scripted, toolCall } from "../helpers/agent";
import type { BrowserDriver } from "../../src/browser/driver";

let browser: Awaited<ReturnType<typeof chromium.launch>>;
let pagesOpened = 0;
const driver: BrowserDriver = {
  async newPage(): Promise<Page> {
    pagesOpened++;
    const page = await browser.newPage();
    await page.route("**/*", (r) => (r.request().url().startsWith("file:") ? r.continue() : r.abort()));
    return page;
  },
  async close() {},
};

function posting(ats = "workable", extra: { board?: string; atsJobId?: string; after?: "error" | "quiet" } = {}) {
  const { id } = upsertPosting({ source: "company", sourceRef: `a:${Math.random()}`, company: "Acme", title: "AI Engineer", location: "Remote", remote: true, url: null, applyUrl: `${fixtureUrl("agent-form.html")}?n=${Math.random()}${extra.after ? `&after=${extra.after}` : ""}`, ats, board: extra.board ?? null, atsJobId: extra.atsJobId ?? null, description: "LLM work", postedAt: null });
  const resumeId = get<{ id: number }>("SELECT id FROM resumes WHERE is_default = 1")!.id;
  setPostingState(id, "queued", null, { resume_id: resumeId, mode: "dry_run", match_score: 90 });
  return id;
}
const runRow = (runId: number | null) => get<{ adapter: string; fields_json: string; ai_answers_json: string | null; screenshot_path: string | null; result: string; verdict: string | null; verdict_by: string | null; verdict_reason: string | null }>("SELECT * FROM apply_runs WHERE id = ?", runId)!;

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  await seed();
  setAnswer("email", "a@example.com"); // the address the scripted agent types (outputCheck only lets the candidate's own through)
  setPref("dry_run_until", "2000-01-01T00:00:00.000Z");
});
afterAll(() => browser.close());

describe("applyPosting with the apply agent", { timeout: 90_000 }, () => {
  it("uses the agent only for sites with a guide and no fixed adapter", () => {
    expect(agentGuideFor("workable")?.name).toBe("workable");
    expect(agentGuideFor("workday")?.name).toBe("workday");
    expect(agentGuideFor("icims")?.name).toBe("icims");
    expect(agentGuideFor("greenhouse")).toBeNull();
    expect(agentGuideFor("remotive")).toBeNull();
  });

  it("without AI set up the posting goes to Needs you, and no browser opens", async () => {
    const before = pagesOpened;
    const id = posting();
    const out = await applyPosting(id, { driver, mode: "dry_run" });
    expect(out).toMatchObject({ result: "needs_you", reason: expect.stringMatching(/needs AI set up/) });
    expect(pagesOpened).toBe(before);
    expect(runRow(out.runId).adapter).toBe("agent:workable");
  });

  it("a job gone from its board is skipped before a browser opens", async () => {
    const before = pagesOpened;
    const id = posting("workable", { board: "acme", atsJobId: "ABC123" });
    const fetcher = async () => new Response(JSON.stringify({ name: "Acme", jobs: [] }), { status: 200, headers: { "content-type": "application/json" } });
    const out = await applyPosting(id, { driver, mode: "dry_run", fetcher, agentModel: fillsAgentForm() });
    expect(out).toMatchObject({ result: "skipped", reason: "Posting is closed" });
    expect(getPosting(id)!.state).toBe("skipped");
    expect(pagesOpened).toBe(before);
  });

  it("dry run: the agent fills the form, the run records what it entered, nothing is submitted", async () => {
    const id = posting();
    const out = await applyPosting(id, { driver, mode: "dry_run", agentModel: fillsAgentForm() });
    expect(out).toMatchObject({ result: "dry_run_ok" });
    expect(getPosting(id)!.state).toBe("dry_run");
    const r = runRow(out.runId);
    const values = JSON.parse(r.fields_json).values;
    expect(values).toContainEqual({ label: "First name", source: "agent", value: "Ada" });
    expect(values).toContainEqual({ label: "Resume", source: "resume", value: expect.stringMatching(/^[^/]+$/) }); // the file name only, never the full path
    expect(JSON.parse(r.ai_answers_json!)).toEqual([{ label: "Why do you want to work at Acme?", value: "I build LLM products." }]);
    expect(r.screenshot_path).toBeTruthy();
  });

  it("live, agent submit off (the default): filled, then Needs you; nothing submitted", async () => {
    const id = posting();
    const out = await applyPosting(id, { driver, mode: "live", agentModel: fillsAgentForm() });
    expect(out).toMatchObject({ result: "needs_you", reason: expect.stringMatching(/Filled by the AI agent/) });
    expect(get("SELECT 1 AS x FROM applications WHERE posting_id = ?", id)).toBeUndefined();
  });

  it("live, agent submit on: the engine clicks the named control and confirms", async () => {
    setPref("agent_submit", "1");
    try {
      const id = posting();
      const out = await applyPosting(id, { driver, mode: "live", agentModel: fillsAgentForm() });
      expect(out).toMatchObject({ result: "submitted", reason: "Submitted and confirmed" });
      expect(out.applicationId).toBeTruthy();
      expect(getPosting(id)!.state).toBe("applied");
      expect(get<{ origin: string }>("SELECT origin FROM applications WHERE id = ?", out.applicationId!)!.origin).toBe("auto_apply");
      expect(runRow(out.runId)).toMatchObject({ verdict: "submitted", verdict_by: "page" });
    } finally {
      setPref("agent_submit", "0");
    }
  });

  describe("after Submit, when the page's confirmation isn't recognised", () => {
    const live = (after: "error" | "quiet", submission?: (p: { url: string; text: string }) => Promise<{ verdict: "submitted" | "rejected" | "unknown"; reason: string }>) =>
      applyPosting(posting("workable", { after }), { driver, mode: "live", agentModel: fillsAgentForm(), confirmWaitMs: 500, judges: submission ? { submission } : {} });
    beforeAll(() => setPref("agent_submit", "1"));
    afterAll(() => setPref("agent_submit", "0"));

    it("the AI check confirms it: submitted, and the reason says who decided", async () => {
      const seen: string[] = [];
      const out = await live("quiet", async (p) => (seen.push(p.text), { verdict: "submitted", reason: "It says the details are with the hiring team." }));
      expect(out).toMatchObject({ result: "submitted", reason: "Submitted — confirmed by the AI check: It says the details are with the hiring team." });
      expect(out.applicationId).toBeTruthy();
      expect(seen[0]).toMatch(/now with the hiring team/);
      expect(runRow(out.runId)).toMatchObject({ result: "submitted", verdict: "submitted", verdict_by: "ai" });
    });

    it("the AI check sees an error: Check manually with what the site said, never retried", async () => {
      const out = await live("error", async () => ({ verdict: "rejected", reason: "Phone number is required." }));
      expect(out).toMatchObject({ result: "check_manually", reason: "The site showed a problem after Submit: Phone number is required." });
      expect(get("SELECT 1 AS x FROM applications WHERE posting_id = (SELECT posting_id FROM apply_runs WHERE id = ?)", out.runId)).toBeUndefined();
      expect(runRow(out.runId)).toMatchObject({ verdict: "rejected", verdict_by: "ai" });
    });

    it("the AI check can't tell, or there's no AI: Check manually, as before", async () => {
      const unsure = await live("quiet", async () => ({ verdict: "unknown", reason: "No message either way." }));
      expect(unsure).toMatchObject({ result: "check_manually", reason: "No confirmation seen after Submit" });
      expect(runRow(unsure.runId)).toMatchObject({ verdict: "unknown", verdict_by: "ai", verdict_reason: "No message either way." });
      const noAi = await live("quiet");
      expect(noAi).toMatchObject({ result: "check_manually", reason: "No confirmation seen after Submit" });
      expect(runRow(noAi.runId)).toMatchObject({ verdict: "unknown", verdict_by: "none" });
    });

    it("a failing AI check is recorded and the run still ends in Check manually", async () => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const out = await live("quiet", async () => {
        throw new Error("rate limited");
      });
      expect(out).toMatchObject({ result: "check_manually", reason: "No confirmation seen after Submit" });
      expect(runRow(out.runId)).toMatchObject({ verdict: "unknown", verdict_by: "none", verdict_reason: expect.stringMatching(/AI check failed: rate limited/) });
      err.mockRestore();
    });
  });

  it("AI calls made during a run are counted against that run", async () => {
    const inner = fillsAgentForm();
    const counted = async (req: Parameters<typeof inner>[0]) => {
      recordUsage({ provider: "claude", model: "claude-opus-5-5", purpose: "agent", inputTokens: 1000, outputTokens: 100 });
      return inner(req);
    };
    const out = await applyPosting(posting(), { driver, mode: "dry_run", agentModel: counted });
    expect(runCost(out.runId!)).toMatchObject({ calls: inner.requests.length, cost: expect.closeTo(inner.requests.length * 0.006, 6) });
  });

  it("the monthly AI limit reached mid-run ends it in Needs you, saying why", async () => {
    let turns = 0;
    const model = async () => {
      if (++turns > 1) throw new AiLimitError(5, 5.01);
      return reply(toolCall("look", {}));
    };
    const id = posting();
    const out = await applyPosting(id, { driver, mode: "dry_run", agentModel: model });
    expect(out).toMatchObject({ result: "needs_you", reason: expect.stringMatching(/^Monthly AI limit reached during this run/) });
    expect(getPosting(id)!.state).toBe("needs_you");
  });

  it("the progress check reaches the agent", async () => {
    const progress = vi.fn(async () => ({ stuck: true, reason: "Typing into nothing." }));
    let k = 0;
    const typing = async () => reply(toolCall("fill", { ref: "9999", value: `x${k++}` }));
    const out = await applyPosting(posting(), { driver, mode: "dry_run", agentModel: typing, judges: { progress } });
    expect(out).toMatchObject({ result: "needs_you", reason: "AI agent couldn't finish: AI check: Typing into nothing." });
  });

  it("iCIMS: the agent fills the form on the page opened with in_iframe=1", async () => {
    const model = fillsAgentForm();
    const out = await applyPosting(posting("icims"), { driver, mode: "dry_run", agentModel: model });
    expect(out).toMatchObject({ result: "dry_run_ok" });
    expect(lastResult(model.requests[1])).toMatch(/^URL: file:.*agent-form\.html\?.*in_iframe=1/);
  });

  it("a sign-in wall goes to Needs you, asking the user to sign in once", async () => {
    const id = posting("workday");
    const model = scripted([() => reply(toolCall("finish_form", { status: "blocked", blocked_by: "login", summary: "Sign-in page.", submit_ref: "", missing: [] }))]);
    const out = await applyPosting(id, { driver, mode: "dry_run", agentModel: model });
    expect(out).toMatchObject({ result: "needs_you", reason: expect.stringMatching(/Sign in to workday once/) });
    expect(JSON.parse(runRow(out.runId).fields_json).agent).toEqual({ calls: 1, summary: "Sign-in page." });
  });

  it("missing answers are listed in the reason", async () => {
    const id = posting();
    const model = scripted([() => reply(toolCall("finish_form", { status: "blocked", blocked_by: "missing_info", summary: "x", submit_ref: "", missing: ["Licence number"] }))]);
    expect(await applyPosting(id, { driver, mode: "dry_run", agentModel: model })).toMatchObject({ result: "needs_you", reason: "Missing: Licence number" });
  });

  it("a page on another site never reaches the agent", async () => {
    const id = posting("recruitee");
    const model = fillsAgentForm();
    vi.stubEnv("JOB_HUNT_ALLOW_FILE_URLS", "0");
    try {
      // file: URLs are refused outright once the test flag is off.
      expect(await applyPosting(id, { driver, mode: "dry_run", agentModel: model })).toMatchObject({ result: "failed" });
    } finally {
      vi.unstubAllEnvs();
      process.env.JOB_HUNT_ALLOW_FILE_URLS = "1";
    }
    expect(model.requests).toHaveLength(0);
  });
});
