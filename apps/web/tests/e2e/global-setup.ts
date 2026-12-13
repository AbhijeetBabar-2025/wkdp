import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";

export const PORT = 3123;
let server: ChildProcess | undefined;
let dataDir = "";

/** Seed a throwaway DB with dummy + malicious data, then boot the production build. */
export default async function setup(project: TestProject) {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jobhunt-e2e-"));
  process.env.JOB_HUNT_DATA = dataDir;
  const { configureCore } = await import("@offerward/core/config");
  configureCore({ dataDir });
  const { withAccount } = await import("@offerward/core/account");
  const { findOrCreateAccount } = await import("@offerward/core/accounts");
  const guest = findOrCreateAccount({ email: "guest@local", provider: "guest" });
  await withAccount(guest, async () => {
    const { seed, dummy } = await import("@offerward/core/testing/seed");
    const { run } = await import("@offerward/core/db");
    const { apps } = await seed();
    const xssId = run(
      "INSERT INTO applications(company, company_key, role, status, url, last_activity_at) VALUES(?, 'evil', ?, 'applied', ?, ?)",
      dummy.malicious.xss_company,
      dummy.malicious.sql_injection_company,
      dummy.malicious.javascript_url,
      new Date().toISOString(),
    );
    project.provide("xssAppId", xssId);
    // A posting waiting on the user, and a pending AI draft, for the UI flow tests.
    run(
      "INSERT INTO postings(source, source_ref, company, company_key, title, apply_url, ats, state, state_reason) VALUES('favorite', 'e2e:1', 'Initech', 'initech', 'Platform Engineer', 'https://job-boards.greenhouse.io/initech/jobs/1', 'greenhouse', 'needs_you', 'Missing: Agreement to Arbitrate (Legal agreement — needs you)')",
    );
    // A "maybe submitted" posting for the dismiss flow (M5).
    const checkId = run(
      "INSERT INTO postings(source, source_ref, company, company_key, title, apply_url, ats, state, state_reason) VALUES('favorite', 'e2e:check', 'Checkco', 'checkco', 'ML Engineer', 'https://job-boards.greenhouse.io/checkco/jobs/1', 'greenhouse', 'check_manually', 'No confirmation seen after Submit')",
    );
    run("INSERT INTO apply_runs(posting_id, started_at, finished_at, mode, result, reason) VALUES(?, ?, ?, 'live', 'check_manually', 'No confirmation seen after Submit')", checkId, new Date().toISOString(), new Date().toISOString());
    // Matched postings for the Skip and Queue flows (engine is off, so they stay as the UI leaves them).
    for (const [ref, company, key] of [["e2e:skip", "Skipco", "skipco"], ["e2e:queue", "Queueco", "queueco"]]) {
      run(
        "INSERT INTO postings(source, source_ref, company, company_key, title, apply_url, ats, state, state_reason) VALUES('favorite', ?, ?, ?, 'Backend Engineer', ?, 'greenhouse', 'matched', 'Good fit')",
        ref,
        company,
        key,
        `https://job-boards.greenhouse.io/${key}/jobs/1`,
      );
    }
    run(
      "INSERT INTO drafts(application_id, thread_id, source_gmail_id, gmail_draft_id, to_addr, subject, body) VALUES(?, 't-e2e', 'g-e2e', 'gd-e2e', 'Casey <casey@ramp-demo.example>', 'Re: AI Platform Lead', 'Hi Casey, happy to chat.')",
      apps.notion,
    );
  });

  const webDir = path.resolve(import.meta.dirname, "../..");
  if (!fs.existsSync(path.join(webDir, ".next/BUILD_ID"))) throw new Error("Run `npm run build` first (npm run test:e2e does this).");
  fs.mkdirSync(path.join(dataDir, "import-folder"), { recursive: true });
  server = spawn("npx", ["next", "start", "-p", String(PORT)], {
    cwd: webDir,
    env: {
      ...process.env,
      JOB_HUNT_DATA: dataDir,
      JOB_HUNT_RESUME_FOLDER: path.join(dataDir, "import-folder"), // empty: results never depend on files next to the repo
      ANTHROPIC_CONFIG_DIR: "/nonexistent/anthropic-config", // never the developer's own `ant auth login`
      OFFERWARD_LOCAL_AI: "off", // nor their running LM Studio or Ollama
      LOCAL_SIGNIN: "1",
      E2E_ACCOUNTS: "1",
      JOB_HUNT_SINGLE_ACCOUNT: "",
      LINKEDIN_CLIENT_ID: "",
      LINKEDIN_CLIENT_SECRET: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
      ANTHROPIC_API_KEY: "",
      AI_PROVIDER: "",
      LMSTUDIO_URL: "",
      AUTO_APPLY_ENABLED: "0",
    },
    stdio: "ignore",
  });
  const base = `http://localhost:${PORT}`;
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${base}/login`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  project.provide("baseUrl", base);

  return () => {
    server?.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    baseUrl: string;
    xssAppId: number;
  }
}
