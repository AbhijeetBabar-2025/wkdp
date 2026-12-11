// Manual check against ONE real posting. Always dry run — this script cannot submit.
// Usage: npm run live:dry -- <job url>                         (single-account mode: the root data/ folder)
//        npm run live:dry -- <job url> --resume ~/cv.pdf       (use this resume file for the run; added to the copy only)
//        npm run live:dry -- <job url> --app-browser           (the app's own browser profile, so its site sign-ins, e.g. Workday, carry over)
//        npm run live:dry -- <job url> --email you@x.com      (that existing account)
// A job URL on Greenhouse, Lever or Ashby (fixed fillers) or Workable, SmartRecruiters, Recruitee, Workday or iCIMS (the AI agent).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnvConfig } from "@next/env";
import { dataRootFor } from "../lib/dataRoot";
import { parseLiveDryArgs } from "../lib/liveDryArgs";
import { repoRoot } from "../lib/root";
import type { Account } from "@offerward/core/account";
import type { BrowserDriver } from "@offerward/core/browser/driver";
import { snapshotDb } from "@offerward/core/sqliteSnapshot"; // no db import: JOB_HUNT_DATA must be set before lib/db loads

// The repo's .env, as the app loads it (AI provider, keys, models), before anything reads process.env.
loadEnvConfig(repoRoot(), true, undefined, true);
const REAL_DATA = dataRootFor();
const SITES = "Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee, Workday or iCIMS";

