import { currentAccount } from "./account";
import { accountStopping } from "./background";
import { all, get, getSetting, run, setSetting } from "./db";
import { classifyEmail, type Classification } from "./classify";
import { getMessage, gmailAccount, searchJobMessageIds, type ParsedMessage } from "./gmail";
import { addEvent, createApplication, getApplication, setStatus, touch } from "./applications";
import { pickMatch, type MatchCandidate } from "./match";
import { initialStatus, nextStatus, type EmailType } from "./status";
import { draftReply } from "./drafts";
import { aiReady, aiSetupHint } from "./llm";
import { AiLimitError } from "./usage";
import { ingestAlert, isJobAlert } from "./discovery/alerts";

const FIRST_SYNC_LOOKBACK_DAYS = 60;
const MAX_PER_SYNC = 150; // emails classified per run; a backlog continues on the next run
const MAX_IDS = 3000; // message ids listed per search (cheap)

export type SyncResult = { scanned: number; remaining: number; classified: number; alertJobs: number; created: number; updated: number; drafts: number; review: number; errors: string[] };

const globalForSync = globalThis as unknown as { __jobHuntSyncing?: Map<number, Promise<SyncResult>> };

/** Runs one sync for the current account; concurrent callers for the same account share the in-flight run. */
export function syncNow(): Promise<SyncResult> {
  const locks = (globalForSync.__jobHuntSyncing ??= new Map<number, Promise<SyncResult>>());
  const id = currentAccount().id;
  let p = locks.get(id);
  if (!p) {
    p = doSync().finally(() => locks.delete(id));
    locks.set(id, p);
  }
  return p;
}

function autoReplyEnabled(applicationId: number | null): boolean {
  if (applicationId) {
    const app = getApplication(applicationId);
    if (app?.auto_reply !== null && app?.auto_reply !== undefined) return app.auto_reply === 1;
  }
  return getSetting("auto_reply") === "1";
}

function findApplication(m: ParsedMessage, company: string, role: string): number | null {
  // 1) same Gmail thread as an email we already linked
  const byThread = get<{ application_id: number }>(
    "SELECT application_id FROM emails WHERE thread_id = ? AND application_id IS NOT NULL LIMIT 1",
    m.threadId,
  );
  if (byThread) return byThread.application_id;
  // 2) company + role
  if (!company) return null;
  const candidates = all<MatchCandidate>("SELECT id, company_key, role FROM applications");
  return pickMatch(candidates, company, role || null)?.id ?? null;
}

/**
 * Apply one classified email to the board: match or create an application, update its
 * status, log it, and store the email. Pure DB work — no network — so it can be reused
 * by tests and `npm run seed`.
 */
