// A sandbox copy of the app with dummy data, for trying every feature by hand.
// Usage: npm run demo          (reuses demo-data/ if it exists)
//        npm run demo:fresh    (wipes demo-data/ and re-seeds)
// Runs on http://localhost:3100 with its own data folder and build folder, so your real
// app (data/, :3000) is untouched. Gmail is disconnected and the auto-apply engine is OFF:
// nothing is sent or submitted, and no employer site is opened.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { repoRoot } from "../lib/root";

const ROOT = repoRoot();

const PORT = Number(process.env.DEMO_PORT ?? 3100);
const DATA = path.join(ROOT, "demo-data");
const fresh = process.argv.includes("--fresh");

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

async function seedDemo() {
  process.env.JOB_HUNT_DATA = DATA;
  process.env.JOB_HUNT_SINGLE_ACCOUNT = ""; // an inherited =1 would seed the root folder instead of the guest account
  const { configureCore } = await import("@offerward/core/config");
  configureCore({ dataDir: DATA });
  const { withAccount } = await import("@offerward/core/account");
  const { findOrCreateAccount } = await import("@offerward/core/accounts");
  const guest = findOrCreateAccount({ email: "guest@local", provider: "guest" });
  await withAccount(guest, seedDemoData);
}

async function seedDemoData() {
  const { seed, replayEmails } = await import("@offerward/core/testing/seed");
  const { get, run } = await import("@offerward/core/db");
  const { setAnswer } = await import("@offerward/core/apply/answers");
  const { setPref } = await import("@offerward/core/engine/prefs");
  const { upsertPosting, setPostingState } = await import("@offerward/core/discovery/postings");
  const { createApplication, addEvent } = await import("@offerward/core/applications");
  const { screenshotDir } = await import("@offerward/core/apply/engine");
  const { costOf } = await import("@offerward/core/usage");

  // Tracker: dummy profile, 2 resumes, applications, and the dummy inbox replayed through the real board logic.
  await seed();
  await replayEmails((e) => e.id !== "m-prompt-injection");

  // Answers bank (fake person) and auto-apply preferences, with the 7-day dry run started today.
  const bank: Record<string, string> = {
    first_name: "Alex", last_name: "Demo", email: "alex.demo@example.com", phone: "555-0100",
    city: "Denver, CO", linkedin_url: "https://www.linkedin.com/in/alex-demo", github_url: "https://github.com/alex-demo",
    current_company: "Demo Labs", current_title: "Senior Software Engineer",
    work_auth_us: "Yes", needs_sponsorship_now: "No", needs_sponsorship_future: "No", willing_to_relocate: "No",
    salary_min: "160000", ack_privacy_notice: "Yes", certify_accurate: "Yes",
  };
  for (const [k, v] of Object.entries(bank)) setAnswer(k, v);
  setPref("titles", "software engineer, ai engineer, full stack");
  setPref("keywords", "typescript, python, llm");
  setPref("locations", "denver, colorado, united states");
  setPref("dry_run_until", new Date(Date.now() + 7 * 86_400_000).toISOString());

  // Favorites: real public boards, so "Check now" shows real discovery (read-only API calls; never applies).
  for (const [company, url, ats, board] of [
    ["Anthropic", "https://job-boards.greenhouse.io/anthropic", "greenhouse", "anthropic"],
    ["Palantir", "https://jobs.lever.co/palantir", "lever", "palantir"],
    ["OpenAI", "https://jobs.ashbyhq.com/openai", "ashby", "openai"],
  ]) run("INSERT OR IGNORE INTO favorites(company, careers_url, ats, board) VALUES(?, ?, ?, ?)", company, url, ats, board);

  // Postings in every state the engine can produce. Apply URLs are fictional demo boards.
  const resumeId = get<{ id: number }>("SELECT id FROM resumes WHERE is_default = 1")?.id ?? null;
  const match = (score: number, reasons: string[], gaps: string[] = [], titleRank?: object) => ({ match_score: score, match_json: JSON.stringify({ score, reasons, gaps, titleRank }), resume_id: resumeId });
  const shots = await renderShots();
  const fields = (extra: object[] = []) =>
    JSON.stringify({ values: [
      { label: "First Name", source: "profile", value: "Alex" }, { label: "Last Name", source: "profile", value: "Demo" },
      { label: "Email", source: "profile", value: "alex.demo@example.com" }, { label: "Resume/CV", source: "resume", value: "alex-demo-resume.pdf" },
      ...extra,
    ] });

  type Seed = { company: string; title: string; ats: string; source?: "favorite" | "alert" | "feed" | "company"; location?: string; state: string; reason?: string; score?: number; reasons?: string[]; gaps?: string[]; rank?: object; run?: { result: string; reason: string; shot?: string; ai?: object[]; unknown?: object[] } };
  const seeds: Seed[] = [
    { company: "Acme Robotics", title: "Senior AI Engineer", ats: "greenhouse", state: "matched", score: 88, reasons: ["LLM agents in production", "TypeScript + Python"], reason: "Held: dry run window — will fill but not submit" },
    { company: "Northwind", title: "Staff Software Engineer, Platform", ats: "lever", state: "queued", score: 82, reasons: ["Platform/infra depth", "Led cross-team migrations"] },
    { company: "Globex", title: "Full Stack Engineer", ats: "ashby", state: "dry_run", score: 91, reasons: ["Next.js + Node", "Shipped B2B SaaS"],
      run: { result: "dry_run_ok", reason: "Dry run — everything filled, not submitted", shot: shots.lever, ai: [{ label: "Why Globex?", value: "I've built and shipped B2B SaaS on Next.js and Node for six years, and Globex's focus on developer workflows matches the tools I've been building internally." }] } },
    { company: "Initech", title: "AI Platform Engineer", ats: "greenhouse", source: "alert", state: "needs_you", score: 86, reasons: ["RAG + eval harnesses"],
      reason: "Missing: Agreement to Arbitrate (Legal agreement — needs you); AI Policy for Application (Employer AI policy — needs you)",
      run: { result: "needs_you", reason: "Missing: Agreement to Arbitrate (Legal agreement — needs you); AI Policy for Application (Employer AI policy — needs you)", shot: shots.greenhouse,
        unknown: [{ key: "q_arb", label: "Agreement to Arbitrate", reason: "Legal agreement — needs you" }, { key: "q_ai", label: "AI Policy for Application", reason: "Employer AI policy — needs you" }] } },
    { company: "Umbrella Health", title: "Senior Software Engineer", ats: "greenhouse", state: "needs_you", score: 79, reasons: ["Healthcare data pipelines"], reason: "Verification required (CAPTCHA)",
      run: { result: "needs_you", reason: "Verification required (CAPTCHA)", shot: shots.challenge } },
    { company: "Hooli", title: "Software Engineer, Applied ML", ats: "lever", state: "check_manually", score: 84, reasons: ["Applied ML + product sense"], reason: "No confirmation seen after Submit",
      run: { result: "check_manually", reason: "No confirmation seen after Submit", shot: shots.lever } },
    { company: "Stark Industries", title: "Senior Full Stack Engineer", ats: "ashby", state: "applied", score: 90, reasons: ["Full-stack TypeScript", "Owned features end to end"], reason: "Submitted and confirmed",
      run: { result: "submitted", reason: "Submitted and confirmed", shot: shots.greenhouse } },
    { company: "Wayne Enterprises", title: "Engineering Manager", ats: "greenhouse", state: "skipped", score: 58, reasons: ["Strong IC background"], gaps: ["Role is people-management first"], reason: "Match 58 below 75" },
    { company: "Cyberdyne", title: "Software Engineering Intern", ats: "lever", state: "filtered", reason: "Excluded keyword: intern" },
    { company: "Lumen Labs", title: "Senior Machine Learning Engineer", ats: "remotive", source: "feed", state: "needs_you", score: 85, reasons: ["Production ML on PyTorch", "Ranking systems"],
      reason: "Apply on the company site: no auto-apply for remotive yet",
      rank: { score: 2.41, hits: [{ node: "machine learning engineer", form: "machine learning engineer", points: 1.83 }, { node: "seniority", form: "senior", points: 0.58 }], arcs: [] } },
    { company: "Fjord Analytics", title: "ML Engineer, DevOps", ats: "workable", source: "company", state: "skipped", score: 61, reasons: ["Python"], gaps: ["Mostly infrastructure on-call"],
      reason: "Match 61 < 75", rank: { score: 0.31, hits: [{ node: "machine learning engineer", form: "ml engineer", points: 1.55 }], arcs: [{ when: "devops", multiplier: 0.2 }] } },
    { company: "Soylent", title: "Backend Engineer (Go)", ats: "ashby", location: "London, UK", state: "matched", score: 77, reasons: ["Distributed systems"], gaps: ["Go is secondary"], reason: "Held: daily limit of 15 reached" },
  ];

  let n = 0;
  for (const s of seeds) {
    n++;
    const slug = s.company.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const { id } = upsertPosting({
      source: s.source ?? "favorite", sourceRef: `demo:${n}`, company: s.company, title: s.title,
      location: s.location ?? "Remote - US", remote: !s.location, url: null,
      applyUrl: `https://demo.invalid/${s.ats}/${slug}/jobs/${1000 + n}`, ats: s.ats, board: `demo-${slug}`, atsJobId: String(1000 + n),
      description: `${s.title} at ${s.company}. Demo posting — this URL does not exist.`, postedAt: daysAgo(n),
    });
    setPostingState(id, s.state as never, s.reason ?? null, s.score ? { ...match(s.score, s.reasons ?? [], s.gaps, s.rank), mode: "dry_run" } : {});
    if (!s.run) continue;
    const started = daysAgo(n / 4);
    const runId = run(
      "INSERT INTO apply_runs(posting_id, started_at, finished_at, adapter, mode, result, reason, fields_json, ai_answers_json, screenshot_path) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id, started, started, s.ats, s.run.result === "submitted" || s.run.result === "check_manually" ? "live" : "dry_run",
      s.run.result, s.run.reason, s.run.unknown ? JSON.stringify({ ...JSON.parse(fields()), unknown: s.run.unknown }) : fields(), JSON.stringify(s.run.ai ?? []), null,
    );
    if (s.run.shot) {
      const file = path.join(screenshotDir(), `posting-${id}-run-${runId}.png`);
      fs.copyFileSync(s.run.shot, file);
      run("UPDATE apply_runs SET screenshot_path = ? WHERE id = ?", file, runId);
    }
    // What Phase 3 records: who confirmed the outcome, and what the run's AI calls cost.
    if (s.run.result === "submitted") run("UPDATE apply_runs SET verdict = 'submitted', verdict_by = 'page', verdict_reason = 'The site''s confirmation message' WHERE id = ?", runId);
    if (s.run.result === "check_manually") run("UPDATE apply_runs SET verdict = 'unknown', verdict_by = 'ai', verdict_reason = 'The page shows the form again with no message either way.' WHERE id = ?", runId);
    for (const [model, purpose, input, output] of [["claude-opus-5-5", "agent", 42_000, 3_100], ["claude-haiku-4-5", "judge", 1_800, 60]] as const) {
      run(
        "INSERT INTO ai_usage(at, provider, model, purpose, run_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd) VALUES(?, 'claude', ?, ?, ?, ?, ?, ?, 0, ?)",
        started, model, purpose, runId, input, output, input * 4, costOf({ provider: "claude", model, inputTokens: input, outputTokens: output, cacheReadTokens: input * 4 }),
      );
    }
    if (s.run.result === "submitted") {
      const appId = createApplication({ company: s.company, role: s.title, status: "applied", source: "auto", url: null, jd_text: `${s.title} at ${s.company}.`, at: started });
      run("UPDATE applications SET origin = 'auto_apply', posting_id = ? WHERE id = ?", id, appId);
      addEvent(appId, "ai", "Auto-applied 🤖", `${s.ats} · 4 fields`);
    }
  }
  console.log(`Seeded demo-data/: tracker data, answers bank, 3 favorites, ${seeds.length} postings across every engine state.`);
}

