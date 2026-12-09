import { get } from "../db";
import { isDryRun, isPaused, prefNum } from "../engine/prefs";
import { alreadyOnBoard, type Posting } from "../discovery/postings";

export type GateInput = { score: number; minScore: number; ageDays: number | null; maxAgeDays: number; alreadyApplied: boolean; companyLast30: number; perCompanyCap: number; paused: boolean; appliedToday: number; dailyCap: number; dryRun: boolean };
export type GateDecision = { action: "apply" | "dry_run" | "skip" | "hold"; reason: string };

/** skip = never for this posting; hold = try again later (paused / daily cap). */
export function gate(i: GateInput): GateDecision {
  if (i.alreadyApplied) return { action: "skip", reason: "Already on your board" };
  if (i.score < i.minScore) return { action: "skip", reason: `Match ${i.score} < ${i.minScore}` };
  if (i.ageDays !== null && i.ageDays > i.maxAgeDays) return { action: "skip", reason: `Posting older than ${i.maxAgeDays} days` };
  if (i.companyLast30 >= i.perCompanyCap) return { action: "skip", reason: `Already ${i.companyLast30} applications to this company in 30 days` };
  if (i.paused) return { action: "hold", reason: "Auto-apply is paused" };
  if (i.appliedToday >= i.dailyCap) return { action: "hold", reason: `Daily limit of ${i.dailyCap} reached` };
  if (i.dryRun) return { action: "dry_run", reason: "Dry-run period" };
  return { action: "apply", reason: "Passed all checks" };
}

export function startOfLocalDay(now = new Date()): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Dry runs + live attempts since local midnight (what the daily cap limits). */
export function appliedToday(now = new Date()): number {
  return get<{ n: number }>(
    "SELECT COUNT(*) n FROM apply_runs WHERE result IN ('submitted','dry_run_ok','submitting','check_manually') AND started_at >= ?",
    startOfLocalDay(now).toISOString(),
  )!.n;
}

/** Applications to this company in the last 30 days: board rows plus live attempts whose outcome is uncertain (no application row yet). */
export function companyApplicationsLast30(companyKey: string, now = new Date()): number {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const apps = get<{ n: number }>(
    "SELECT COUNT(*) n FROM applications WHERE company_key = ? AND applied_at IS NOT NULL AND applied_at >= ?",
    companyKey,
    since,
  )!.n;
  const uncertain = get<{ n: number }>(
    `SELECT COUNT(*) n FROM apply_runs r JOIN postings p ON p.id = r.posting_id
     WHERE p.company_key = ? AND r.mode = 'live' AND r.result IN ('submitting','check_manually') AND r.started_at >= ?`,
    companyKey,
    since,
  )!.n;
  return apps + uncertain;
}

export function gateInputFor(p: Posting, score: number, now = new Date()): GateInput {
  return {
    score,
    minScore: prefNum("min_score"),
    ageDays: p.posted_at ? (now.getTime() - new Date(p.posted_at).getTime()) / 86_400_000 : null,
    maxAgeDays: prefNum("max_age_days"),
    alreadyApplied: alreadyOnBoard(p.company, p.title),
    companyLast30: companyApplicationsLast30(p.company_key, now),
    perCompanyCap: prefNum("per_company_cap"),
    paused: isPaused(),
    appliedToday: appliedToday(now),
    dailyCap: prefNum("daily_cap"),
    dryRun: isDryRun(now),
  };
}
