# Auto-Apply Engine (M1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Discover jobs from favorite companies and LinkedIn alert emails, score them, and auto-apply on Greenhouse / Lever / Ashby (plus a generic fallback) behind dry-run, caps, and a "Needs you" queue — inside the existing Job Hunt HQ app.

**Architecture:** Pure, unit-tested decision modules (ATS detection, prefilter, gate, field classification, option choice) feed an orchestrating `applyEngine` that drives a Playwright persistent Chromium through small per-ATS adapters built on one shared DOM reader/filler. All AI goes through `lib/llm.ts` (Claude or LM Studio). Everything is persisted in the existing `node:sqlite` DB and surfaced through new Next.js pages and server actions.

**Tech Stack:** Next.js 16 (App Router, server actions), TypeScript, `node:sqlite`, Playwright (`playwright` npm, Chromium), zod 4, vitest 5, existing `lib/llm.ts` / `lib/skills.ts` / `lib/gmail.ts`.

**Spec:** `docs/superpowers/specs/2026-10-06-auto-apply-engine-design.md`

### Deviations from the spec (decided while planning, from verified facts)

1. Postings get an extra state **`dry_run`** ("would have applied") so the user can review and promote to live.
2. The new `applications` column is named **`origin`** (`'email'|'manual'|'auto_apply'`) because `status_source` already exists with a different meaning.
3. The **agent fallback** is a *generic adapter*: the shared DOM reader + AI answer mapping on any page. It never free-clicks. It submits only when the provider is Claude; on LM Studio it fills and parks in Needs you.
4. **Alerts:** the user's inbox only has **LinkedIn** alerts (179), no Indeed/Glassdoor, so M1 parses LinkedIn only. Each listing is resolved by **company + title against the public Greenhouse/Lever/Ashby APIs** — the engine never loads linkedin.com pages.
5. **Cover letters** are generated only when the form's cover-letter field is **required**.
6. **Legal agreements** (arbitration, e-signature, non-compete, background-check consent) and **employer AI-policy questions** always go to Needs you — verified on a live Anthropic Greenhouse form ("AI Policy for Application", "Agreement to Arbitrate").
7. The **per-company cap** counts applications on the board (any origin) in the last 30 days; dry runs don't count toward it (they never reach the employer). Dry runs **do** count toward the daily cap.

## Global Constraints

- Node 26, Next.js **16.3** — before writing any Next.js code read the relevant guide in `node_modules/next/dist/docs/` (`params`/`searchParams`/`cookies()` are async; `middleware` is now `proxy`).
- DB access only through `all/get/run` in `lib/db.ts` (they return plain objects — required for React props). Schema changes are idempotent (`CREATE TABLE IF NOT EXISTS`, guarded `ALTER TABLE`).
- All model calls go through `lib/llm.ts` (`json`, `write`). Never import `@anthropic-ai/sdk` outside `lib/claude.ts`.
- Apply only on company ATS pages. **Never** load linkedin.com / indeed.com pages, never submit LinkedIn Easy Apply.
- **Never** attempt to solve, bypass, or evade CAPTCHA / bot challenges; no stealth plugins, no fingerprint spoofing.
- Defaults: `min_score 75`, `daily_cap 15`, `per_company_cap 2` (per 30 days), `max_age_days 30`, dry-run for the first **7 days**, pause 30–90 s between applications, favorites re-checked every **6 h**, max **10** favorites, AI free text ≤ **150 words**, answer-mapping confidence ≥ **0.8**.
- Honesty rules prefix every apply-time prompt: never invent employers, titles, dates, degrees, metrics, certifications or legal facts.
- **Automated tests never submit a real application** and never hit the network (inject `fetch`, block non-`file:` requests in browser tests).
- Screenshots, browser profile, generated files live under `DATA_DIR` (`data/`, git-ignored).
- Every exported server action begins with `await requireUser()`.
- From Task 16 on, CI (`.github/workflows/ci.yml`) must stay green: types, lint, coverage floor, build, HTTP-security + UI↔backend e2e, gitleaks, Semgrep (ERROR), npm audit (high).
- Commit after each task; end commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Run from `~/Documents/Resumes/job-hunt`: `npx tsc --noEmit && npm run lint && npm test` must be green at the end of every task.

## Review Focus

1. **Crash or restart mid-submit** (process killed after clicking Submit) → the posting must never be submitted again; a leftover run with `result='submitting'` turns into `check_manually`. *(test in Task 12)*
2. **Same job from an alert and from a favorite** → exactly one posting (both resolve to the same canonical `apply_url`). *(test in Task 4)*
3. **Dropdown answer not literally in the options** (bank says `Yes`, option is `Yes, I am authorized to work`; EEO "decline" phrased five different ways) → pick the right option, and if none fits mark the field unknown instead of choosing a wrong one. *(test in Task 8)*
4. **Employer AI-policy / arbitration / e-signature fields** → never auto-agreed; required ones send the application to Needs you, optional ones are left blank. *(test in Task 8)*
5. **Daily cap at the day boundary and Pause pressed mid-queue** → caps count dry-run + live runs since local midnight; pausing stops the queue before the next application. *(tests in Tasks 6 and 13)*

---

## File Map

| File | Responsibility |
|---|---|
| `lib/db.ts` (modify) | New tables + `ensureColumn` migration |
| `lib/engine/prefs.ts` | Preferences store (limits, filters, pause, dry-run window) |
| `lib/apply/answers.ts` | Answers bank: fields, defaults, get/set, seed from profile |
| `lib/net.ts` | `safeFetch` — http(s) only, blocks private networks, manual redirects |
| `lib/text.ts` | `htmlToText`, `decodeEntities` (moved out of `lib/gmail.ts`) |
| `lib/ats/detect.ts` | URL / HTML → `{ats, board, jobId}`; board-token guesses |
| `lib/ats/boards.ts` | Public job APIs → normalized `BoardJob[]`; company + title → matching `BoardJob` |
| `lib/discovery/postings.ts` | Postings store (upsert/dedupe/state) |
| `lib/discovery/favorites.ts` | Favorites CRUD + 6-hourly board watcher |
| `lib/discovery/alerts.ts` | LinkedIn alert parser + ingestion |
| `lib/match/prefilter.ts` | Rule-based filter (pure) |
| `lib/match/gate.ts` | Gate decision (pure) + counts from DB |
| `lib/match/resumePick.ts` | Best-fit resume by keyword overlap (pure) |
| `lib/match/matcher.ts` | AI match score via job-description-analyzer |
| `lib/browser/driver.ts` | Playwright persistent-context driver |
| `lib/apply/types.ts` | `FormField`, `FormSchema`, `FillPlan` types |
| `lib/apply/classifyField.ts` | Label → field kind (pure) + `chooseOption` |
| `lib/apply/dom.ts` | Shared DOM reader / filler / challenge detector |
| `lib/apply/fill.ts` | Builds a `FillPlan` (profile, bank, AI mapping, free text, cover letter) |
| `lib/apply/adapters.ts` | Greenhouse / Lever / Ashby / generic adapters |
| `lib/apply/engine.ts` | One posting → run → outcome (idempotent) |
| `lib/engine/pipeline.ts` | match → gate → queue → drain; `engineTick` |
| `lib/poller.ts` (modify) | Schedule `engineTick` |
| `lib/sync.ts` (modify) | Route alert emails to `ingestAlert` |
| `app/engine-actions.ts` | Server actions for engine UI |
| `app/favorites/page.tsx`, `app/postings/page.tsx` | New pages |
| `components/EnginePanel.tsx` | Board panel: pause, dry-run banner, today's digest, Needs you |
| `components/CheckNowButton.tsx` | Client button: check favorites + match now |
| `components/AnswersBank.tsx`, `components/PrefsForm.tsx` | Answers bank (Profile) and preferences (Settings) forms |
| `app/api/screenshots/[file]/route.ts` | Auth-gated screenshot serving |
| `scripts/live-dry-run.ts` | Manual live dry run against a real posting (never submits) |

---

### Task 1: Engine storage — schema, preferences, answers bank

**Files:**
- Modify: `lib/db.ts`
- Create: `lib/engine/prefs.ts`, `lib/apply/answers.ts`
- Test: `tests/engine/store.test.ts`

**Interfaces:**
- Produces:
  - tables `favorites, postings, answers, preferences, apply_runs`; `applications.posting_id INTEGER`, `applications.origin TEXT DEFAULT 'email'`
  - `getPref(k: PrefKey): string`, `setPref(k: PrefKey, v: string): void`, `prefList(k: PrefKey): string[]`, `prefNum(k: PrefKey): number`, `isPaused(): boolean`, `isDryRun(now?: Date): boolean`, `ensureDryRunWindow(now?: Date): void`, `dryRunDaysLeft(now?: Date): number`
  - `BANK_FIELDS: BankField[]`, `getAnswers(): Record<string,string>`, `setAnswer(k: string, v: string): void`, `missingEssentials(): string[]`, `seedAnswersFromProfile(): void`

- [ ] **Step 1: Write the failing test**

`tests/engine/store.test.ts`:
```ts
import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-store-"));
});

import { all, run } from "../../lib/db";
import { ensureDryRunWindow, getPref, isDryRun, isPaused, prefList, prefNum, setPref, dryRunDaysLeft } from "../../lib/engine/prefs";
import { getAnswers, missingEssentials, seedAnswersFromProfile, setAnswer } from "../../lib/apply/answers";

describe("schema", () => {
  it("creates engine tables and new application columns", () => {
    const tables = all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'").map((t) => t.name);
    for (const t of ["favorites", "postings", "answers", "preferences", "apply_runs"]) expect(tables).toContain(t);
    const cols = all<{ name: string }>("PRAGMA table_info(applications)").map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["posting_id", "origin"]));
  });
});

describe("preferences", () => {
  it("has spec defaults", () => {
    expect(prefNum("min_score")).toBe(75);
    expect(prefNum("daily_cap")).toBe(15);
    expect(prefNum("per_company_cap")).toBe(2);
    expect(prefNum("max_age_days")).toBe(30);
    expect(getPref("ai_free_text")).toBe("1");
    expect(isPaused()).toBe(false);
  });
  it("splits lists on commas and newlines, lowercased", () => {
    setPref("titles", "Senior AI Engineer,\n Staff Engineer ,,");
    expect(prefList("titles")).toEqual(["senior ai engineer", "staff engineer"]);
  });
  it("is dry-run until the 7-day window has passed", () => {
    const start = new Date("2026-10-06T12:00:00Z");
    expect(isDryRun(start)).toBe(true); // no window yet → safe default
    ensureDryRunWindow(start);
    expect(dryRunDaysLeft(start)).toBe(7);
    expect(isDryRun(new Date("2026-10-12T12:00:00Z"))).toBe(true);
    expect(isDryRun(new Date("2026-10-13T12:00:01Z"))).toBe(false);
    ensureDryRunWindow(new Date("2026-11-01T00:00:00Z")); // never moves an existing window
    expect(getPref("dry_run_until")).toBe("2026-10-13T12:00:00.000Z");
  });
});

describe("answers bank", () => {
  it("returns defaults for EEO and how-did-you-hear", () => {
    const a = getAnswers();
    expect(a.gender).toBe("Decline to self-identify");
    expect(a.veteran_status).toBe("Decline to self-identify");
    expect(a.how_did_you_hear).toBe("Company website");
    expect(a.country).toBe("United States");
  });
  it("seeds name/email from the profile without overwriting", () => {
    run("INSERT INTO user(name, email) VALUES('Ada Lovelace', 'a@example.com')");
    setAnswer("email", "kept@example.com");
    seedAnswersFromProfile();
    const a = getAnswers();
    expect(a.first_name).toBe("Ada");
    expect(a.last_name).toBe("Lovelace");
    expect(a.email).toBe("kept@example.com");
  });
  it("lists missing essentials", () => {
    expect(missingEssentials()).toEqual(expect.arrayContaining(["phone", "work_auth_us", "needs_sponsorship_now", "needs_sponsorship_future"]));
    setAnswer("phone", "555-0100");
    expect(missingEssentials()).not.toContain("phone");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/store.test.ts`
Expected: FAIL — `Cannot find module '../../lib/engine/prefs'`.

- [ ] **Step 3: Add schema + migration to `lib/db.ts`**

Append inside the `SCHEMA` template string (before the closing backtick):
```sql
CREATE TABLE IF NOT EXISTS favorites (
  id INTEGER PRIMARY KEY,
  company TEXT NOT NULL,
  careers_url TEXT NOT NULL,
  ats TEXT NOT NULL,
  board TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_checked_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(ats, board)
);
CREATE TABLE IF NOT EXISTS postings (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  company TEXT NOT NULL,
  company_key TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  remote INTEGER NOT NULL DEFAULT 0,
  url TEXT,
  apply_url TEXT UNIQUE,
  ats TEXT NOT NULL,
  board TEXT,
  ats_job_id TEXT,
  description TEXT,
  posted_at TEXT,
  state TEXT NOT NULL DEFAULT 'new',
  state_reason TEXT,
  match_score INTEGER,
  match_json TEXT,
  resume_id INTEGER,
  mode TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source, source_ref)
);
CREATE INDEX IF NOT EXISTS idx_postings_state ON postings(state);
CREATE TABLE IF NOT EXISTS answers (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS preferences (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS apply_runs (
  id INTEGER PRIMARY KEY,
  posting_id INTEGER NOT NULL REFERENCES postings(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  adapter TEXT,
  mode TEXT NOT NULL,
  result TEXT,
  reason TEXT,
  fields_json TEXT,
  ai_answers_json TEXT,
  screenshot_path TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_posting ON apply_runs(posting_id);
```

Add below the `SCHEMA` constant:
```ts
/** Idempotent ALTER TABLE for columns added after the first release. */
function ensureColumn(conn: DatabaseSync, table: string, column: string, ddl: string) {
  const cols = conn.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}
```

In `db()`, right after `conn.exec(SCHEMA);`:
```ts
    ensureColumn(conn, "applications", "posting_id", "posting_id INTEGER");
    ensureColumn(conn, "applications", "origin", "origin TEXT NOT NULL DEFAULT 'email'");
```

- [ ] **Step 4: Create `lib/engine/prefs.ts`**

```ts
import { get, run } from "../db";

export const DEFAULT_PREFS = {
  titles: "", // comma/newline separated phrases; empty = any title
  keywords: "", // at least one must appear in title/description; empty = no check
  exclude_keywords: "intern, internship", // none may appear in the title
  locations: "", // e.g. "denver, colorado, united states"; empty = anywhere
  remote_ok: "1",
  seniority: "", // e.g. "senior, staff, lead, principal"; empty = any
  blocklist: "", // company names never to apply to
  min_score: "75",
  daily_cap: "15",
  per_company_cap: "2",
  max_age_days: "30",
  dry_run_until: "",
  paused: "0",
  ai_free_text: "1",
};
export type PrefKey = keyof typeof DEFAULT_PREFS;

const DRY_RUN_DAYS = 7;

export function getPref(key: PrefKey): string {
  return get<{ value: string }>("SELECT value FROM preferences WHERE key = ?", key)?.value ?? DEFAULT_PREFS[key];
}

export function setPref(key: PrefKey, value: string) {
  run(
    "INSERT INTO preferences(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}

export function prefList(key: PrefKey): string[] {
  return getPref(key)
    .split(/[,\n]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function prefNum(key: PrefKey): number {
  const n = Number(getPref(key));
  return Number.isFinite(n) ? n : Number(DEFAULT_PREFS[key]);
}

export const isPaused = () => getPref("paused") === "1";

/** No window yet counts as dry run — the safe default. */
export function isDryRun(now = new Date()): boolean {
  const until = getPref("dry_run_until");
  return !until || now.getTime() < new Date(until).getTime();
}

/** Starts the 7-day dry-run window the first time the engine is used. Never moves an existing window. */
export function ensureDryRunWindow(now = new Date()) {
  if (getPref("dry_run_until")) return;
  setPref("dry_run_until", new Date(now.getTime() + DRY_RUN_DAYS * 86_400_000).toISOString());
}

export function dryRunDaysLeft(now = new Date()): number {
  const until = getPref("dry_run_until");
  if (!until) return DRY_RUN_DAYS;
  return Math.max(0, Math.ceil((new Date(until).getTime() - now.getTime()) / 86_400_000));
}
```

- [ ] **Step 5: Create `lib/apply/answers.ts`**

```ts
import { all, get, run } from "../db";

export type BankField = { key: string; label: string; options?: string[]; default?: string; essential?: boolean; group: "contact" | "work" | "eligibility" | "eeo" | "consent" };

const YES_NO = ["Yes", "No"];
const DECLINE = "Decline to self-identify";

export const BANK_FIELDS: BankField[] = [
  { key: "first_name", label: "First name", essential: true, group: "contact" },
  { key: "last_name", label: "Last name", essential: true, group: "contact" },
  { key: "email", label: "Email", essential: true, group: "contact" },
  { key: "phone", label: "Phone", essential: true, group: "contact" },
  { key: "city", label: "Current location (city, state)", group: "contact" },
  { key: "country", label: "Country of residence", default: "United States", group: "contact" },
  { key: "linkedin_url", label: "LinkedIn URL", group: "contact" },
  { key: "github_url", label: "GitHub URL", group: "contact" },
  { key: "portfolio_url", label: "Portfolio / website", group: "contact" },
  { key: "current_company", label: "Current or most recent employer", group: "work" },
  { key: "current_title", label: "Current or most recent job title", group: "work" },
  { key: "work_auth_us", label: "Authorized to work in the United States?", options: YES_NO, essential: true, group: "eligibility" },
  { key: "needs_sponsorship_now", label: "Need visa sponsorship now?", options: YES_NO, essential: true, group: "eligibility" },
  { key: "needs_sponsorship_future", label: "Will need visa sponsorship in the future?", options: YES_NO, essential: true, group: "eligibility" },
  { key: "willing_to_relocate", label: "Willing to relocate?", options: YES_NO, group: "work" },
  { key: "remote_preference", label: "Work arrangement preference", options: ["Remote", "Hybrid", "Onsite", "Any"], default: "Any", group: "work" },
  { key: "salary_min", label: "Minimum base salary (number)", group: "work" },
  { key: "salary_currency", label: "Salary currency", default: "USD", group: "work" },
  { key: "start_date", label: "Earliest start date", default: "Two weeks after offer", group: "work" },
  { key: "how_did_you_hear", label: "How did you hear about us?", default: "Company website", group: "work" },
  { key: "gender", label: "Gender (voluntary)", default: DECLINE, group: "eeo" },
  { key: "race_ethnicity", label: "Race / ethnicity (voluntary)", default: DECLINE, group: "eeo" },
  { key: "veteran_status", label: "Veteran status (voluntary)", default: DECLINE, group: "eeo" },
  { key: "disability_status", label: "Disability status (voluntary)", default: DECLINE, group: "eeo" },
  { key: "ack_privacy_notice", label: "OK to acknowledge employers' applicant privacy notices?", options: YES_NO, group: "consent" },
  { key: "certify_accurate", label: "OK to certify my application information is accurate?", options: YES_NO, group: "consent" },
];

export function getAnswers(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of BANK_FIELDS) out[f.key] = f.default ?? "";
  for (const r of all<{ key: string; value: string }>("SELECT key, value FROM answers")) out[r.key] = r.value;
  return out;
}

export function setAnswer(key: string, value: string) {
  if (!BANK_FIELDS.some((f) => f.key === key)) throw new Error(`Unknown answer key: ${key}`);
  run(
    "INSERT INTO answers(key, value, updated_at) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    key,
    value.trim(),
    new Date().toISOString(),
  );
}

export function missingEssentials(): string[] {
  const a = getAnswers();
  return BANK_FIELDS.filter((f) => f.essential && !a[f.key]).map((f) => f.key);
}

/** Fill name/email from the signed-in profile where the bank is still empty. */
export function seedAnswersFromProfile() {
  const u = get<{ name: string; email: string | null }>("SELECT name, email FROM user LIMIT 1");
  if (!u) return;
  const a = getAnswers();
  const [first, ...rest] = u.name.trim().split(/\s+/);
  if (!a.first_name && first && first !== "Me") setAnswer("first_name", first);
  if (!a.last_name && rest.length) setAnswer("last_name", rest.join(" "));
  if (!a.email && u.email) setAnswer("email", u.email);
}
```

- [ ] **Step 6: Run tests**

Run: `npx vitest run tests/engine/store.test.ts && npm test`
Expected: PASS (all existing tests still pass).

- [ ] **Step 7: Commit**

```bash
git add lib/db.ts lib/engine/prefs.ts lib/apply/answers.ts tests/engine/store.test.ts
git commit -m "feat(engine): storage for postings, favorites, preferences, answers bank

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Safe networking + ATS detection

**Files:**
- Create: `lib/net.ts`, `lib/ats/detect.ts`
- Test: `tests/ats/detect.test.ts`

**Interfaces:**
- Produces:
  - `type Fetcher = (url: string, init?: RequestInit) => Promise<Response>`
  - `safeFetch: Fetcher` (http/https only, no private hosts, ≤3 manually validated redirects, 15 s timeout)
  - `isPublicHttpUrl(url: string): boolean`
  - `type Ats = "greenhouse" | "lever" | "ashby"`; `type AtsRef = { ats: Ats; board: string; jobId: string | null }`
  - `detectFromUrl(url: string): AtsRef | null`, `detectFromHtml(html: string): AtsRef | null`, `detectAts(url: string, fetcher?: Fetcher): Promise<AtsRef | null>`
  - `boardCandidates(company: string): string[]`

- [ ] **Step 1: Write the failing test**

`tests/ats/detect.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { boardCandidates, detectAts, detectFromHtml, detectFromUrl } from "../../lib/ats/detect";
import { isPublicHttpUrl, safeFetch } from "../../lib/net";

describe("detectFromUrl", () => {
  it.each([
    ["https://boards.greenhouse.io/stripe", { ats: "greenhouse", board: "stripe", jobId: null }],
    ["https://job-boards.greenhouse.io/anthropic/jobs/4461450008", { ats: "greenhouse", board: "anthropic", jobId: "4461450008" }],
    ["https://boards.greenhouse.io/embed/job_board?for=acme", { ats: "greenhouse", board: "acme", jobId: null }],
    ["https://boards-api.greenhouse.io/v1/boards/figma/jobs", { ats: "greenhouse", board: "figma", jobId: null }],
    ["https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply", { ats: "lever", board: "palantir", jobId: "6ed76ce8-4156-4b60-b120-403538bd66cd" }],
    ["https://jobs.ashbyhq.com/ashby", { ats: "ashby", board: "ashby", jobId: null }],
    ["https://jobs.ashbyhq.com/ashby/7458d4e9-da2e-47bd-98cb-adfda43d42b2/application", { ats: "ashby", board: "ashby", jobId: "7458d4e9-da2e-47bd-98cb-adfda43d42b2" }],
  ])("%s", (url, expected) => {
    expect(detectFromUrl(url)).toEqual(expected);
  });
  it("returns null for non-ATS URLs", () => {
    expect(detectFromUrl("https://stripe.com/jobs")).toBeNull();
    expect(detectFromUrl("https://www.linkedin.com/jobs/view/123")).toBeNull();
  });
});

describe("detectFromHtml", () => {
  it("finds an embedded board in a careers page", () => {
    const html = `<html><script src="https://boards.greenhouse.io/embed/job_board/js?for=notion"></script></html>`;
    expect(detectFromHtml(html)).toEqual({ ats: "greenhouse", board: "notion", jobId: null });
    expect(detectFromHtml(`<a href="https://jobs.lever.co/ramp">Jobs</a>`)).toEqual({ ats: "lever", board: "ramp", jobId: null });
    expect(detectFromHtml("<p>no board here</p>")).toBeNull();
  });
});

describe("detectAts", () => {
  it("fetches the careers page when the URL itself isn't an ATS", async () => {
    const fake = async () => new Response(`<iframe src="https://jobs.ashbyhq.com/linear"></iframe>`, { status: 200 });
    expect(await detectAts("https://linear.app/careers", fake)).toEqual({ ats: "ashby", board: "linear", jobId: null });
  });
});

describe("boardCandidates", () => {
  it("produces slug variants", () => {
    expect(boardCandidates("Scale AI, Inc.")).toEqual(["scaleai", "scale-ai", "scale"]);
    expect(boardCandidates("Notion")).toEqual(["notion"]);
  });
});

