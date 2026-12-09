import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { currentAccount } from "../account";
import { coreConfig, dataDir } from "../config";
import { all, get, run } from "../db";
import { addEvent, createApplication } from "../applications";
import { candidateContext } from "../profile";
import { coreEvents, sanitizeError } from "../events";
import { getPref, isDryRun, isPaused } from "../engine/prefs";
import type { Fetcher } from "../net";
import type { BrowserDriver } from "../browser/driver";
import { getPosting, setPostingState, type PostingState } from "../discovery/postings";
import { getAnswers, seedAnswersFromProfile } from "./answers";
import { fillAll, pickAdapter, submit } from "./adapters";
import { FillError, hasVisibleChallenge, looksClosed } from "./dom";
import { planFill } from "./fill";
import { AUTO_APPLY_ATS } from "../ats/detect";
import { aiReady, agentModel as providerAgentModel } from "../llm";
import { AiLimitError, withUsageTag } from "../usage";
import { agentConfirmed, runAgent, type AgentContext, type AgentModel, type AgentResult } from "./agent";
import { judgeProgress, judgeSubmission, type SubmissionVerdict } from "./verdict";
import { guideFor, guideHostAllowed, guideOpenUrl, type Guide } from "./guides";
import { stillOpen } from "./liveness";

export const screenshotDir = () => path.join(dataDir(), "screenshots");
const workRoot = () => path.join(dataDir(), "apply-tmp");

export type ApplyResult = "submitted" | "dry_run_ok" | "needs_you" | "failed" | "check_manually" | "skipped";
export type ApplyOutcome = { result: ApplyResult; reason: string; runId: number | null; applicationId?: number };

const STATE_FOR: Record<ApplyResult, PostingState> = {
  submitted: "applied",
  dry_run_ok: "dry_run",
  needs_you: "needs_you",
  check_manually: "check_manually",
  skipped: "skipped",
  failed: "queued", // retried once by the pipeline, then skipped
};

/** Leftover 'submitting' runs mean the process died after clicking Submit. Never retry those. */
export function recoverInterruptedRuns(): number {
  const rows = all<{ id: number; posting_id: number }>("SELECT id, posting_id FROM apply_runs WHERE result = 'submitting'");
  for (const r of rows) {
    run("UPDATE apply_runs SET result = 'check_manually', reason = 'Interrupted after Submit', finished_at = ? WHERE id = ?", new Date().toISOString(), r.id);
    setPostingState(r.posting_id, "check_manually", "Interrupted after Submit — check the employer's site");
  }
  return rows.length;
}

async function screenshot(page: Page, postingId: number, runId: number, suffix = ""): Promise<string | null> {
  try {
    const dir = screenshotDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `posting-${postingId}-run-${runId}${suffix}.png`);
    await page.screenshot({ path: file, fullPage: true });
    return file;
  } catch {
    return null;
  }
}

function urlAllowed(url: string): boolean {
  if (url.startsWith("https://")) return true;
  return url.startsWith("file://") && coreConfig().flags.allowFileUrls;
}

const BLOCKED_HOSTS = ["linkedin.com", "indeed.com"];