/** Screenshots of the local test forms, so the Needs-you / dry-run cards have something real to show. */
async function renderShots(): Promise<Record<"greenhouse" | "lever" | "challenge", string>> {
  const { chromium } = await import("playwright");
  const { screenshotDir } = await import("@offerward/core/apply/engine");
  fs.mkdirSync(screenshotDir(), { recursive: true });
  const browser = await chromium.launch();
  const out = {} as Record<"greenhouse" | "lever" | "challenge", string>;
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.route("**/*", (r) => (r.request().url().startsWith("file:") ? r.continue() : r.abort()));
    for (const [key, file] of [["greenhouse", "greenhouse.html"], ["lever", "lever.html"], ["challenge", "challenge.html"]] as const) {
      await page.goto(`file://${path.join(ROOT, "packages/core/tests/fixtures/forms", file)}`);
      out[key] = path.join(screenshotDir(), `demo-${key}.png`);
      await page.screenshot({ path: out[key], fullPage: true });
    }
  } finally {
    await browser.close();
  }
  return out;
}

async function main() {
  if (fresh) fs.rmSync(DATA, { recursive: true, force: true });
  if (fs.existsSync(path.join(DATA, "app.db")) && !fs.existsSync(path.join(DATA, "accounts.db"))) {
    // DATA is this checkout's own demo folder; verify before removing.
    if (path.dirname(DATA) !== ROOT || path.basename(DATA) !== "demo-data") throw new Error(`Refusing to remove ${DATA}: not <repo>/demo-data`);
    console.log("demo-data/ is in the pre-accounts layout — re-seeding (it only ever held dummy data).");
    fs.rmSync(DATA, { recursive: true, force: true });
  }
  if (!fs.existsSync(path.join(DATA, "accounts.db"))) await seedDemo();
  else console.log("Using existing demo-data/ (npm run demo:fresh to reset).");

  console.log(`\nDemo app → http://localhost:${PORT}  — choose "Continue locally" on the login page.`);
  console.log("Gmail is disconnected and the auto-apply engine is off: nothing is sent, submitted or opened.\n");
  fs.mkdirSync(path.join(DATA, "import-folder"), { recursive: true });
  const child = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    stdio: "inherit",
    env: {
      ...process.env,
      JOB_HUNT_DATA: DATA,
      JOB_HUNT_RESUME_FOLDER: path.join(DATA, "import-folder"), // empty: never your files next to the repo
      LOCAL_SIGNIN: "1",
      JOB_HUNT_SINGLE_ACCOUNT: "",
      NEXT_DIST_DIR: ".next-demo",
      AUTO_APPLY_ENABLED: "0",
      APP_URL: `http://localhost:${PORT}`,
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
      LINKEDIN_CLIENT_ID: "",
      LINKEDIN_CLIENT_SECRET: "",
    },
  });
  const stop = () => child.kill("SIGINT");
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  child.on("exit", (code) => process.exit(code ?? 0));
}

main().catch((e) => {
  console.error("demo failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