describe("safeFetch / isPublicHttpUrl", () => {
  it.each([
    "http://127.0.0.1:3000",
    "http://localhost/x",
    "http://10.0.0.82:1234",
    "http://192.168.1.5",
    "http://172.20.0.1",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/",
    "file:///etc/passwd",
    "ftp://example.com",
    "https://user:pass@example.com",
  ])("blocks %s", async (url) => {
    expect(isPublicHttpUrl(url)).toBe(false);
    await expect(safeFetch(url)).rejects.toThrow(/not allowed/);
  });
  it("allows public https", () => {
    expect(isPublicHttpUrl("https://boards-api.greenhouse.io/v1/boards/x/jobs")).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ats/detect.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `lib/net.ts`**

```ts
// Outbound HTTP for user-supplied URLs (careers pages) and public ATS APIs.
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36 JobHuntHQ";

function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

export function isPublicHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && !isPrivateHost(u.hostname);
  } catch {
    return false;
  }
}

/** fetch() that refuses private networks and re-validates every redirect hop. */
export const safeFetch: Fetcher = async (url, init = {}) => {
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    if (!isPublicHttpUrl(current)) throw new Error(`URL not allowed: ${current}`);
    const res = await fetch(current, {
      ...init,
      redirect: "manual",
      headers: { "User-Agent": UA, Accept: "text/html,application/json;q=0.9,*/*;q=0.8", ...(init.headers ?? {}) },
      signal: init.signal ?? AbortSignal.timeout(15_000),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location")!, current).toString();
      continue;
    }
    return res;
  }
  throw new Error(`Too many redirects: ${url}`);
};
```

- [ ] **Step 4: Create `lib/ats/detect.ts`**

```ts
import { safeFetch, type Fetcher } from "../net";

export type Ats = "greenhouse" | "lever" | "ashby";
export type AtsRef = { ats: Ats; board: string; jobId: string | null };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Order matters: the embed/API forms must win over the generic board form.
const PATTERNS: { ats: Ats; re: RegExp }[] = [
  { ats: "greenhouse", re: /greenhouse\.io\/embed\/job_board(?:\/js)?\?for=([A-Za-z0-9_-]+)/i },
  { ats: "greenhouse", re: /boards-api\.greenhouse\.io\/v1\/boards\/([A-Za-z0-9_-]+)/i },
  { ats: "greenhouse", re: /(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io\/(?!embed\b)([A-Za-z0-9_-]+)(?:\/jobs\/(\d+))?/i },
  { ats: "lever", re: new RegExp(`jobs\\.(?:eu\\.)?lever\\.co\\/([A-Za-z0-9_.-]+)(?:\\/(${UUID}))?`, "i") },
  { ats: "ashby", re: new RegExp(`jobs\\.ashbyhq\\.com\\/([A-Za-z0-9_.%-]+)(?:\\/(${UUID}))?`, "i") },
];

export function detectFromUrl(url: string): AtsRef | null {
  for (const { ats, re } of PATTERNS) {
    const m = url.match(re);
    if (m) return { ats, board: decodeURIComponent(m[1]).toLowerCase(), jobId: m[2] ?? null };
  }
  return null;
}

/** Careers pages usually embed or link the ATS board somewhere in their HTML. */
export function detectFromHtml(html: string): AtsRef | null {
  const ref = detectFromUrl(html);
  return ref ? { ...ref, jobId: null } : null;
}

export async function detectAts(careersUrl: string, fetcher: Fetcher = safeFetch): Promise<AtsRef | null> {
  const direct = detectFromUrl(careersUrl);
  if (direct) return direct;
  const res = await fetcher(careersUrl);
  if (!res.ok) throw new Error(`Couldn't load ${careersUrl} (HTTP ${res.status})`);
  return detectFromUrl(res.url || "") ?? detectFromHtml(await res.text());
}

/** Likely board tokens for a company name, most likely first. */
export function boardCandidates(company: string): string[] {
  const words = company
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(inc|llc|ltd|corp|corporation|co|company|technologies|labs|hq)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return [];
  const out = [words.join(""), words.join("-"), words[0]];
  return [...new Set(out)];
}
```

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/ats/detect.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/net.ts lib/ats/detect.ts tests/ats/detect.test.ts
git commit -m "feat(ats): safe fetch and Greenhouse/Lever/Ashby detection

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Public job-board clients + company/title resolution

**Files:**
- Create: `lib/text.ts`, `lib/ats/boards.ts`
- Modify: `lib/gmail.ts` (import `htmlToText` from `lib/text.ts`, delete its local `stripHtml`)
- Create fixtures: `tests/fixtures/boards/greenhouse.json`, `lever.json`, `ashby.json`
- Test: `tests/ats/boards.test.ts`

**Interfaces:**
- Consumes: `Ats`, `AtsRef`, `boardCandidates` (Task 2); `Fetcher`, `safeFetch` (Task 2); `roleKey` from `lib/match.ts`
- Produces:
  - `htmlToText(html: string): string`, `decodeEntities(s: string): string`
  - `type BoardJob = { ats: Ats; board: string; jobId: string; company: string; title: string; location: string; remote: boolean; url: string; applyUrl: string; description: string; postedAt: string | null }`
  - `listBoardJobs(ref: { ats: Ats; board: string }, fetcher?: Fetcher): Promise<BoardJob[]>` (throws `BoardNotFoundError` on 404)
  - `class BoardNotFoundError extends Error`
  - `titleSimilarity(a: string, b: string): number` (0–1)
  - `findJobOnBoards(company: string, title: string, fetcher?: Fetcher): Promise<BoardJob | null>`
  - `clearBoardCache(): void`

- [ ] **Step 1: Create fixtures (shapes verified against live APIs on 2026-10-06)**

`tests/fixtures/boards/greenhouse.json`:
```json
{
  "jobs": [
    {
      "id": 8172510,
      "title": "Senior Software Engineer, AI Platform",
      "company_name": "Acme",
      "location": { "name": "Remote - US" },
      "absolute_url": "https://acme.com/jobs?gh_jid=8172510",
      "content": "&lt;p&gt;Build &lt;strong&gt;LLM&lt;/strong&gt; platform services.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;5+ years Python&lt;/li&gt;&lt;/ul&gt;",
      "first_published": "2026-09-30T10:00:00-04:00",
      "updated_at": "2026-10-01T10:00:00-04:00"
    },
    {
      "id": 8172511,
      "title": "Account Executive",
      "company_name": "Acme",
      "location": { "name": "New York, NY" },
      "absolute_url": "https://acme.com/jobs?gh_jid=8172511",
      "content": "&lt;p&gt;Sell things.&lt;/p&gt;",
      "first_published": "2026-08-01T10:00:00-04:00",
      "updated_at": "2026-08-01T10:00:00-04:00"
    }
  ],
  "meta": { "total": 2 }
}
```

`tests/fixtures/boards/lever.json`:
```json
[
  {
    "id": "6ed76ce8-4156-4b60-b120-403538bd66cd",
    "text": "Forward Deployed Engineer",
    "categories": { "commitment": "Full-time", "location": "Denver, CO", "team": "Engineering", "allLocations": ["Denver, CO"] },
    "workplaceType": "hybrid",
    "hostedUrl": "https://jobs.lever.co/ramp/6ed76ce8-4156-4b60-b120-403538bd66cd",
    "applyUrl": "https://jobs.lever.co/ramp/6ed76ce8-4156-4b60-b120-403538bd66cd/apply",
    "descriptionPlain": "Work with customers to deploy AI.",
    "lists": [{ "text": "Requirements", "content": "<li>3+ years TypeScript</li>" }],
    "additionalPlain": "Benefits included.",
    "createdAt": 1790000000000
  }
]
```

`tests/fixtures/boards/ashby.json`:
```json
{
  "apiVersion": "1",
  "jobs": [
    {
      "id": "7458d4e9-da2e-47bd-98cb-adfda43d42b2",
      "title": "Staff ML Engineer",
      "location": "Remote - United States",
      "isRemote": true,
      "isListed": true,
      "jobUrl": "https://jobs.ashbyhq.com/linear/7458d4e9-da2e-47bd-98cb-adfda43d42b2",
      "applyUrl": "https://jobs.ashbyhq.com/linear/7458d4e9-da2e-47bd-98cb-adfda43d42b2/application",
      "descriptionPlain": "Own ML infrastructure.",
      "publishedAt": "2026-09-20T14:29:08.532+00:00"
    },
    {
      "id": "00000000-0000-4000-8000-000000000000",
      "title": "Hidden role",
      "location": "Remote",
      "isRemote": true,
      "isListed": false,
      "jobUrl": "https://jobs.ashbyhq.com/linear/00000000-0000-4000-8000-000000000000",
      "applyUrl": "https://jobs.ashbyhq.com/linear/00000000-0000-4000-8000-000000000000/application",
      "descriptionPlain": "x",
      "publishedAt": "2026-09-20T14:29:08.532+00:00"
    }
  ]
}
```

- [ ] **Step 2: Write the failing test**

`tests/ats/boards.test.ts`:
```ts
import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { BoardNotFoundError, clearBoardCache, findJobOnBoards, listBoardJobs, titleSimilarity } from "../../lib/ats/boards";
import { htmlToText } from "../../lib/text";

const fixture = (name: string) => fs.readFileSync(`tests/fixtures/boards/${name}.json`, "utf8");
const json = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "application/json" } });

/** Fake fetcher: routes by URL substring, records calls, 404 otherwise. */
function fakeFetcher(routes: Record<string, string>) {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    for (const [k, v] of Object.entries(routes)) if (url.includes(k)) return json(v);
    return json("{}", 404);
  };
  return Object.assign(f, { calls });
}

beforeEach(() => clearBoardCache());

describe("htmlToText", () => {
  it("decodes escaped HTML and strips tags", () => {
    expect(htmlToText("&lt;p&gt;Build &lt;strong&gt;LLM&lt;/strong&gt;&lt;/p&gt;&lt;li&gt;5+ years&lt;/li&gt;")).toBe("Build LLM\n- 5+ years");
  });
});

describe("listBoardJobs", () => {
  it("normalizes Greenhouse with a canonical apply URL", async () => {
    const f = fakeFetcher({ "boards-api.greenhouse.io/v1/boards/acme/jobs": fixture("greenhouse") });
    const jobs = await listBoardJobs({ ats: "greenhouse", board: "acme" }, f);
    expect(f.calls[0]).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true");
    expect(jobs[0]).toMatchObject({
      ats: "greenhouse",
      board: "acme",
      jobId: "8172510",
      company: "Acme",
      title: "Senior Software Engineer, AI Platform",
      location: "Remote - US",
      remote: true,
      applyUrl: "https://job-boards.greenhouse.io/acme/jobs/8172510",
      postedAt: "2026-09-30T14:00:00.000Z",
    });
    expect(jobs[0].description).toContain("Build LLM platform services.");
  });

  it("normalizes Lever", async () => {
    const f = fakeFetcher({ "api.lever.co/v0/postings/ramp": fixture("lever") });
    const [job] = await listBoardJobs({ ats: "lever", board: "ramp" }, f);
    expect(job).toMatchObject({ ats: "lever", company: "Ramp", title: "Forward Deployed Engineer", location: "Denver, CO", remote: false });
    expect(job.applyUrl).toBe("https://jobs.lever.co/ramp/6ed76ce8-4156-4b60-b120-403538bd66cd/apply");
    expect(job.description).toContain("3+ years TypeScript");
    expect(job.postedAt).toBe(new Date(1790000000000).toISOString());
  });

  it("normalizes Ashby and drops unlisted jobs", async () => {
    const f = fakeFetcher({ "api.ashbyhq.com/posting-api/job-board/linear": fixture("ashby") });
    const jobs = await listBoardJobs({ ats: "ashby", board: "linear" }, f);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ ats: "ashby", company: "Linear", remote: true, title: "Staff ML Engineer" });
  });

  it("throws BoardNotFoundError on 404", async () => {
    await expect(listBoardJobs({ ats: "lever", board: "nope" }, fakeFetcher({}))).rejects.toBeInstanceOf(BoardNotFoundError);
  });
});

describe("findJobOnBoards", () => {
  it("resolves company + title to the ATS job, trying slug variants", async () => {
    const f = fakeFetcher({ "api.ashbyhq.com/posting-api/job-board/linear": fixture("ashby") });
    const job = await findJobOnBoards("Linear", "Staff Machine Learning Engineer", f);
    expect(job?.jobId).toBe("7458d4e9-da2e-47bd-98cb-adfda43d42b2");
  });
  it("returns null when no title is close enough", async () => {
    const f = fakeFetcher({ "api.ashbyhq.com/posting-api/job-board/linear": fixture("ashby") });
    expect(await findJobOnBoards("Linear", "Head of Sales", f)).toBeNull();
  });
  it("caches board lookups (including misses) per company", async () => {
    const f = fakeFetcher({});
    await findJobOnBoards("Nowhere Co", "Engineer", f);
    const n = f.calls.length;
    await findJobOnBoards("Nowhere Co", "Another Engineer", f);
    expect(f.calls.length).toBe(n);
  });
});

