import { all } from "../db";
import { siteOf } from "./pacing";

// Every application run, as people see it on the History screen: the data is apply_runs.

export type RunView = {
  id: number; postingId: number; startedAt: string; finishedAt: string | null; company: string; title: string;
  site: string | null; mode: string; result: string | null; reason: string | null; verdict: string | null; verdictReason: string | null;
};

export function listRuns(limit = 200): RunView[] {
  const rows = all<{
    id: number; posting_id: number; started_at: string; finished_at: string | null; company: string; title: string; apply_url: string | null;
    mode: string; result: string | null; reason: string | null; verdict: string | null; verdict_reason: string | null;
  }>(
    `SELECT r.id, r.posting_id, r.started_at, r.finished_at, p.company, p.title, p.apply_url, r.mode, r.result, r.reason, r.verdict, r.verdict_reason
     FROM apply_runs r JOIN postings p ON p.id = r.posting_id ORDER BY r.started_at DESC, r.id DESC LIMIT ?`,
    Math.max(1, Math.min(1000, Math.floor(limit))),
  );
  return rows.map((r) => ({
    id: r.id, postingId: r.posting_id, startedAt: r.started_at, finishedAt: r.finished_at, company: r.company, title: r.title,
    site: siteOf(r.apply_url), mode: r.mode, result: r.result, reason: r.reason, verdict: r.verdict, verdictReason: r.verdict_reason,
  }));
}