export function processEmail(m: ParsedMessage, c: Classification | null, threshold: number) {
  const type: EmailType = c?.type ?? "other";
  const confident = !!c && c.confidence >= threshold;
  let appId: number | null = null;
  let created = 0;
  let updated = 0;

  if (c && type !== "other" && confident) {
    appId = findApplication(m, c.company, c.role);
    if (appId) {
      const app = getApplication(appId)!;
      const next = nextStatus(app.status, app.status_source, type);
      if (next) {
        setStatus(appId, next, "auto", `Email: ${m.subject}`, m.date);
        updated = 1;
      } else {
        touch(appId, m.date);
      }
    } else if (c.company) {
      const status = initialStatus(type);
      if (status) {
        appId = createApplication({ company: c.company, role: c.role, status, source: "auto", at: m.date });
        created = 1;
      }
    }
    if (appId) addEvent(appId, "email", `${type.replace("_", " ")}: ${m.subject}`, c.summary, m.date);
  }

  const review = c && type !== "other" && (!confident || !appId) ? 1 : 0;
  run(
    `INSERT OR IGNORE INTO emails(gmail_id, thread_id, rfc_message_id, application_id, from_addr, subject, snippet, received_at, classification, confidence, needs_review)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    m.id,
    m.threadId,
    m.rfcMessageId,
    appId,
    m.from,
    m.subject,
    m.snippet,
    m.date,
    type,
    c?.confidence ?? null,
    review,
  );
  return { type, appId, confident, created, updated, review };
}

async function doSync(): Promise<SyncResult> {
  const result: SyncResult = { scanned: 0, remaining: 0, classified: 0, alertJobs: 0, created: 0, updated: 0, drafts: 0, review: 0, errors: [] };
  if (!gmailAccount()) throw new Error("Connect Gmail in Settings first.");
  if (!(await aiReady())) throw new Error(`AI isn't configured — set ${aiSetupHint()}`);

  const last = getSetting("last_sync_at");
  const since = last ? new Date(last) : new Date(Date.now() - FIRST_SYNC_LOOKBACK_DAYS * 86_400_000);
  // Overlap by a day — Gmail's after: is date-granular; already-seen ids are skipped below.
  const afterSec = Math.floor(since.getTime() / 1000) - 86_400;
  const startedAt = new Date().toISOString();
  const threshold = Number(getSetting("confidence_threshold"));

  try {
    const ids = await searchJobMessageIds(afterSec, MAX_IDS);
    // Oldest first so a confirmation is processed before the later rejection. Big backlogs
    // (e.g. the first 60-day sync) are worked through in batches across runs.
    const fresh = ids.filter((id) => !get("SELECT 1 FROM emails WHERE gmail_id = ?", id)).reverse();
    const batch = fresh.slice(0, MAX_PER_SYNC);
    result.scanned = ids.length;
    result.remaining = fresh.length - batch.length;

    const acct = currentAccount().id;
    for (const [i, id] of batch.entries()) {
      // Signed out: stop after the current email. The rest count as backlog, so the window doesn't move past them.
      if (accountStopping(acct)) {
        result.remaining += batch.length - i;
        break;
      }
      try {
        const m = await getMessage(id);
        result.classified++;
        if (isJobAlert(m.from)) {
          // Job alerts feed the auto-apply engine; they never create board cards themselves.
          const ingest = await ingestAlert(m);
          result.alertJobs += ingest.jobs;
          for (const failure of ingest.failures) {
            result.errors.push(`alert ${m.id}: ${failure}`);
          }
          processEmail(m, null, threshold);
          continue;
        }
        const c = await classifyEmail(m);
        const { type, appId, confident, created, updated, review } = processEmail(m, c, threshold);
        result.created += created;
        result.updated += updated;
        result.review += review;

        // HITL reply drafting — creates a Gmail draft, never sends.
        const recent = Date.now() - new Date(m.date).getTime() < 14 * 86_400_000;
        if (confident && recent && (type === "recruiter_outreach" || type === "interview") && autoReplyEnabled(appId)) {
          if (await draftReply(appId, m)) result.drafts++;
        }
      } catch (err) {
        // The monthly AI limit: this email and the rest wait, unsynced, for next month or a higher limit.
        if (err instanceof AiLimitError) {
          result.remaining += batch.length - i;
          result.errors.push(err.message);
          break;
        }
        result.errors.push(`${id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // Failed messages weren't stored, so don't move the window past them — they retry next time.
    // Only move the window forward once the backlog is done and nothing failed.
    if (!result.errors.length && result.remaining === 0) setSetting("last_sync_at", startedAt);
    setSetting("last_sync_error", result.errors.slice(0, 3).join(" | "));
  } catch (err) {
    setSetting("last_sync_error", err instanceof Error ? err.message : String(err));
    throw err;
  }
  return result;
}

export type ReviewEmail = { gmail_id: string; from_addr: string; subject: string; snippet: string; received_at: string; classification: string; confidence: number | null };

export function reviewQueue(): ReviewEmail[] {
  return all<ReviewEmail>("SELECT * FROM emails WHERE needs_review = 1 ORDER BY received_at DESC LIMIT 50");
}

/** Link a needs-review email to an application (or dismiss it). */
export function resolveReview(gmailId: string, applicationId: number | null) {
  const e = get<ReviewEmail & { thread_id: string }>("SELECT * FROM emails WHERE gmail_id = ?", gmailId);
  if (!e) return;
  run("UPDATE emails SET needs_review = 0, application_id = COALESCE(?, application_id) WHERE gmail_id = ?", applicationId, gmailId);
  if (applicationId) {
    const app = getApplication(applicationId);
    const type = e.classification as EmailType;
    const next = app ? nextStatus(app.status, app.status_source, type) : null;
    if (next) setStatus(applicationId, next, "auto", `Email: ${e.subject}`, e.received_at);
    addEvent(applicationId, "email", `${type.replace("_", " ")}: ${e.subject}`, e.snippet, e.received_at);
  }
}
