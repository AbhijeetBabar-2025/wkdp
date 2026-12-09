import { createApplication } from "../applications";
import { BANK_FIELDS, setAnswer } from "../apply/answers";
import { canAutoApply } from "../ats/detect";
import { all, get, run } from "../db";
import { watchCompanies } from "../discovery/companies";
import { watchFavorites } from "../discovery/favorites";
import { ingestFeeds } from "../discovery/feeds";
import { getPosting, setPostingState } from "../discovery/postings";
import { runMatching } from "./pipeline";
import { isDryRun, NUMERIC_BOUNDS, parsePrefNumber, setPref, type PrefKey } from "./prefs";

// What a person can do to the engine's postings and settings. The web app's server actions and the
// desktop app's named calls both use these, so the safety rules (never re-queue or hide a run that may
// have submitted, never queue one being filled) can't differ between them. Call inside an account scope.

export type ActionResult = { ok: boolean; message: string };
export const validId = (id: unknown): id is number => Number.isInteger(id) && (id as number) > 0;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Already applied, or a run that may have submitted: never re-queue or hide these. */
function isFinal(id: number, state: string): boolean {
  if (state === "applied" || state === "submitted") return true;
  return all("SELECT 1 FROM apply_runs WHERE posting_id = ? AND result IN ('submitting','check_manually','submitted') LIMIT 1", id).length > 0;
}
const MANUAL_OK = ["needs_you", "check_manually", "dry_run", "matched", "queued"];
const OPEN_RUN_MS = 30 * 60_000;

/** An apply run is filling this posting right now (unfinished, started in the last 30 minutes). */
function runInProgress(id: number): boolean {
  return !!get("SELECT 1 FROM apply_runs WHERE posting_id = ? AND result IS NULL AND started_at >= ? LIMIT 1", id, new Date(Date.now() - OPEN_RUN_MS).toISOString());
}

/**
 * Only queues. The engine tick re-gates and applies; the stored mode is a hint, so a queued posting
 * may end up matched or skipped with a reason. Live only once the dry-run window is over.
 */
export function queuePosting(id: unknown, live: boolean): boolean {
  if (!validId(id)) return false;
  const p = getPosting(id);
  if (!p?.apply_url || !canAutoApply(p.ats) || isFinal(id, p.state) || runInProgress(id)) return false;
  setPostingState(id, "queued", "Queued by you", { mode: live && !isDryRun() ? "live" : "dry_run" });
  return true;
}

export function skipPosting(id: unknown): boolean {
  if (!validId(id)) return false;
  const p = getPosting(id);
  // Allowed mid-run: the engine re-reads the state right before Submit and won't submit or overwrite it.
  if (!p || isFinal(id, p.state)) return false;
  setPostingState(id, "skipped", "Skipped by you");
  return true;
}

/** The person finished a Needs-you application themselves. */
export function markAppliedManually(id: unknown): boolean {
  if (!validId(id)) return false;
  const p = getPosting(id);
  if (!p || !MANUAL_OK.includes(p.state)) return false;
  if (get("SELECT 1 FROM applications WHERE posting_id = ?", id)) return false;
  const appId = createApplication({ company: p.company, role: p.title, status: "applied", source: "manual", url: p.url ?? p.apply_url, jd_text: p.description });
  run("UPDATE applications SET origin = 'manual', posting_id = ? WHERE id = ?", id, appId);
  setPostingState(id, "applied", "Applied by you");
  return true;
}

/** The person checked the employer's site and the "maybe submitted" application never went through. Runs are kept. */
export function dismissCheckManually(id: unknown): boolean {
  if (!validId(id)) return false;
  if (getPosting(id)?.state !== "check_manually") return false;
  setPostingState(id, "skipped", "You confirmed it wasn't submitted");
  return true;
}

/** Discovers and matches only. Applying happens in the engine tick, under the global apply lock. */
export async function checkNow(): Promise<ActionResult> {
  try {
    const w = await watchFavorites({ force: true });
    const f = await ingestFeeds(); // feeds keep their 6 h spacing even here (Remotive's terms)
    const c = await watchCompanies();
    const m = await runMatching(50);
    const errors = [...w.errors, ...f.errors, ...c.errors];
    return { ok: !errors.length, message: `${w.added + f.added + c.added} new postings · ${m.queued} queued · ${m.needsYou} for you to apply · ${m.filtered} filtered · ${m.skipped} skipped${errors.length ? ` · ${errors.join("; ")}` : ""}` };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

const NUMERIC = Object.keys(NUMERIC_BOUNDS) as (keyof typeof NUMERIC_BOUNDS)[];
const TEXT: PrefKey[] = ["titles", "keywords", "exclude_keywords", "locations", "seniority", "blocklist"];
const BOXES: PrefKey[] = ["remote_ok", "ai_free_text", "agent_submit"];

/** Preferences from form-like values: text capped, a blank or out-of-range number keeps the old value, a missing box is off. */
export function savePrefs(values: Record<string, unknown>): void {
  for (const k of TEXT) setPref(k, String(values[k] ?? "").slice(0, 2000));
  for (const k of NUMERIC) {
    const n = parsePrefNumber(k, values[k] ?? null);
    if (n !== null) setPref(k, String(n));
  }
  for (const k of BOXES) setPref(k, values[k] ? "1" : "0");
}

/** The monthly AI limit in US dollars: blank means none, otherwise $0.01 to $100,000, rounded to cents. */
export function parseAiCap(raw: unknown): { ok: true; value: string } | { ok: false; message: string } {
  const s = String(raw ?? "").trim();
  if (!s) return { ok: true, value: "" };
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0.01 || n > 100_000) return { ok: false, message: "Enter an amount between $0.01 and $100,000, or leave it blank for no limit." };
  return { ok: true, value: String(Math.round(n * 100) / 100) };
}

export function saveAiCap(raw: unknown): ActionResult {
  const r = parseAiCap(raw);
  if (!r.ok) return r;
  setPref("ai_monthly_cap_usd", r.value);
  return { ok: true, message: r.value ? `Limit saved: $${Number(r.value).toFixed(2)} a month.` : "No monthly AI limit." };
}

/** Answers bank: only known fields, each capped at 500 characters; fields not given are left alone. */
export function saveAnswers(values: Record<string, unknown>): void {
  for (const f of BANK_FIELDS) {
    const v = values[f.key];
    if (v !== undefined && v !== null) setAnswer(f.key, String(v).slice(0, 500));
  }
}
