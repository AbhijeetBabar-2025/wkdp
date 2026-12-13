import { currentAccount } from "../account";
import { withApplySlot } from "../applySlot";
import { accountStopping, untilAccountStopping } from "../background";
import { all, get, run } from "../db";
import { watchFavorites } from "../discovery/favorites";
import { ingestFeeds } from "../discovery/feeds";
import { watchCompanies } from "../discovery/companies";
import { hydrateDescription } from "../ats/boards";
import { canAutoApply } from "../ats/detect";
import { currentPlan, rankTitles, type TitleRank } from "../match/titleRank";
import { getPosting, listPostings, setPostingState, type Posting } from "../discovery/postings";
import { loadPrefs, prefilter } from "../match/prefilter";
import { appliedToday, gate, gateInputFor, startOfLocalDay } from "../match/gate";
import { matchPosting } from "../match/matcher";
import { applyPosting, recoverInterruptedRuns, type ApplyOutcome } from "../apply/engine";
import { launchDriver, type BrowserDriver } from "../browser/driver";
import { ensureDryRunWindow, isPaused, prefNum } from "./prefs";
import { provider } from "../llm";
import { refreshAiChoice } from "../localAi";
import { termsAccepted } from "../terms";
import { siteAtLimit } from "./pacing";
import { AiLimitError, aiLimitReached } from "../usage";
import { pruneOldRuns } from "./retention";

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref());
const politePause = () => 30_000 + Math.floor(Math.random() * 60_000); // 30–90 s

function applyGate(id: number, score: number) {
  const p = getPosting(id)!;
  const d = gate(gateInputFor(p, score));
  if ((d.action === "apply" || d.action === "dry_run") && !canAutoApply(p.ats)) {
    // Phase 1: listed and scored, but there's no adapter for this site yet.
    setPostingState(id, "needs_you", `Apply on the company site: no auto-apply for ${p.ats} yet`);
    return "needs_you";
  }
  if (d.action === "apply" || d.action === "dry_run") setPostingState(id, "queued", null, { mode: d.action === "apply" ? "live" : "dry_run" });
  else if (d.action === "skip") setPostingState(id, "skipped", d.reason);
  else setPostingState(id, "matched", d.reason);
  return d.action;
}

function recordFailure(id: number, reason: string) {
  if (getPosting(id)?.state !== "queued") return; // the user changed it during the run: their choice stands
  const failures = get<{ n: number }>("SELECT COUNT(*) n FROM apply_runs WHERE posting_id = ? AND result = 'failed'", id)!.n;
  if (failures >= 2) setPostingState(id, "skipped", `Failed twice: ${reason}`);
  else setPostingState(id, "matched", `Retrying next cycle: ${reason}`);
}

const OUTAGE = /fetch failed|econnrefused|econnreset|enotfound|etimedout|eai_again|und_err|socket hang up|aborterror|aborted|timed? ?out|timeout|overloaded|rate.?limit|too many requests|service unavailable|bad gateway|gateway timeout|internal server error|\b(429|5\d\d)\b/i;

/** N1: the model/server is unreachable or overloaded — not the posting's fault, so it must not count against it. */
export function isOutageError(err: unknown): boolean {
  const parts: string[] = [];
  for (let e: unknown = err, depth = 0; e && depth < 4; depth++) {
    if (typeof e !== "object") {
      parts.push(String(e));
      break;
    }
    const o = e as { name?: unknown; message?: unknown; code?: unknown; status?: unknown; cause?: unknown };
    const status = Number(o.status);
    if (status === 429 || (status >= 500 && status < 600)) return true;
    parts.push(String(o.name ?? ""), String(o.message ?? ""), String(o.code ?? ""));
    e = o.cause;
  }
  return OUTAGE.test(parts.join(" "));
}

const PREFILTER_BATCH = 500;
const KEYWORD_MISS = "None of your keywords appear";