async function main() {
  const { url, email, resume, appBrowser } = parseLiveDryArgs(process.argv.slice(2));
  const resumeFile = resume ? (resume.startsWith("~/") ? path.join(os.homedir(), resume.slice(2)) : path.resolve(resume)) : null;
  if (resumeFile && !fs.existsSync(resumeFile)) throw new Error(`Resume file not found: ${resumeFile}`);
  if (!url) throw new Error(`Pass a job URL on ${SITES}`);
  // Work on a COPY of your data so the real board isn't touched. The copy is always deleted.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jh-live-"));
  const held: { driver: BrowserDriver | null } = { driver: null };
  try {
    // Account mode copies the account registry too, so the lookup and everything after it only ever touch the copy.
    let folder = ".";
    if (email) {
      const accountsDb = path.join(REAL_DATA, "accounts.db");
      if (!fs.existsSync(accountsDb)) throw new Error(`No account for ${email}`);
      snapshotDb(accountsDb, path.join(tmp, "accounts.db"));
    } else {
      process.env.JOB_HUNT_SINGLE_ACCOUNT = "1"; // before the first core import
    }
    process.env.JOB_HUNT_DATA = tmp;
    const { withAccount, SINGLE_ACCOUNT } = await import("@offerward/core/account");
    const { findAccountByEmail } = await import("@offerward/core/accounts");
    let account: Account = SINGLE_ACCOUNT;
    if (email) {
      const found = findAccountByEmail(email);
      if (!found) throw new Error(`No account for ${email}`);
      account = found;
      folder = found.folder;
      fs.mkdirSync(path.join(tmp, folder), { recursive: true });
      console.log(`Account mode: ${found.email}`);
    } else {
      console.log("Single-account mode: acting on a copy of the root data/ folder.");
    }
    const realDir = path.join(REAL_DATA, folder);
    const tmpDir = path.join(tmp, folder);
    const realDb = path.join(realDir, "app.db");
    if (fs.existsSync(realDb)) snapshotDb(realDb, path.join(tmpDir, "app.db"));
    if (fs.existsSync(path.join(realDir, "resumes"))) fs.cpSync(path.join(realDir, "resumes"), path.join(tmpDir, "resumes"), { recursive: true });

    await withAccount(account, async () => {
      const { canAutoApply, detectApplySite, detectFromUrl } = await import("@offerward/core/ats/detect");
      const { listBoardJobs } = await import("@offerward/core/ats/boards");
      const { postingFromBoardJob, upsertPosting, setPostingState, getPosting } = await import("@offerward/core/discovery/postings");
      const { matchPosting } = await import("@offerward/core/match/matcher");
      const { applyPosting } = await import("@offerward/core/apply/engine");
      const { launchDriver } = await import("@offerward/core/browser/driver");
      const { get } = await import("@offerward/core/db");
      const { saveResume } = await import("@offerward/core/resumes");
      // --resume: added to the temporary copy only, never to your real data.
      const chosenResume = resumeFile ? await saveResume(path.basename(resumeFile), fs.readFileSync(resumeFile)) : null;
      if (chosenResume) console.log(`Using resume ${path.basename(resumeFile!)}`);

      const defaultResume = () => get<{ id: number }>("SELECT id FROM resumes WHERE is_default = 1")?.id ?? get<{ id: number }>("SELECT id FROM resumes ORDER BY id LIMIT 1")?.id ?? null;
      let id: number;
      let resumeId: number | null;
      let score: number | undefined;
      const site = detectApplySite(url);
      if (site) {
        // Workday and iCIMS have no public job list: the posting is just the link, with the default resume.
        const company = new URL(url).hostname.split(".")[0].replace(/^careers-/, "");
        ({ id } = upsertPosting({ source: "favorite", sourceRef: `live:${Date.now()}`, company, title: `Job on ${site === "icims" ? "iCIMS" : "Workday"}`, location: null, remote: false, url, applyUrl: url, ats: site, board: null, atsJobId: null, description: null, postedAt: null }));
        resumeId = defaultResume();
        console.log(`${site}: no public job list, so no match score; using your default resume.`);
      } else {
        const ref = detectFromUrl(url);
        if (!ref?.jobId || !canAutoApply(ref.ats)) throw new Error(`URL must point at a single job on ${SITES}`);
        const job = (await listBoardJobs(ref)).find((j) => j.jobId === ref.jobId);
        if (!job) throw new Error("Job not found on the board (closed?)");
        ({ id } = upsertPosting(postingFromBoardJob(job, "favorite", `live:${Date.now()}`)));
        try {
          const m = await matchPosting(job);
          console.log(`Match ${m.score}% — ${m.reasons.join("; ")}`);
          resumeId = m.resumeId;
          score = m.score;
        } catch (err) {
          // Matching is only a preview here; the fill is what this script checks.
          console.log(`Match skipped (${err instanceof Error ? err.message : err}); using your default resume.`);
          resumeId = defaultResume();
        }
      }
      if (chosenResume) resumeId = chosenResume;
      if (!resumeId) throw new Error("No resume found: pass --resume <file>, or --email for your account (or upload one on the Profile page).");
      setPostingState(id, "queued", null, { resume_id: resumeId, mode: "dry_run", match_score: score });

      // By default a fresh profile; --app-browser uses the account's real one (cookies and sign-ins), never its data.
      const profileDir = appBrowser ? path.join(realDir, "browser-profile") : path.join(tmpDir, "browser-profile");
      if (appBrowser) console.log(`Using the app's browser profile: ${profileDir}`);
      const driver = (held.driver = await launchDriver({ headless: false, profileDir }).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message.split("\n")[0] : String(err);
        throw new Error(appBrowser ? `Couldn't open the app's browser profile (${msg}). If the app is applying right now, wait or pause it, then try again.` : msg);
      }));
      const out = await applyPosting(id, { driver, mode: "dry_run" }); // hard-coded: never live
      const runRow = get<{ fields_json: string; screenshot_path: string | null }>("SELECT fields_json, screenshot_path FROM apply_runs WHERE id = ?", out.runId!);
      // Keep the screenshot: copy it out of the temp dir before that is deleted.
      let shot = "(none)";
      if (runRow?.screenshot_path && fs.existsSync(runRow.screenshot_path)) {
        const dir = path.join(realDir, "screenshots");
        fs.mkdirSync(dir, { recursive: true });
        shot = path.join(dir, `live-dry-run-${Date.now()}.png`);
        fs.copyFileSync(runRow.screenshot_path, shot);
      }
      console.log(`\nResult: ${out.result} — ${out.reason}\nPosting state: ${getPosting(id)!.state}`);
      console.log(`Screenshot: ${shot}\nFields:\n${runRow?.fields_json}`);
    });
  } finally {
    await held.driver?.close().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
