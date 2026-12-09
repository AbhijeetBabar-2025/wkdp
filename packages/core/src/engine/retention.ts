import fs from "node:fs";
import path from "node:path";
import { all, run } from "../db";
import { screenshotDir } from "../apply/engine";
import { prefNum } from "./prefs";

/**
 * Data minimisation: after run_retention_days, a run keeps only its outcome (result, reason, verdict: History
 * and the pacing limits need those). Its form screenshots and the values filled in are deleted.
 * Returns how many runs were cleared.
 */
export function pruneOldRuns(now = new Date()): number {
  const cutoff = new Date(now.getTime() - prefNum("run_retention_days") * 86_400_000).toISOString();
  const old = all<{ id: number; posting_id: number }>(
    "SELECT id, posting_id FROM apply_runs WHERE started_at < ? AND (fields_json IS NOT NULL OR ai_answers_json IS NOT NULL OR screenshot_path IS NOT NULL)",
    cutoff,
  );
  if (!old.length) return 0;
  const dir = screenshotDir();
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  for (const r of old) {
    const prefix = `posting-${r.posting_id}-run-${r.id}`;
    for (const f of files) if (f === `${prefix}.png` || f.startsWith(`${prefix}-`)) fs.rmSync(path.join(dir, f), { force: true });
    run("UPDATE apply_runs SET fields_json = NULL, ai_answers_json = NULL, screenshot_path = NULL WHERE id = ?", r.id);
  }
  return old.length;
}
