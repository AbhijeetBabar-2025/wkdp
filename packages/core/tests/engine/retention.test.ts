import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-retention-"));
});

import { all, run } from "../../src/db";
import { upsertPosting } from "../../src/discovery/postings";
import { screenshotDir } from "../../src/apply/engine";
import { getPref, setPref } from "../../src/engine/prefs";
import { pruneOldRuns } from "../../src/engine/retention";

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
function runAt(startedAt: string) {
  const pid = upsertPosting({ source: "favorite", sourceRef: `r:${Math.random()}`, company: "Acme", title: "Engineer", location: null, remote: true, url: null, applyUrl: "https://boards.example.test/1", ats: "greenhouse", board: "x", atsJobId: "1", description: "x", postedAt: null }).id;
  const id = run("INSERT INTO apply_runs (posting_id, started_at, mode, result, reason, fields_json, ai_answers_json) VALUES (?, ?, 'live', 'submitted', 'ok', '[{\"value\":\"Ada\"}]', '{\"why\":\"text\"}')", pid, startedAt);
  fs.mkdirSync(screenshotDir(), { recursive: true });
  const shots = ["", "-after"].map((s) => path.join(screenshotDir(), `posting-${pid}-run-${id}${s}.png`));
  for (const f of shots) fs.writeFileSync(f, "png");
  run("UPDATE apply_runs SET screenshot_path = ? WHERE id = ?", shots[0], id);
  return { id, shots };
}
const row = (id: number) => all<{ result: string; reason: string; fields_json: string | null; ai_answers_json: string | null; screenshot_path: string | null }>("SELECT * FROM apply_runs WHERE id = ?", id)[0];

describe("pruneOldRuns (screenshots and filled-in answers aren't kept forever)", () => {
  it("keeps 90 days by default", () => expect(getPref("run_retention_days")).toBe("90"));

  it("deletes the screenshots and answers of runs older than the limit, keeps their outcome and newer runs whole", () => {
    const old = runAt(daysAgo(91));
    const recent = runAt(daysAgo(10));
    expect(pruneOldRuns()).toBe(1);
    expect(row(old.id)).toMatchObject({ result: "submitted", reason: "ok", fields_json: null, ai_answers_json: null, screenshot_path: null });
    for (const f of old.shots) expect(fs.existsSync(f)).toBe(false);
    expect(row(recent.id).fields_json).not.toBeNull();
    for (const f of recent.shots) expect(fs.existsSync(f)).toBe(true);
    expect(pruneOldRuns()).toBe(0); // nothing left to do
  });

  it("follows the setting", () => {
    const r = runAt(daysAgo(10));
    setPref("run_retention_days", "7");
    expect(pruneOldRuns()).toBe(2); // this run and the previous test's 10-day-old one
    expect(row(r.id).screenshot_path).toBeNull();
    setPref("run_retention_days", "90");
  });
});