describe("titleSimilarity", () => {
  it("treats ML / Machine Learning and Sr / Senior as equal", () => {
    expect(titleSimilarity("Sr. ML Engineer", "Senior Machine Learning Engineer")).toBe(1);
    expect(titleSimilarity("Staff Engineer", "Account Executive")).toBe(0);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/ats/boards.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 4: Create `lib/text.ts` and use it from `lib/gmail.ts`**

`lib/text.ts`:
```ts
export function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

/** HTML (possibly entity-escaped, as Greenhouse returns it) → readable plain text. */
export function htmlToText(html: string): string {
  const raw = /&lt;\w/.test(html) ? decodeEntities(html) : html;
  return decodeEntities(
    raw
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h\d|ul|ol)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
```

In `lib/gmail.ts`: delete the `function stripHtml(html: string): string { ... }` block, add `import { htmlToText } from "./text";`, and change `return plain || stripHtml(html);` to `return plain || htmlToText(html);`.

- [ ] **Step 5: Create `lib/ats/boards.ts`**

```ts
import { safeFetch, type Fetcher } from "../net";
import { htmlToText } from "../text";
import { roleKey } from "../match";
import { boardCandidates, type Ats } from "./detect";

export type BoardJob = {
  ats: Ats;
  board: string;
  jobId: string;
  company: string;
  title: string;
  location: string;
  remote: boolean;
  url: string;
  applyUrl: string;
  description: string;
  postedAt: string | null;
};

export class BoardNotFoundError extends Error {}

const titleCase = (s: string) => s.replace(/(^|[-_ ])(\w)/g, (_, sep, c) => (sep ? " " : "") + c.toUpperCase()).trim();
const iso = (d: string | number | null | undefined) => (d === null || d === undefined || d === "" ? null : new Date(d).toISOString());

async function getJson(url: string, fetcher: Fetcher): Promise<unknown> {
  const res = await fetcher(url);
  if (res.status === 404) throw new BoardNotFoundError(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

type GhJob = { id: number; title: string; company_name?: string; location?: { name?: string }; absolute_url: string; content?: string; first_published?: string; updated_at?: string };
type LeverJob = { id: string; text: string; categories?: { location?: string }; workplaceType?: string; hostedUrl: string; applyUrl: string; descriptionPlain?: string; lists?: { text: string; content: string }[]; additionalPlain?: string; createdAt?: number };
type AshbyJob = { id: string; title: string; location?: string; isRemote?: boolean; isListed?: boolean; jobUrl: string; applyUrl: string; descriptionPlain?: string; publishedAt?: string };

export async function listBoardJobs(ref: { ats: Ats; board: string }, fetcher: Fetcher = safeFetch): Promise<BoardJob[]> {
  const b = encodeURIComponent(ref.board);
  if (ref.ats === "greenhouse") {
    const data = (await getJson(`https://boards-api.greenhouse.io/v1/boards/${b}/jobs?content=true`, fetcher)) as { jobs?: GhJob[] };
    return (data.jobs ?? []).map((j) => {
      const location = j.location?.name ?? "";
      return {
        ats: "greenhouse",
        board: ref.board,
        jobId: String(j.id),
        company: j.company_name || titleCase(ref.board),
        title: j.title,
        location,
        remote: /remote/i.test(location),
        url: j.absolute_url,
        applyUrl: `https://job-boards.greenhouse.io/${b}/jobs/${j.id}`,
        description: htmlToText(j.content ?? ""),
        postedAt: iso(j.first_published ?? j.updated_at),
      };
    });
  }
  if (ref.ats === "lever") {
    const data = (await getJson(`https://api.lever.co/v0/postings/${b}?mode=json`, fetcher)) as LeverJob[];
    return (Array.isArray(data) ? data : []).map((j) => {
      const location = j.categories?.location ?? "";
      const lists = (j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n");
      return {
        ats: "lever",
        board: ref.board,
        jobId: j.id,
        company: titleCase(ref.board),
        title: j.text,
        location,
        remote: j.workplaceType === "remote" || /remote/i.test(location),
        url: j.hostedUrl,
        applyUrl: j.applyUrl,
        description: [j.descriptionPlain, lists, j.additionalPlain].filter(Boolean).join("\n").trim(),
        postedAt: iso(j.createdAt),
      };
    });
  }
  const data = (await getJson(`https://api.ashbyhq.com/posting-api/job-board/${b}`, fetcher)) as { jobs?: AshbyJob[] };
  return (data.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map((j) => ({
      ats: "ashby" as const,
      board: ref.board,
      jobId: j.id,
      company: titleCase(ref.board),
      title: j.title,
      location: j.location ?? "",
      remote: !!j.isRemote || /remote/i.test(j.location ?? ""),
      url: j.jobUrl,
      applyUrl: j.applyUrl,
      description: j.descriptionPlain ?? "",
      postedAt: iso(j.publishedAt),
    }));
}

const SYNONYMS: [RegExp, string][] = [
  [/\bml\b/g, "machine learning"],
  [/\bai\b/g, "artificial intelligence"],
  [/\bswe\b/g, "software engineer"],
  [/\beng\b/g, "engineer"],
  [/\bfde\b/g, "forward deployed engineer"],
];

function titleTokens(title: string): Set<string> {
  let s = roleKey(title);
  for (const [re, rep] of SYNONYMS) s = s.replace(re, rep);
  return new Set(s.split(" ").filter((w) => w.length > 1 && !["and", "the", "of", "for", "remote", "hybrid"].includes(w)));
}

/** Jaccard similarity of normalized title words (0–1). */
export function titleSimilarity(a: string, b: string): number {
  const x = titleTokens(a);
  const y = titleTokens(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / (x.size + y.size - inter);
}

const MATCH_THRESHOLD = 0.6;
const CACHE_MS = 6 * 3_600_000;
const cache = new Map<string, { at: number; jobs: BoardJob[] }>();

export function clearBoardCache() {
  cache.clear();
}

async function jobsForCompany(company: string, fetcher: Fetcher): Promise<BoardJob[]> {
  const key = company.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.jobs;
  let jobs: BoardJob[] = [];
  outer: for (const board of boardCandidates(company)) {
    for (const ats of ["greenhouse", "lever", "ashby"] as const) {
      try {
        const found = await listBoardJobs({ ats, board }, fetcher);
        if (found.length) {
          jobs = found;
          break outer;
        }
      } catch {
        // 404 / network: try the next candidate
      }
    }
  }
  cache.set(key, { at: Date.now(), jobs });
  return jobs;
}

/** Find the company's own ATS posting for a job seen elsewhere (e.g. a LinkedIn alert). */
export async function findJobOnBoards(company: string, title: string, fetcher: Fetcher = safeFetch): Promise<BoardJob | null> {
  const jobs = await jobsForCompany(company, fetcher);
  let best: BoardJob | null = null;
  let bestScore = 0;
  for (const j of jobs) {
    const s = titleSimilarity(title, j.title);
    if (s > bestScore) [best, bestScore] = [j, s];
  }
  return bestScore >= MATCH_THRESHOLD ? best : null;
}
```

- [ ] **Step 6: Run tests**

Run: `npx vitest run tests/ats/boards.test.ts && npm test`
Expected: PASS (gmail change keeps `tests/classify.test.ts` green).

- [ ] **Step 7: Commit**

```bash
git add lib/text.ts lib/gmail.ts lib/ats/boards.ts tests/ats/boards.test.ts tests/fixtures/boards
git commit -m "feat(ats): public job board clients and company/title resolution

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Postings store + favorites watcher

**Files:**
- Create: `lib/discovery/postings.ts`, `lib/discovery/favorites.ts`
- Test: `tests/discovery/postings.test.ts`

**Interfaces:**
- Consumes: `BoardJob`, `listBoardJobs` (Task 3); `detectAts`, `Fetcher` (Task 2); `ensureDryRunWindow` (Task 1); `companyKey`, `pickMatch` from `lib/match.ts`
- Produces:
  - `type PostingState = "new"|"filtered"|"matched"|"queued"|"dry_run"|"applied"|"needs_you"|"skipped"|"check_manually"`
  - `type Posting = { id: number; source: "favorite"|"alert"; source_ref: string; company: string; company_key: string; title: string; location: string|null; remote: number; url: string|null; apply_url: string|null; ats: string; board: string|null; ats_job_id: string|null; description: string|null; posted_at: string|null; state: PostingState; state_reason: string|null; match_score: number|null; match_json: string|null; resume_id: number|null; mode: "dry_run"|"live"|null; created_at: string; updated_at: string }`
  - `type NewPosting = { source: "favorite"|"alert"; sourceRef: string; company: string; title: string; location: string|null; remote: boolean; url: string|null; applyUrl: string|null; ats: string; board: string|null; atsJobId: string|null; description: string|null; postedAt: string|null; state?: PostingState; stateReason?: string }`
  - `postingFromBoardJob(j: BoardJob, source: "favorite"|"alert", sourceRef?: string): NewPosting`
  - `upsertPosting(p: NewPosting): { id: number; created: boolean }`
  - `getPosting(id: number): Posting | undefined`, `listPostings(state?: PostingState, limit?: number): Posting[]`
  - `setPostingState(id: number, state: PostingState, reason?: string | null, extra?: { match_score?: number; match_json?: string; resume_id?: number | null; mode?: "dry_run"|"live" }): void`
  - `alreadyOnBoard(company: string, title: string): boolean`
  - `MAX_FAVORITES = 10`; `type Favorite = { id: number; company: string; careers_url: string; ats: string; board: string; enabled: number; last_checked_at: string|null; last_error: string|null }`
  - `addFavorite(company: string, careersUrl: string, fetcher?: Fetcher): Promise<Favorite>`, `removeFavorite(id)`, `setFavoriteEnabled(id, enabled: boolean)`, `listFavorites(): Favorite[]`
  - `watchFavorites(opts?: { force?: boolean; fetcher?: Fetcher; now?: Date }): Promise<{ checked: number; added: number; errors: string[] }>`

- [ ] **Step 1: Write the failing test**

`tests/discovery/postings.test.ts`:
```ts
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-postings-"));
});

import { createApplication } from "../../lib/applications";
import { getPref } from "../../lib/engine/prefs";
import { listBoardJobs } from "../../lib/ats/boards";
import { addFavorite, listFavorites, MAX_FAVORITES, removeFavorite, watchFavorites } from "../../lib/discovery/favorites";
import { alreadyOnBoard, getPosting, listPostings, postingFromBoardJob, setPostingState, upsertPosting } from "../../lib/discovery/postings";

const gh = fs.readFileSync("tests/fixtures/boards/greenhouse.json", "utf8");
const fetcher = async (url: string) =>
  url.includes("boards-api.greenhouse.io/v1/boards/acme") ? new Response(gh, { status: 200 }) : new Response("{}", { status: 404 });

describe("postings", () => {
  it("dedupes the same job seen from an alert and from a favorite (Review Focus #2)", async () => {
    const [job] = await listBoardJobs({ ats: "greenhouse", board: "acme" }, fetcher);
    const fromFavorite = upsertPosting(postingFromBoardJob(job, "favorite"));
    const fromAlert = upsertPosting(postingFromBoardJob(job, "alert", "linkedin:4474052235"));
    expect(fromFavorite.created).toBe(true);
    expect(fromAlert).toEqual({ id: fromFavorite.id, created: false });
    expect(listPostings().filter((p) => p.ats_job_id === "8172510")).toHaveLength(1);
  });

  it("dedupes board-only alert jobs by source ref", () => {
    const p = { source: "alert" as const, sourceRef: "linkedin:1", company: "Wonderful", title: "FDE", location: null, remote: false, url: null, applyUrl: null, ats: "unknown", board: null, atsJobId: null, description: null, postedAt: null, state: "skipped" as const, stateReason: "board-only" };
    const a = upsertPosting(p);
    expect(upsertPosting(p)).toEqual({ id: a.id, created: false });
    expect(getPosting(a.id)?.state).toBe("skipped");
  });

  it("skips jobs already on the board", () => {
    createApplication({ company: "Globex Inc", role: "Staff Engineer", status: "applied", source: "manual" });
    expect(alreadyOnBoard("Globex", "Staff Engineer")).toBe(true);
    const r = upsertPosting({ source: "alert", sourceRef: "linkedin:2", company: "Globex", title: "Staff Engineer", location: null, remote: false, url: null, applyUrl: "https://job-boards.greenhouse.io/globex/jobs/1", ats: "greenhouse", board: "globex", atsJobId: "1", description: "x", postedAt: null });
    expect(getPosting(r.id)).toMatchObject({ state: "skipped", state_reason: "Already on your board" });
  });

  it("updates state and match fields", () => {
    const id = listPostings("new")[0].id;
    setPostingState(id, "queued", null, { match_score: 88, resume_id: 1, mode: "dry_run" });
    expect(getPosting(id)).toMatchObject({ state: "queued", match_score: 88, mode: "dry_run" });
  });
});

describe("favorites", () => {
  it("adds a favorite by detecting its ATS and starts the dry-run window", async () => {
    const f = await addFavorite("Acme", "https://boards.greenhouse.io/acme", fetcher);
    expect(f).toMatchObject({ ats: "greenhouse", board: "acme", enabled: 1 });
    expect(getPref("dry_run_until")).not.toBe("");
  });

  it("rejects pages with no supported board", async () => {
    const noBoard = async () => new Response("<html>careers</html>", { status: 200 });
    await expect(addFavorite("Mystery", "https://mystery.example/careers", noBoard)).rejects.toThrow(/Greenhouse, Lever or Ashby/);
  });

  it(`enforces the ${MAX_FAVORITES}-company limit`, async () => {
    for (let i = listFavorites().length; i < MAX_FAVORITES; i++) await addFavorite(`Co${i}`, `https://jobs.lever.co/co${i}`, fetcher);
    await expect(addFavorite("Eleven", "https://jobs.lever.co/eleven", fetcher)).rejects.toThrow(/10/);
  });

  it("watcher pulls new postings, respects the 6h interval, records errors", async () => {
    const r1 = await watchFavorites({ force: true, fetcher });
    expect(r1.checked).toBe(MAX_FAVORITES);
    expect(r1.errors.length).toBe(MAX_FAVORITES - 1); // the lever co* boards 404 in the fake
    const r2 = await watchFavorites({ fetcher });
    expect(r2.checked).toBe(0); // all checked < 6h ago
    const later = new Date(Date.now() + 7 * 3_600_000);
    expect((await watchFavorites({ fetcher, now: later })).checked).toBe(MAX_FAVORITES);
    removeFavorite(listFavorites()[0].id);
    expect(listFavorites()).toHaveLength(MAX_FAVORITES - 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/discovery/postings.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Create `lib/discovery/postings.ts`**

```ts
import { all, get, run } from "../db";
import { companyKey, pickMatch, type MatchCandidate } from "../match";
import type { BoardJob } from "../ats/boards";

export type PostingState = "new" | "filtered" | "matched" | "queued" | "dry_run" | "applied" | "needs_you" | "skipped" | "check_manually";

export type Posting = {
  id: number;
  source: "favorite" | "alert";
  source_ref: string;
  company: string;
  company_key: string;
  title: string;
  location: string | null;
  remote: number;
  url: string | null;
  apply_url: string | null;
  ats: string;
  board: string | null;
  ats_job_id: string | null;
  description: string | null;
  posted_at: string | null;
  state: PostingState;
  state_reason: string | null;
  match_score: number | null;
  match_json: string | null;
  resume_id: number | null;
  mode: "dry_run" | "live" | null;
  created_at: string;
  updated_at: string;
};

export type NewPosting = {
  source: "favorite" | "alert";
  sourceRef: string;
  company: string;
  title: string;
  location: string | null;
  remote: boolean;
  url: string | null;
  applyUrl: string | null;
  ats: string;
  board: string | null;
  atsJobId: string | null;
  description: string | null;
  postedAt: string | null;
  state?: PostingState;
  stateReason?: string;
};

export function postingFromBoardJob(j: BoardJob, source: "favorite" | "alert", sourceRef?: string): NewPosting {
  return {
    source,
    sourceRef: sourceRef ?? `${j.ats}:${j.board}:${j.jobId}`,
    company: j.company,
    title: j.title,
    location: j.location || null,
    remote: j.remote,
    url: j.url,
    applyUrl: j.applyUrl,
    ats: j.ats,
    board: j.board,
    atsJobId: j.jobId,
    description: j.description,
    postedAt: j.postedAt,
  };
}

export function alreadyOnBoard(company: string, title: string): boolean {
  const candidates = all<MatchCandidate>("SELECT id, company_key, role FROM applications");
  return !!pickMatch(candidates, company, title);
}

export function upsertPosting(p: NewPosting): { id: number; created: boolean } {
  const existing =
    (p.applyUrl ? get<{ id: number }>("SELECT id FROM postings WHERE apply_url = ?", p.applyUrl) : undefined) ??
    get<{ id: number }>("SELECT id FROM postings WHERE source = ? AND source_ref = ?", p.source, p.sourceRef);
  if (existing) return { id: existing.id, created: false };

  let state: PostingState = p.state ?? "new";
  let reason: string | null = p.stateReason ?? null;
  if (state === "new" && alreadyOnBoard(p.company, p.title)) {
    state = "skipped";
    reason = "Already on your board";
  }
  const id = run(
    `INSERT INTO postings(source, source_ref, company, company_key, title, location, remote, url, apply_url, ats, board, ats_job_id, description, posted_at, state, state_reason)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    p.source,
    p.sourceRef,
    p.company,
    companyKey(p.company),
    p.title,
    p.location,
    p.remote ? 1 : 0,
    p.url,
    p.applyUrl,
    p.ats,
    p.board,
    p.atsJobId,
    p.description,
    p.postedAt,
    state,
    reason,
  );
  return { id, created: true };
}

export function getPosting(id: number): Posting | undefined {
  return get<Posting>("SELECT * FROM postings WHERE id = ?", id);
}

export function listPostings(state?: PostingState, limit = 500): Posting[] {
  return state
    ? all<Posting>("SELECT * FROM postings WHERE state = ? ORDER BY COALESCE(match_score, -1) DESC, created_at DESC LIMIT ?", state, limit)
    : all<Posting>("SELECT * FROM postings ORDER BY created_at DESC LIMIT ?", limit);
}

export function setPostingState(
  id: number,
  state: PostingState,
  reason?: string | null,
  extra: { match_score?: number; match_json?: string; resume_id?: number | null; mode?: "dry_run" | "live" } = {},
) {
  run(
    `UPDATE postings SET state = ?, state_reason = ?,
       match_score = COALESCE(?, match_score), match_json = COALESCE(?, match_json),
       resume_id = COALESCE(?, resume_id), mode = COALESCE(?, mode), updated_at = ?
     WHERE id = ?`,
    state,
    reason ?? null,
    extra.match_score ?? null,
    extra.match_json ?? null,
    extra.resume_id ?? null,
    extra.mode ?? null,
    new Date().toISOString(),
    id,
  );
}
```

- [ ] **Step 4: Create `lib/discovery/favorites.ts`**

```ts
import { all, get, run } from "../db";
import { detectAts } from "../ats/detect";
import { listBoardJobs } from "../ats/boards";
import { safeFetch, type Fetcher } from "../net";
import { safeUrl } from "../safe";
import { ensureDryRunWindow } from "../engine/prefs";
import { postingFromBoardJob, upsertPosting } from "./postings";

export const MAX_FAVORITES = 10;
const RECHECK_MS = 6 * 3_600_000;

export type Favorite = { id: number; company: string; careers_url: string; ats: string; board: string; enabled: number; last_checked_at: string | null; last_error: string | null };

export function listFavorites(): Favorite[] {
  return all<Favorite>("SELECT * FROM favorites ORDER BY company");
}

export async function addFavorite(company: string, careersUrl: string, fetcher: Fetcher = safeFetch): Promise<Favorite> {
  const url = safeUrl(careersUrl);
  if (!url || !company.trim()) throw new Error("Enter a company name and an http(s) careers URL.");
  if (listFavorites().length >= MAX_FAVORITES) throw new Error(`You can follow up to ${MAX_FAVORITES} companies. Remove one first.`);
  const ref = await detectAts(url, fetcher);
  if (!ref) throw new Error("Couldn't find a Greenhouse, Lever or Ashby job board on that page — paste the job board URL instead (e.g. https://boards.greenhouse.io/acme).");
  if (get("SELECT 1 FROM favorites WHERE ats = ? AND board = ?", ref.ats, ref.board)) throw new Error(`${company} is already a favorite.`);
  const id = run("INSERT INTO favorites(company, careers_url, ats, board) VALUES(?, ?, ?, ?)", company.trim(), url, ref.ats, ref.board);
  ensureDryRunWindow();
  return get<Favorite>("SELECT * FROM favorites WHERE id = ?", id)!;
}

export function removeFavorite(id: number) {
  run("DELETE FROM favorites WHERE id = ?", id);
}

export function setFavoriteEnabled(id: number, enabled: boolean) {
  run("UPDATE favorites SET enabled = ? WHERE id = ?", enabled ? 1 : 0, id);
}

/** Pull open jobs from every enabled favorite that's due (every 6 h, or now with force). */
export async function watchFavorites(opts: { force?: boolean; fetcher?: Fetcher; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const result = { checked: 0, added: 0, errors: [] as string[] };
  for (const f of listFavorites().filter((x) => x.enabled)) {
    const due = opts.force || !f.last_checked_at || now.getTime() - new Date(f.last_checked_at).getTime() >= RECHECK_MS;
    if (!due) continue;
    result.checked++;
    try {
      const jobs = await listBoardJobs({ ats: f.ats as "greenhouse" | "lever" | "ashby", board: f.board }, opts.fetcher ?? safeFetch);
      for (const j of jobs) if (upsertPosting(postingFromBoardJob({ ...j, company: f.company }, "favorite")).created) result.added++;
      run("UPDATE favorites SET last_checked_at = ?, last_error = NULL WHERE id = ?", now.toISOString(), f.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`${f.company}: ${msg}`);
      run("UPDATE favorites SET last_checked_at = ?, last_error = ? WHERE id = ?", now.toISOString(), msg, f.id);
    }
  }
  return result;
}
```

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/discovery/postings.test.ts && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/discovery tests/discovery/postings.test.ts
git commit -m "feat(discovery): postings store and favorites board watcher

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: LinkedIn alert emails → postings

**Files:**
- Create: `lib/discovery/alerts.ts`, `tests/fixtures/alerts/linkedin-alert.txt`, `tests/fixtures/alerts/linkedin-recommendations.txt`
- Modify: `lib/sync.ts` (route alerts before classification)
- Test: `tests/discovery/alerts.test.ts`

**Interfaces:**
- Consumes: `findJobOnBoards`, `Fetcher` (Task 3); `upsertPosting`, `postingFromBoardJob` (Task 4); `ParsedMessage` from `lib/gmail.ts`; `processEmail` from `lib/sync.ts`
- Produces:
  - `isJobAlert(from: string): boolean`
  - `type AlertJob = { title: string; company: string; location: string; link: string; sourceRef: string }`
  - `parseLinkedInAlert(body: string): AlertJob[]`
  - `ingestAlert(m: Pick<ParsedMessage, "from" | "body">, fetcher?: Fetcher): Promise<{ jobs: number; resolved: number }>`
  - `SyncResult` gains `alertJobs: number`

- [ ] **Step 1: Create fixtures (format captured from the user's inbox on 2026-10-06, IDs replaced)**

`tests/fixtures/alerts/linkedin-alert.txt`:
```text
Your job alert for Senior Software Engineer in United States
New jobs match your preferences.

Senior Software Engineer, AI Platform (Remote)
TalentHop
United States
View job: https://www.linkedin.com/comm/jobs/view/4000000001/?trackingId=AAA

---------------------------------------------------------

Staff ML Engineer
Linear
San Francisco, CA
View job: https://www.linkedin.com/comm/jobs/view/4000000002/?trackingId=BBB

---------------------------------------------------------

Fullstack Engineer (Senior and Staff)
Gametime
San Francisco, CA
View job: https://www.linkedin.com/comm/jobs/view/4000000003/?trackingId=CCC

See all jobs: https://www.linkedin.com/comm/jobs/search/?keywords=x
```

`tests/fixtures/alerts/linkedin-recommendations.txt`:
```text
Expand your search

Recommendations based on your activity.

Full Stack jobs
https://www.linkedin.com/comm/jobs/search-results/?keywords=Senior

Senior Full Stack Engineer, AI Scheduling
Calendly
United States
View job: https://www.linkedin.com/comm/jobs/view/4000000004/?trackingId=DDD
```

- [ ] **Step 2: Write the failing test**

`tests/discovery/alerts.test.ts`:
```ts
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-alerts-"));
});

import { ingestAlert, isJobAlert, parseLinkedInAlert } from "../../lib/discovery/alerts";
import { listPostings } from "../../lib/discovery/postings";
import { clearBoardCache } from "../../lib/ats/boards";

const alert = fs.readFileSync("tests/fixtures/alerts/linkedin-alert.txt", "utf8");
const recs = fs.readFileSync("tests/fixtures/alerts/linkedin-recommendations.txt", "utf8");

describe("isJobAlert", () => {
  it("recognizes LinkedIn job alert senders only", () => {
    expect(isJobAlert("LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>")).toBe(true);
    expect(isJobAlert("LinkedIn <jobs-noreply@linkedin.com>")).toBe(true);
    expect(isJobAlert("LinkedIn <inmail-hit-reply@linkedin.com>")).toBe(false); // recruiter InMail
    expect(isJobAlert("LinkedIn News <editors-noreply@linkedin.com>")).toBe(false);
  });
});

describe("parseLinkedInAlert", () => {
  it("extracts title / company / location / job id", () => {
    expect(parseLinkedInAlert(alert)).toEqual([
      { title: "Senior Software Engineer, AI Platform (Remote)", company: "TalentHop", location: "United States", link: "https://www.linkedin.com/comm/jobs/view/4000000001/", sourceRef: "linkedin:4000000001" },
      { title: "Staff ML Engineer", company: "Linear", location: "San Francisco, CA", link: "https://www.linkedin.com/comm/jobs/view/4000000002/", sourceRef: "linkedin:4000000002" },
      { title: "Fullstack Engineer (Senior and Staff)", company: "Gametime", location: "San Francisco, CA", link: "https://www.linkedin.com/comm/jobs/view/4000000003/", sourceRef: "linkedin:4000000003" },
    ]);
  });
  it("ignores search links in recommendation emails", () => {
    expect(parseLinkedInAlert(recs).map((j) => j.company)).toEqual(["Calendly"]);
  });
  it("returns [] for unrelated text", () => {
    expect(parseLinkedInAlert("Here are jobs you may be interested in...")).toEqual([]);
  });
});

describe("ingestAlert", () => {
  it("creates ATS postings when resolvable and board-only skips otherwise — never fetching linkedin.com", async () => {
    clearBoardCache();
    const ashby = fs.readFileSync("tests/fixtures/boards/ashby.json", "utf8");
    const calls: string[] = [];
    const fetcher = async (url: string) => {
      calls.push(url);
      return url.includes("api.ashbyhq.com/posting-api/job-board/linear") ? new Response(ashby) : new Response("{}", { status: 404 });
    };
    const r = await ingestAlert({ from: "jobalerts-noreply@linkedin.com", body: alert }, fetcher);
    expect(r).toEqual({ jobs: 3, resolved: 1 });
    expect(calls.some((u) => u.includes("linkedin.com"))).toBe(false);
    const linear = listPostings().find((p) => p.company === "Linear")!;
    expect(linear).toMatchObject({ source: "alert", ats: "ashby", state: "new", source_ref: "linkedin:4000000002" });
    expect(linear.apply_url).toContain("jobs.ashbyhq.com/linear/");
    const talenthop = listPostings().find((p) => p.company === "TalentHop")!;
    expect(talenthop).toMatchObject({ ats: "unknown", state: "skipped", apply_url: null });
    expect(talenthop.state_reason).toMatch(/board-only/i);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/discovery/alerts.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 4: Create `lib/discovery/alerts.ts`**

```ts
import { findJobOnBoards } from "../ats/boards";
import { safeFetch, type Fetcher } from "../net";
import type { ParsedMessage } from "../gmail";
import { postingFromBoardJob, upsertPosting } from "./postings";

// LinkedIn job-alert and job-recommendation senders. Recruiter InMails use other addresses.
const ALERT_SENDERS = /\b(jobalerts-noreply|jobs-noreply)@linkedin\.com\b/i;

export function isJobAlert(from: string): boolean {
  return ALERT_SENDERS.test(from);
}

export type AlertJob = { title: string; company: string; location: string; link: string; sourceRef: string };

/** LinkedIn alerts list jobs as: title / company / location / "View job: <url>". */
export function parseLinkedInAlert(body: string): AlertJob[] {
  const lines = body.split(/\r?\n/).map((l) => l.trim());
  const jobs: AlertJob[] = [];
  lines.forEach((line, i) => {
    const m = line.match(/^View job:\s*(https:\/\/www\.linkedin\.com\/comm\/jobs\/view\/(\d+)\/?)/i);
    if (!m) return;
    const prev: string[] = [];
    for (let j = i - 1; j >= 0 && prev.length < 3; j--) {
      if (!lines[j] || /^-{5,}$/.test(lines[j])) {
        if (prev.length) break;
        continue;
      }
      prev.unshift(lines[j]);
    }
    if (prev.length < 3) return;
    const [title, company, location] = prev;
    jobs.push({ title, company, location, link: `https://www.linkedin.com/comm/jobs/view/${m[2]}/`, sourceRef: `linkedin:${m[2]}` });
  });
  return jobs;
}

/**
 * Turn an alert email into postings. Each job is resolved on the company's own ATS by
 * company + title via public job APIs — linkedin.com is never fetched.
 */
export async function ingestAlert(m: Pick<ParsedMessage, "from" | "body">, fetcher: Fetcher = safeFetch) {
  const jobs = parseLinkedInAlert(m.body);
  let resolved = 0;
  for (const j of jobs) {
    const found = await findJobOnBoards(j.company, j.title, fetcher).catch(() => null);
    if (found) {
      resolved++;
      upsertPosting({ ...postingFromBoardJob({ ...found, company: j.company }, "alert", j.sourceRef), url: j.link });
    } else {
      upsertPosting({
        source: "alert",
        sourceRef: j.sourceRef,
        company: j.company,
        title: j.title,
        location: j.location,
        remote: /remote/i.test(`${j.title} ${j.location}`),
        url: j.link,
        applyUrl: null,
        ats: "unknown",
        board: null,
        atsJobId: null,
        description: null,
        postedAt: null,
        state: "skipped",
        stateReason: "Board-only: no Greenhouse/Lever/Ashby posting found for this company",
      });
    }
  }
  return { jobs: jobs.length, resolved };
}
```

- [ ] **Step 5: Route alerts in `lib/sync.ts`**

1. Add import: `import { ingestAlert, isJobAlert } from "./discovery/alerts";`
2. In `SyncResult` add `alertJobs: number;` and initialize `alertJobs: 0` in `const result: SyncResult = { ... }`.
3. Inside the `for (const id of batch)` loop, replace
```ts
        const m = await getMessage(id);
        const c = await classifyEmail(m);
        result.classified++;
```
with
```ts
        const m = await getMessage(id);
        result.classified++;
        if (isJobAlert(m.from)) {
          // Job alerts feed the auto-apply engine; they never create board cards themselves.
          result.alertJobs += (await ingestAlert(m)).jobs;
          processEmail(m, null, threshold);
          continue;
        }
        const c = await classifyEmail(m);
```

- [ ] **Step 6: Run tests**

Run: `npx vitest run tests/discovery/alerts.test.ts && npm test`
Expected: PASS. (`tests/features.test.ts`'s `m-newsletter` comes from `jobs-noreply@linkedin.com` with no "View job:" lines → 0 jobs, no network, still stored as `other`.)

- [ ] **Step 7: Commit**

```bash
git add lib/discovery/alerts.ts lib/sync.ts tests/discovery/alerts.test.ts tests/fixtures/alerts
git commit -m "feat(discovery): LinkedIn alert emails become ATS postings

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Prefilter + gate

**Files:**
- Create: `lib/match/prefilter.ts`, `lib/match/gate.ts`
- Test: `tests/match/prefilter-gate.test.ts`

**Interfaces:**
- Consumes: `prefList`, `prefNum`, `getPref`, `isPaused`, `isDryRun` (Task 1); `Posting` (Task 4); `companyKey`, `roleKey`
- Produces:
  - `type Prefs = { titles: string[]; keywords: string[]; excludeKeywords: string[]; locations: string[]; remoteOk: boolean; seniority: string[]; blocklist: string[]; maxAgeDays: number }`
  - `loadPrefs(): Prefs`
  - `prefilter(p: { title: string; company: string; location: string | null; remote: boolean; description: string | null; postedAt: string | null }, prefs: Prefs, now?: Date): { pass: true } | { pass: false; reason: string }`
  - `type GateInput = { score: number; minScore: number; ageDays: number | null; maxAgeDays: number; alreadyApplied: boolean; companyLast30: number; perCompanyCap: number; paused: boolean; appliedToday: number; dailyCap: number; dryRun: boolean }`
  - `type GateDecision = { action: "apply" | "dry_run" | "skip" | "hold"; reason: string }`
  - `gate(i: GateInput): GateDecision`
  - `startOfLocalDay(now?: Date): Date`
  - `appliedToday(now?: Date): number`, `companyApplicationsLast30(companyKey: string, now?: Date): number`
  - `gateInputFor(p: Posting, score: number, now?: Date): GateInput`

- [ ] **Step 1: Write the failing test**

`tests/match/prefilter-gate.test.ts`:
```ts
import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-gate-"));
});

import { prefilter, type Prefs } from "../../lib/match/prefilter";
import { appliedToday, companyApplicationsLast30, gate, startOfLocalDay, type GateInput } from "../../lib/match/gate";
import { run } from "../../lib/db";
import { createApplication } from "../../lib/applications";

const prefs: Prefs = { titles: ["engineer"], keywords: ["python", "typescript"], excludeKeywords: ["intern"], locations: ["denver", "colorado"], remoteOk: true, seniority: ["senior", "staff"], blocklist: ["evil corp"], maxAgeDays: 30 };
const now = new Date("2026-10-06T18:00:00Z");
const job = { title: "Senior Software Engineer", company: "Acme", location: "Denver, CO", remote: false, description: "Python services", postedAt: "2026-10-01T00:00:00Z" };

describe("prefilter", () => {
  it("passes a good match", () => expect(prefilter(job, prefs, now)).toEqual({ pass: true }));
  it.each([
    [{ company: "Evil Corp" }, /blocked/i],
    [{ postedAt: "2026-08-01T00:00:00Z" }, /days old/i],
    [{ title: "Senior Account Executive" }, /title/i],
    [{ title: "Senior Software Engineer Intern" }, /excluded/i],
    [{ title: "Software Engineer" }, /seniority/i],
    [{ location: "London, UK" }, /location/i],
    [{ description: "Go and Rust" }, /keyword/i],
  ])("rejects %o", (patch, reason) => {
    const r = prefilter({ ...job, ...patch }, prefs, now);
    expect(r.pass).toBe(false);
    if (!r.pass) expect(r.reason).toMatch(reason);
  });
  it("accepts remote jobs anywhere when remote_ok", () => {
    expect(prefilter({ ...job, location: "Remote - US", remote: true }, prefs, now)).toEqual({ pass: true });
  });
  it("empty preferences let everything through except age/blocklist", () => {
    const open: Prefs = { titles: [], keywords: [], excludeKeywords: [], locations: [], remoteOk: true, seniority: [], blocklist: [], maxAgeDays: 30 };
    expect(prefilter({ ...job, title: "Barista", location: "Paris" }, open, now)).toEqual({ pass: true });
  });
});

const base: GateInput = { score: 80, minScore: 75, ageDays: 5, maxAgeDays: 30, alreadyApplied: false, companyLast30: 0, perCompanyCap: 2, paused: false, appliedToday: 0, dailyCap: 15, dryRun: false };

describe("gate", () => {
  it("applies when everything passes", () => expect(gate(base).action).toBe("apply"));
  it("dry-runs during the dry-run window", () => expect(gate({ ...base, dryRun: true }).action).toBe("dry_run"));
  it.each([
    [{ alreadyApplied: true }, "skip"],
    [{ score: 74 }, "skip"],
    [{ ageDays: 31 }, "skip"],
    [{ companyLast30: 2 }, "skip"],
    [{ paused: true }, "hold"],
    [{ appliedToday: 15 }, "hold"],
  ] as const)("%o → %s", (patch, action) => expect(gate({ ...base, ...patch }).action).toBe(action));
  it("unknown age is allowed", () => expect(gate({ ...base, ageDays: null }).action).toBe("apply"));
});

describe("counts (Review Focus #5)", () => {
  it("daily count includes dry runs and live, from local midnight", () => {
    const midnight = startOfLocalDay(now);
    run("INSERT INTO postings(id, source, source_ref, company, company_key, title, ats) VALUES(1, 'favorite', 'r1', 'Acme', 'acme', 'Eng', 'greenhouse')");
    const ins = (at: Date, result: string) => run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(1, ?, 'live', ?)", at.toISOString(), result);
    ins(new Date(midnight.getTime() - 60_000), "submitted"); // yesterday
    ins(new Date(midnight.getTime() + 60_000), "submitted");
    ins(new Date(midnight.getTime() + 120_000), "dry_run_ok");
    ins(new Date(midnight.getTime() + 180_000), "needs_you"); // doesn't count
    expect(appliedToday(now)).toBe(2);
  });
  it("company count uses board applications from the last 30 days", () => {
    createApplication({ company: "Acme Inc", role: "A", status: "applied", source: "manual", at: "2026-09-20T00:00:00.000Z" });
    createApplication({ company: "Acme", role: "B", status: "applied", source: "manual", at: "2026-08-01T00:00:00.000Z" });
    expect(companyApplicationsLast30("acme", now)).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/match/prefilter-gate.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Create `lib/match/prefilter.ts`**

```ts
import { companyKey } from "../match";
import { getPref, prefList, prefNum } from "../engine/prefs";

export type Prefs = { titles: string[]; keywords: string[]; excludeKeywords: string[]; locations: string[]; remoteOk: boolean; seniority: string[]; blocklist: string[]; maxAgeDays: number };

export function loadPrefs(): Prefs {
  return {
    titles: prefList("titles"),
    keywords: prefList("keywords"),
    excludeKeywords: prefList("exclude_keywords"),
    locations: prefList("locations"),
    remoteOk: getPref("remote_ok") === "1",
    seniority: prefList("seniority"),
    blocklist: prefList("blocklist"),
    maxAgeDays: prefNum("max_age_days"),
  };
}

const has = (hay: string, needle: string) => new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(hay);

/** Cheap rules applied before any AI call. */
export function prefilter(
  p: { title: string; company: string; location: string | null; remote: boolean; description: string | null; postedAt: string | null },
  prefs: Prefs,
  now = new Date(),
): { pass: true } | { pass: false; reason: string } {
  const ck = companyKey(p.company);
  if (prefs.blocklist.some((b) => ck === companyKey(b))) return { pass: false, reason: "Company is blocked" };
  if (p.postedAt) {
    const age = (now.getTime() - new Date(p.postedAt).getTime()) / 86_400_000;
    if (age > prefs.maxAgeDays) return { pass: false, reason: `Posting is ${Math.floor(age)} days old` };
  }
  if (prefs.titles.length && !prefs.titles.some((t) => has(p.title, t))) return { pass: false, reason: "Title not in your target titles" };
  const excluded = prefs.excludeKeywords.find((k) => has(p.title, k));
  if (excluded) return { pass: false, reason: `Title has excluded keyword "${excluded}"` };
  if (prefs.seniority.length && !prefs.seniority.some((s) => has(p.title, s))) return { pass: false, reason: "Seniority doesn't match" };
  if (prefs.locations.length) {
    const okRemote = p.remote && prefs.remoteOk;
    const okPlace = !!p.location && prefs.locations.some((l) => has(p.location!, l));
    if (!okRemote && !okPlace) return { pass: false, reason: "Location doesn't match" };
  }
  if (prefs.keywords.length && !prefs.keywords.some((k) => has(`${p.title}\n${p.description ?? ""}`, k))) return { pass: false, reason: "None of your keywords appear" };
  return { pass: true };
}
```

- [ ] **Step 4: Create `lib/match/gate.ts`**

```ts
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
    "SELECT COUNT(*) n FROM apply_runs WHERE result IN ('submitted','dry_run_ok','submitting') AND started_at >= ?",
    startOfLocalDay(now).toISOString(),
  )!.n;
}

/** Applications on the board (any origin) to this company in the last 30 days. */
export function companyApplicationsLast30(companyKey: string, now = new Date()): number {
  return get<{ n: number }>(
    "SELECT COUNT(*) n FROM applications WHERE company_key = ? AND applied_at IS NOT NULL AND applied_at >= ?",
    companyKey,
    new Date(now.getTime() - 30 * 86_400_000).toISOString(),
  )!.n;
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
```

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/match/prefilter-gate.test.ts && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/match/prefilter.ts lib/match/gate.ts tests/match/prefilter-gate.test.ts
git commit -m "feat(match): rule prefilter and apply gate with daily/company caps

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Best-fit resume + AI match score

**Files:**
- Create: `lib/match/resumePick.ts`, `lib/match/matcher.ts`
- Test: `tests/match/matcher.test.ts`

**Interfaces:**
- Consumes: `json` from `lib/llm.ts`; `loadSkill`; `listResumes` from `lib/resumes.ts`
- Produces:
  - `pickResume(jd: string, resumes: { id: number; text: string; is_default: number }[]): number | null`
  - `HONESTY_RULES: string` (exported, reused by Tasks 8 and 12)
  - `type MatchResult = { score: number; reasons: string[]; gaps: string[]; resumeId: number | null }`
  - `matchPosting(p: { company: string; title: string; description: string | null }): Promise<MatchResult>`

- [ ] **Step 1: Write the failing test**

`tests/match/matcher.test.ts`:
```ts
import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-matcher-"));
});

const llm = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../../lib/llm", async (orig) => ({ ...(await orig<typeof import("../../lib/llm")>()), json: llm.json }));

import { pickResume } from "../../lib/match/resumePick";
import { HONESTY_RULES, matchPosting } from "../../lib/match/matcher";
import { saveResume } from "../../lib/resumes";

describe("pickResume", () => {
  const resumes = [
    { id: 1, text: "Frontend React designer CSS Figma", is_default: 1 },
    { id: 2, text: "Python LLM RAG evaluation pipelines Kubernetes AWS", is_default: 0 },
  ];
  it("picks the resume sharing the most job keywords", () => {
    expect(pickResume("We need Python and LLM evaluation experience on AWS", resumes)).toBe(2);
  });
  it("falls back to the default resume when nothing overlaps", () => {
    expect(pickResume("Forklift operator", resumes)).toBe(1);
  });
  it("returns null with no resumes", () => expect(pickResume("x", [])).toBeNull());
});

describe("matchPosting", () => {
  it("scores with the job-description-analyzer skill and clamps output", async () => {
    await saveResume("ai.txt", Buffer.from("Python LLM RAG evaluation"));
    llm.json.mockResolvedValueOnce({ score: 104, reasons: ["LLM work"], gaps: [] });
    const r = await matchPosting({ company: "Acme", title: "AI Engineer", description: "Python LLM" });
    expect(r.score).toBe(100);
    expect(r.resumeId).not.toBeNull();
    const [, system, user] = llm.json.mock.calls[0];
    expect(system.startsWith(HONESTY_RULES)).toBe(true);
    expect(system).toContain("# Job Description Analyzer");
    expect(user).toContain("AI Engineer at Acme");
  });
  it("throws when the model returns nothing usable", async () => {
    llm.json.mockResolvedValueOnce(null);
    await expect(matchPosting({ company: "A", title: "B", description: "C" })).rejects.toThrow(/match/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/match/matcher.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Create `lib/match/resumePick.ts`**

```ts
const STOP = new Set("the and for with you our are will your from that this have has job role team work years experience about into able using".split(" "));

function tokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((w) => w.length >= 2 && !STOP.has(w)),
  );
}

/** Best-fit resume by keyword overlap with the job description (no AI). Ties → default resume. */
export function pickResume(jd: string, resumes: { id: number; text: string; is_default: number }[]): number | null {
  if (!resumes.length) return null;
  const jdT = tokens(jd);
  let best = resumes.find((r) => r.is_default) ?? resumes[0];
  let bestScore = 0;
  for (const r of resumes) {
    const rT = tokens(r.text);
    let overlap = 0;
    for (const w of jdT) if (rT.has(w)) overlap++;
    const score = overlap / Math.sqrt(rT.size || 1);
    if (score > bestScore + 1e-9) [best, bestScore] = [r, score];
  }
  return best.id;
}
```

- [ ] **Step 4: Create `lib/match/matcher.ts`**

```ts
import { z } from "zod";
import { json } from "../llm";
import { loadSkill } from "../skills";
import { listResumes } from "../resumes";
import { pickResume } from "./resumePick";

export const HONESTY_RULES = `RULES (highest priority):
- Never invent employers, titles, dates, degrees, metrics, certifications, or legal facts (work authorization, sponsorship, criminal history, agreements).
- Use only facts present in the candidate's resume/profile/answers. If information is missing, say so instead of guessing.`;

const MATCH_RULES = `${HONESTY_RULES}

Score how well the candidate matches this job using the framework below. Return JSON only:
- score: integer 0-100 (the framework's OVERALL MATCH SCORE). Be calibrated: 75+ only if the candidate meets nearly all REQUIRED qualifications.
- reasons: up to 5 short strings (strongest matches)
- gaps: up to 5 short strings (missing requirements)`;

const MatchSchema = z.object({ score: z.number(), reasons: z.array(z.string()), gaps: z.array(z.string()) });

export type MatchResult = { score: number; reasons: string[]; gaps: string[]; resumeId: number | null };

export async function matchPosting(p: { company: string; title: string; description: string | null }): Promise<MatchResult> {
  const resumes = listResumes();
  const jd = p.description ?? "";
  const resumeId = pickResume(`${p.title}\n${jd}`, resumes);
  const resume = resumes.find((r) => r.id === resumeId);
  const raw = await json(
    MatchSchema,
    `${MATCH_RULES}\n\n---\n\n${loadSkill("job-description-analyzer")}`,
    `Candidate resume:\n${resume?.text ?? "(no resume uploaded)"}\n\n=== Job: ${p.title} at ${p.company} ===\n${jd.slice(0, 6000)}`,
  );
  const parsed = MatchSchema.safeParse(raw);
  if (!parsed.success) throw new Error("The model didn't return a usable match score");
  const { score, reasons, gaps } = parsed.data;
  return { score: Math.round(Math.max(0, Math.min(100, score))), reasons: reasons.slice(0, 5), gaps: gaps.slice(0, 5), resumeId };
}
```

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/match/matcher.test.ts && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/match/resumePick.ts lib/match/matcher.ts tests/match/matcher.test.ts
git commit -m "feat(match): best-fit resume and AI match score

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Form model, field classification, and the fill planner

**Files:**
- Create: `lib/apply/types.ts`, `lib/apply/classifyField.ts`, `lib/apply/fill.ts`
- Modify: `lib/tools.ts` (export `OUTPUT_RULES`)
- Test: `tests/apply/classify-fill.test.ts`

**Interfaces:**
- Consumes: `json`, `write` (`lib/llm.ts`); `HONESTY_RULES` (Task 7); `getAnswers` (Task 1); `loadSkill`; `OUTPUT_RULES` (`lib/tools.ts`)
- Produces:
  - `type FieldType = "text"|"email"|"tel"|"url"|"number"|"date"|"textarea"|"file"|"select"|"multiselect"|"radio"|"checkbox"|"checkboxes"|"combobox"`
  - `type FormField = { key: string; label: string; type: FieldType; required: boolean; options: string[]; selector: string }`
  - `type FormSchema = { fields: FormField[]; submitSelector: string }`
  - `type FillValue = { key: string; value: string | string[]; source: "profile"|"bank"|"ai_map"|"ai_text"|"resume"|"cover_letter"; label: string }`
  - `type FillPlan = { values: FillValue[]; unknown: { key: string; label: string; reason: string }[] }`
  - `type FieldKind = { kind: "profile"; key: string } | { kind: "resume" } | { kind: "cover_letter" } | { kind: "eeo"; key: string } | { kind: "consent"; key: string } | { kind: "sponsorship" } | { kind: "legal_block" } | { kind: "ai_policy" } | { kind: "free_text" } | { kind: "question" }`
  - `classifyField(f: Pick<FormField,"label"|"type"|"key">): FieldKind`
  - `chooseOption(options: string[], value: string): string | null`
  - `type FillContext = { answers: Record<string,string>; resumePath: string; job: { company: string; title: string; description: string }; candidate: string; aiFreeText: boolean; workDir: string }`
  - `planFill(schema: FormSchema, ctx: FillContext): Promise<FillPlan>`

- [ ] **Step 1: Write the failing test**

`tests/apply/classify-fill.test.ts`:
```ts
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const llm = vi.hoisted(() => ({ json: vi.fn(), write: vi.fn() }));
vi.mock("../../lib/llm", async (orig) => ({ ...(await orig<typeof import("../../lib/llm")>()), json: llm.json, write: llm.write }));

import { chooseOption, classifyField } from "../../lib/apply/classifyField";
import { planFill, type FillContext } from "../../lib/apply/fill";
import type { FormField } from "../../lib/apply/types";

const f = (label: string, type: FormField["type"] = "text", extra: Partial<FormField> = {}): FormField => ({ key: label, label, type, required: true, options: [], selector: `#${label}`, ...extra });

describe("classifyField", () => {
  it.each([
    ["First Name", "profile:first_name"],
    ["Legal last name", "profile:last_name"],
    ["Full name", "profile:full_name"],
    ["Email", "profile:email"],
    ["Phone", "profile:phone"],
    ["Please select the country where you currently reside.", "profile:country"],
    ["Current location", "profile:city"],
    ["LinkedIn Profile", "profile:linkedin_url"],
    ["GitHub URL", "profile:github_url"],
    ["Portfolio URL", "profile:portfolio_url"],
    ["Who is your current or previous employer?", "profile:current_company"],
    ["What is your current or previous job title?", "profile:current_title"],
    ["How did you hear about this job?", "profile:how_did_you_hear"],
    ["When is the earliest you would want to start working with us?", "profile:start_date"],
    ["Are you legally authorized to work in the United States?", "profile:work_auth_us"],
    ["Will you now or will you in the future require employment visa sponsorship?", "sponsorship"],
    ["Gender", "eeo:gender"],
    ["Are you Hispanic/Latino?", "eeo:race_ethnicity"],
    ["Veteran Status", "eeo:veteran_status"],
    ["Disability Status", "eeo:disability_status"],
    ["What are your pronouns?", "eeo:decline"],
    ["I acknowledge the Applicant Privacy Notice", "consent:ack_privacy_notice"],
    ["I certify that the information provided is true and accurate", "consent:certify_accurate"],
    ["Agreement to Arbitrate", "legal_block"],
    ["Please type your full name as an electronic signature", "legal_block"],
    ["AI Policy for Application", "ai_policy"],
    ["Did you use AI tools to write this application?", "ai_policy"],
    ["Why Anthropic?", "free_text"],
    ["Are you open to relocating to SF?", "question"],
  ])("%s → %s", (label, expected) => {
    const k = classifyField(f(label));
    expect([k.kind, "key" in k ? k.key : ""].filter(Boolean).join(":")).toBe(expected);
  });
  it("uses field type for resume / cover letter / free text", () => {
    expect(classifyField(f("Resume/CV", "file")).kind).toBe("resume");
    expect(classifyField(f("Cover Letter", "file")).kind).toBe("cover_letter");
    expect(classifyField(f("Describe the best engineer you've worked with", "textarea")).kind).toBe("free_text");
    expect(classifyField(f("Experience with AI tooling?", "textarea")).kind).toBe("free_text"); // not an AI *policy*
  });
});

describe("chooseOption (Review Focus #3)", () => {
  it("matches exactly, by prefix, and decline synonyms", () => {
    expect(chooseOption(["Yes", "No"], "yes")).toBe("Yes");
    expect(chooseOption(["Yes, I am authorized to work", "No, I am not"], "Yes")).toBe("Yes, I am authorized to work");
    for (const decline of ["I don't wish to answer", "Decline To Self Identify", "I prefer not to answer", "Prefer not to say", "I do not want to disclose"])
      expect(chooseOption(["Man", "Woman", decline], "Decline to self-identify")).toBe(decline);
  });
  it("returns null rather than a wrong option", () => {
    expect(chooseOption(["Canada", "Mexico"], "United States")).toBeNull();
    expect(chooseOption(["Yes", "No"], "Maybe")).toBeNull();
  });
});

describe("planFill", () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-fill-"));
  const ctx: FillContext = {
    answers: { first_name: "Ada", last_name: "Lovelace", email: "a@example.com", phone: "555-0100", city: "Denver, CO", country: "United States", linkedin_url: "https://linkedin.com/in/a", work_auth_us: "Yes", needs_sponsorship_now: "No", needs_sponsorship_future: "No", gender: "Decline to self-identify", ack_privacy_notice: "", certify_accurate: "Yes", willing_to_relocate: "Yes" },
    resumePath: "/tmp/resume.pdf",
    job: { company: "Acme", title: "AI Engineer", description: "Build LLM apps" },
    candidate: "Candidate: Ada",
    aiFreeText: true,
    workDir,
  };

  it("fills profile, bank, EEO, sponsorship, resume; writes free text; maps questions via AI", async () => {
    llm.write.mockResolvedValueOnce("I build retrieval systems. ".repeat(40)); // > 150 words → trimmed
    llm.json.mockResolvedValueOnce({ answers: [{ key: "Are you open to relocating to SF?", bank_key: "willing_to_relocate", option: "Yes", confidence: 0.92 }] });
    const plan = await planFill(
      {
        submitSelector: "button",
        fields: [
          f("First Name"),
          f("Full name", "text", { required: false }),
          f("Resume/CV", "file"),
          f("Gender", "select", { options: ["Male", "Female", "Decline To Self Identify"], required: false }),
          f("Will you now or will you in the future require employment visa sponsorship?", "combobox", { options: ["Yes", "No"] }),
          f("Why Acme?", "textarea"),
          f("Are you open to relocating to SF?", "radio", { options: ["Yes", "No"] }),
          f("Additional Information", "textarea", { required: false }),
        ],
      },
      ctx,
    );
    const v = Object.fromEntries(plan.values.map((x) => [x.label, x.value]));
    expect(v["First Name"]).toBe("Ada");
    expect(v["Full name"]).toBe("Ada Lovelace");
    expect(v["Resume/CV"]).toBe("/tmp/resume.pdf");
    expect(v["Gender"]).toBe("Decline To Self Identify");
    expect(v["Will you now or will you in the future require employment visa sponsorship?"]).toBe("No");
    expect(v["Are you open to relocating to SF?"]).toBe("Yes");
    expect(String(v["Why Acme?"]).split(/\s+/).length).toBeLessThanOrEqual(150);
    expect("Additional Information" in v).toBe(false); // optional free text is never AI-written
    expect(plan.unknown).toEqual([]);
    const [system] = llm.write.mock.calls[0];
    expect(system).toMatch(/^RULES \(highest priority\)/);
  });

  it("required legal agreements, AI policy, missing consent and low-confidence mappings → unknown (Review Focus #4)", async () => {
    llm.json.mockResolvedValueOnce({ answers: [{ key: "Have you ever interviewed at Acme?", bank_key: "", option: "No", confidence: 0.4 }] });
    const plan = await planFill(
      {
        submitSelector: "button",
        fields: [
          f("Agreement to Arbitrate", "checkbox"),
          f("AI Policy for Application", "combobox", { options: ["Yes", "No"] }),
          f("I acknowledge the Applicant Privacy Notice", "checkbox"),
          f("Have you ever interviewed at Acme?", "combobox", { options: ["Yes", "No"] }),
          f("Non-compete acknowledgement", "checkbox", { required: false }),
        ],
      },
      ctx,
    );
    expect(plan.unknown.map((u) => u.label)).toEqual(["Agreement to Arbitrate", "AI Policy for Application", "I acknowledge the Applicant Privacy Notice", "Have you ever interviewed at Acme?"]);
    expect(plan.values).toEqual([]); // optional legal field left blank
  });

  it("free text becomes unknown when AI free text is turned off", async () => {
    const plan = await planFill({ submitSelector: "b", fields: [f("Why Acme?", "textarea")] }, { ...ctx, aiFreeText: false });
    expect(plan.unknown[0].reason).toMatch(/free text/i);
  });

  it("generates a cover letter file only when required", async () => {
    llm.write.mockResolvedValueOnce("Dear Acme team, ...");
    const plan = await planFill({ submitSelector: "b", fields: [f("Cover Letter", "file"), f("Cover Letter (optional)", "file", { required: false })] }, ctx);
    expect(plan.values).toHaveLength(1);
    expect(plan.values[0].source).toBe("cover_letter");
    expect(fs.readFileSync(String(plan.values[0].value), "utf8")).toContain("Dear Acme team");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/apply/classify-fill.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Create `lib/apply/types.ts`**

```ts
export type FieldType = "text" | "email" | "tel" | "url" | "number" | "date" | "textarea" | "file" | "select" | "multiselect" | "radio" | "checkbox" | "checkboxes" | "combobox";

export type FormField = { key: string; label: string; type: FieldType; required: boolean; options: string[]; selector: string };

export type FormSchema = { fields: FormField[]; submitSelector: string };

export type FillValue = {
  key: string;
  label: string;
  value: string | string[];
  source: "profile" | "bank" | "ai_map" | "ai_text" | "resume" | "cover_letter";
};

export type FillPlan = { values: FillValue[]; unknown: { key: string; label: string; reason: string }[] };
```

- [ ] **Step 4: Create `lib/apply/classifyField.ts`**

```ts
import type { FormField } from "./types";

export type FieldKind =
  | { kind: "profile"; key: string }
  | { kind: "resume" }
  | { kind: "cover_letter" }
  | { kind: "eeo"; key: string }
  | { kind: "consent"; key: string }
  | { kind: "sponsorship" }
  | { kind: "legal_block" }
  | { kind: "ai_policy" }
  | { kind: "free_text" }
  | { kind: "question" };

// Order matters: first match wins.
const RULES: [RegExp, FieldKind][] = [
  [/arbitrat|non-?compete|non-?solicit|electronic signature|e-?signature|sign(ature)? (here|below)|background (check|investigation)|drug (test|screen)|i (hereby )?agree to (the )?terms/, { kind: "legal_block" }],
  [/\bai policy\b|\b(ai|artificial intelligence|generative ai|chatgpt|llms?)\b[^?]*\b(polic(y|ies)|in (this|your) application)|\b(use[ds]?|using)\b[^?]*\b(ai|artificial intelligence|chatgpt|llms?)\b[^?]*\b(write|writing|complete|prepare|application|answers?)\b/, { kind: "ai_policy" }],
  [/privacy (notice|policy|statement)|data (processing|protection)|gdpr|consent to (the )?(processing|collection|storage)/, { kind: "consent", key: "ack_privacy_notice" }],
  [/\b(certify|attest)\b|information .*(true|accurate|complete)/, { kind: "consent", key: "certify_accurate" }],
  [/sponsor/, { kind: "sponsorship" }],
  [/authori[sz]ed to work|legally (eligible|authori[sz]ed)|right to work|work authori[sz]ation|eligible to work/, { kind: "profile", key: "work_auth_us" }],
  [/\bgender\b|\bsex\b/, { kind: "eeo", key: "gender" }],
  [/\brace\b|ethnic|hispanic|latin[oax]/, { kind: "eeo", key: "race_ethnicity" }],
  [/veteran/, { kind: "eeo", key: "veteran_status" }],
  [/disab/, { kind: "eeo", key: "disability_status" }],
  [/pronoun|sexual orientation|transgender|age range|how old/, { kind: "eeo", key: "decline" }],
  [/^(legal |preferred )?first name|given name/, { kind: "profile", key: "first_name" }],
  [/^(legal )?last name|surname|family name/, { kind: "profile", key: "last_name" }],
  [/^(full |legal |your )?name$|full (legal )?name/, { kind: "profile", key: "full_name" }],
  [/e-?mail/, { kind: "profile", key: "email" }],
  [/phone|mobile/, { kind: "profile", key: "phone" }],
  [/^country\b|country (of|where) .*resid|where .*currently resid/, { kind: "profile", key: "country" }],
  [/linkedin/, { kind: "profile", key: "linkedin_url" }],
  [/github/, { kind: "profile", key: "github_url" }],
  [/portfolio|personal (web)?site|^website/, { kind: "profile", key: "portfolio_url" }],
  [/current (or previous |or most recent )?(company|employer)|previous employer|^(current )?company$|^org/, { kind: "profile", key: "current_company" }],
  [/current (or previous |or most recent )?(job )?title/, { kind: "profile", key: "current_title" }],
  [/how did you (hear|find|learn)|where did you (hear|find|learn)|referral source/, { kind: "profile", key: "how_did_you_hear" }],
  [/start date|earliest .*start|when can you start|available to start/, { kind: "profile", key: "start_date" }],
  [/salary|compensation expectation|desired (pay|compensation)/, { kind: "profile", key: "salary_min" }],
  [/current location|^location$|^city\b|where are you (currently )?(based|located)\??$/, { kind: "profile", key: "city" }],
];

const FREE_TEXT_LABEL = /^why\b|why (do|are|would) you|describe|tell us|what (excites|interests|draws)|cover note|in a few sentences/;

export function classifyField(f: Pick<FormField, "label" | "type" | "key">): FieldKind {
  const label = f.label.toLowerCase().replace(/[*✱]/g, "").replace(/\s+/g, " ").trim();
  if (f.type === "file") return /cover/.test(label) ? { kind: "cover_letter" } : { kind: "resume" };
  if (/cover letter/.test(label)) return { kind: "cover_letter" };
  if (/resume|\bcv\b|curriculum/.test(label) && f.type !== "textarea") return { kind: "resume" };
  for (const [re, kind] of RULES) if (re.test(label)) return kind;
  if (f.type === "textarea" || FREE_TEXT_LABEL.test(label)) return { kind: "free_text" };
  return { kind: "question" };
}

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
const DECLINE = /decline|prefer not|don'?t wish|do not wish|not (want )?to (say|answer|disclose|identify)|choose not/;

/** Pick the option that means `value`; null when nothing fits (never a wrong option). */
export function chooseOption(options: string[], value: string): string | null {
  const v = norm(value);
  if (!v) return null;
  const exact = options.find((o) => norm(o) === v);
  if (exact) return exact;
  if (DECLINE.test(v)) return options.find((o) => DECLINE.test(norm(o))) ?? null;
  const prefix = options.filter((o) => norm(o).startsWith(v + ",") || norm(o).startsWith(v + " ") || norm(o).startsWith(v + "."));
  return prefix.length === 1 ? prefix[0] : null;
}
```

- [ ] **Step 5: Export `OUTPUT_RULES` from `lib/tools.ts`**

Change `const OUTPUT_RULES =` to `export const OUTPUT_RULES =`.

- [ ] **Step 6: Create `lib/apply/fill.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { json, write } from "../llm";
import { loadSkill } from "../skills";
import { OUTPUT_RULES } from "../tools";
import { HONESTY_RULES } from "../match/matcher";
import { chooseOption, classifyField } from "./classifyField";
import type { FillPlan, FillValue, FormField, FormSchema } from "./types";

export type FillContext = {
  answers: Record<string, string>;
  resumePath: string;
  job: { company: string; title: string; description: string };
  candidate: string;
  aiFreeText: boolean;
  workDir: string;
};

const MAX_WORDS = 150;
const MIN_CONFIDENCE = 0.8;
const CHOICE: FormField["type"][] = ["select", "multiselect", "radio", "checkboxes", "combobox"];

/** Turn a bank value into a field value. Choice fields must land on a real option. */
function valueFor(field: FormField, raw: string): string | null {
  if (!raw) return null;
  if (field.type === "checkbox") return /^yes|true$/i.test(raw) ? "Yes" : null;
  if (CHOICE.includes(field.type) && field.options.length) return chooseOption(field.options, raw);
  return raw;
}

function profileValue(key: string, a: Record<string, string>): string {
  if (key === "full_name") return [a.first_name, a.last_name].filter(Boolean).join(" ");
  if (key === "salary_min" && a.salary_min) return a.salary_currency ? `${a.salary_min} ${a.salary_currency}` : a.salary_min;
  return a[key] ?? "";
}

function trimWords(s: string, max: number): string {
  const words = s.trim().split(/\s+/);
  return words.length <= max ? s.trim() : words.slice(0, max).join(" ").replace(/[,;:]?$/, "…");
}

const MapSchema = z.object({ answers: z.array(z.object({ key: z.string(), bank_key: z.string(), option: z.string(), confidence: z.number() })) });

/** One AI call maps the remaining questions to bank entries; answers must come from the bank. */
async function mapQuestions(fields: FormField[], answers: Record<string, string>) {
  if (!fields.length) return new Map<string, { bankKey: string; option: string; confidence: number }>();
  const bank = Object.entries(answers)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  const questions = fields.map((f) => ({ key: f.key, question: f.label, options: f.options }));
  const raw = await json(
    MapSchema,
    `${HONESTY_RULES}\n\nMap each job-application question to the candidate's ANSWER BANK. Use ONLY the bank. If the bank doesn't clearly answer a question, return bank_key "" and confidence 0. For questions with options, "option" must be exactly one of the options; otherwise "option" is the answer text.`,
    `ANSWER BANK:\n${bank}\n\nQUESTIONS (JSON):\n${JSON.stringify(questions)}`,
  );
  const parsed = MapSchema.safeParse(raw);
  const out = new Map<string, { bankKey: string; option: string; confidence: number }>();
  if (parsed.success) for (const a of parsed.data.answers) out.set(a.key, { bankKey: a.bank_key, option: a.option, confidence: a.confidence });
  return out;
}

async function freeText(field: FormField, ctx: FillContext): Promise<string> {
  const text = await write(
    `${HONESTY_RULES}\n- Answer in the candidate's voice, first person, at most ${MAX_WORDS} words, plain text, no headings.\n- Use only facts from the resume/profile; connect them to the job description.`,
    `${ctx.candidate}\n\n=== Job: ${ctx.job.title} at ${ctx.job.company} ===\n${ctx.job.description.slice(0, 4000)}\n\nApplication question: ${field.label}`,
    600,
  );
  return trimWords(text, MAX_WORDS);
}

async function coverLetterFile(ctx: FillContext, key: string): Promise<string> {
  const text = await write(
    `${HONESTY_RULES}\n\n${OUTPUT_RULES}\nOutput plain text (no Markdown), under 300 words.\n\n---\n\n${loadSkill("cover-letter-generator")}`,
    `${ctx.candidate}\n\n=== Job: ${ctx.job.title} at ${ctx.job.company} ===\n${ctx.job.description.slice(0, 5000)}`,
    1500,
  );
  fs.mkdirSync(ctx.workDir, { recursive: true });
  const file = path.join(ctx.workDir, `cover-letter-${key.replace(/[^\w-]/g, "_")}.txt`);
  fs.writeFileSync(file, text.replace(/[#*_`]/g, ""));
  return file;
}

export async function planFill(schema: FormSchema, ctx: FillContext): Promise<FillPlan> {
  const plan: FillPlan = { values: [], unknown: [] };
  const add = (f: FormField, value: string | string[], source: FillValue["source"]) => plan.values.push({ key: f.key, label: f.label, value, source });
  const miss = (f: FormField, reason: string) => {
    if (f.required) plan.unknown.push({ key: f.key, label: f.label, reason });
  };
  const toMap: FormField[] = [];

  for (const f of schema.fields) {
    const k = classifyField(f);
    switch (k.kind) {
      case "resume":
        add(f, ctx.resumePath, "resume");
        break;
      case "cover_letter":
        if (f.required) {
          if (f.type === "file") add(f, await coverLetterFile(ctx, f.key), "cover_letter");
          else add(f, (await freeText({ ...f, label: "Write a short cover letter" }, ctx)).trim(), "cover_letter");
        }
        break;
      case "legal_block":
        miss(f, "Legal agreement — needs you");
        break;
      case "ai_policy":
        miss(f, "Employer AI policy — needs you");
        break;
      case "consent":
      case "profile":
      case "eeo": {
        const raw = k.kind === "eeo" && k.key === "decline" ? "Decline to self-identify" : profileValue(k.key, ctx.answers);
        const v = valueFor(f, raw);
        if (v) add(f, v, k.kind === "profile" ? "profile" : "bank");
        else miss(f, raw ? `No option matches your answer "${raw}"` : `Missing answer: ${k.key}`);
        break;
      }
      case "sponsorship": {
        const label = f.label.toLowerCase();
        const now = ctx.answers.needs_sponsorship_now;
        const future = ctx.answers.needs_sponsorship_future;
        const raw = /future/.test(label) && /\bnow\b|current/.test(label) ? (now === "Yes" || future === "Yes" ? "Yes" : now && future ? "No" : "") : /future/.test(label) ? future : now;
        const v = valueFor(f, raw ?? "");
        if (v) add(f, v, "bank");
        else miss(f, "Missing sponsorship answer");
        break;
      }
      case "free_text":
        if (!f.required) break; // optional free text is never AI-written
        if (ctx.aiFreeText) add(f, await freeText(f, ctx), "ai_text");
        else miss(f, "Free-text answer needed (AI free text is off)");
        break;
      case "question":
        toMap.push(f);
        break;
    }
  }

  const mapped = await mapQuestions(toMap, ctx.answers);
  for (const f of toMap) {
    const m = mapped.get(f.key);
    const bankValue = m?.bankKey ? ctx.answers[m.bankKey] : "";
    if (!m || m.confidence < MIN_CONFIDENCE || !bankValue) {
      miss(f, "Not in your answers bank");
      continue;
    }
    const v = f.options.length ? chooseOption(f.options, m.option) : CHOICE.includes(f.type) ? m.option : bankValue;
    if (v) add(f, v, "ai_map");
    else miss(f, "No option matches your answer");
  }
  return plan;
}
```

- [ ] **Step 7: Run tests**

Run: `npx vitest run tests/apply/classify-fill.test.ts && npm test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add lib/apply/types.ts lib/apply/classifyField.ts lib/apply/fill.ts lib/tools.ts tests/apply/classify-fill.test.ts
git commit -m "feat(apply): field classification, option choice and fill planner

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Browser driver + shared DOM reader/filler

**Files:**
- Modify: `package.json` (add `playwright`), `next.config.ts` (`serverExternalPackages`)
- Create: `lib/browser/driver.ts`, `lib/apply/dom.ts`, `tests/fixtures/forms/basic.html`, `tests/fixtures/forms/challenge.html`, `tests/helpers/browser.ts`
- Test: `tests/apply/dom.test.ts`

**Interfaces:**
- Produces:
  - `interface BrowserDriver { newPage(): Promise<Page>; close(): Promise<void> }` (`Page` from `playwright`)
  - `launchDriver(opts?: { headless?: boolean; profileDir?: string }): Promise<BrowserDriver>`
  - `readFields(page: Page, scope: string): Promise<FormField[]>`
  - `fillField(page: Page, field: FormField, value: string | string[]): Promise<void>`
  - `hasVisibleChallenge(page: Page): Promise<boolean>`
  - `looksClosed(page: Page): Promise<boolean>`
  - test helper `openFixture(name: string): Promise<{ page: Page; close: () => Promise<void> }>` (blocks all non-`file:` requests)

- [ ] **Step 1: Install Playwright**

```bash
npm i playwright
npx playwright install chromium
```
In `next.config.ts` change `serverExternalPackages: ["pdf-parse"]` to `serverExternalPackages: ["pdf-parse", "playwright", "playwright-core"]`.

- [ ] **Step 2: Create fixtures**

`tests/fixtures/forms/basic.html`:
```html
<!doctype html>
<html><head><meta charset="utf-8"><title>basic</title></head>
<body>
<form id="f">
  <label for="first_name">First Name*</label><input id="first_name" type="text" aria-required="true">
  <label>Email ✱<input type="email" name="email" required></label>
  <label for="bio">Why us?</label><textarea id="bio"></textarea>
  <label for="cv">Resume</label><input id="cv" type="file">
  <label for="gender">Gender</label>
  <select id="gender"><option value="">Select...</option><option>Male</option><option>Female</option><option>Decline To Self Identify</option></select>
  <fieldset><legend>Authorized to work in the US? *</legend>
    <label><input type="radio" name="auth" value="y" required> Yes</label>
    <label><input type="radio" name="auth" value="n"> No</label>
  </fieldset>
  <fieldset><legend>Languages</legend>
    <label><input type="checkbox" name="lang" value="en"> English</label>
    <label><input type="checkbox" name="lang" value="es"> Spanish</label>
  </fieldset>
  <label><input type="checkbox" id="privacy"> I acknowledge the privacy notice</label>
  <label for="country">Country*</label><input id="country" role="combobox" aria-required="true" data-options="United States|Canada">
  <input type="hidden" name="secret" value="x">
  <input type="text" id="invisible" style="display:none">
  <button type="submit">Submit application</button>
</form>
<script>
  document.querySelectorAll('[role=combobox]').forEach((el) => el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const hit = el.dataset.options.split('|').find((o) => o.toLowerCase().startsWith(el.value.toLowerCase()));
    el.dataset.selected = hit || '';
  }));
  document.getElementById('f').addEventListener('submit', (e) => e.preventDefault());
</script>
</body></html>
```

`tests/fixtures/forms/challenge.html`:
```html
<!doctype html>
<html><head><meta charset="utf-8"><title>challenge</title></head>
<body>
<form><label for="a">Name</label><input id="a"><button>Submit</button></form>
<iframe src="https://www.google.com/recaptcha/api2/bframe?k=test" style="width:400px;height:580px;border:0"></iframe>
</body></html>
```

`tests/helpers/browser.ts`:
```ts
import path from "node:path";
import { chromium, type Page } from "playwright";

/** Open a local fixture with all network access blocked (tests never touch the internet). */
export async function openFixture(name: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.route("**/*", (route) => (route.request().url().startsWith("file:") ? route.continue() : route.abort()));
  await page.goto(fixtureUrl(name));
  return { page, close: () => browser.close() };
}

export const fixtureUrl = (name: string) => "file://" + path.resolve("tests/fixtures/forms", name);
```

- [ ] **Step 3: Write the failing test**

`tests/apply/dom.test.ts`:
```ts
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright";
import { fillField, hasVisibleChallenge, looksClosed, readFields } from "../../lib/apply/dom";
import { launchDriver } from "../../lib/browser/driver";
import { fixtureUrl, openFixture } from "../helpers/browser";

describe("dom reader/filler", { timeout: 60_000 }, () => {
  let page: Page;
  let close: () => Promise<void>;
  beforeAll(async () => ({ page, close } = await openFixture("basic.html")));
  afterAll(() => close());

  it("reads labelled fields, groups radios/checkboxes, skips hidden ones", async () => {
    const fields = await readFields(page, "form");
    const byLabel = Object.fromEntries(fields.map((f) => [f.label, f]));
    expect(Object.keys(byLabel)).toEqual(["First Name", "Email", "Why us?", "Resume", "Gender", "Authorized to work in the US?", "Languages", "I acknowledge the privacy notice", "Country"]);
    expect(byLabel["First Name"]).toMatchObject({ type: "text", required: true, selector: "#first_name" });
    expect(byLabel["Email"]).toMatchObject({ type: "email", required: true, selector: 'input[name="email"]' });
    expect(byLabel["Gender"].options).toEqual(["Male", "Female", "Decline To Self Identify"]);
    expect(byLabel["Authorized to work in the US?"]).toMatchObject({ type: "radio", required: true, options: ["Yes", "No"] });
    expect(byLabel["Languages"]).toMatchObject({ type: "checkboxes", options: ["English", "Spanish"] });
    expect(byLabel["I acknowledge the privacy notice"].type).toBe("checkbox");
    expect(byLabel["Country"]).toMatchObject({ type: "combobox", required: true });
  });

  it("fills every field type", async () => {
    const fields = await readFields(page, "form");
    const get = (l: string) => fields.find((f) => f.label === l)!;
    const cv = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jh-dom-")), "cv.txt");
    fs.writeFileSync(cv, "resume");
    await fillField(page, get("First Name"), "Ada");
    await fillField(page, get("Resume"), cv);
    await fillField(page, get("Gender"), "Decline To Self Identify");
    await fillField(page, get("Authorized to work in the US?"), "Yes");
    await fillField(page, get("Languages"), ["English", "Spanish"]);
    await fillField(page, get("I acknowledge the privacy notice"), "Yes");
    await fillField(page, get("Country"), "United");
    expect(await page.inputValue("#first_name")).toBe("Ada");
    expect(await page.$eval("#cv", (e) => (e as HTMLInputElement).files?.[0]?.name)).toBe("cv.txt");
    expect(await page.$eval("#gender", (e) => (e as HTMLSelectElement).selectedOptions[0].text)).toBe("Decline To Self Identify");
    expect(await page.isChecked('input[name="auth"][value="y"]')).toBe(true);
    expect(await page.isChecked('input[name="lang"][value="es"]')).toBe(true);
    expect(await page.isChecked("#privacy")).toBe(true);
    expect(await page.$eval("#country", (e) => (e as HTMLElement).dataset.selected)).toBe("United States");
  });

  it("detects closed postings", async () => {
    await page.setContent("<h1>This job is no longer accepting applications</h1>");
    expect(await looksClosed(page)).toBe(true);
  });
});

describe("challenge detection", { timeout: 60_000 }, () => {
  it("flags a visible reCAPTCHA challenge, not an ordinary page", async () => {
    const c = await openFixture("challenge.html");
    expect(await hasVisibleChallenge(c.page)).toBe(true);
    await c.page.goto(fixtureUrl("basic.html"));
    expect(await hasVisibleChallenge(c.page)).toBe(false);
    await c.close();
  });
});

describe("launchDriver", { timeout: 60_000 }, () => {
  it("opens pages in a persistent profile", async () => {
    const d = await launchDriver({ headless: true, profileDir: fs.mkdtempSync(path.join(os.tmpdir(), "jh-prof-")) });
    const p = await d.newPage();
    await p.goto(fixtureUrl("basic.html"));
    expect(await p.title()).toBe("basic");
    await d.close();
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run tests/apply/dom.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 5: Create `lib/browser/driver.ts`**

```ts
import path from "node:path";
import { chromium, type Page } from "playwright";
import { DATA_DIR } from "../db";

// One seam for the browser. M3 swaps this for Electron's Chromium (Playwright can drive it too).
export interface BrowserDriver {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}

export async function launchDriver(opts: { headless?: boolean; profileDir?: string } = {}): Promise<BrowserDriver> {
  const ctx = await chromium.launchPersistentContext(opts.profileDir ?? path.join(DATA_DIR, "browser-profile"), {
    headless: opts.headless ?? process.env.APPLY_HEADLESS !== "0",
    viewport: { width: 1280, height: 1000 },
    acceptDownloads: false,
  });
  return { newPage: () => ctx.newPage(), close: () => ctx.close() };
}
```

- [ ] **Step 6: Create `lib/apply/dom.ts`**

```ts
import type { Page } from "playwright";
import type { FieldType, FormField } from "./types";

/** Read every fillable field inside `scope` (falls back to <body>). Runs in the page. */
export async function readFields(page: Page, scope: string): Promise<FormField[]> {
  const raw = await page.evaluate((scopeSel) => {
    const root = document.querySelector(scopeSel) ?? document.body;
    const txt = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
    const ownLabel = (el: HTMLInputElement) => {
      const byLabel = el.labels && el.labels.length ? el.labels[0].innerText : "";
      const ids = el.getAttribute("aria-labelledby");
      const byAria = ids ? ids.split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? "").join(" ") : "";
      return txt(byLabel || byAria || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "");
    };
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
    };
    const groupLabel = (inputs: HTMLInputElement[], optionTexts: string[]) => {
      const legend = inputs[0].closest("fieldset")?.querySelector("legend")?.innerText;
      if (legend) return txt(legend);
      const grp = inputs[0].closest("[role=radiogroup],[role=group]");
      if (grp?.getAttribute("aria-label")) return txt(grp.getAttribute("aria-label"));
      let node: HTMLElement | null = inputs[0].parentElement;
      while (node && !inputs.every((i) => node!.contains(i))) node = node.parentElement;
      for (let n: HTMLElement | null = node; n && n !== root.parentElement; n = n.parentElement) {
        const cand = Array.from(n.querySelectorAll("label, legend, p, span, div"))
          .map((e) => txt((e as HTMLElement).innerText))
          .find((t) => t && !optionTexts.includes(t) && t.length < 300 && !optionTexts.some((o) => t === o));
        if (cand) return cand;
      }
      return "";
    };
    const out: { key: string; label: string; type: string; required: boolean; options: string[]; selector: string }[] = [];
    const seen = new Set<string>();
    for (const el of Array.from(root.querySelectorAll("input, textarea, select"))) {
      const e = el as HTMLInputElement;
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role");
      const type = tag === "textarea" ? "textarea" : tag === "select" ? (e.multiple ? "multiselect" : "select") : role === "combobox" ? "combobox" : (e.type || "text").toLowerCase();
      if (["hidden", "submit", "button", "search", "image", "reset", "password"].includes(type)) continue;
      const isChoice = type === "radio" || type === "checkbox";
      if (!isChoice && type !== "file" && !visible(el)) continue;
      const required = e.required || el.getAttribute("aria-required") === "true";
      if (isChoice && e.name) {
        if (seen.has(e.name)) continue;
        seen.add(e.name);
        const group = Array.from(root.querySelectorAll(`input[name="${CSS.escape(e.name)}"]`)) as HTMLInputElement[];
        const options = group.map((g) => txt(g.labels?.[0]?.innerText || g.getAttribute("aria-label") || g.value));
        if (group.length === 1 && type === "checkbox") {
          out.push({ key: e.name, label: ownLabel(e), type: "checkbox", required, options: [], selector: `input[name="${CSS.escape(e.name)}"]` });
        } else {
          const label = groupLabel(group, options);
          out.push({ key: e.name, label, type: type === "radio" ? "radio" : "checkboxes", required: required || group.some((g) => g.required) || /[*✱]\s*$/.test(label), options, selector: `input[name="${CSS.escape(e.name)}"]` });
        }
        continue;
      }
      const selector = e.id ? `#${CSS.escape(e.id)}` : e.name ? `${tag}[name="${CSS.escape(e.name)}"]` : "";
      if (!selector) continue;
      const label = ownLabel(e);
      const options = tag === "select" ? Array.from((el as unknown as HTMLSelectElement).options).map((o) => txt(o.text)).filter((t) => t && !/^(select|--|choose)/i.test(t)) : [];
      out.push({ key: e.name || e.id, label, type: isChoice ? "checkbox" : type, required: required || /[*✱]\s*$/.test(label), options, selector });
    }
    return out;
  }, scope);
  return raw.map((f) => ({ ...f, type: f.type as FieldType, label: f.label.replace(/\s*[*✱]\s*$/, "").replace(/\s*[*✱]\s*/g, " ").trim() }));
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export async function fillField(page: Page, f: FormField, value: string | string[]): Promise<void> {
  const loc = page.locator(f.selector).first();
  const values = Array.isArray(value) ? value : [value];
  switch (f.type) {
    case "file":
      await page.setInputFiles(f.selector, values[0]);
      return;
    case "select":
      await loc.selectOption({ label: values[0] });
      return;
    case "multiselect":
      await loc.selectOption(values.map((label) => ({ label })));
      return;
    case "checkbox":
      if (/^(yes|true|1)$/i.test(values[0])) await loc.check({ force: true });
      return;
    case "radio":
    case "checkboxes": {
      const wanted = new Set(values.map(norm));
      const inputs = page.locator(f.selector);
      const n = await inputs.count();
      for (let i = 0; i < n; i++) {
        const input = inputs.nth(i);
        const label = await input.evaluate((el) => {
          const e = el as HTMLInputElement;
          return (e.labels?.[0]?.innerText || e.getAttribute("aria-label") || e.value || "").replace(/\s+/g, " ").trim();
        });
        if (wanted.has(norm(label))) await input.check({ force: true });
      }
      return;
    }
    case "combobox":
      await loc.click();
      await loc.fill(values[0]);
      await page.waitForTimeout(500);
      await loc.press("Enter");
      return;
    default:
      await loc.fill(values[0]);
  }
}

/** A visible CAPTCHA / bot challenge. We never try to solve or bypass these. */
export async function hasVisibleChallenge(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const big = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 100 && r.height > 100 && getComputedStyle(el).visibility !== "hidden";
    };
    const frames = Array.from(document.querySelectorAll('iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"], iframe[src*="hcaptcha.com"], iframe[src*="challenges.cloudflare.com"]'));
    if (frames.some(big)) return true;
    return /verify (that )?you are (a )?human|complete the (captcha|security check)|are you a robot/i.test(document.body?.innerText ?? "");
  });
}

export async function looksClosed(page: Page): Promise<boolean> {
  const text = (await page.locator("body").innerText().catch(() => "")).slice(0, 5000);
  return /no longer accepting|position (has been )?filled|job (posting )?(is )?(closed|no longer available)|couldn'?t find (that|this) job|page (you were looking for )?(was )?not found/i.test(text);
}
```

- [ ] **Step 7: Run tests**

Run: `npx vitest run tests/apply/dom.test.ts && npm test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json next.config.ts lib/browser lib/apply/dom.ts tests/apply/dom.test.ts tests/fixtures/forms tests/helpers/browser.ts
git commit -m "feat(apply): Playwright driver and shared DOM reader/filler

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Greenhouse adapter

**Files:**
- Create: `lib/apply/adapters.ts` (Greenhouse + shared `Adapter` type + `pickAdapter`), `tests/fixtures/forms/greenhouse.html`
- Test: `tests/apply/adapters.test.ts`

**Interfaces:**
- Consumes: `readFields`, `fillField` (Task 9); `FormSchema` (Task 8); `safeFetch`, `Fetcher` (Task 2)
- Produces:
  - `interface Adapter { name: "greenhouse"|"lever"|"ashby"|"generic"; readForm(page: Page, posting: { board: string|null; ats_job_id: string|null }, fetcher?: Fetcher): Promise<FormSchema>; confirmed(page: Page): Promise<boolean> }`
  - `pickAdapter(ats: string): Adapter`
  - `fillAll(page: Page, schema: FormSchema, values: FillValue[]): Promise<void>`
  - `submit(page: Page, schema: FormSchema): Promise<void>`

- [ ] **Step 1: Create the Greenhouse fixture (structure from the live Anthropic form, 2026-10-06)**

`tests/fixtures/forms/greenhouse.html`:
```html
<!doctype html>
<html><head><meta charset="utf-8"><title>Greenhouse fixture</title></head>
<body>
<div id="app">
<form id="application-form">
  <label for="first_name">First Name*</label><input id="first_name" type="text" aria-required="true">
  <label for="last_name">Last Name*</label><input id="last_name" type="text" aria-required="true">
  <label for="email">Email*</label><input id="email" type="text" aria-required="true">
  <label for="phone">Phone*</label><input id="phone" type="tel" aria-required="true">
  <label for="country">Country*</label><input id="country" type="text" role="combobox" aria-required="true" data-options="United States|Canada|India">
  <label for="resume">Resume/CV*</label><input id="resume" type="file" aria-required="true">
  <label for="question_1">LinkedIn Profile</label><input id="question_1" type="text">
  <label for="question_2">Will you now or will you in the future require employment visa sponsorship?*</label><input id="question_2" type="text" role="combobox" aria-required="true" data-options="Yes|No">
  <label for="question_3">Why Acme?*</label><textarea id="question_3" aria-required="true"></textarea>
  <label for="gender">Gender</label><input id="gender" type="text" role="combobox" data-options="Male|Female|Decline To Self Identify">
  <button type="submit">Submit application</button>
</form>
</div>
<script>
  // Emulates react-select: typing then Enter selects the first option starting with the text.
  document.querySelectorAll('[role=combobox]').forEach((el) => el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const hit = el.dataset.options.split('|').find((o) => o.toLowerCase().startsWith(el.value.toLowerCase()));
    el.dataset.selected = hit || '';
  }));
  window.__submitted = null;
  document.getElementById('application-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const data = {};
    document.querySelectorAll('input,textarea').forEach((el) => {
      data[el.id] = el.type === 'file' ? (el.files[0] ? el.files[0].name : '') : (el.dataset.selected ?? el.value);
    });
    window.__submitted = data;
    document.getElementById('app').innerHTML = '<h1>Thank you for applying.</h1><p>Your application has been received.</p>';
  });
</script>
</body></html>
```

- [ ] **Step 2: Write the failing test**

`tests/apply/adapters.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fillAll, pickAdapter, submit } from "../../lib/apply/adapters";
import type { FillValue } from "../../lib/apply/types";
import { openFixture } from "../helpers/browser";

const cv = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jh-ad-")), "resume.txt");
fs.writeFileSync(cv, "resume");
const v = (label: string, value: string | string[]): FillValue => ({ key: label, label, value, source: "profile" });

describe("greenhouse adapter", { timeout: 60_000 }, () => {
  it("reads, enriches options from the questions API, fills, submits, confirms", async () => {
    const { page, close } = await openFixture("greenhouse.html");
    const api = { questions: [{ label: "Will you now…", fields: [{ name: "question_2", type: "multi_value_single_select", values: [{ label: "Yes", value: 1 }, { label: "No", value: 0 }] }] }] };
    const fetcher = async (url: string) => {
      expect(url).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs/123?questions=true");
      return new Response(JSON.stringify(api));
    };
    const gh = pickAdapter("greenhouse");
    const schema = await gh.readForm(page, { board: "acme", ats_job_id: "123" }, fetcher);
    expect(schema.submitSelector).toBe('#application-form button[type="submit"]');
    const sponsor = schema.fields.find((f) => f.key === "question_2")!;
    expect(sponsor).toMatchObject({ type: "combobox", required: true, options: ["Yes", "No"] });

    await fillAll(page, schema, [
      v("First Name", "Ada"), v("Last Name", "Lovelace"), v("Email", "a@example.com"), v("Phone", "555-0100"),
      v("Country", "United States"), v("Resume/CV", cv),
      v("Will you now or will you in the future require employment visa sponsorship?", "No"), v("Why Acme?", "Because."),
    ]);
    expect(await gh.confirmed(page)).toBe(false);
    await submit(page, schema);
    await page.waitForFunction(() => (window as unknown as { __submitted: unknown }).__submitted !== null);
    const sent = await page.evaluate(() => (window as unknown as { __submitted: Record<string, string> }).__submitted);
    expect(sent).toMatchObject({ first_name: "Ada", country: "United States", question_2: "No", resume: "resume.txt", question_3: "Because." });
    expect(await gh.confirmed(page)).toBe(true);
    await close();
  });

  it("falls back to the generic adapter for unknown ATS", () => {
    expect(pickAdapter("unknown").name).toBe("generic");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/apply/adapters.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 4: Create `lib/apply/adapters.ts`**

```ts
import type { Page } from "playwright";
import { safeFetch, type Fetcher } from "../net";
import { fillField, readFields } from "./dom";
import type { FillValue, FormSchema } from "./types";

export interface Adapter {
  name: "greenhouse" | "lever" | "ashby" | "generic";
  readForm(page: Page, posting: { board: string | null; ats_job_id: string | null }, fetcher?: Fetcher): Promise<FormSchema>;
  confirmed(page: Page): Promise<boolean>;
}

const bodyText = async (page: Page) => (await page.locator("body").innerText().catch(() => "")).slice(0, 5000);

/** Greenhouse's job API lists options for its react-select dropdowns (not readable from the DOM until opened). */
async function greenhouseOptions(board: string, jobId: string, fetcher: Fetcher): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  try {
    const res = await fetcher(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${encodeURIComponent(jobId)}?questions=true`);
    if (!res.ok) return out;
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== "object") return;
      const o = node as { name?: unknown; values?: unknown };
      if (typeof o.name === "string" && Array.isArray(o.values) && o.values.length) {
        out.set(o.name.replace(/\[\]$/, ""), o.values.map((v) => String((v as { label?: unknown }).label ?? "")).filter(Boolean));
      }
      Object.values(node).forEach(walk);
    };
    walk(await res.json());
  } catch {
    // options are an enhancement; the DOM schema still works without them
  }
  return out;
}

const greenhouse: Adapter = {
  name: "greenhouse",
  async readForm(page, posting, fetcher = safeFetch) {
    const fields = await readFields(page, "#application-form, form");
    if (posting.board && posting.ats_job_id) {
      const opts = await greenhouseOptions(posting.board, posting.ats_job_id, fetcher);
      for (const f of fields) if (!f.options.length && opts.has(f.key)) f.options = opts.get(f.key)!;
    }
    return { fields, submitSelector: '#application-form button[type="submit"]' };
  },
  async confirmed(page) {
    return /confirmation/.test(page.url()) || /thank you for applying|application (has been )?(received|submitted)/i.test(await bodyText(page));
  },
};

const generic: Adapter = {
  name: "generic",
  async readForm(page) {
    const fields = await readFields(page, "form, main, body");
    return { fields, submitSelector: 'button:has-text("Submit"), input[type="submit"], button:has-text("Apply")' };
  },
  async confirmed(page) {
    return /thank you|application (was |has been )?(received|submitted)|we('ve| have) received/i.test(await bodyText(page));
  },
};

const ADAPTERS: Record<string, Adapter> = { greenhouse, generic };

export function pickAdapter(ats: string): Adapter {
  return ADAPTERS[ats] ?? generic;
}

export async function fillAll(page: Page, schema: FormSchema, values: FillValue[]) {
  for (const v of values) {
    const field = schema.fields.find((f) => f.key === v.key && f.label === v.label) ?? schema.fields.find((f) => f.label === v.label);
    if (field) await fillField(page, field, v.value);
  }
}

export async function submit(page: Page, schema: FormSchema) {
  await page.locator(schema.submitSelector).first().click();
}
```

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/apply/adapters.test.ts && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/apply/adapters.ts tests/apply/adapters.test.ts tests/fixtures/forms/greenhouse.html
git commit -m "feat(apply): Greenhouse adapter with API-enriched dropdown options

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Lever and Ashby adapters

**Files:**
- Modify: `lib/apply/adapters.ts`
- Create: `tests/fixtures/forms/lever.html`, `tests/fixtures/forms/ashby.html`
- Test: `tests/apply/adapters.test.ts` (append)

**Interfaces:**
- Consumes: `Adapter`, `fillAll`, `submit` (Task 10)
- Produces: `pickAdapter("lever")`, `pickAdapter("ashby")`

- [ ] **Step 1: Create fixtures (structure from live forms, 2026-10-06)**

`tests/fixtures/forms/lever.html`:
```html
<!doctype html>
<html><head><meta charset="utf-8"><title>Lever fixture</title></head>
<body>
<form id="application-form">
  <label>Resume/CV ✱<input type="file" name="resume" id="resume-upload-input"></label>
  <label>Full name ✱<input type="text" name="name" required></label>
  <label>Email ✱<input type="email" name="email" required></label>
  <label>Phone <input type="text" name="phone"></label>
  <label>Current location ✱<input type="text" name="location" id="location-input" required></label>
  <label>Current company <input type="text" name="org"></label>
  <label>LinkedIn URL <input type="text" name="urls[LinkedIn]"></label>
  <fieldset><legend>Are you legally authorized to work in the United States? ✱</legend>
    <label><input type="radio" name="cards[abc][field0]" value="Yes" required> Yes</label>
    <label><input type="radio" name="cards[abc][field0]" value="No"> No</label>
  </fieldset>
  <label>Additional information <textarea name="comments"></textarea></label>
  <button id="btn-submit" type="button">Submit application</button>
</form>
<script>
  window.__submitted = null;
  document.getElementById('btn-submit').addEventListener('click', () => {
    const f = document.getElementById('application-form');
    const data = {};
    f.querySelectorAll('input,textarea').forEach((el) => {
      if (el.type === 'radio') { if (el.checked) data[el.name] = el.value; return; }
      data[el.name] = el.type === 'file' ? (el.files[0] ? el.files[0].name : '') : el.value;
    });
    window.__submitted = data;
    document.body.innerHTML = '<h3>Application submitted!</h3>';
  });
</script>
</body></html>
```

`tests/fixtures/forms/ashby.html`:
```html
<!doctype html>
<html><head><meta charset="utf-8"><title>Ashby fixture</title></head>
<body>
<div class="ashby-application-form-container">
  <label for="_systemfield_name">Name*</label><input id="_systemfield_name" name="_systemfield_name" type="text" required>
  <label for="_systemfield_email">Email*</label><input id="_systemfield_email" name="_systemfield_email" type="email" required>
  <label for="_systemfield_resume">Resume*</label><input id="_systemfield_resume" type="file" required>
  <label for="u1">LinkedIn Profile*</label><input id="u1" name="u1" type="text" required>
  <label for="u2">What's the most recent thing you've built or shipped?*</label><textarea id="u2" name="u2" required></textarea>
  <fieldset><legend>What gender do you identify as?</legend>
    <label><input type="radio" name="g" value="m"> Man</label>
    <label><input type="radio" name="g" value="w"> Woman</label>
    <label><input type="radio" name="g" value="x"> I prefer not to answer</label>
  </fieldset>
  <button class="ashby-application-form-submit-button"><span>Submit Application</span></button>
</div>
<script>
  window.__submitted = null;
  document.querySelector('.ashby-application-form-submit-button').addEventListener('click', () => {
    const data = {};
    document.querySelectorAll('input,textarea').forEach((el) => {
      if (el.type === 'radio') { if (el.checked) data[el.name] = el.value; return; }
      data[el.id] = el.type === 'file' ? (el.files[0] ? el.files[0].name : '') : el.value;
    });
    window.__submitted = data;
    document.body.innerHTML = '<p>Thanks for applying! Your application was successfully submitted.</p>';
  });
</script>
</body></html>
```

- [ ] **Step 2: Append failing tests to `tests/apply/adapters.test.ts`**

```ts
describe("lever adapter", { timeout: 60_000 }, () => {
  it("handles full name, ✱-required labels, radio cards, and the button submit", async () => {
    const { page, close } = await openFixture("lever.html");
    const lever = pickAdapter("lever");
    const schema = await lever.readForm(page, { board: null, ats_job_id: null });
    expect(schema.submitSelector).toBe("#btn-submit");
    const labels = schema.fields.map((f) => [f.label, f.required]);
    expect(labels).toContainEqual(["Full name", true]);
    expect(labels).toContainEqual(["Are you legally authorized to work in the United States?", true]);
    expect(labels).toContainEqual(["Additional information", false]);
    await fillAll(page, schema, [v("Resume/CV", cv), v("Full name", "Ada Lovelace"), v("Email", "a@example.com"), v("Current location", "Denver, CO"), v("Are you legally authorized to work in the United States?", "Yes")]);
    await submit(page, schema);
    const sent = await page.evaluate(() => (window as unknown as { __submitted: Record<string, string> }).__submitted);
    expect(sent).toMatchObject({ name: "Ada Lovelace", "cards[abc][field0]": "Yes", resume: "resume.txt" });
    expect(await lever.confirmed(page)).toBe(true);
    await close();
  });
});

describe("ashby adapter", { timeout: 60_000 }, () => {
  it("reads a form-less container and confirms submission", async () => {
    const { page, close } = await openFixture("ashby.html");
    const ashby = pickAdapter("ashby");
    const schema = await ashby.readForm(page, { board: null, ats_job_id: null });
    expect(schema.submitSelector).toBe(".ashby-application-form-submit-button");
    expect(schema.fields.map((f) => f.label)).toEqual(["Name", "Email", "Resume", "LinkedIn Profile", "What's the most recent thing you've built or shipped?", "What gender do you identify as?"]);
    await fillAll(page, schema, [v("Name", "Ada Lovelace"), v("Email", "a@example.com"), v("Resume", cv), v("LinkedIn Profile", "https://linkedin.com/in/a"), v("What's the most recent thing you've built or shipped?", "A RAG eval harness."), v("What gender do you identify as?", "I prefer not to answer")]);
    await submit(page, schema);
    const sent = await page.evaluate(() => (window as unknown as { __submitted: Record<string, string> }).__submitted);
    expect(sent).toMatchObject({ _systemfield_name: "Ada Lovelace", g: "x", _systemfield_resume: "resume.txt" });
    expect(await ashby.confirmed(page)).toBe(true);
    await close();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/apply/adapters.test.ts`
Expected: FAIL — lever/ashby fall back to `generic` (wrong `submitSelector`).

- [ ] **Step 4: Add adapters in `lib/apply/adapters.ts`**

Insert before `const ADAPTERS`:
```ts
const lever: Adapter = {
  name: "lever",
  async readForm(page) {
    return { fields: await readFields(page, "#application-form, form"), submitSelector: "#btn-submit" };
  },
  async confirmed(page) {
    return /\/thanks\b/.test(page.url()) || /application submitted|thanks for applying/i.test(await bodyText(page));
  },
};

const ashby: Adapter = {
  name: "ashby",
  async readForm(page) {
    return { fields: await readFields(page, ".ashby-application-form-container, main, body"), submitSelector: ".ashby-application-form-submit-button" };
  },
  async confirmed(page) {
    return /thanks for applying|application was successfully submitted|application (has been )?(received|submitted)/i.test(await bodyText(page));
  },
};
```
Change `const ADAPTERS: Record<string, Adapter> = { greenhouse, generic };` to `const ADAPTERS: Record<string, Adapter> = { greenhouse, lever, ashby, generic };`.

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/apply/adapters.test.ts && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/apply/adapters.ts tests/apply/adapters.test.ts tests/fixtures/forms/lever.html tests/fixtures/forms/ashby.html
git commit -m "feat(apply): Lever and Ashby adapters

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Apply engine (one posting → outcome)

**Files:**
- Create: `lib/apply/engine.ts`
- Test: `tests/apply/engine.test.ts`

**Interfaces:**
- Consumes: `getPosting`, `setPostingState`, `Posting` (Task 4); `pickAdapter`, `fillAll`, `submit` (Tasks 10–11); `hasVisibleChallenge`, `looksClosed` (Task 9); `planFill`, `FillContext` (Task 8); `BrowserDriver` (Task 9); `getAnswers`, `seedAnswersFromProfile` (Task 1); `getPref` (Task 1); `provider` (`lib/llm.ts`); `candidateContext` (`lib/profile.ts`); `createApplication`, `addEvent`, `updateFields` (`lib/applications.ts`); `DATA_DIR`, `get`, `run` (`lib/db.ts`)
- Produces:
  - `SCREENSHOT_DIR: string`
  - `type ApplyResult = "submitted" | "dry_run_ok" | "needs_you" | "failed" | "check_manually" | "skipped"`
  - `type ApplyOutcome = { result: ApplyResult; reason: string; runId: number | null; applicationId?: number }`
  - `applyPosting(postingId: number, opts: { driver: BrowserDriver; mode: "dry_run" | "live"; fetcher?: Fetcher }): Promise<ApplyOutcome>`
  - `recoverInterruptedRuns(): number` (turns leftover `submitting` runs into `check_manually`)

- [ ] **Step 1: Write the failing test**

`tests/apply/engine.test.ts`:
```ts
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-engine-"));
  process.env.JOB_HUNT_ALLOW_FILE_URLS = "1";
});

const llm = vi.hoisted(() => ({ json: vi.fn(async () => ({ answers: [] })), write: vi.fn(async () => "Because the work matches my RAG experience."), provider: vi.fn(() => "lmstudio") }));
vi.mock("../../lib/llm", async (orig) => ({ ...(await orig<typeof import("../../lib/llm")>()), ...llm }));

import fs from "node:fs";
import { chromium, type Page } from "playwright";
import { applyPosting, recoverInterruptedRuns } from "../../lib/apply/engine";
import { getPosting, setPostingState, upsertPosting } from "../../lib/discovery/postings";
import { setAnswer } from "../../lib/apply/answers";
import { all, get, run } from "../../lib/db";
import { seed } from "../helpers/seed";
import { fixtureUrl } from "../helpers/browser";
import type { BrowserDriver } from "../../lib/browser/driver";

let browser: Awaited<ReturnType<typeof chromium.launch>>;
const driver: BrowserDriver = {
  async newPage(): Promise<Page> {
    const page = await browser.newPage();
    await page.route("**/*", (r) => (r.request().url().startsWith("file:") ? r.continue() : r.abort()));
    return page;
  },
  async close() {},
};

function posting(name: string, ats: string, title = "AI Engineer") {
  const { id } = upsertPosting({ source: "favorite", sourceRef: `t:${name}:${Math.random()}`, company: `Co ${name}`, title, location: "Remote", remote: true, url: null, applyUrl: `${fixtureUrl(name)}?n=${Math.random()}`, ats, board: null, atsJobId: null, description: "LLM work", postedAt: null });
  const resumeId = get<{ id: number }>("SELECT id FROM resumes WHERE is_default = 1")!.id;
  setPostingState(id, "queued", null, { resume_id: resumeId, mode: "dry_run", match_score: 90 });
  return id;
}

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  await seed();
  for (const [k, v] of Object.entries({ first_name: "Ada", last_name: "Lovelace", email: "a@example.com", phone: "555-0100", needs_sponsorship_now: "No", needs_sponsorship_future: "No", work_auth_us: "Yes" })) setAnswer(k, v);
});
afterAll(() => browser.close());

describe("applyPosting", { timeout: 90_000 }, () => {
  it("dry run fills everything, screenshots, never submits", async () => {
    const id = posting("greenhouse.html", "greenhouse");
    const out = await applyPosting(id, { driver, mode: "dry_run" });
    expect(out.result).toBe("dry_run_ok");
    expect(getPosting(id)!.state).toBe("dry_run");
    const r = get<{ screenshot_path: string; ai_answers_json: string; fields_json: string }>("SELECT * FROM apply_runs WHERE id = ?", out.runId!)!;
    expect(fs.existsSync(r.screenshot_path)).toBe(true);
    expect(JSON.parse(r.ai_answers_json)[0].label).toBe("Why Acme?");
    expect(all("SELECT * FROM applications WHERE origin = 'auto_apply'")).toHaveLength(0);
  });

  it("live submit creates a green card with origin auto_apply", async () => {
    const id = posting("lever.html", "lever", "Forward Deployed Engineer");
    setAnswer("city", "Denver, CO");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out).toMatchObject({ result: "submitted" });
    const app = get<{ status: string; origin: string; posting_id: number; role: string }>("SELECT * FROM applications WHERE id = ?", out.applicationId!)!;
    expect(app).toMatchObject({ status: "applied", origin: "auto_apply", posting_id: id, role: "Forward Deployed Engineer" });
    expect(getPosting(id)!.state).toBe("applied");
  });

  it("is idempotent: a submitted posting is never submitted again", async () => {
    const id = get<{ id: number }>("SELECT id FROM postings WHERE state = 'applied'")!.id;
    setPostingState(id, "queued");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out.result).toBe("skipped");
    expect(all("SELECT * FROM apply_runs WHERE posting_id = ? AND result = 'submitted'", id)).toHaveLength(1);
  });

  it("visible challenge → needs_you, nothing submitted", async () => {
    const id = posting("challenge.html", "generic");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out).toMatchObject({ result: "needs_you" });
    expect(out.reason).toMatch(/verification/i);
  });

  it("generic adapter on a local model fills but parks in Needs you", async () => {
    const id = posting("basic.html", "unknown");
    const out = await applyPosting(id, { driver, mode: "live" });
    expect(out.result).toBe("needs_you");
    expect(out.reason).toMatch(/review/i);
  });

  it("crash after Submit → check_manually, never retried (Review Focus #1)", () => {
    const id = posting("ashby.html", "ashby");
    run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(?, ?, 'live', 'submitting')", id, new Date().toISOString());
    expect(recoverInterruptedRuns()).toBe(1);
    expect(getPosting(id)!.state).toBe("check_manually");
  });

  it("refuses non-https URLs outside tests", async () => {
    process.env.JOB_HUNT_ALLOW_FILE_URLS = "0";
    const id = posting("ashby.html", "ashby");
    const out = await applyPosting(id, { driver, mode: "dry_run" });
    expect(out.result).toBe("failed");
    process.env.JOB_HUNT_ALLOW_FILE_URLS = "1";
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/apply/engine.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `lib/apply/engine.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { DATA_DIR, all, get, run } from "../db";
import { addEvent, createApplication } from "../applications";
import { candidateContext } from "../profile";
import { provider } from "../llm";
import { getPref } from "../engine/prefs";
import type { Fetcher } from "../net";
import type { BrowserDriver } from "../browser/driver";
import { getPosting, setPostingState, type PostingState } from "../discovery/postings";
import { getAnswers, seedAnswersFromProfile } from "./answers";
import { fillAll, pickAdapter, submit } from "./adapters";
import { hasVisibleChallenge, looksClosed } from "./dom";
import { planFill } from "./fill";

export const SCREENSHOT_DIR = path.join(DATA_DIR, "screenshots");
const WORK_DIR = path.join(DATA_DIR, "apply-tmp");

export type ApplyResult = "submitted" | "dry_run_ok" | "needs_you" | "failed" | "check_manually" | "skipped";
export type ApplyOutcome = { result: ApplyResult; reason: string; runId: number | null; applicationId?: number };

const STATE_FOR: Record<ApplyResult, PostingState> = {
  submitted: "applied",
  dry_run_ok: "dry_run",
  needs_you: "needs_you",
  check_manually: "check_manually",
  skipped: "skipped",
  failed: "queued", // retried once by the pipeline, then skipped
};

/** Leftover 'submitting' runs mean the process died after clicking Submit. Never retry those. */
export function recoverInterruptedRuns(): number {
  const rows = all<{ id: number; posting_id: number }>("SELECT id, posting_id FROM apply_runs WHERE result = 'submitting'");
  for (const r of rows) {
    run("UPDATE apply_runs SET result = 'check_manually', reason = 'Interrupted after Submit', finished_at = ? WHERE id = ?", new Date().toISOString(), r.id);
    setPostingState(r.posting_id, "check_manually", "Interrupted after Submit — check the employer's site");
  }
  return rows.length;
}

async function screenshot(page: Page, postingId: number, runId: number): Promise<string | null> {
  try {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const file = path.join(SCREENSHOT_DIR, `posting-${postingId}-run-${runId}.png`);
    await page.screenshot({ path: file, fullPage: true });
    return file;
  } catch {
    return null;
  }
}

function urlAllowed(url: string): boolean {
  if (url.startsWith("https://")) return true;
  return url.startsWith("file://") && process.env.JOB_HUNT_ALLOW_FILE_URLS === "1";
}

export async function applyPosting(postingId: number, opts: { driver: BrowserDriver; mode: "dry_run" | "live"; fetcher?: Fetcher }): Promise<ApplyOutcome> {
  const p = getPosting(postingId);
  if (!p) throw new Error(`Posting ${postingId} not found`);

  // Idempotency: once submitted (or possibly submitted), never again.
  const prior = get<{ result: string }>("SELECT result FROM apply_runs WHERE posting_id = ? AND result IN ('submitted','submitting','check_manually') LIMIT 1", postingId);
  if (prior) {
    setPostingState(postingId, prior.result === "submitted" ? "applied" : "check_manually", "Already attempted");
    return { result: "skipped", reason: "Already attempted", runId: null };
  }

  const adapter = pickAdapter(p.ats);
  const runId = run("INSERT INTO apply_runs(posting_id, started_at, adapter, mode) VALUES(?, ?, ?, ?)", postingId, new Date().toISOString(), adapter.name, opts.mode);
  const finish = (outcome: Omit<ApplyOutcome, "runId">, extra: { fields?: unknown; ai?: unknown; shot?: string | null } = {}): ApplyOutcome => {
    run(
      "UPDATE apply_runs SET result = ?, reason = ?, finished_at = ?, fields_json = COALESCE(?, fields_json), ai_answers_json = COALESCE(?, ai_answers_json), screenshot_path = COALESCE(?, screenshot_path) WHERE id = ?",
      outcome.result,
      outcome.reason,
      new Date().toISOString(),
      extra.fields ? JSON.stringify(extra.fields) : null,
      extra.ai ? JSON.stringify(extra.ai) : null,
      extra.shot ?? null,
      runId,
    );
    setPostingState(postingId, STATE_FOR[outcome.result], outcome.reason);
    return { ...outcome, runId };
  };

  if (!p.apply_url || !urlAllowed(p.apply_url)) return finish({ result: "failed", reason: "Apply URL is missing or not https" });
  const resume = p.resume_id ? get<{ path: string }>("SELECT path FROM resumes WHERE id = ?", p.resume_id) : undefined;
  if (!resume || !fs.existsSync(resume.path)) return finish({ result: "needs_you", reason: "No resume file selected for this job" });

  let page: Page | null = null;
  try {
    page = await opts.driver.newPage();
    const res = await page.goto(p.apply_url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    if ((res && res.status() === 404) || (await looksClosed(page))) return finish({ result: "skipped", reason: "Posting is closed" });
    if (await hasVisibleChallenge(page)) return finish({ result: "needs_you", reason: "Verification required (CAPTCHA)" }, { shot: await screenshot(page, postingId, runId) });

    const schema = await adapter.readForm(page, { board: p.board, ats_job_id: p.ats_job_id }, opts.fetcher);
    if (!schema.fields.length) return finish({ result: "needs_you", reason: "No application form found on the page" });

    seedAnswersFromProfile();
    const plan = await planFill(schema, {
      answers: getAnswers(),
      resumePath: resume.path,
      job: { company: p.company, title: p.title, description: p.description ?? "" },
      candidate: candidateContext(),
      aiFreeText: getPref("ai_free_text") === "1",
      workDir: path.join(WORK_DIR, String(postingId)),
    });
    await fillAll(page, schema, plan.values);
    const shot = await screenshot(page, postingId, runId);
    const fields = plan.values.map((v) => ({ label: v.label, source: v.source, value: v.source === "resume" || v.source === "cover_letter" ? path.basename(String(v.value)) : v.value }));
    const ai = plan.values.filter((v) => v.source === "ai_text" || v.source === "cover_letter").map((v) => ({ label: v.label, value: v.source === "cover_letter" ? fs.readFileSync(String(v.value), "utf8") : v.value }));

    if (plan.unknown.length) {
      return finish({ result: "needs_you", reason: `Missing: ${plan.unknown.map((u) => `${u.label} (${u.reason})`).join("; ")}` }, { fields: { values: fields, unknown: plan.unknown }, ai, shot });
    }
    if (adapter.name === "generic" && provider() !== "claude") {
      return finish({ result: "needs_you", reason: "Unknown site — review the AI-filled form before submitting" }, { fields: { values: fields }, ai, shot });
    }
    if (opts.mode === "dry_run") return finish({ result: "dry_run_ok", reason: "Dry run — everything filled, not submitted" }, { fields: { values: fields }, ai, shot });
    if (await hasVisibleChallenge(page)) return finish({ result: "needs_you", reason: "Verification required (CAPTCHA)" }, { fields: { values: fields }, ai, shot });

    // From here on, any problem means "maybe submitted" → check_manually, never retried.
    run("UPDATE apply_runs SET result = 'submitting', fields_json = ?, ai_answers_json = ?, screenshot_path = ? WHERE id = ?", JSON.stringify({ values: fields }), JSON.stringify(ai), shot, runId);
    try {
      await submit(page, schema);
      const deadline = Date.now() + 20_000;
      let ok = false;
      while (Date.now() < deadline && !(ok = await adapter.confirmed(page))) await page.waitForTimeout(1000);
      const after = await screenshot(page, postingId, runId);
      if (!ok) return finish({ result: "check_manually", reason: (await hasVisibleChallenge(page)) ? "Verification challenge after Submit" : "No confirmation seen after Submit" }, { shot: after });
      const applicationId = createApplication({ company: p.company, role: p.title, status: "applied", source: "auto", url: p.url ?? p.apply_url, jd_text: p.description });
      run("UPDATE applications SET origin = 'auto_apply', posting_id = ? WHERE id = ?", postingId, applicationId);
      addEvent(applicationId, "ai", "Auto-applied 🤖", `${adapter.name} · ${fields.length} fields${ai.length ? ` · ${ai.length} AI-written answers` : ""}`);
      return { ...finish({ result: "submitted", reason: "Submitted and confirmed" }, { shot: after }), applicationId };
    } catch (err) {
      return finish({ result: "check_manually", reason: `Error after Submit: ${err instanceof Error ? err.message : String(err)}` });
    }
  } catch (err) {
    return finish({ result: "failed", reason: err instanceof Error ? err.message : String(err) });
  } finally {
    await page?.close().catch(() => {});
  }
}
```

- [ ] **Step 4: Run tests**

Run: `npx vitest run tests/apply/engine.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/apply/engine.ts tests/apply/engine.test.ts
git commit -m "feat(apply): idempotent apply engine with dry run, challenges and green cards

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: Pipeline + scheduler

**Files:**
- Create: `lib/engine/pipeline.ts`
- Modify: `lib/poller.ts`
- Test: `tests/engine/pipeline.test.ts`

**Interfaces:**
- Consumes: `watchFavorites` (Task 4); `prefilter`, `loadPrefs` (Task 6); `gate`, `gateInputFor` (Task 6); `matchPosting` (Task 7); `applyPosting`, `recoverInterruptedRuns` (Task 12); `launchDriver` (Task 9); `isPaused` (Task 1)
- Produces:
  - `runMatching(limit?: number): Promise<{ filtered: number; queued: number; skipped: number; held: number; errors: number }>`
  - `drainQueue(opts?: { driver?: BrowserDriver; max?: number; sleep?: (ms: number) => Promise<void> }): Promise<ApplyOutcome[]>`
  - `engineTick(): Promise<void>` (guarded so only one runs at a time)
  - `todayDigest(now?: Date): Record<string, number>`

- [ ] **Step 1: Write the failing test**

`tests/engine/pipeline.test.ts`:
```ts
import { describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-pipe-"));
});

const m = vi.hoisted(() => ({ matchPosting: vi.fn(), applyPosting: vi.fn() }));
vi.mock("../../lib/match/matcher", async (orig) => ({ ...(await orig<typeof import("../../lib/match/matcher")>()), matchPosting: m.matchPosting }));
vi.mock("../../lib/apply/engine", async (orig) => ({ ...(await orig<typeof import("../../lib/apply/engine")>()), applyPosting: m.applyPosting }));

import { drainQueue, runMatching, todayDigest } from "../../lib/engine/pipeline";
import { getPosting, listPostings, upsertPosting } from "../../lib/discovery/postings";
import { setPref } from "../../lib/engine/prefs";
import { run } from "../../lib/db";

const add = (title: string, company = "Acme") =>
  upsertPosting({ source: "favorite", sourceRef: `r:${title}:${company}`, company, title, location: "Remote", remote: true, url: null, applyUrl: `https://job-boards.greenhouse.io/x/jobs/${encodeURIComponent(title + company)}`, ats: "greenhouse", board: "x", atsJobId: "1", description: "Python", postedAt: new Date().toISOString() }).id;
const noSleep = async () => {};
const driver = { newPage: vi.fn(), close: vi.fn(async () => {}) };

describe("runMatching", () => {
  it("filters, scores, gates and queues with the right mode", async () => {
    setPref("titles", "engineer");
    const good = add("Senior Engineer");
    const low = add("Platform Engineer");
    const sales = add("Account Executive");
    m.matchPosting.mockImplementation(async (p: { title: string }) => ({ score: p.title.startsWith("Senior") ? 88 : 60, reasons: ["r"], gaps: [], resumeId: 1 }));
    const r = await runMatching();
    expect(r).toMatchObject({ filtered: 1, queued: 1, skipped: 1 });
    expect(getPosting(good)).toMatchObject({ state: "queued", mode: "dry_run", match_score: 88, resume_id: 1 });
    expect(getPosting(low)!.state).toBe("skipped");
    expect(getPosting(sales)!.state).toBe("filtered");
    expect(m.matchPosting).toHaveBeenCalledTimes(2); // prefiltered job never hits the AI
  });

  it("holds when paused and re-gates held postings later", async () => {
    setPref("paused", "1");
    const id = add("Staff Engineer", "Globex");
    m.matchPosting.mockResolvedValueOnce({ score: 90, reasons: [], gaps: [], resumeId: 1 });
    expect((await runMatching()).held).toBe(1);
    expect(getPosting(id)).toMatchObject({ state: "matched", state_reason: "Auto-apply is paused" });
    setPref("paused", "0");
    await runMatching();
    expect(getPosting(id)!.state).toBe("queued");
  });
});

describe("drainQueue (Review Focus #5)", () => {
  it("applies best-scored first, waits between, stops when paused mid-queue", async () => {
    const order: number[] = [];
    m.applyPosting.mockImplementation(async (id: number) => {
      order.push(id);
      setPref("paused", "1"); // user hits Pause during the first application
      run("INSERT INTO apply_runs(posting_id, started_at, mode, result) VALUES(?, ?, 'dry_run', 'dry_run_ok')", id, new Date().toISOString());
      return { result: "dry_run_ok", reason: "", runId: 1 };
    });
    const sleep = vi.fn(noSleep);
    const queued = listPostings("queued");
    expect(queued.length).toBe(2);
    await drainQueue({ driver, sleep });
    expect(order).toEqual([queued[0].id]); // highest score first, then paused
    expect(driver.close).toHaveBeenCalled();
    expect(todayDigest().dry_run_ok).toBe(1);
    setPref("paused", "0");
  });

  it("stops at the daily cap", async () => {
    setPref("daily_cap", "1"); // one dry run already recorded today
    m.applyPosting.mockClear();
    await drainQueue({ driver, sleep: noSleep });
    expect(m.applyPosting).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/engine/pipeline.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `lib/engine/pipeline.ts`**

```ts
import { all, get } from "../db";
import { watchFavorites } from "../discovery/favorites";
import { getPosting, listPostings, setPostingState } from "../discovery/postings";
import { loadPrefs, prefilter } from "../match/prefilter";
import { appliedToday, gate, gateInputFor, startOfLocalDay } from "../match/gate";
import { matchPosting } from "../match/matcher";
import { applyPosting, recoverInterruptedRuns, type ApplyOutcome } from "../apply/engine";
import { launchDriver, type BrowserDriver } from "../browser/driver";
import { isPaused, prefNum } from "./prefs";

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const politePause = () => 30_000 + Math.floor(Math.random() * 60_000); // 30–90 s

function applyGate(id: number, score: number) {
  const p = getPosting(id)!;
  const d = gate(gateInputFor(p, score));
  if (d.action === "apply" || d.action === "dry_run") setPostingState(id, "queued", null, { mode: d.action === "apply" ? "live" : "dry_run" });
  else if (d.action === "skip") setPostingState(id, "skipped", d.reason);
  else setPostingState(id, "matched", d.reason);
  return d.action;
}

export async function runMatching(limit = 20) {
  const r = { filtered: 0, queued: 0, skipped: 0, held: 0, errors: 0 };
  const count = (a: string) => (a === "skip" ? r.skipped++ : a === "hold" ? r.held++ : r.queued++);
  const prefs = loadPrefs();

  // Re-gate postings held earlier (paused / daily cap).
  for (const p of listPostings("matched")) if (p.match_score !== null) count(applyGate(p.id, p.match_score));

  for (const p of listPostings("new", limit)) {
    if (!p.apply_url) {
      setPostingState(p.id, "skipped", "No company application page");
      r.skipped++;
      continue;
    }
    const pf = prefilter({ title: p.title, company: p.company, location: p.location, remote: !!p.remote, description: p.description, postedAt: p.posted_at }, prefs);
    if (!pf.pass) {
      setPostingState(p.id, "filtered", pf.reason);
      r.filtered++;
      continue;
    }
    try {
      const m = await matchPosting({ company: p.company, title: p.title, description: p.description });
      setPostingState(p.id, "matched", null, { match_score: m.score, match_json: JSON.stringify(m), resume_id: m.resumeId });
      count(applyGate(p.id, m.score));
    } catch (err) {
      r.errors++;
      console.error(`[engine] match failed for posting ${p.id}:`, err instanceof Error ? err.message : err);
    }
  }
  return r;
}

export async function drainQueue(opts: { driver?: BrowserDriver; max?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<ApplyOutcome[]> {
  const sleep = opts.sleep ?? sleepMs;
  const outcomes: ApplyOutcome[] = [];
  let driver = opts.driver ?? null;
  try {
    for (let i = 0; i < (opts.max ?? 50); i++) {
      if (isPaused() || appliedToday() >= prefNum("daily_cap")) break;
      const next = listPostings("queued", 1)[0];
      if (!next) break;
      driver ??= await launchDriver();
      const out = await applyPosting(next.id, { driver, mode: next.mode === "live" ? "live" : "dry_run" });
      outcomes.push(out);
      if (out.result === "failed") {
        const failures = get<{ n: number }>("SELECT COUNT(*) n FROM apply_runs WHERE posting_id = ? AND result = 'failed'", next.id)!.n;
        if (failures >= 2) setPostingState(next.id, "skipped", `Failed twice: ${out.reason}`);
        else setPostingState(next.id, "matched", `Retrying next cycle: ${out.reason}`);
      }
      if (listPostings("queued", 1).length && !isPaused()) await sleep(politePause());
    }
  } finally {
    await driver?.close().catch(() => {});
  }
  return outcomes;
}

export function todayDigest(now = new Date()): Record<string, number> {
  const rows = all<{ result: string; n: number }>("SELECT result, COUNT(*) n FROM apply_runs WHERE started_at >= ? GROUP BY result", startOfLocalDay(now).toISOString());
  return Object.fromEntries(rows.map((r) => [r.result, r.n]));
}

const g = globalThis as unknown as { __jhEngineRunning?: boolean };

/** One full cycle: discover → match → apply. Never overlaps itself. */
export async function engineTick() {
  if (g.__jhEngineRunning) return;
  g.__jhEngineRunning = true;
  try {
    recoverInterruptedRuns();
    await watchFavorites();
    await runMatching();
    await drainQueue();
  } finally {
    g.__jhEngineRunning = false;
  }
}
```

Note: in `runMatching`, held postings are re-gated with their stored score and stay `matched` (with the hold reason) until the gate passes. A `failed` run is returned to `matched` so the next cycle re-gates and retries it once.

- [ ] **Step 4: Schedule the engine in `lib/poller.ts`**

Add at the bottom:
```ts
const ENGINE_MS = 15 * 60_000;
const globalForEngine = globalThis as unknown as { __jobHuntEngine?: NodeJS.Timeout };

/** Auto-apply cycle every 15 minutes (favorites themselves are only re-fetched every 6 h). */
export function startEngine() {
  if (globalForEngine.__jobHuntEngine || process.env.AUTO_APPLY_ENABLED === "0") return;
  const tick = async () => {
    try {
      const { engineTick } = await import("./engine/pipeline");
      await engineTick();
    } catch (err) {
      console.error("[job-hunt] engine failed:", err instanceof Error ? err.message : err);
    } finally {
      globalForEngine.__jobHuntEngine = setTimeout(tick, ENGINE_MS);
    }
  };
  globalForEngine.__jobHuntEngine = setTimeout(tick, 60_000);
}
```
In `instrumentation.ts` change
```ts
    const { startPoller } = await import("./lib/poller");
    startPoller();
```
to
```ts
    const { startPoller, startEngine } = await import("./lib/poller");
    startPoller();
    startEngine();
```

- [ ] **Step 5: Run tests**

Run: `npx vitest run tests/engine/pipeline.test.ts && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/engine/pipeline.ts lib/poller.ts instrumentation.ts tests/engine/pipeline.test.ts
git commit -m "feat(engine): match → gate → queue → apply pipeline on a schedule

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: Engine UI — favorites, postings, Needs you, answers bank, preferences

Read `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md` (for `RouteContext`) and `page.md` (async `searchParams`) before writing this task.

**Files:**
- Create: `app/engine-actions.ts`, `app/favorites/page.tsx`, `app/postings/page.tsx`, `components/EnginePanel.tsx`, `components/CheckNowButton.tsx`, `components/AnswersBank.tsx`, `components/PrefsForm.tsx`, `app/api/screenshots/[file]/route.ts`
- Modify: `components/Nav.tsx` (links), `app/page.tsx` (panel), `app/profile/page.tsx` (answers bank), `app/settings/page.tsx` (preferences), `app/applications/[id]/page.tsx` (auto-apply details), `tests/security.test.ts` (scan both action files), `tests/e2e/security-http.test.ts` (new pages + screenshot route)

**Interfaces:**
- Consumes: everything above.
- Produces server actions (each starts with `await requireUser()`):
  `addFavoriteAction(fd)`, `removeFavoriteAction(id)`, `toggleFavoriteAction(id, enabled)`, `checkNowAction(): Promise<ActionResult>`, `setPausedAction(paused)`, `endDryRunAction()`, `savePrefsAction(fd)`, `saveAnswersAction(fd)`, `queuePostingAction(id, live)`, `skipPostingAction(id)`, `markAppliedManuallyAction(id)`

- [ ] **Step 1: Write the failing security tests**

In `tests/security.test.ts`, replace the body of `it("every server action checks the session first", …)` with:
```ts
    for (const file of ["app/actions.ts", "app/engine-actions.ts"]) {
      const src = fs.readFileSync(file, "utf8");
      const fns = src.split(/export async function /).slice(1);
      expect(fns.length, file).toBeGreaterThan(file.includes("engine") ? 9 : 15);
      for (const fn of fns) expect(fn.slice(0, 300), `${file}: ${fn.split("(")[0]}`).toMatch(/await requireUser\(\)/);
    }
```
In `tests/e2e/security-http.test.ts`, change `const PAGES = [...]` to include the new pages:
```ts
const PAGES = ["/", "/profile", "/settings", "/drafts", "/applications/1", "/favorites", "/postings"];
```
and add:
```ts
describe("screenshots", () => {
  it("require a session and reject path tricks", async () => {
    expect((await req("/api/screenshots/posting-1-run-1.png")).status).toBe(401);
    for (const bad of ["..%2F..%2Fapp.db", "x.db", "a%00.png"]) {
      expect((await req(`/api/screenshots/${bad}`, { headers: { cookie: session } })).status).toBe(404);
    }
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/security.test.ts`
Expected: FAIL — `ENOENT: app/engine-actions.ts`.

- [ ] **Step 3: Create `app/engine-actions.ts`**

```ts
"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { createApplication } from "@/lib/applications";
import { run } from "@/lib/db";
import { BANK_FIELDS, setAnswer } from "@/lib/apply/answers";
import { addFavorite, removeFavorite, setFavoriteEnabled, watchFavorites } from "@/lib/discovery/favorites";
import { getPosting, setPostingState } from "@/lib/discovery/postings";
import { isDryRun, setPref, type PrefKey } from "@/lib/engine/prefs";
import { runMatching } from "@/lib/engine/pipeline";
import type { ActionResult } from "./actions";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const refresh = () => revalidatePath("/", "layout");

export async function addFavoriteAction(fd: FormData): Promise<ActionResult> {
  await requireUser();
  try {
    const f = await addFavorite(String(fd.get("company") ?? ""), String(fd.get("careers_url") ?? ""));
    refresh();
    return { ok: true, message: `Following ${f.company} on ${f.ats} (${f.board})` };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export async function removeFavoriteAction(id: number) {
  await requireUser();
  removeFavorite(id);
  refresh();
}

export async function toggleFavoriteAction(id: number, enabled: boolean) {
  await requireUser();
  setFavoriteEnabled(id, enabled);
  refresh();
}

export async function checkNowAction(): Promise<ActionResult> {
  await requireUser();
  try {
    const w = await watchFavorites({ force: true });
    const m = await runMatching(50);
    refresh();
    return { ok: !w.errors.length, message: `${w.added} new postings · ${m.queued} queued · ${m.filtered} filtered · ${m.skipped} skipped${w.errors.length ? ` · ${w.errors.join("; ")}` : ""}` };
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

export async function setPausedAction(paused: boolean) {
  await requireUser();
  setPref("paused", paused ? "1" : "0");
  refresh();
}

export async function endDryRunAction() {
  await requireUser();
  setPref("dry_run_until", new Date().toISOString());
  refresh();
}

const NUMERIC: PrefKey[] = ["min_score", "daily_cap", "per_company_cap", "max_age_days"];
const TEXT: PrefKey[] = ["titles", "keywords", "exclude_keywords", "locations", "seniority", "blocklist"];

export async function savePrefsAction(fd: FormData) {
  await requireUser();
  for (const k of TEXT) setPref(k, String(fd.get(k) ?? "").slice(0, 2000));
  for (const k of NUMERIC) {
    const n = Number(fd.get(k));
    if (Number.isFinite(n) && n >= 0 && n <= 1000) setPref(k, String(Math.round(n)));
  }
  setPref("remote_ok", fd.get("remote_ok") ? "1" : "0");
  setPref("ai_free_text", fd.get("ai_free_text") ? "1" : "0");
  refresh();
}

export async function saveAnswersAction(fd: FormData): Promise<ActionResult> {
  await requireUser();
  for (const f of BANK_FIELDS) {
    const v = fd.get(f.key);
    if (v !== null) setAnswer(f.key, String(v).slice(0, 500));
  }
  refresh();
  return { ok: true, message: "Answers saved" };
}

export async function queuePostingAction(id: number, live: boolean) {
  await requireUser();
  const p = getPosting(id);
  if (!p?.apply_url) return;
  setPostingState(id, "queued", "Queued by you", { mode: live && !isDryRun() ? "live" : "dry_run" });
  refresh();
}

export async function skipPostingAction(id: number) {
  await requireUser();
  setPostingState(id, "skipped", "Skipped by you");
  refresh();
}

/** User finished a Needs-you application themselves. */
export async function markAppliedManuallyAction(id: number) {
  await requireUser();
  const p = getPosting(id);
  if (!p) return;
  const appId = createApplication({ company: p.company, role: p.title, status: "applied", source: "manual", url: p.url ?? p.apply_url, jd_text: p.description });
  run("UPDATE applications SET origin = 'manual', posting_id = ? WHERE id = ?", id, appId);
  setPostingState(id, "applied", "Applied by you");
  refresh();
}
```

- [ ] **Step 4: Create `app/api/screenshots/[file]/route.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import { currentUser } from "@/lib/session";
import { SCREENSHOT_DIR } from "@/lib/apply/engine";

export async function GET(_req: Request, ctx: RouteContext<"/api/screenshots/[file]">) {
  if (!(await currentUser())) return new Response("Unauthorized", { status: 401 });
  const { file } = await ctx.params;
  if (!/^posting-\d+-run-\d+\.png$/.test(file)) return new Response("Not found", { status: 404 });
  const full = path.join(SCREENSHOT_DIR, file);
  if (path.dirname(full) !== SCREENSHOT_DIR || !fs.existsSync(full)) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(fs.readFileSync(full)), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" } });
}
```

- [ ] **Step 5: Create `app/favorites/page.tsx`**

```tsx
import { requireUser } from "@/lib/session";
import { listFavorites, MAX_FAVORITES } from "@/lib/discovery/favorites";
import { Nav } from "@/components/Nav";
import { ResultForm } from "@/components/ResultForm";
import { CheckNowButton } from "@/components/CheckNowButton";
import { addFavoriteAction, removeFavoriteAction, toggleFavoriteAction } from "@/app/engine-actions";

export default async function FavoritesPage() {
  const user = await requireUser();
  const favorites = listFavorites();
  return (
    <>
      <Nav user={user} active="/favorites" />
      <main className="mx-auto max-w-4xl px-4 py-8">
        <p className="kicker">Dream list</p>
        <h1 className="mb-2 text-4xl font-bold tracking-tight">FAVORITES</h1>
        <p className="mb-6 max-w-2xl text-muted">Up to {MAX_FAVORITES} companies. Paste their careers page or job-board URL — Greenhouse, Lever and Ashby are supported. New jobs are checked every 6 hours.</p>

        <section className="card mb-8 p-5">
          <ResultForm action={addFavoriteAction} submitLabel="Follow company" className="grid gap-3 sm:grid-cols-[1fr_2fr]">
            <label><span className="label">Company</span><input name="company" required className="input" placeholder="Anthropic" /></label>
            <label><span className="label">Careers / job board URL</span><input name="careers_url" type="url" required className="input" placeholder="https://job-boards.greenhouse.io/anthropic" /></label>
          </ResultForm>
        </section>

        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold">{favorites.length} / {MAX_FAVORITES} followed</h2>
          <CheckNowButton />
        </div>
        <ul className="flex flex-col gap-3">
          {favorites.map((f) => (
            <li key={f.id} className={`card flex flex-wrap items-center gap-3 p-4 ${f.enabled ? "" : "opacity-60"}`}>
              <span className="tag bg-blue-soft">{f.ats}</span>
              <span className="font-bold">{f.company}</span>
              <span className="font-mono text-xs text-muted">{f.board}</span>
              <span className="ml-auto font-mono text-[11px] text-muted">{f.last_checked_at ? `checked ${new Date(f.last_checked_at).toLocaleString()}` : "not checked yet"}</span>
              {f.last_error && <span className="w-full font-mono text-[11px] text-red">{f.last_error}</span>}
              <form action={toggleFavoriteAction.bind(null, f.id, !f.enabled)}><button className="btn btn-sm">{f.enabled ? "Pause" : "Resume"}</button></form>
              <form action={removeFavoriteAction.bind(null, f.id)}><button className="btn btn-sm btn-danger" aria-label={`Remove ${f.company}`}>✕</button></form>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
```

- [ ] **Step 6: Create `app/postings/page.tsx`**

```tsx
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { listPostings, type PostingState } from "@/lib/discovery/postings";
import { safeUrl } from "@/lib/safe";
import { Nav } from "@/components/Nav";
import { queuePostingAction, skipPostingAction } from "@/app/engine-actions";

const STATES: (PostingState | "all")[] = ["all", "queued", "dry_run", "needs_you", "matched", "applied", "check_manually", "filtered", "skipped", "new"];

export default async function PostingsPage(props: PageProps<"/postings">) {
  const user = await requireUser();
  const sp = await props.searchParams;
  const state = (typeof sp.state === "string" && (STATES as string[]).includes(sp.state) ? sp.state : "all") as PostingState | "all";
  const postings = listPostings(state === "all" ? undefined : state, 300);
  return (
    <>
      <Nav user={user} active="/postings" />
      <main className="mx-auto max-w-6xl px-4 py-8">
        <p className="kicker">What the bot found</p>
        <h1 className="mb-6 text-4xl font-bold tracking-tight">POSTINGS</h1>
        <nav className="mb-6 flex flex-wrap gap-2" aria-label="Filter">
          {STATES.map((s) => (
            <Link key={s} href={{ pathname: "/postings", query: s === "all" ? {} : { state: s } }} className={`btn btn-sm ${state === s ? "btn-ink" : ""}`}>{s.replace("_", " ")}</Link>
          ))}
        </nav>
        <ul className="flex flex-col gap-3">
          {postings.map((p) => {
            const m = p.match_json ? (JSON.parse(p.match_json) as { reasons: string[]; gaps: string[] }) : null;
            const link = safeUrl(p.apply_url ?? p.url);
            return (
              <li key={p.id} className="card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tag bg-white">{p.state.replace("_", " ")}</span>
                  {p.match_score !== null && <span className="tag bg-gold-soft">{p.match_score}%</span>}
                  <span className="font-bold">{p.company}</span>
                  <span>— {p.title}</span>
                  <span className="font-mono text-[11px] text-muted">{p.source} · {p.ats}</span>
                  <span className="ml-auto flex gap-2">
                    {link && <a href={link} target="_blank" rel="noreferrer" className="btn btn-sm">Open</a>}
                    {p.apply_url && !["applied", "queued"].includes(p.state) && (
                      <form action={queuePostingAction.bind(null, p.id, true)}><button className="btn btn-sm btn-primary">Queue</button></form>
                    )}
                    {!["applied", "skipped"].includes(p.state) && (
                      <form action={skipPostingAction.bind(null, p.id)}><button className="btn btn-sm">Skip</button></form>
                    )}
                  </span>
                </div>
                {p.state_reason && <p className="mt-2 font-mono text-xs text-muted">{p.state_reason}</p>}
                {m && (
                  <details className="mt-2 text-sm">
                    <summary className="cursor-pointer font-mono text-xs uppercase">Why this score</summary>
                    <p className="mt-1"><b>Strengths:</b> {m.reasons.join(" · ") || "—"}</p>
                    <p><b>Gaps:</b> {m.gaps.join(" · ") || "—"}</p>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      </main>
    </>
  );
}
```

- [ ] **Step 7: Create `components/EnginePanel.tsx`**

```tsx
import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { dryRunDaysLeft, isDryRun, isPaused } from "@/lib/engine/prefs";
import { todayDigest } from "@/lib/engine/pipeline";
import { listPostings } from "@/lib/discovery/postings";
import { listFavorites } from "@/lib/discovery/favorites";
import { missingEssentials } from "@/lib/apply/answers";
import { get } from "@/lib/db";
import { safeUrl } from "@/lib/safe";
import { endDryRunAction, markAppliedManuallyAction, setPausedAction, skipPostingAction } from "@/app/engine-actions";
import { CheckNowButton } from "./CheckNowButton";

export function EnginePanel() {
  const paused = isPaused();
  const dry = isDryRun();
  const digest = todayDigest();
  const needsYou = [...listPostings("needs_you", 20), ...listPostings("check_manually", 20)];
  const missing = missingEssentials();
  const followed = listFavorites().length;
  return (
    <section className="card mb-8 p-5" aria-label="Auto-apply">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold">🤖 Auto-apply</h2>
        <span className={`tag ${paused ? "bg-red-soft" : "bg-green-soft"}`}>{paused ? "Paused" : "Running"}</span>
        {dry && <span className="tag bg-gold-soft">Dry run · {dryRunDaysLeft()}d left</span>}
        <span className="font-mono text-xs">Today: {digest.submitted ?? 0} applied · {digest.dry_run_ok ?? 0} dry-run · {digest.needs_you ?? 0} need you · {digest.skipped ?? 0} skipped</span>
        <span className="ml-auto flex gap-2">
          <CheckNowButton />
          <form action={setPausedAction.bind(null, !paused)}><button className={`btn btn-sm ${paused ? "btn-primary" : ""}`}>{paused ? "Resume" : "Pause"}</button></form>
          {dry && <form action={endDryRunAction}><button className="btn btn-sm btn-danger">End dry run</button></form>}
        </span>
      </div>
      {followed === 0 && <p className="mb-2 text-sm">Follow up to 10 companies on <Link href="/favorites" className="underline">Favorites</Link> to start. LinkedIn job-alert emails are picked up automatically.</p>}
      {missing.length > 0 && <p className="mb-2 text-sm text-red">Fill your <Link href="/profile#answers" className="underline">answers bank</Link> first: {missing.join(", ")}.</p>}
      {needsYou.length > 0 && (
        <>
          <h3 className="mt-4 mb-2 font-bold">🙋 Needs you ({needsYou.length})</h3>
          <ul className="flex flex-col gap-2">
            {needsYou.map((p) => {
              const shot = get<{ screenshot_path: string | null }>("SELECT screenshot_path FROM apply_runs WHERE posting_id = ? AND screenshot_path IS NOT NULL ORDER BY id DESC LIMIT 1", p.id)?.screenshot_path;
              const link = safeUrl(p.apply_url);
              return (
                <li key={p.id} className="border-[3px] border-ink bg-orange-soft p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold">{p.company}</span><span>— {p.title}</span>
                    <span className="ml-auto flex gap-2">
                      {link && <a href={link} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary">Open form</a>}
                      {shot && fs.existsSync(shot) && <a href={`/api/screenshots/${path.basename(shot)}`} target="_blank" className="btn btn-sm">Screenshot</a>}
                      <form action={markAppliedManuallyAction.bind(null, p.id)}><button className="btn btn-sm">I applied</button></form>
                      <form action={skipPostingAction.bind(null, p.id)}><button className="btn btn-sm">Skip</button></form>
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-xs">{p.state_reason}</p>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
```

`components/CheckNowButton.tsx`:
```tsx
"use client";

import { useState, useTransition } from "react";
import { checkNowAction } from "@/app/engine-actions";

export function CheckNowButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await checkNowAction(); setMsg({ ok: r.ok, text: r.message }); })}>
        {pending ? "Checking…" : "Check jobs now"}
      </button>
      {msg && <span role="status" className={`max-w-xs font-mono text-[11px] ${msg.ok ? "" : "text-red"}`}>{msg.text}</span>}
    </span>
  );
}
```

- [ ] **Step 8: Answers bank + preferences forms**

`components/AnswersBank.tsx`:
```tsx
import { BANK_FIELDS, getAnswers } from "@/lib/apply/answers";
import { ResultForm } from "./ResultForm";
import { saveAnswersAction } from "@/app/engine-actions";

const GROUPS = { contact: "Contact", work: "Work", eligibility: "Eligibility (never guessed)", eeo: "Voluntary self-ID", consent: "Consents" } as const;

export function AnswersBank() {
  const a = getAnswers();
  return (
    <section id="answers" className="card mt-8 p-5">
      <h2 className="mb-1 text-xl font-bold">🧾 Answers bank</h2>
      <p className="mb-4 text-sm text-muted">The bot only ever answers application questions from here. Anything not covered goes to Needs you.</p>
      <ResultForm action={saveAnswersAction} submitLabel="Save answers" className="flex flex-col gap-6">
        {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => (
          <fieldset key={g} className="grid gap-3 sm:grid-cols-2">
            <legend className="kicker mb-2 !text-ink">{GROUPS[g]}</legend>
            {BANK_FIELDS.filter((f) => f.group === g).map((f) => (
              <label key={f.key}>
                <span className="label">{f.label}{f.essential ? " *" : ""}</span>
                {f.options ? (
                  <select name={f.key} defaultValue={a[f.key]} className="input">
                    <option value="">—</option>
                    {f.options.map((o) => <option key={o}>{o}</option>)}
                  </select>
                ) : (
                  <input name={f.key} defaultValue={a[f.key]} className="input" />
                )}
              </label>
            ))}
          </fieldset>
        ))}
      </ResultForm>
    </section>
  );
}
```

`components/PrefsForm.tsx`:
```tsx
import { getPref } from "@/lib/engine/prefs";
import { savePrefsAction } from "@/app/engine-actions";

export function PrefsForm() {
  const text = (k: Parameters<typeof getPref>[0], label: string, placeholder: string) => (
    <label><span className="label">{label}</span><input name={k} defaultValue={getPref(k)} placeholder={placeholder} className="input" /></label>
  );
  const num = (k: Parameters<typeof getPref>[0], label: string) => (
    <label><span className="label">{label}</span><input name={k} type="number" min={0} defaultValue={getPref(k)} className="input" /></label>
  );
  return (
    <section className="card p-5 md:col-span-2">
      <h2 className="mb-4 text-xl font-bold">🎯 Auto-apply preferences</h2>
      <form action={savePrefsAction} className="grid gap-4 sm:grid-cols-2">
        {text("titles", "Target titles", "AI engineer, forward deployed engineer")}
        {text("seniority", "Seniority", "senior, staff, lead")}
        {text("keywords", "Must mention one of", "python, llm, rag")}
        {text("exclude_keywords", "Never titles with", "intern, sales")}
        {text("locations", "Locations", "denver, colorado, united states")}
        {text("blocklist", "Never apply to", "Company A, Company B")}
        {num("min_score", "Minimum match score")}
        {num("daily_cap", "Max applications per day")}
        {num("per_company_cap", "Max per company per 30 days")}
        {num("max_age_days", "Ignore postings older than (days)")}
        <label className="flex items-center gap-3"><input type="checkbox" name="remote_ok" defaultChecked={getPref("remote_ok") === "1"} className="h-5 w-5 accent-ink" /> Remote jobs OK anywhere</label>
        <label className="flex items-center gap-3"><input type="checkbox" name="ai_free_text" defaultChecked={getPref("ai_free_text") === "1"} className="h-5 w-5 accent-ink" /> AI may write short free-text answers (≤150 words, shown on each card)</label>
        <div className="sm:col-span-2"><button className="btn btn-ink btn-sm">Save preferences</button></div>
      </form>
    </section>
  );
}
```

- [ ] **Step 9: Wire into existing pages**

- `components/Nav.tsx`: change `LINKS` to
```ts
const LINKS = [
  { href: "/", label: "Board" },
  { href: "/postings", label: "Postings" },
  { href: "/favorites", label: "Favorites" },
  { href: "/drafts", label: "Drafts" },
  { href: "/profile", label: "Profile" },
  { href: "/settings", label: "Settings" },
];
```
- `app/page.tsx`: `import { EnginePanel } from "@/components/EnginePanel";` and render `<EnginePanel />` directly after the stats `</section>`.
- `app/profile/page.tsx`: `import { AnswersBank } from "@/components/AnswersBank";` and render `<AnswersBank />` after the closing `</div>` of the two-column grid, inside `<main>`.
- `app/settings/page.tsx`: `import { PrefsForm } from "@/components/PrefsForm";` and render `<PrefsForm />` as the last child of the `grid gap-8 md:grid-cols-2` div.
- `app/applications/[id]/page.tsx`: below the header card, add (import `fs`, `path`, `get` from `@/lib/db`):
```tsx
{(() => {
  const r = get<{ fields_json: string | null; ai_answers_json: string | null; screenshot_path: string | null }>(
    "SELECT r.fields_json, r.ai_answers_json, r.screenshot_path FROM apply_runs r JOIN applications a ON a.posting_id = r.posting_id WHERE a.id = ? AND r.result = 'submitted' ORDER BY r.id DESC LIMIT 1",
    id,
  );
  if (!r) return null;
  const fields = (r.fields_json ? JSON.parse(r.fields_json).values : []) as { label: string; source: string; value: string | string[] }[];
  return (
    <section className="card mb-8 p-5">
      <h2 className="mb-3 text-xl font-bold">🤖 What the bot submitted</h2>
      <ul className="mb-3 grid gap-1 text-sm sm:grid-cols-2">
        {fields.map((f) => <li key={f.label}><b>{f.label}:</b> {Array.isArray(f.value) ? f.value.join(", ") : f.value} {f.source === "ai_text" || f.source === "cover_letter" ? "✨" : ""}</li>)}
      </ul>
      {r.screenshot_path && fs.existsSync(r.screenshot_path) && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/screenshots/${path.basename(r.screenshot_path)}`} alt="Form before submit" className="max-h-96 border-[3px] border-ink" />
      )}
    </section>
  );
})()}
```

- [ ] **Step 10: Verify**

Run: `npx tsc --noEmit && npm run lint && npm test && npm run test:e2e`
Expected: all PASS (unit, feature, security, HTTP e2e including new pages and screenshot route).

Then run `npm run dev -- -p 3000`, sign in, and click through: Favorites (add `https://job-boards.greenhouse.io/anthropic`), "Check jobs now", Postings filters, Board panel (Pause/Resume, dry-run badge), Profile → Answers bank save, Settings → preferences save. Take screenshots with the existing Playwright e2e script pattern and check the brutalist style and 390 px mobile width (no horizontal overflow).

- [ ] **Step 11: Commit**

```bash
git add app components tests/security.test.ts tests/e2e/security-http.test.ts
git commit -m "feat(ui): favorites, postings, Needs-you panel, answers bank, preferences

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Live dry-run script + docs

**Files:**
- Create: `scripts/live-dry-run.ts`
- Modify: `package.json` (script `live:dry`), `README.md`

**Interfaces:**
- Consumes: `detectFromUrl`, `listBoardJobs`, `postingFromBoardJob`, `upsertPosting`, `setPostingState`, `matchPosting`, `applyPosting`, `launchDriver`

- [ ] **Step 1: Create `scripts/live-dry-run.ts`**

```ts
// Manual check against ONE real posting. Always dry run — this script cannot submit.
// Usage: npm run live:dry -- https://job-boards.greenhouse.io/<board>/jobs/<id>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function main() {
  const url = process.argv[2];
  if (!url) throw new Error("Pass a Greenhouse/Lever/Ashby job URL");
  // Work on a COPY of your data so the real board isn't touched.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jh-live-"));
  if (fs.existsSync("data/app.db")) fs.copyFileSync("data/app.db", path.join(tmp, "app.db"));
  if (fs.existsSync("data/resumes")) fs.cpSync("data/resumes", path.join(tmp, "resumes"), { recursive: true });
  process.env.JOB_HUNT_DATA = tmp;

  const { detectFromUrl } = await import("../lib/ats/detect");
  const { listBoardJobs } = await import("../lib/ats/boards");
  const { postingFromBoardJob, upsertPosting, setPostingState, getPosting } = await import("../lib/discovery/postings");
  const { matchPosting } = await import("../lib/match/matcher");
  const { applyPosting } = await import("../lib/apply/engine");
  const { launchDriver } = await import("../lib/browser/driver");
  const { get } = await import("../lib/db");

  const ref = detectFromUrl(url);
  if (!ref?.jobId) throw new Error("URL must point at a single job on Greenhouse, Lever or Ashby");
  const job = (await listBoardJobs(ref)).find((j) => j.jobId === ref.jobId);
  if (!job) throw new Error("Job not found on the board (closed?)");
  const { id } = upsertPosting(postingFromBoardJob(job, "favorite", `live:${Date.now()}`));
  const m = await matchPosting(job);
  console.log(`Match ${m.score}% — ${m.reasons.join("; ")}`);
  setPostingState(id, "queued", null, { resume_id: m.resumeId, mode: "dry_run", match_score: m.score });

  const driver = await launchDriver({ headless: false, profileDir: path.join(tmp, "browser-profile") });
  const out = await applyPosting(id, { driver, mode: "dry_run" }); // hard-coded: never live
  await driver.close();
  const runRow = get<{ fields_json: string; screenshot_path: string }>("SELECT fields_json, screenshot_path FROM apply_runs WHERE id = ?", out.runId!);
  console.log(`\nResult: ${out.result} — ${out.reason}\nPosting state: ${getPosting(id)!.state}`);
  console.log(`Screenshot: ${runRow?.screenshot_path}\nFields:\n${runRow?.fields_json}`);
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
```

Add to `package.json` scripts: `"live:dry": "tsx scripts/live-dry-run.ts"`.

- [ ] **Step 2: Run it once against a real public Greenhouse posting**

Run: `set -a; . ./.env; set +a; npm run live:dry -- https://job-boards.greenhouse.io/anthropic/jobs/<an open job id>`
Expected: a visible Chromium window opens, fills the form, closes; output shows `Result: dry_run_ok` or `needs_you` with specific missing fields (e.g. "AI Policy for Application (Employer AI policy — needs you)"), and a screenshot path. Open the screenshot and confirm the filled values are correct. **Nothing is submitted.**

- [ ] **Step 3: Document in `README.md`**

Add a section after "Local AI (LM Studio) instead of Claude":
```markdown
## Auto-apply (milestone 1)

Applies **only on company application pages** (Greenhouse, Lever, Ashby; others are prepared for you to review).
Jobs come from up to 10 **Favorites** and from your **LinkedIn job-alert emails** (resolved to the company's own posting; LinkedIn pages are never opened).

1. Profile → **Answers bank**: fill contact, eligibility and consent answers. The bot never guesses anything that isn't there.
2. Settings → **Auto-apply preferences**: titles, locations, keywords, limits (default 15/day, 2 per company per 30 days, min match 75).
3. Favorites → add companies. The first 7 days are a **dry run**: forms are filled and screenshotted but not submitted. Review them on Postings / the Board, then **End dry run**.
4. Anything uncertain — CAPTCHAs, legal agreements, employer AI-policy questions, missing answers — lands in **Needs you** with the form link and a screenshot.

`npm run live:dry -- <job url>` fills one real posting in a visible browser and never submits.
```

- [ ] **Step 4: Full verification**

Run: `npx tsc --noEmit && npm run lint && npm test && npm run test:e2e && npm run build`
Expected: all PASS.

- [ ] **Step 5: Commit and push**

```bash
git add scripts/live-dry-run.ts package.json README.md
git commit -m "feat: live dry-run script and auto-apply docs

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push
```

---

## Addendum (2026-10-06): CI, UI↔backend integration tests, SonarQube

Requested by the user mid-execution: tests for every feature, checks that UI and backend work together on every build, GitHub Actions gates, and SonarQube-style analysis because the app handles personal data. User chose **self-hosted SonarQube** (Community edition in Docker on their Mac mini) plus the free scanners in CI.

### Task 16: Vendored skills, coverage, and UI↔backend browser tests

**Files:**
- Create: `skills/` (vendored copy of ResumeSkills + `skills/LICENSE` + `skills/README.md`), `tests/e2e/ui-flows.test.ts`, `.nvmrc`
- Modify: `lib/skills.ts` (search repo `skills/` first), `vitest.config.mts` (coverage), `vitest.e2e.config.mts` (serial files), `tests/e2e/global-setup.ts` (engine off, extra seed rows), `package.json` (`@vitest/coverage-v8`, scripts), `.gitignore` (`/coverage/`)

**Interfaces:**
- Consumes: everything from Tasks 1–15 (pages, server actions, `seed()` from `tests/helpers/seed.ts` which returns `{ userId, apps }`).
- Produces: `npm run test:coverage` (writes `coverage/lcov.info`), `npm run test:e2e:run` (e2e against an existing build), `lib/skills.ts` resolving skills from the repo.

- [ ] **Step 1: Vendor the skills (MIT-licensed, verified 2026-10-06)**

```bash
mkdir -p skills
cp -R ../.claude/skills/. skills/ 2>/dev/null || cp -R ../../Resumes/.claude/skills/. skills/
curl -sL https://raw.githubusercontent.com/Paramchoudhary/ResumeSkills/main/LICENSE -o skills/LICENSE
```
`skills/README.md`:
```markdown
# Vendored ResumeSkills

Copied from https://github.com/Paramchoudhary/ResumeSkills (MIT, see LICENSE) so the app and CI don't depend on a machine-local install.
Update with: `npx skills add Paramchoudhary/ResumeSkills -y` in the parent folder, then copy `.claude/skills/*` here.
```
Verify every skill directory has a `SKILL.md`: `ls skills/*/SKILL.md | wc -l` → 22.

- [ ] **Step 2: Resolve skills from the repo first**

In `lib/skills.ts` replace the `SKILL_DIRS` array with:
```ts
// Repo-vendored copy first (works in CI), then the user's local install one level up.
const SKILL_DIRS = [
  path.join(/*turbopackIgnore: true*/ process.cwd(), "skills"),
  path.join(/*turbopackIgnore: true*/ process.cwd(), "..", ".claude", "skills"),
  path.join(/*turbopackIgnore: true*/ process.cwd(), "..", ".agents", "skills"),
];
```
Run `npm test` — PASS (features/matcher tests load skills from `skills/` now).

- [ ] **Step 3: Coverage**

```bash
npm i -D @vitest/coverage-v8@5.0.3
echo "26" > .nvmrc
printf '\n/coverage/\n' >> .gitignore
```
`vitest.config.mts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/e2e/**", "node_modules/**"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: ["lib/**/*.ts"],
      exclude: ["lib/claude.ts", "lib/browser/driver.ts"],
      thresholds: { lines: 0, functions: 0, branches: 0, statements: 0 },
    },
  },
});
```
Add scripts: `"test:coverage": "vitest run --coverage"`, `"test:e2e:run": "vitest run -c vitest.e2e.config.mts"`.
Run `npm run test:coverage`, read the `text-summary` numbers, then set each threshold to the measured value **rounded down to the nearest 5** (a ratchet: coverage may rise, never fall). Record the measured numbers in the task report. Re-run: PASS.

- [ ] **Step 4: Make the e2e server deterministic**

In `vitest.e2e.config.mts` add `fileParallelism: false,` inside `test`, and `include: ["tests/e2e/**/*.test.ts"]` stays.
In `tests/e2e/global-setup.ts`:
- change `await seed();` to `const { apps } = await seed();`
- after the XSS insert add:
```ts
  // A posting waiting on the user, and a pending AI draft, for the UI flow tests.
  run(
    "INSERT INTO postings(source, source_ref, company, company_key, title, apply_url, ats, state, state_reason) VALUES('favorite', 'e2e:1', 'Initech', 'initech', 'Platform Engineer', 'https://job-boards.greenhouse.io/initech/jobs/1', 'greenhouse', 'needs_you', 'Missing: Agreement to Arbitrate (Legal agreement — needs you)')",
  );
  run(
    "INSERT INTO drafts(application_id, thread_id, source_gmail_id, gmail_draft_id, to_addr, subject, body) VALUES(?, 't-e2e', 'g-e2e', 'gd-e2e', 'Casey <casey@ramp-demo.example>', 'Re: AI Platform Lead', 'Hi Casey, happy to chat.')",
    apps.notion,
  );
```
- in the spawned server `env`, add `AUTO_APPLY_ENABLED: "0",` (the background engine must not hit the network during tests).

- [ ] **Step 5: Write the UI↔backend flow tests**

`tests/e2e/ui-flows.test.ts`:
```ts
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";

const BASE = inject("baseUrl");
let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`${BASE}/login`);
  await page.click("text=Continue locally");
  await page.waitForLoadState("networkidle");
});
afterAll(() => browser.close());

const go = async (p: string) => {
  await page.goto(`${BASE}${p}`);
  await page.waitForLoadState("networkidle");
};

describe("UI ↔ backend flows", { timeout: 90_000 }, () => {
  it("board renders seeded applications with status colors", async () => {
    await go("/");
    expect(await page.locator("a.st-applied").count()).toBeGreaterThan(0);
    expect(await page.locator("a.st-interviewing").count()).toBeGreaterThan(0);
    expect(await page.locator("a.st-ghosted").count()).toBeGreaterThan(0); // Figma, 45 days old
  });

  it("add application → detail → manual status → graveyard filter", async () => {
    await go("/");
    await page.click("summary:has-text('Add application')");
    await page.fill('details input[name="company"]', "Umbrella Corp");
    await page.fill('details input[name="role"]', "Staff Engineer");
    await page.click("text=Add to board");
    await page.waitForURL(/\/applications\/\d+$/);
    await page.click("button:has-text('Buried')");
    await page.waitForSelector("text=You set this");
    expect(await page.locator("section.st-rejected").count()).toBe(1);
    await go("/?f=graveyard");
    expect(await page.locator("a:has-text('Umbrella Corp')").count()).toBe(1);
  });

  it("interview notes persist across reloads", async () => {
    await go("/");
    await page.click("a:has-text('Umbrella Corp')");
    await page.fill('input[name="round"]', "Onsite");
    await page.fill('textarea[name="notes"]', "System design went well.");
    await page.click("text=Add note");
    await page.waitForSelector("text=System design went well.");
    await page.reload();
    expect(await page.locator("text=System design went well.").count()).toBe(1);
  });

  it("answers bank saves and reloads", async () => {
    await go("/profile");
    await page.fill('#answers input[name="phone"]', "555-0199");
    await page.selectOption('#answers select[name="work_auth_us"]', "Yes");
    await page.click("text=Save answers");
    await page.waitForSelector("text=Answers saved");
    await page.reload();
    expect(await page.inputValue('#answers input[name="phone"]')).toBe("555-0199");
  });

  it("auto-apply preferences save and reload", async () => {
    await go("/settings");
    await page.fill('input[name="daily_cap"]', "7");
    await page.click("text=Save preferences");
    await page.waitForLoadState("networkidle");
    await page.reload();
    expect(await page.inputValue('input[name="daily_cap"]')).toBe("7");
  });

  it("favorites: add by ATS URL (no network) and remove", async () => {
    await go("/favorites");
    await page.fill('input[name="company"]', "Ramp");
    await page.fill('input[name="careers_url"]', "https://jobs.lever.co/ramp");
    await page.click("text=Follow company");
    await page.waitForSelector("text=Following Ramp on lever");
    await page.reload();
    expect(await page.locator("li:has-text('Ramp')").count()).toBe(1);
    await page.click("button[aria-label='Remove Ramp']");
    await page.waitForLoadState("networkidle");
    expect(await page.locator("li:has-text('Ramp')").count()).toBe(0);
  });

  it("engine panel pause/resume round-trips through the server", async () => {
    await go("/");
    await page.click("section[aria-label='Auto-apply'] button:has-text('Pause')");
    await page.waitForSelector("section[aria-label='Auto-apply'] .tag:has-text('Paused')");
    await page.click("section[aria-label='Auto-apply'] button:has-text('Resume')");
    await page.waitForSelector("section[aria-label='Auto-apply'] .tag:has-text('Running')");
  });

  it("Needs you → 'I applied' creates a board card", async () => {
    await go("/");
    const item = page.locator("li:has-text('Initech')");
    expect(await item.locator("text=Agreement to Arbitrate").count()).toBe(1);
    await item.locator("button:has-text('I applied')").click();
    await page.waitForLoadState("networkidle");
    await go("/");
    expect(await page.locator("a.st-applied:has-text('Initech')").count()).toBe(1);
    expect(await page.locator("li:has-text('Initech') button:has-text('I applied')").count()).toBe(0);
  });

  it("drafts: send asks for confirmation and fails safely without Gmail", async () => {
    await go("/drafts");
    await page.click("button:has-text('Send…')");
    await page.waitForSelector("text=Send this email now?");
    await page.click("button:has-text('Yes, send')");
    await page.waitForSelector("[role=status]:has-text('Gmail is not connected')");
    await go("/drafts");
    expect(await page.locator("text=Waiting for you").count()).toBe(1);
  });

  it("key pages have no horizontal overflow at phone width", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const p of ["/", "/postings", "/favorites", "/profile", "/settings", "/drafts"]) {
      await go(p);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), p).toBe(false);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  });
});
```

- [ ] **Step 6: Run**

Run: `npx tsc --noEmit && npm run lint && npm run test:coverage && npm run build && npm run test:e2e:run`
Expected: all PASS (unit/feature/security with coverage thresholds; HTTP security + UI flows against the production build).
If a UI test fails because a selector in the plan doesn't match the Task 14 markup, fix the **selector** to match the rendered UI; if it fails because the behaviour is wrong, fix the app code — never weaken the assertion.

- [ ] **Step 7: Commit**

```bash
git add skills lib/skills.ts vitest.config.mts vitest.e2e.config.mts tests/e2e .nvmrc .gitignore package.json package-lock.json
git commit -m "test: vendored skills, coverage ratchet, UI↔backend browser flows

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 17: GitHub Actions — build gates, security scanners, self-hosted SonarQube

**Files:**
- Create: `.github/workflows/ci.yml`, `sonar-project.properties`, `infra/sonarqube/docker-compose.yml`, `.semgrepignore`, `docs/ci.md`
- Modify: `README.md` (CI section)

**Interfaces:**
- Consumes: scripts from Task 16 (`test:coverage`, `test:e2e:run`), `coverage/lcov.info`.
- Produces: required checks `ci / verify`, `ci / security`, and (once the Mac mini runner is set up) `ci / sonarqube`.

- [ ] **Step 1: Workflow**

`.github/workflows/ci.yml`:
```yaml
name: ci

on:
  push:
    branches: [main]
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

jobs:
  verify:
    name: verify (types, lint, tests, build, UI↔backend e2e)
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      SESSION_SECRET: ci-only-secret-0123456789abcdef
      AUTO_APPLY_ENABLED: "0"
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - run: npx next typegen
      - run: npx tsc --noEmit
      - run: npm run lint
      - run: npm run test:coverage
      - run: npm run build
      - run: npm run test:e2e:run
      - uses: actions/upload-artifact@v7
        if: always()
        with:
          name: coverage
          path: coverage/lcov.info
          if-no-files-found: ignore

  security:
    name: security (secrets, SAST, dependencies)
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - name: Secret scan (gitleaks)
        uses: gitleaks/gitleaks-action@v3
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      - name: SAST (Semgrep)
        run: |
          docker run --rm -v "$PWD:/src" -w /src semgrep/semgrep:1.179.0 \
            semgrep scan --config p/typescript --config p/nodejs --config p/react --config p/secrets --config p/owasp-top-ten \
            --severity ERROR --error --metrics off
      - uses: actions/setup-node@v7
        with:
          node-version-file: .nvmrc
      - name: Dependency audit (fail on high/critical)
        run: npm audit --omit=dev --audit-level=high

  sonarqube:
    name: sonarqube (self-hosted, Mac mini)
    needs: verify
    if: vars.SONAR_ENABLED == 'true'
    runs-on: [self-hosted, macmini]
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/download-artifact@v7
        with:
          name: coverage
          path: coverage
      - uses: SonarSource/sonarqube-scan-action@v8
        env:
          SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}
          SONAR_HOST_URL: ${{ secrets.SONAR_HOST_URL }}
      - uses: SonarSource/sonarqube-quality-gate-action@v1
        timeout-minutes: 5
        env:
          SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}
          SONAR_HOST_URL: ${{ secrets.SONAR_HOST_URL }}
```

- [ ] **Step 2: Sonar project + local server**

`sonar-project.properties`:
```properties
sonar.projectKey=workedup
sonar.projectName=WorkedUp (Job Hunt HQ)
sonar.sources=app,lib,components,instrumentation.ts
sonar.tests=tests
sonar.exclusions=**/*.test.ts,skills/**,docs/**,.next/**,data/**
sonar.javascript.lcov.reportPaths=coverage/lcov.info
sonar.sourceEncoding=UTF-8
```

`infra/sonarqube/docker-compose.yml`:
```yaml
# SonarQube Community on the Mac mini: `docker compose up -d` then open http://localhost:9000 (admin/admin, change it).
services:
  sonarqube:
    image: sonarqube:community
    depends_on: [db]
    ports: ["9000:9000"]
    environment:
      SONAR_JDBC_URL: jdbc:postgresql://db:5432/sonar
      SONAR_JDBC_USERNAME: sonar
      SONAR_JDBC_PASSWORD: ${SONAR_DB_PASSWORD:-sonar-change-me}
    volumes:
      - sonar_data:/opt/sonarqube/data
      - sonar_extensions:/opt/sonarqube/extensions
      - sonar_logs:/opt/sonarqube/logs
    restart: unless-stopped
  db:
    image: postgres:17
    environment:
      POSTGRES_USER: sonar
      POSTGRES_PASSWORD: ${SONAR_DB_PASSWORD:-sonar-change-me}
      POSTGRES_DB: sonar
    volumes:
      - sonar_db:/var/lib/postgresql/data
    restart: unless-stopped
volumes:
  sonar_data:
  sonar_extensions:
  sonar_logs:
  sonar_db:
```

`.semgrepignore`:
```text
node_modules/
.next/
skills/
coverage/
tests/fixtures/
```

- [ ] **Step 3: Docs**

`docs/ci.md`:
```markdown
# CI and code analysis

Every push to `main` and every pull request runs `.github/workflows/ci.yml`:

| Job | Runs on | What it checks |
|---|---|---|
| verify | GitHub-hosted | type check, lint, unit + feature + security tests with a coverage floor, production build, then HTTP security tests and real-browser UI↔backend flows against that build |
| security | GitHub-hosted | gitleaks (leaked secrets in history), Semgrep (OWASP / Node / React / secrets rules, fails on ERROR), `npm audit` (fails on high/critical) |
| sonarqube | your Mac mini (self-hosted runner) | SonarQube analysis + quality gate (bugs, vulnerabilities, security hotspots, duplication, coverage) |

## One-time SonarQube setup (Mac mini)

1. `cd infra/sonarqube && SONAR_DB_PASSWORD=<pick one> docker compose up -d` — wait ~1 min, open http://localhost:9000, log in as admin/admin and change the password.
2. Create a project manually: key `workedup`. Generate a **project analysis token**.
3. Install a GitHub self-hosted runner on the Mac mini: GitHub → repo → Settings → Actions → Runners → *New self-hosted runner* (macOS, ARM64); follow the commands; when asked for labels add `macmini`. Run it as a service: `./svc.sh install && ./svc.sh start`.
4. GitHub → repo → Settings → Secrets and variables → Actions:
   - Secret `SONAR_TOKEN` = the token from step 2
   - Secret `SONAR_HOST_URL` = `http://localhost:9000`
   - Variable `SONAR_ENABLED` = `true`
5. Push any commit — the `sonarqube` job appears and reports to http://localhost:9000.

The repo is private, so the self-hosted runner only runs your own workflows. Don't make the repo public while the runner is attached.

## Recommended: protect `main`

Settings → Branches → add a rule for `main`: require a pull request, and require status checks `verify`, `security` (and `sonarqube` once enabled).
```

Add to `README.md` under "Tests":
```markdown
CI runs all of this on every push/PR, plus secret scanning, Semgrep SAST, dependency audit and (optionally) SonarQube on a self-hosted runner — see [docs/ci.md](docs/ci.md).
```

- [ ] **Step 4: Run the scanners locally once**

```bash
docker run --rm -v "$PWD:/src" -w /src semgrep/semgrep:1.179.0 semgrep scan --config p/typescript --config p/nodejs --config p/react --config p/secrets --config p/owasp-top-ten --severity ERROR --error --metrics off
docker run --rm -v "$PWD:/repo" zricethezav/gitleaks:latest detect --source /repo --no-banner
npm audit --omit=dev --audit-level=high
```
Expected: all exit 0. For each Semgrep finding: if it's a true positive, fix the code (with a test); if it's a false positive, add `// nosemgrep: <rule-id> -- <one-line reason>` on that line. For gitleaks false positives in test fixtures add a `.gitleaks.toml` with an `[allowlist] paths = ['''tests/fixtures/''']` entry — never allowlist real-looking credentials. If Docker isn't available locally, note it in the report; CI runs them.

- [ ] **Step 5: Validate the workflow file**

Run: `npx --yes @action-validator/cli .github/workflows/ci.yml` (schema check). Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add .github sonar-project.properties infra docs/ci.md .semgrepignore README.md $(ls .gitleaks.toml 2>/dev/null)
git commit -m "ci: build gates, security scanners, self-hosted SonarQube

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