/** Job boards forbid automation; never drive them. */
export function isBlockedHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`));
  } catch {
    return false;
  }
}

const ATS_HOSTS: Record<string, (host: string) => boolean> = {
  greenhouse: (h) => h === "boards.greenhouse.io" || h === "job-boards.greenhouse.io" || h.endsWith(".greenhouse.io"),
  lever: (h) => h === "jobs.lever.co",
  ashby: (h) => h === "jobs.ashbyhq.com",
};

/**
 * I2: after navigation, a Greenhouse/Lever/Ashby posting must still be on that ATS's own https host.
 * Company-site embeds and other redirects go to needs_you. Other adapters are not host-checked (generic never submits).
 */
export function isExpectedAtsHost(ats: string, url: string): boolean {
  if (!Object.hasOwn(ATS_HOSTS, ats)) return true;
  try {
    const u = new URL(url);
    if (u.protocol === "file:") return coreConfig().flags.allowFileUrls; // offline test fixtures only
    return u.protocol === "https:" && ATS_HOSTS[ats](u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Why a blocked agent run needs the user, in the words the Needs you list shows. */
function agentBlockedReason(r: Extract<AgentResult, { status: "blocked" }>, guide: Guide): { result: ApplyResult; reason: string } {
  switch (r.blockedBy) {
    case "login":
      return { result: "needs_you", reason: `Sign in to ${guide.name} once in the app's browser, then queue it again (the AI agent never creates accounts)` };
    case "captcha":
      return { result: "needs_you", reason: "Verification required (CAPTCHA)" };
    case "closed":
      return { result: "skipped", reason: "Posting is closed" };
    case "missing_info":
      return { result: "needs_you", reason: `Missing: ${r.missing.length ? r.missing.join("; ") : r.summary}` };
    case "held_text":
      return { result: "needs_you", reason: `AI answer held back, check it yourself: ${r.summary}` };
    case "left_site":
      return { result: "needs_you", reason: `AI agent stopped: ${r.summary}` };
    default:
      return { result: "needs_you", reason: `AI agent couldn't finish: ${r.summary}` };
  }
}