export async function runMatching(limit = 20) {
  const r = { filtered: 0, queued: 0, skipped: 0, held: 0, needsYou: 0, errors: 0 };
  const count = (a: string) => (a === "skip" ? r.skipped++ : a === "hold" ? r.held++ : a === "needs_you" ? r.needsYou++ : r.queued++);
  const prefs = loadPrefs();

  // Re-gate postings held earlier (paused / daily cap).
  for (const p of listPostings("matched")) if (p.match_score !== null) count(applyGate(p.id, p.match_score));

  const acct = currentAccount().id;
  const pf = (p: Posting) => prefilter({ title: p.title, company: p.company, location: p.location, remote: !!p.remote, description: p.description, postedAt: p.posted_at }, prefs);
  // Cheap rules on every new posting first; AI matching then goes to the best-ranked titles.
  const passed: Posting[] = [];
  for (const p of listPostings("new", PREFILTER_BATCH)) {
    if (!p.apply_url) {
      setPostingState(p.id, "skipped", "No company application page");
      r.skipped++;
      continue;
    }
    // A missing description (SmartRecruiters lists) can't fail the keyword rule yet: it's fetched below.
    const f = pf(p);
    if (!f.pass && !(f.reason === KEYWORD_MISS && !p.description)) {
      setPostingState(p.id, "filtered", f.reason);
      r.filtered++;
      continue;
    }
    passed.push(p);
  }
  const ranks = rankTitles(passed.map((p) => p.title), currentPlan());
  const ranked = passed.map((p, i) => ({ p, rank: ranks[i] })).sort((a, b) => b.rank.score - a.rank.score);

  for (const { p, rank } of ranked.slice(0, limit)) {
    if (accountStopping(acct)) break; // signed out: the rest stay new for the next start
    try {
      if (!p.description) {
        const d = await hydrateDescription(p);
        if (d) {
          run("UPDATE postings SET description = ? WHERE id = ?", d, p.id);
          p.description = d;
        }
        const f = pf(p); // the keyword rule, now with the description (or without one to fetch)
        if (!f.pass) {
          setPostingState(p.id, "filtered", f.reason);
          r.filtered++;
          continue;
        }
      }
      const m = await matchPosting({ company: p.company, title: p.title, description: p.description });
      setPostingState(p.id, "matched", null, { match_score: m.score, match_json: JSON.stringify({ ...m, titleRank: rank satisfies TitleRank }), resume_id: m.resumeId });
      run("UPDATE postings SET match_attempts = 0 WHERE id = ?", p.id);
      count(applyGate(p.id, m.score));
    } catch (err) {
      r.errors++;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[engine] match failed for posting ${p.id}:`, msg);
      // N1: an outage stops this tick's batch; the remaining postings stay new and nothing is counted against them.
      // The monthly AI limit is the same: the postings wait for next month or a higher limit.
      if (isOutageError(err) || err instanceof AiLimitError) break;
      // I3: a posting the model can't score is retried once, then dropped so it can't block the batch forever.
      run("UPDATE postings SET match_attempts = match_attempts + 1 WHERE id = ?", p.id);
      const attempts = get<{ n: number }>("SELECT match_attempts n FROM postings WHERE id = ?", p.id)!.n;
      if (attempts >= 2) {
        setPostingState(p.id, "skipped", `Match failed twice: ${msg}`);
        r.skipped++;
      }
    }
  }
  return r;
}

export async function drainQueue(opts: { driver?: BrowserDriver; max?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<ApplyOutcome[]> {
  const sleep = opts.sleep ?? sleepMs;
  const outcomes: ApplyOutcome[] = [];
  const stopping = () => accountStopping(currentAccount().id); // this account signed out: start nothing new
  for (let i = 0; i < (opts.max ?? 50); i++) {
    if (stopping()) break;
    if (submitHeld()) break;
    // The best-scored queued job whose site still has room this hour; the others stay queued.
    const next = listPostings("queued", 200).find((p) => !siteAtLimit(p.apply_url));
    if (!next) break;
    // Re-gate right before applying: caps, pause and mode may have changed since queueing.
    let action = applyGate(next.id, next.match_score ?? 0);
    if (action === "skip" || action === "hold") continue;
    let mode: "live" | "dry_run" = action === "apply" ? "live" : "dry_run";
    // One Playwright apply at a time across every account, held per posting so another account's
    // queue (and a sign-out waiting on it) never waits for this whole queue. A launch failure propagates.
    const r = await withApplySlot(async (): Promise<{ stopped: true } | { held: true } | { skipped: true } | { out: ApplyOutcome } | { err: unknown }> => {
      if (stopping()) return { stopped: true }; // signed out while waiting for the slot: release it unused
      // The wait can be another account's whole apply: Pause, the daily cap and the gate are re-checked now.
      if (submitHeld() || siteAtLimit(next.apply_url)) return { held: true }; // stays queued
      action = applyGate(next.id, next.match_score ?? 0);
      if (action === "skip" || action === "hold") return { skipped: true };
      mode = action === "apply" ? "live" : "dry_run";
      const driver = opts.driver ?? (await launchDriver());
      try {
        return { out: await applyPosting(next.id, { driver, mode }) };
      } catch (err) {
        return { err };
      } finally {
        if (!opts.driver) await driver.close().catch(() => {}); // an injected driver belongs to the caller
      }
    });
    if ("stopped" in r || "held" in r) break;
    if ("skipped" in r) continue;
    if ("err" in r) {
      const reason = r.err instanceof Error ? r.err.message : String(r.err);
      console.error(`[engine] apply threw for posting ${next.id}:`, reason);
      // A throw may leave a started run open; count it as a failure so the head of the queue moves on.
      run("INSERT INTO apply_runs(posting_id, started_at, finished_at, mode, result, reason) VALUES(?, ?, ?, ?, 'failed', ?)", next.id, new Date().toISOString(), new Date().toISOString(), mode, reason);
      recordFailure(next.id, reason);
      continue;
    }
    outcomes.push(r.out);
    if (r.out.result === "failed") recordFailure(next.id, r.out.reason);
    if (stopping()) break;
    // The pause ends early when the account signs out, so its stop doesn't wait out 30–90 s.
    if (listPostings("queued", 1).length && !isPaused()) await Promise.race([sleep(politePause()), untilAccountStopping(currentAccount().id)]);
  }
  return outcomes;
}

/** Nothing is submitted while paused, before the usage notice is accepted, at the daily cap, or at the AI limit. */
function submitHeld(): boolean {
  return isPaused() || !termsAccepted() || appliedToday() >= prefNum("daily_cap") || aiLimitHolds();
}

/** Applying uses Claude (the agent, free-text answers, checks): the queue waits while this month's limit is reached. A local model is free. */
export function aiLimitHolds(): boolean {
  return provider() === "claude" && aiLimitReached();
}

export function todayDigest(now = new Date()): Record<string, number> {
  const rows = all<{ result: string; n: number }>("SELECT result, COUNT(*) n FROM apply_runs WHERE started_at >= ? GROUP BY result", startOfLocalDay(now).toISOString());
  return Object.fromEntries(rows.map((r) => [r.result, r.n]));
}

const g = globalThis as unknown as { __jhEngineRunning?: Set<number> };

/** Start-of-tick safety steps: settle interrupted submits, and make sure the 7-day dry-run window exists (I4). */
export function prepareTick() {
  recoverInterruptedRuns();
  ensureDryRunWindow();
  pruneOldRuns();
}

/** One full cycle for the current account: discover → match → apply. Never overlaps itself for the same account. */
export async function engineTick() {
  const running = (g.__jhEngineRunning ??= new Set<number>());
  const id = currentAccount().id;
  if (running.has(id)) return;
  running.add(id);
  try {
    prepareTick();
    await refreshAiChoice(); // a local model or Claude sign-in may have appeared or gone since the last cycle
    await watchFavorites();
    await ingestFeeds();
    await watchCompanies();
    await runMatching();
    await drainQueue();
  } finally {
    running.delete(id);
  }
}