/** The site's confirmation wasn't seen: ask the AI check, when there is one. Its failure is logged and reads as "unknown". */
async function submissionVerdict(page: Page, judges: Judges, p: { company: string; title: string }, tagged: <T>(fn: () => Promise<T>) => Promise<T>): Promise<Verdict> {
  if (!judges.submission) return { verdict: "unknown", by: "none", reason: "No AI check set up" };
  const ask = judges.submission;
  try {
    const text = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "");
    const v = await tagged(() => ask({ url: page.url(), text, company: p.company, title: p.title }));
    return { verdict: v.verdict, by: "ai", reason: v.reason };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[engine] AI check after Submit failed: ${msg}`);
    return { verdict: "unknown", by: "none", reason: `AI check failed: ${msg}` };
  }
}

/** Sites without a fixed adapter but with a site guide are filled by the apply agent. */
export function agentGuideFor(ats: string): Guide | null {
  return AUTO_APPLY_ATS.includes(ats) ? null : guideFor(ats);
}

/** The AI checks around a run. Left out, they're used whenever AI is set up; tests pass their own (or none). */
export type Judges = {
  submission?: (p: { url: string; text: string; company: string; title: string }) => Promise<SubmissionVerdict>;
  progress?: AgentContext["judge"];
};
type Verdict = { verdict: SubmissionVerdict["verdict"]; by: "page" | "ai" | "none"; reason: string };

type Filled = {
  fields: { label: string; source: string; value: string | string[] }[];
  ai: { label: string; value: string | string[] }[];
  shot: string | null;
  submitSelector: string;
  confirmed: (page: Page) => Promise<boolean>;
};

export async function applyPosting(
  postingId: number,
  opts: { driver: BrowserDriver; mode: "dry_run" | "live"; fetcher?: Fetcher; agentModel?: AgentModel; judges?: Judges; confirmWaitMs?: number },
): Promise<ApplyOutcome> {
  const p = getPosting(postingId);
  if (!p) throw new Error(`Posting ${postingId} not found`);

  // Idempotency: once submitted (or possibly submitted), never again.
  const prior = get<{ result: string }>("SELECT result FROM apply_runs WHERE posting_id = ? AND result IN ('submitted','submitting','check_manually') LIMIT 1", postingId);
  if (prior) {
    setPostingState(postingId, prior.result === "submitted" ? "applied" : "check_manually", "Already attempted");
    return { result: "skipped", reason: "Already attempted", runId: null };
  }

  const adapter = pickAdapter(p.ats);
  const guide = agentGuideFor(p.ats);
  const via = guide ? `agent:${guide.name}` : adapter.name;
  const runId = run("INSERT INTO apply_runs(posting_id, started_at, adapter, mode) VALUES(?, ?, ?, ?)", postingId, new Date().toISOString(), via, opts.mode);
  /** `postingState`: override the posting state for this result; null leaves the posting untouched (the user changed it). */
  const finish = (outcome: Omit<ApplyOutcome, "runId">, extra: { fields?: unknown; ai?: unknown; shot?: string | null; postingState?: PostingState | null; verdict?: Verdict } = {}): ApplyOutcome => {
    run(
      "UPDATE apply_runs SET result = ?, reason = ?, finished_at = ?, fields_json = COALESCE(?, fields_json), ai_answers_json = COALESCE(?, ai_answers_json), screenshot_path = COALESCE(?, screenshot_path), verdict = COALESCE(?, verdict), verdict_by = COALESCE(?, verdict_by), verdict_reason = COALESCE(?, verdict_reason) WHERE id = ?",
      outcome.result,
      outcome.reason,
      new Date().toISOString(),
      extra.fields ? JSON.stringify(extra.fields) : null,
      extra.ai ? JSON.stringify(extra.ai) : null,
      extra.shot ?? null,
      extra.verdict?.verdict ?? null,
      extra.verdict?.by ?? null,
      extra.verdict?.reason ?? null,
      runId,
    );
    // C1: a posting the user moved off "queued" mid-run keeps the user's state. Possible submissions are always recorded.
    const userChanged = getPosting(postingId)?.state !== "queued" && outcome.result !== "submitted" && outcome.result !== "check_manually";
    if (extra.postingState !== null && !userChanged) setPostingState(postingId, extra.postingState ?? STATE_FOR[outcome.result], outcome.reason);
    // Listeners show this outside the app (OS notifications): the event carries a sanitised reason.
    coreEvents.emit("apply:outcome", { accountId: currentAccount().id, postingId, company: p.company, title: p.title, result: outcome.result, reason: sanitizeError(outcome.reason) });
    return { ...outcome, runId };
  };

  if (!p.apply_url || !urlAllowed(p.apply_url)) return finish({ result: "failed", reason: "Apply URL is missing or not https" });
  const resume = p.resume_id ? get<{ path: string }>("SELECT path FROM resumes WHERE id = ?", p.resume_id) : undefined;
  if (!resume || !fs.existsSync(resume.path)) return finish({ result: "needs_you", reason: "No resume file selected for this job" });
  const agentModel: AgentModel | null = guide ? (opts.agentModel ?? (await providerAgentModel())) : null;
  if (guide && !agentModel) return finish({ result: "needs_you", reason: `Apply on the company site: the AI agent for ${guide.name} needs AI set up (Claude: an API key or \`ant auth login\`; or LM Studio)` });
  const judges: Judges = opts.judges ?? ((await aiReady()) ? { submission: judgeSubmission, progress: judgeProgress } : {});
  // Every AI call from here on counts against this run.
  const tagged = <T>(fn: () => Promise<T>) => withUsageTag({ runId }, fn);
  // One HTTP request before a browser opens: a job gone from its board is closed.
  if (guide && (await stillOpen(p, opts.fetcher)) === "closed") return finish({ result: "skipped", reason: "Posting is closed" });

  let page: Page | null = null;
  let submittingRecorded = false;
  const workDir = path.join(workRoot(), String(postingId));
  try {
    page = await opts.driver.newPage();
    const res = await page.goto(guide ? guideOpenUrl(guide, p.apply_url) : p.apply_url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    if (isBlockedHost(page.url())) return finish({ result: "needs_you", reason: "Redirected to a job board — apply manually" });
    if (guide ? !guideHostAllowed(guide, page.url()) : !isExpectedAtsHost(adapter.name, page.url())) return finish({ result: "needs_you", reason: "Application form is on the company site — needs you" });
    if ((res && res.status() === 404) || (await looksClosed(page))) return finish({ result: "skipped", reason: "Posting is closed" });
    if (await hasVisibleChallenge(page)) return finish({ result: "needs_you", reason: "Verification required (CAPTCHA)" }, { shot: await screenshot(page, postingId, runId) });

    let filled: Filled;
    if (guide && agentModel) {
      seedAnswersFromProfile();
      const pg = page;
      const r = await tagged(() => runAgent(pg, { guide, job: { company: p.company, title: p.title, description: p.description ?? "" }, candidate: candidateContext(), answers: getAnswers(), resumePath: resume.path, judge: judges.progress }, agentModel));
      const shot = await screenshot(page, postingId, runId);
      const fields = r.filled.map((f) => ({ label: f.label, source: f.source, value: f.source === "resume" ? path.basename(f.value) : f.value }));
      const ai = r.filled.filter((f) => f.source === "ai_text").map((f) => ({ label: f.label, value: f.value }));
      if (r.status === "blocked") return finish(agentBlockedReason(r, guide), { fields: { values: fields, missing: r.missing, agent: { calls: r.calls, summary: r.summary } }, ai, shot });
      const submitSelector = `[data-wu-ref="${r.submitRef}"]`;
      filled = { fields, ai, shot, submitSelector, confirmed: (pg) => agentConfirmed(pg, guide, submitSelector) };
    } else {
      const schema = await adapter.readForm(page, { board: p.board, ats_job_id: p.ats_job_id }, opts.fetcher);
      if (!schema.fields.length) return finish({ result: "needs_you", reason: "No application form found on the page" });

      seedAnswersFromProfile();
      const plan = await tagged(() => planFill(schema, {
        answers: getAnswers(),
        resumePath: resume.path,
        job: { company: p.company, title: p.title, description: p.description ?? "" },
        candidate: candidateContext(),
        aiFreeText: getPref("ai_free_text") === "1",
        workDir,
        jobLocation: p.location ?? "",
        source: p.source,
      }));
      // A cover_letter value is either a file we wrote in workDir or the letter text itself.
      const root = path.resolve(workDir) + path.sep;
      const isWorkFile = (v: string | string[]) => typeof v === "string" && path.resolve(v).startsWith(root) && fs.existsSync(v);
      const fields = plan.values.map((v) => ({ label: v.label, source: v.source, value: v.source === "resume" || (v.source === "cover_letter" && isWorkFile(v.value)) ? path.basename(String(v.value)) : v.value }));
      const ai = plan.values.filter((v) => v.source === "ai_text" || v.source === "cover_letter").map((v) => ({ label: v.label, value: v.source === "cover_letter" && isWorkFile(v.value) ? fs.readFileSync(String(v.value), "utf8") : v.value }));
      const missing = () => `Missing: ${plan.unknown.map((u) => `${u.label} (${u.reason})`).join("; ")}`;

      try {
        await fillAll(page, schema, plan.values);
      } catch (err) {
        if (!(err instanceof FillError)) throw err;
        const shot = await screenshot(page, postingId, runId);
        return finish({ result: "needs_you", reason: plan.unknown.length ? missing() : `Couldn't fill: ${err.message}` }, { fields: { values: fields, unknown: plan.unknown }, ai, shot });
      }
      const shot = await screenshot(page, postingId, runId);

      if (plan.unknown.length) {
        return finish({ result: "needs_you", reason: missing() }, { fields: { values: fields, unknown: plan.unknown }, ai, shot });
      }
      // M7: unknown sites are never submitted in M1, whatever the AI provider.
      if (adapter.name === "generic") {
        return finish({ result: "needs_you", reason: "Unknown site — review the AI-filled form before submitting" }, { fields: { values: fields }, ai, shot });
      }
      filled = { fields, ai, shot, submitSelector: schema.submitSelector, confirmed: (pg) => adapter.confirmed(pg) };
    }
    const { fields, ai, shot } = filled;
    if ((await page.locator(filled.submitSelector).count()) === 0) {
      return finish({ result: "needs_you", reason: "Submit button not found" }, { fields: { values: fields }, ai, shot });
    }
    if (opts.mode !== "live") return finish({ result: "dry_run_ok", reason: "Dry run — everything filled, not submitted" }, { fields: { values: fields }, ai, shot });
    if (await hasVisibleChallenge(page)) return finish({ result: "needs_you", reason: "Verification required (CAPTCHA)" }, { fields: { values: fields }, ai, shot });

    // C1: filling takes a while. Re-read what the user may have changed meanwhile, synchronously, right before the click.
    // The user's own state change wins and is never overwritten.
    if (getPosting(postingId)?.state !== "queued") return finish({ result: "skipped", reason: "Changed by you during the run" }, { fields: { values: fields }, ai, shot, postingState: null });
    if (isPaused()) return finish({ result: "skipped", reason: "Paused before submit" }, { fields: { values: fields }, ai, shot, postingState: "matched" });
    if (isDryRun()) return finish({ result: "dry_run_ok", reason: "Dry run — everything filled, not submitted" }, { fields: { values: fields }, ai, shot });
    // The agent submits only when the user has allowed it; otherwise the filled form waits for them.
    if (guide && getPref("agent_submit") !== "1") return finish({ result: "needs_you", reason: "Filled by the AI agent — review and submit it on the site (or allow the agent to submit in Settings)" }, { fields: { values: fields }, ai, shot });

    // From here on, any problem means "maybe submitted" → check_manually, never retried.
    submittingRecorded = true;
    run("UPDATE apply_runs SET result = 'submitting', fields_json = ?, ai_answers_json = ?, screenshot_path = ? WHERE id = ?", JSON.stringify({ values: fields }), JSON.stringify(ai), shot, runId);
    try {
      await submit(page, { fields: [], submitSelector: filled.submitSelector });
      const deadline = Date.now() + (opts.confirmWaitMs ?? 20_000);
      let ok = false;
      while (Date.now() < deadline && !(ok = await filled.confirmed(page))) await page.waitForTimeout(Math.min(1000, opts.confirmWaitMs ?? 1000));
      const after = await screenshot(page, postingId, runId, "-after");
      let verdict: Verdict = { verdict: "submitted", by: "page", reason: "The site's confirmation message" };
      if (!ok) {
        if (await hasVisibleChallenge(page)) {
          const reason = "Verification challenge after Submit";
          return finish({ result: "check_manually", reason }, { shot: after, verdict: { verdict: "unknown", by: "none", reason } });
        }
        verdict = await submissionVerdict(page, judges, p, tagged);
        if (verdict.verdict === "rejected") return finish({ result: "check_manually", reason: `The site showed a problem after Submit: ${verdict.reason}` }, { shot: after, verdict });
        if (verdict.verdict !== "submitted") return finish({ result: "check_manually", reason: "No confirmation seen after Submit" }, { shot: after, verdict });
      }
      const applicationId = createApplication({ company: p.company, role: p.title, status: "applied", source: "auto", url: p.url ?? p.apply_url, jd_text: p.description });
      run("UPDATE applications SET origin = 'auto_apply', posting_id = ? WHERE id = ?", postingId, applicationId);
      addEvent(applicationId, "ai", "Auto-applied 🤖", `${via} · ${fields.length} fields${ai.length ? ` · ${ai.length} AI-written answers` : ""}`);
      const reason = verdict.by === "ai" ? `Submitted — confirmed by the AI check: ${verdict.reason}` : "Submitted and confirmed";
      return { ...finish({ result: "submitted", reason }, { shot: after, verdict }), applicationId };
    } catch (err) {
      return finish({ result: "check_manually", reason: `Error after Submit: ${err instanceof Error ? err.message : String(err)}` });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // After the click the application may exist: never downgrade to "failed" (which re-queues).
    if (submittingRecorded) return finish({ result: "check_manually", reason: `Error after Submit: ${msg}` });
    // Not a failure of this job: it's ready to go again once the limit is raised or the month turns.
    if (err instanceof AiLimitError) return finish({ result: "needs_you", reason: `Monthly AI limit reached during this run: raise it in Settings → AI usage, then queue it again` });
    return finish({ result: "failed", reason: msg });
  } finally {
    await page?.close().catch(() => {});
    // M3: generated cover letters etc. live only for the run; screenshots are kept.
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch (err) {
      // N2: cleanup must never replace the run's outcome.
      console.error(`[engine] couldn't remove ${workDir}:`, err instanceof Error ? err.message : err);
    }
  }
}
