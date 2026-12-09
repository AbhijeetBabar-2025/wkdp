# Multi-account Local Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One local WorkedUp install serves several people at once. Each verified sign-in email gets its own SQLite database and folder, and signing out revokes the session, stops that person's background work and shows nothing of theirs.

**Architecture:**
- A small `data/accounts.db` holds accounts and hashed sessions.
- Each account has `data/users/<random>/app.db` (today's schema) plus its resumes, screenshots and browser profile.
- The core finds "whose database" through an `AsyncLocalStorage` scope (`withAccount`). With no scope it throws, unless the host has explicitly opted into single-account mode (tests and CLI scripts only).
- The web app wraps every page, core-touching server component, server action and route in `scoped(...)`.
- Background loops, locks and events become per account, and one global slot serialises Playwright apply runs.

**Tech Stack:** Node 26 (`node:sqlite`, `node:async_hooks`, `node:crypto`), Next.js 16 (App Router, Turbopack), React `cache()`, googleapis OAuth2 (OIDC id-token verification), Vitest 5, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-07-multi-account-design.md`. Its "Sessions" section was amended during planning: scoping is explicit via `scoped()`, never `enterWith`, and there is a `singleAccount` host opt-in.

## Global Constraints

- Work in the worktree `~/Documents/Resumes/job-hunt-accounts` on branch `feat/multi-account`, which branches from `feat/shared-core`. Never push.
- **Never read, write or open** anything under `~/Documents/Resumes/job-hunt` or `~/Documents/Resumes/job-hunt-core`. That covers real data, the real `.env`, and the user's servers on :3000, :3100 and :3200. Kill only PIDs you started.
- Never commit `data/`, `demo-data/`, `.env` or `.superpowers/`.
- **Safety rules carried forward:**
  - Email is sent only on the person's explicit Send click.
  - No CAPTCHA bypass.
  - linkedin.com and indeed.com pages are never loaded.
  - Tests never hit the network or submit real applications.
- **Fail closed:**
  - `currentAccount()` throws `No account in scope` when no scope is active and `singleAccount` is off.
  - No code path may fall back to the root `data/app.db` or to another account.
- **Single-account mode:**
  - It is enabled only by the env flag `JOB_HUNT_SINGLE_ACCOUNT=1`.
  - The core vitest project sets it.
  - The web instrumentation must refuse to start if it is set.
- **Session rules:**
  - The cookie name stays `jh_session`.
  - The token is 32 random bytes, base64url.
  - Only `sha256(token)` is stored.
  - Sessions last 30 days.
- **Account folders:** `users/<32 hex chars>` for real accounts and `guest` for the guest account. Email is lowercased and trimmed.
- **Commit trailer:** `Co-Authored-By: <the model that wrote it> <noreply@anthropic.com>`.
- **Intra-branch state:** from Task 1 until Task 8, the web e2e suite is expected to fail, because the web app has no account scope until Task 6 and the e2e harness isn't migrated until Task 8. Every task must keep these green:
  - `npm test` (unit, both projects)
  - `npm run typecheck`
  - `npm run lint`

  From Task 8 on, `npm run test:e2e` must pass too.

## Review Focus

1. **A request path that reaches `db()` before `scoped()`**, for example a child server component, a layout or `generateMetadata`. It should throw `No account in scope` and never show another account's data. Tests: Task 1 (core leak guard) and Task 6 (source scan of every page, route, action and core-importing server component).
2. **A background tick that runs from a `setTimeout`**, outside any request. It should re-enter its own account's scope. Test: Task 4, "ticks run inside their account's scope".
3. **The same email with different case or whitespace** from LinkedIn and Google. It should resolve to the same account and folder. Test: Task 2.
4. **Logout while that account's auto-apply is mid-submit.** Logout should wait for the submit, then close that account's database only. Test: Task 4, "signOut waits for in-flight work and closes only that account".
5. **A server restart with live sessions.** The same people should still be signed in and their background work should resume. Tests: Task 4 (`resumeActiveAccounts`) and Task 2 (sessions persist in `accounts.db`).

---

## File structure

**Core (`packages/core/src`)**

| File | Status | Responsibility |
|---|---|---|
| `account.ts` | new | `Account`, `withAccount`, `currentAccount`, `accountDir` (the AsyncLocalStorage scope) |
| `config.ts` | modify | `rootDataDir()` (the old `dataDir` guard); `dataDir()` → current account's folder; `singleAccount`; remove `dbFile` |
| `db.ts` | modify | per-account connection map, `closeAccountDb`, `accountsDb()` |
| `accounts.ts` | new | accounts and sessions in `accounts.db` |
| `legacy.ts` | new | claim or decline the pre-upgrade `data/app.db` |
| `applySlot.ts` | new | global FIFO slot: one Playwright apply run at a time |
| `background.ts` | modify | per-account loops |
| `lifecycle.ts` | new | `startAccount`, `signOut`, `resumeActiveAccounts` |
| `events.ts` | modify | `accountId` on every payload; per-account needs-you baseline |
| `sync.ts`, `engine/pipeline.ts` | modify | per-account locks; apply slot around `drainQueue` |
| `googleSignIn.ts` | new | Google OIDC sign-in (separate from the Gmail connect flow) |
| `linkedin.ts` | modify | `email_verified` in the profile type |
| `resumes.ts` | modify | separator-aware `deleteResume` path check |

**Web (`apps/web`)**

| File | Status | Responsibility |
|---|---|---|
| `lib/session.ts` | rewrite | token cookie, `sessionAccount`, `requireAccount`, `scoped`, `scopedApi`, OAuth state |
| `lib/signin.ts` | new | `completeSignIn()`, shared by every provider |
| `app/api/auth/{logout,local,linkedin/callback}/route.ts` | modify | new session flow |
| `app/api/auth/google/{route,callback/route}.ts` | new | Google sign-in |
| `app/api/auth/test-login/route.ts` | new | e2e-only named sign-in |
| `app/claim/page.tsx` | new | legacy claim prompt |
| `app/claim-actions.ts` | new | legacy claim prompt actions |
| every `page.tsx`, `actions.ts`, `engine-actions.ts`, core-touching component, `api/**/route.ts` | modify | wrap in `scoped` / `scopedApi` |
| `next.config.ts` | modify | `Cache-Control: no-store` |
| `instrumentation.ts` | modify | refuse `singleAccount`; `resumeActiveAccounts()` |
| `tests/scoping.test.ts` | new | source-scan leak guard |
| `tests/e2e/*` | modify | guest seeding, two-account flows |

**Docs:** `AGENTS.md` (root, rewrite above the Next block), `.claude/skills/workedup-dev/SKILL.md` (new), `README.md`, `.env.example`.

---

### Task 1: Account scope and per-account database in the core

**Files:**
- Create: `packages/core/src/account.ts`, `packages/core/tests/account.test.ts`
- Modify: `packages/core/src/config.ts`, `packages/core/src/db.ts`, `packages/core/vitest.config.mts`, `packages/core/tests/config.test.ts`, `packages/core/tests/config-db.test.ts`, `packages/core/package.json`
- Modify (only if they break): any core test that passes `dbFile`/`JOB_HUNT_DB`

**Interfaces:**
- Produces:
```ts
// account.ts
export interface Account { id: number; folder: string }   // folder is relative to rootDataDir()
export const SINGLE_ACCOUNT: Account;                       // { id: 0, folder: "." }
export function withAccount<T>(account: Account, fn: () => T): T;
export function currentAccount(): Account;                  // throws "No account in scope"
export function accountDir(account?: Account): string;      // absolute; refuses folders outside the root
// config.ts
export function rootDataDir(): string;                       // the configured root, with the "can't move once open" guard
export function dataDir(): string;                           // = accountDir()
// CoreConfig gains: singleAccount: boolean; loses: dbFile
// db.ts
export function db(): DatabaseSync;                          // current account's connection
export function closeAccountDb(accountId: number): void;
export function closeAllDbsForTests(): void;
```

- [ ] **Step 1: Write the failing tests** in `packages/core/tests/account.test.ts`

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accountDir, currentAccount, withAccount } from "../src/account";
import { configureCore, resetCoreConfigForTests } from "../src/config";
import { closeAllDbsForTests, closeAccountDb, db, get, run } from "../src/db";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-acct-"));
beforeEach(() => configureCore({ dataDir: root }));
const A = { id: 1, folder: "users/aaaa" };
const B = { id: 2, folder: "users/bbbb" };

afterEach(() => { vi.unstubAllEnvs(); });

describe("account scope", () => {
  it("throws with no scope when single-account mode is off", () => {
    vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", "");
    expect(() => currentAccount()).toThrow("No account in scope");
    expect(() => db()).toThrow("No account in scope");
    expect(() => get("SELECT 1")).toThrow("No account in scope");
  });

  it("falls back to the root folder only in single-account mode", () => {
    vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", "1");
    expect(currentAccount()).toEqual({ id: 0, folder: "." });
    expect(accountDir()).toBe(path.resolve(root));
  });

  it("keeps two interleaved scopes isolated across awaits", async () => {
    const seen: number[] = [];
    const tick = () => new Promise((r) => setTimeout(r, 5));
    await Promise.all([
      withAccount(A, async () => { await tick(); seen.push(currentAccount().id); await tick(); seen.push(currentAccount().id); }),
      withAccount(B, async () => { await tick(); seen.push(currentAccount().id); await tick(); seen.push(currentAccount().id); }),
    ]);
    expect(seen.sort()).toEqual([1, 1, 2, 2]);
  });

  it("two accounts write to two separate files", () => {
    withAccount(A, () => run("INSERT INTO settings(key, value) VALUES('who', 'A')"));
    withAccount(B, () => run("INSERT INTO settings(key, value) VALUES('who', 'B')"));
    expect(withAccount(A, () => get<{ value: string }>("SELECT value FROM settings WHERE key = 'who'")!.value)).toBe("A");
    expect(withAccount(B, () => get<{ value: string }>("SELECT value FROM settings WHERE key = 'who'")!.value)).toBe("B");
    expect(fs.existsSync(path.join(root, "users/aaaa/app.db"))).toBe(true);
    expect(fs.existsSync(path.join(root, "users/bbbb/app.db"))).toBe(true);
  });

  it("closeAccountDb closes only that account", () => {
    const b = withAccount(B, () => db());
    closeAccountDb(A.id);
    expect(withAccount(B, () => db())).toBe(b);
    expect(withAccount(A, () => db())).not.toBe(b);
  });

  it("refuses an account folder outside the data root", () => {
    expect(() => accountDir({ id: 9, folder: "../escape" })).toThrow("outside the data folder");
  });

  it("dataDir() follows the scope", () => {
    expect(withAccount(A, () => accountDir())).toBe(path.join(path.resolve(root), "users/aaaa"));
  });
});

afterAll(() => { closeAllDbsForTests(); resetCoreConfigForTests(); fs.rmSync(root, { recursive: true, force: true }); });
```

  Add `afterAll` to the vitest import.

- [ ] **Step 2: Run the tests and confirm they fail**

  Run: `npx vitest run --project core packages/core/tests/account.test.ts`
  Expected: FAIL with "Cannot find module '../src/account'".

- [ ] **Step 3: Implement `packages/core/src/account.ts`**

```ts
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { coreConfig, rootDataDir } from "./config";

/** One person's data: a folder (relative to the root data folder) holding their app.db, resumes, screenshots, browser profile. */
export interface Account { id: number; folder: string }

/** Used only when the host opted into single-account mode (core tests, CLI scripts): the root folder itself. */
export const SINGLE_ACCOUNT: Account = Object.freeze({ id: 0, folder: "." });

// On globalThis so every bundle copy (Next compiles instrumentation and routes separately) shares one scope.
const g = globalThis as unknown as { __workedupAccountScope?: AsyncLocalStorage<Account> };
const scope = () => (g.__workedupAccountScope ??= new AsyncLocalStorage<Account>());

/** Run fn with `account` as the current account, including everything fn awaits. */
export function withAccount<T>(account: Account, fn: () => T): T {
  return scope().run(account, fn);
}

/** The account whose data the current code may touch. Never guessed. */
export function currentAccount(): Account {
  const a = scope().getStore();
  if (a) return a;
  if (coreConfig().singleAccount) return SINGLE_ACCOUNT;
  throw new Error("No account in scope");
}

/** Absolute folder of an account (default: the current one). Refuses folders that escape the root. */
export function accountDir(account: Account = currentAccount()): string {
  const root = path.resolve(rootDataDir());
  const dir = path.resolve(root, account.folder);
  const rel = path.relative(root, dir);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("Account folder is outside the data folder");
  return dir;
}
```

- [ ] **Step 4: Update `packages/core/src/config.ts`**

  1. In `CoreConfig`, remove `dbFile?: string` and add `singleAccount: boolean`.
  2. In `envDefaults()`, remove `dbFile: env("JOB_HUNT_DB")` and add `singleAccount: env("JOB_HUNT_SINGLE_ACCOUNT") === "1"`. This must be a getter so `vi.stubEnv` works at call time:
     ```ts
     get singleAccount() { return env("JOB_HUNT_SINGLE_ACCOUNT") === "1"; },
     ```
  3. In `coreConfig()`, remove `dbFile` and add:
     ```ts
     get singleAccount() { return o.singleAccount ?? d.singleAccount; },
     ```
  4. Rename the existing `export function dataDir()` to `export function rootDataDir()`. Keep its body and the guard unchanged.
  5. Add the new `dataDir()`:
     ```ts
     import { accountDir } from "./account";
     /** The current account's folder (resumes, screenshots, browser profile and app.db live here). */
     export function dataDir(): string {
       return accountDir();
     }
     ```
     The `config.ts` ↔ `account.ts` import cycle is safe, because both modules use each other's exports only inside function bodies.
  6. Update the `NO_DATA` message to mention the root: `"Core data folder not configured (set JOB_HUNT_DATA or call configureCore)."` stays as it is.

- [ ] **Step 5: Update `packages/core/src/db.ts`**

  Replace the single-connection block (`globalForDb` and `db()`) with:

```ts
import { accountDir, currentAccount } from "./account";
import { markDatabaseOpen, rootDataDir } from "./config";

type Open = { dir: string; conn: DatabaseSync };
// On globalThis so every bundle copy shares one connection per account.
const g = globalThis as unknown as { __workedupDbs?: Map<number, Open> };
const conns = () => (g.__workedupDbs ??= new Map());

function openAppDb(file: string): DatabaseSync {
  const conn = new DatabaseSync(file);
  conn.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  conn.exec(SCHEMA);
  ensureColumn(conn, "applications", "posting_id", "posting_id INTEGER");
  ensureColumn(conn, "applications", "origin", "origin TEXT NOT NULL DEFAULT 'email'");
  ensureColumn(conn, "postings", "match_attempts", "match_attempts INTEGER NOT NULL DEFAULT 0");
  return conn;
}

/** The current account's database, opened (and schema-checked) on first use. */
export function db(): DatabaseSync {
  const account = currentAccount();
  const dir = accountDir(account);
  const open = conns().get(account.id);
  if (open) {
    if (open.dir !== dir) throw new Error("Account folder changed while its database is open");
    return open.conn;
  }
  fs.mkdirSync(dir, { recursive: true });
  const conn = openAppDb(path.join(dir, "app.db"));
  markDatabaseOpen(rootDataDir());
  conns().set(account.id, { dir, conn });
  return conn;
}

/** Close one account's database (on its last sign-out). Other accounts stay open. */
export function closeAccountDb(accountId: number): void {
  const open = conns().get(accountId);
  if (!open) return;
  conns().delete(accountId);
  open.conn.close();
}

/** Tests only: close every database and forget the open-root record, so the next test may use a fresh root. */
export function closeAllDbsForTests(): void {
  for (const id of [...conns().keys()]) closeAccountDb(id);
  forgetOpenDatabaseForTests();
}
```

  Also add this to `config.ts`, next to `markDatabaseOpen`:

```ts
/** Tests only: forget which root is open (call only after closing every connection). */
export function forgetOpenDatabaseForTests() {
  state().openDataDir = null;
}
```

  Remove every remaining use of `coreConfig().dbFile`.

- [ ] **Step 6: Turn on single-account mode for the core test project**

  In `packages/core/vitest.config.mts`, add `env: { JOB_HUNT_SINGLE_ACCOUNT: "1" }` to `test`:

```ts
test: { name: "core", include: ["tests/**/*.test.ts"], root: import.meta.dirname, env: { JOB_HUNT_SINGLE_ACCOUNT: "1" } },
```

- [ ] **Step 7: Fix `config.test.ts` and `config-db.test.ts`**

  - Rename every expectation on `dataDir()` that means the root to `rootDataDir()`.
  - Delete the tests that cover `dbFile`.
  - Keep the guard tests ("can't move once open", "dataDir throws when unset"), now pointed at `rootDataDir()`.
  - Add one test to `config-db.test.ts`:

```ts
it("with single-account mode on, dataDir() is the root folder", () => {
  expect(dataDir()).toBe(path.resolve(rootDataDir()));
});
```

- [ ] **Step 8: Add the exports**

  In `packages/core/package.json` `exports`, add `"./account": "./src/account.ts"` before the `"./*"` line.

- [ ] **Step 9: Run the core suite**

  Run: `npx vitest run --project core`
  Expected: all pass, including the new `account.test.ts`. If a test fails only because it used `JOB_HUNT_DB` or `dbFile`, change it to use `JOB_HUNT_DATA`. Never skip a test.

- [ ] **Step 10: Run the web unit tests, typecheck and lint**

  Run: `npx vitest run --project web && npm run typecheck && npm run lint`
  Expected: pass. `apps/web` still compiles because `dataDir`, `db`, `get` and `run` keep their signatures.
  - If `apps/web/tests/e2e/global-setup.ts` or `apps/web/scripts/demo.ts` mention `JOB_HUNT_DB`, delete those lines.
  - If `next.config.ts` sets `JOB_HUNT_DATA ??=`, leave it.

- [ ] **Step 11: Commit**

```bash
git add packages/core apps/web
git commit -m "feat(core): account scope (withAccount) and a database per account; no scope → throw"
```

---

### Task 2: Accounts and sessions (`accounts.db`)

**Files:**
- Create: `packages/core/src/accounts.ts`, `packages/core/tests/accounts.test.ts`
- Modify: `packages/core/src/db.ts` (add `accountsDb`), `packages/core/package.json`

**Interfaces:**
- Consumes: `Account`, `rootDataDir()`, `markDatabaseOpen()` (Task 1)
- Produces:
```ts
// db.ts
export function accountsDb(): DatabaseSync;
export function closeAccountsDbForTests(): void;
// accounts.ts
export type Provider = "linkedin" | "google" | "guest" | "test";
export interface AccountRow extends Account { email: string; provider: Provider }
export function normaliseEmail(email: string): string;      // trim + lowercase; throws "Email is required" if empty
export function findOrCreateAccount(p: { email: string; provider: Provider; sub?: string | null }): AccountRow & { created: boolean };
export function createSession(accountId: number, now?: Date): { token: string; expiresAt: string };
export function accountForSession(token: string | undefined | null, now?: Date): AccountRow | null;
export function revokeSession(token: string, now?: Date): { accountId: number; lastSession: boolean } | null;
export function activeAccounts(now?: Date): AccountRow[];
export function getMeta(key: string): string | null;
export function setMeta(key: string, value: string): void;
export const SESSION_DAYS = 30;
```

- [ ] **Step 1: Write the failing tests** in `packages/core/tests/accounts.test.ts`

```ts
import { beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureCore } from "../src/config";
import { accountsDb } from "../src/db";
import { accountForSession, activeAccounts, createSession, findOrCreateAccount, normaliseEmail, revokeSession } from "../src/accounts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-accounts-"));
beforeAll(() => configureCore({ dataDir: root }));

describe("accounts", () => {
  it("normalises email case and whitespace to one account and folder", () => {
    const a = findOrCreateAccount({ email: " Jane.Doe@Example.com ", provider: "linkedin", sub: "li-1" });
    const b = findOrCreateAccount({ email: "jane.doe@example.com", provider: "google", sub: "g-1" });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.id).toBe(a.id);
    expect(b.folder).toBe(a.folder);
    expect(a.folder).toMatch(/^users\/[0-9a-f]{32}$/);
    expect(a.folder).not.toContain("jane");
  });

  it("rejects an empty email", () => {
    expect(() => normaliseEmail("   ")).toThrow("Email is required");
  });

  it("the guest account always uses the fixed guest folder", () => {
    expect(findOrCreateAccount({ email: "guest@local", provider: "guest" }).folder).toBe("guest");
  });

  it("stores only the token hash, and validates, expires and revokes sessions", () => {
    const acct = findOrCreateAccount({ email: "s@example.com", provider: "google" });
    const t0 = new Date("2026-10-07T00:00:00Z");
    const { token } = createSession(acct.id, t0);
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    const rows = accountsDb().prepare("SELECT token_hash FROM sessions").all() as { token_hash: string }[];
    expect(rows.map((r) => r.token_hash)).toContain(hash);
    expect(rows.map((r) => r.token_hash)).not.toContain(token);
    expect(accountForSession(token, new Date("2026-10-20T00:00:00Z"))?.id).toBe(acct.id);
    expect(accountForSession(token, new Date("2026-11-07T00:00:01Z"))).toBeNull();   // 30 days later
    expect(accountForSession("not-a-token", t0)).toBeNull();
    expect(accountForSession(undefined, t0)).toBeNull();
  });

  it("revoke reports whether it was the account's last live session", () => {
    const acct = findOrCreateAccount({ email: "two@example.com", provider: "google" });
    const s1 = createSession(acct.id).token;
    const s2 = createSession(acct.id).token;
    expect(revokeSession(s1)).toEqual({ accountId: acct.id, lastSession: false });
    expect(accountForSession(s1)).toBeNull();
    expect(revokeSession(s2)).toEqual({ accountId: acct.id, lastSession: true });
    expect(revokeSession(s2)).toBeNull();                                            // already revoked
  });

  it("activeAccounts lists accounts with a live session; sessions survive a reopen", async () => {
    const acct = findOrCreateAccount({ email: "live@example.com", provider: "linkedin" });
    createSession(acct.id);
    const { closeAccountsDbForTests } = await import("../src/db");
    closeAccountsDbForTests();                                                       // simulate a restart
    expect(activeAccounts().map((a) => a.email)).toContain("live@example.com");
  });
});
```

- [ ] **Step 2: Run the tests and confirm they fail**

  Run: `npx vitest run --project core packages/core/tests/accounts.test.ts`
  Expected: FAIL with "Cannot find module '../src/accounts'".

- [ ] **Step 3: Add `accountsDb()` to `db.ts`**

```ts
const ACCOUNTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL,
  provider_sub TEXT,
  folder TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;

const ga = globalThis as unknown as { __workedupAccountsDb?: DatabaseSync };

/** data/accounts.db: who can sign in and their live sessions. Never holds tracker data. */
export function accountsDb(): DatabaseSync {
  if (!ga.__workedupAccountsDb) {
    const root = rootDataDir();
    fs.mkdirSync(root, { recursive: true });
    const conn = new DatabaseSync(path.join(root, "accounts.db"));
    conn.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    conn.exec(ACCOUNTS_SCHEMA);
    markDatabaseOpen(root);
    ga.__workedupAccountsDb = conn;
  }
  return ga.__workedupAccountsDb;
}

export function closeAccountsDbForTests(): void {
  ga.__workedupAccountsDb?.close();
  ga.__workedupAccountsDb = undefined;
}
```

  Then extend `closeAllDbsForTests()` (from Task 1) so it also calls `closeAccountsDbForTests()` before `forgetOpenDatabaseForTests()`. A test that wants a fresh root calls `closeAllDbsForTests()` and then `configureCore({ dataDir: newRoot })`. `closeAccountsDbForTests()` alone keeps the open record; Task 2's restart test uses it that way.

- [ ] **Step 4: Implement `packages/core/src/accounts.ts`**

```ts
import crypto from "node:crypto";
import type { Account } from "./account";
import { accountsDb } from "./db";

export type Provider = "linkedin" | "google" | "guest" | "test";
export interface AccountRow extends Account { email: string; provider: Provider }
export const SESSION_DAYS = 30;

const GUEST_FOLDER = "guest";
const hash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
const row = (r: Record<string, unknown>): AccountRow => ({ id: Number(r.id), folder: String(r.folder), email: String(r.email), provider: r.provider as Provider });

export function normaliseEmail(email: string): string {
  const e = (email ?? "").trim().toLowerCase();
  if (!e) throw new Error("Email is required");
  return e;
}

/** One account per normalised email. A new account gets a random folder name (never the email). */
export function findOrCreateAccount(p: { email: string; provider: Provider; sub?: string | null }): AccountRow & { created: boolean } {
  const email = normaliseEmail(p.email);
  const conn = accountsDb();
  const now = new Date().toISOString();
  const existing = conn.prepare("SELECT * FROM accounts WHERE email = ?").get(email) as Record<string, unknown> | undefined;
  if (existing) {
    conn.prepare("UPDATE accounts SET last_login_at = ? WHERE id = ?").run(now, Number(existing.id));
    return { ...row(existing), created: false };
  }
  const folder = p.provider === "guest" ? GUEST_FOLDER : `users/${crypto.randomBytes(16).toString("hex")}`;
  const res = conn
    .prepare("INSERT INTO accounts(email, provider, provider_sub, folder, created_at, last_login_at) VALUES(?, ?, ?, ?, ?, ?)")
    .run(email, p.provider, p.sub ?? null, folder, now, now);
  return { id: Number(res.lastInsertRowid), folder, email, provider: p.provider, created: true };
}

export function createSession(accountId: number, now = new Date()): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString();
  accountsDb()
    .prepare("INSERT INTO sessions(token_hash, account_id, created_at, expires_at) VALUES(?, ?, ?, ?)")
    .run(hash(token), accountId, now.toISOString(), expiresAt);
  return { token, expiresAt };
}

const LIVE = "s.revoked_at IS NULL AND s.expires_at > ?";

export function accountForSession(token: string | undefined | null, now = new Date()): AccountRow | null {
  if (!token) return null;
  const r = accountsDb()
    .prepare(`SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND ${LIVE}`)
    .get(hash(token), now.toISOString()) as Record<string, unknown> | undefined;
  return r ? row(r) : null;
}

export function revokeSession(token: string, now = new Date()): { accountId: number; lastSession: boolean } | null {
  const conn = accountsDb();
  const s = conn.prepare(`SELECT account_id FROM sessions s WHERE token_hash = ? AND ${LIVE}`).get(hash(token), now.toISOString()) as
    | { account_id: number }
    | undefined;
  if (!s) return null;
  conn.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").run(now.toISOString(), hash(token));
  const left = conn.prepare(`SELECT COUNT(*) n FROM sessions s WHERE account_id = ? AND ${LIVE}`).get(s.account_id, now.toISOString()) as { n: number };
  return { accountId: Number(s.account_id), lastSession: Number(left.n) === 0 };
}

export function activeAccounts(now = new Date()): AccountRow[] {
  return (
    accountsDb()
      .prepare(`SELECT DISTINCT a.* FROM accounts a JOIN sessions s ON s.account_id = a.id WHERE ${LIVE}`)
      .all(now.toISOString()) as Record<string, unknown>[]
  ).map(row);
}

export function getMeta(key: string): string | null {
  const r = accountsDb().prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

export function setMeta(key: string, value: string): void {
  accountsDb().prepare("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
```

- [ ] **Step 5: Add the export**

  Add `"./accounts": "./src/accounts.ts"` to `packages/core/package.json` exports.

- [ ] **Step 6: Run the tests**

  Run: `npx vitest run --project core packages/core/tests/accounts.test.ts`, then `npm test && npm run typecheck && npm run lint`.
  Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add packages/core
git commit -m "feat(core): accounts.db — accounts by normalised email, hashed 30-day sessions"
```

---

### Task 3: Claim or decline the legacy single-user data

**Files:**
- Create: `packages/core/src/legacy.ts`, `packages/core/tests/legacy.test.ts`
- Modify: `packages/core/package.json`

**Interfaces:**
- Consumes: `withAccount`, `accountDir`, `rootDataDir`, `closeAccountDb`, `getMeta`/`setMeta`, `snapshotDb` from `./sqliteSnapshot`
- Produces:
```ts
export interface LegacySummary { applications: number; emails: number; resumes: number }
export function legacySummary(): LegacySummary | null;     // null if no root app.db, or already claimed
export function legacyPending(): boolean;                  // summary exists and nobody has answered yet
export function claimLegacy(account: Account): void;       // all-or-nothing
export function declineLegacy(account: Account): void;
```

- [ ] **Step 1: Write the failing tests** in `packages/core/tests/legacy.test.ts`

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withAccount } from "../src/account";
import { configureCore, resetCoreConfigForTests } from "../src/config";
import { closeAllDbsForTests, get, run } from "../src/db";
import { findOrCreateAccount, getMeta } from "../src/accounts";
import { claimLegacy, declineLegacy, legacyPending, legacySummary } from "../src/legacy";

let root = "";

/** A legacy layout: <root>/app.db with one application and a resume row pointing at <root>/resumes/cv.pdf. */
function makeLegacy() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-legacy-"));
  fs.mkdirSync(path.join(root, "resumes"));
  fs.writeFileSync(path.join(root, "resumes", "cv.pdf"), "pdf");
  fs.mkdirSync(path.join(root, "screenshots"));
  fs.writeFileSync(path.join(root, "screenshots", "posting-1-run-1.png"), "png");
  resetCoreConfigForTests();
  closeAllDbsForTests();               // closes app and accounts DBs and forgets the open root
  configureCore({ dataDir: root });
  // Single-account mode writes the legacy root app.db with the real schema.
  run("INSERT INTO applications(company, company_key, role, status, last_activity_at) VALUES('Acme', 'acme', 'Eng', 'applied', '2026-10-01')");
  run("INSERT INTO resumes(filename, path, text, is_default) VALUES('cv.pdf', ?, 'cv', 1)", path.join(root, "resumes", "cv.pdf"));
  closeAllDbsForTests();
}

beforeEach(() => { vi.unstubAllEnvs(); makeLegacy(); vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", ""); });

describe("legacy data", () => {
  it("summarises unclaimed legacy data and starts pending", () => {
    expect(legacySummary()).toEqual({ applications: 1, emails: 0, resumes: 1 });
    expect(legacyPending()).toBe(true);
  });

  it("claim moves data into the account, rewrites paths and keeps a backup", () => {
    const me = findOrCreateAccount({ email: "me@example.com", provider: "linkedin" });
    withAccount(me, () => run("INSERT INTO user(name, email) VALUES('Me', 'me@example.com')"));   // profile row created at sign-in
    claimLegacy(me);
    const dir = path.join(root, me.folder);
    expect(withAccount(me, () => get<{ n: number }>("SELECT COUNT(*) n FROM applications")!.n)).toBe(1);
    const p = withAccount(me, () => get<{ path: string }>("SELECT path FROM resumes")!.path);
    expect(p).toBe(path.join(dir, "resumes", "cv.pdf"));
    expect(fs.readFileSync(p, "utf8")).toBe("pdf");
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(false);
    const backups = fs.readdirSync(root).filter((f) => f.startsWith("legacy-backup-"));
    expect(backups).toHaveLength(1);
    expect(fs.existsSync(path.join(root, backups[0], "app.db"))).toBe(true);
    expect(legacySummary()).toBeNull();
    expect(getMeta("legacy_claim")).toBe("claimed");
  });

  it("decline leaves legacy data untouched and stops prompting", () => {
    const me = findOrCreateAccount({ email: "no@example.com", provider: "google" });
    declineLegacy(me);
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(true);
    expect(legacyPending()).toBe(false);
    expect(legacySummary()).not.toBeNull();             // still claimable later from Settings
  });

  it("refuses to claim into an account that already has tracker data", () => {
    const me = findOrCreateAccount({ email: "busy@example.com", provider: "google" });
    withAccount(me, () => run("INSERT INTO applications(company, company_key, status, last_activity_at) VALUES('X', 'x', 'applied', '2026-10-01')"));
    expect(() => claimLegacy(me)).toThrow("already has data");
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(true);
  });

  it("a failure part-way removes the partial copy and leaves legacy pending", () => {
    const me = findOrCreateAccount({ email: "fail@example.com", provider: "google" });
    fs.chmodSync(path.join(root, "screenshots"), 0o000);        // copying screenshots will fail
    try {
      expect(() => claimLegacy(me)).toThrow();
    } finally {
      fs.chmodSync(path.join(root, "screenshots"), 0o755);
    }
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(true);
    expect(fs.existsSync(path.join(root, me.folder, "app.db.claim"))).toBe(false);
    expect(legacyPending()).toBe(true);
  });
});
```

- [ ] **Step 2: Run the tests and confirm they fail**

  Run: `npx vitest run --project core packages/core/tests/legacy.test.ts`
  Expected: FAIL with "Cannot find module '../src/legacy'".

- [ ] **Step 3: Implement `packages/core/src/legacy.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { accountDir, withAccount, type Account } from "./account";
import { getMeta, setMeta } from "./accounts";
import { rootDataDir } from "./config";
import { closeAccountDb, get } from "./db";
import { snapshotDb } from "./sqliteSnapshot";

export interface LegacySummary { applications: number; emails: number; resumes: number }
const KEY = "legacy_claim";
const legacyFile = () => path.join(rootDataDir(), "app.db");
const FOLDERS = ["resumes", "screenshots", "browser-profile"] as const;

/** Counts from the pre-upgrade root app.db, or null if there is none or it was claimed. */
export function legacySummary(): LegacySummary | null {
  if (getMeta(KEY) === "claimed" || !fs.existsSync(legacyFile())) return null;
  const conn = new DatabaseSync(legacyFile(), { readOnly: true });
  try {
    const n = (t: string) => {
      try { return Number((conn.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n); } catch { return 0; }
    };
    return { applications: n("applications"), emails: n("emails"), resumes: n("resumes") };
  } finally {
    conn.close();
  }
}

/** True until someone answers the "is this yours?" prompt. */
export function legacyPending(): boolean {
  return getMeta(KEY) === null && legacySummary() !== null;
}

export function declineLegacy(account: Account): void {
  setMeta(KEY, `declined:${account.id}`);
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 13);

/** Move the legacy data into `account`. All-or-nothing: on failure the legacy files stay and the prompt stays pending. */
export function claimLegacy(account: Account): void {
  if (legacySummary() === null) throw new Error("No legacy data to claim");
  const hasData = withAccount(account, () =>
    ["applications", "emails", "resumes", "postings"].some((t) => get<{ n: number }>(`SELECT COUNT(*) n FROM ${t}`)!.n > 0),
  );
  if (hasData) throw new Error("This account already has data; legacy data can only be claimed into an empty account");

  const root = path.resolve(rootDataDir());
  const dir = accountDir(account);
  const tmp = path.join(dir, "app.db.claim");
  const copied: string[] = [];
  fs.mkdirSync(dir, { recursive: true });
  try {
    snapshotDb(legacyFile(), tmp);
    for (const f of FOLDERS) {
      const src = path.join(root, f);
      if (!fs.existsSync(src)) continue;
      fs.cpSync(src, path.join(dir, f), { recursive: true, errorOnExist: false, force: true });
      copied.push(path.join(dir, f));
    }
    // Rewrite absolute paths that point into the old root (separator-aware: /data/x but never /data-other/x).
    const conn = new DatabaseSync(tmp);
    try {
      const from = root + path.sep;
      const to = dir + path.sep;
      conn.prepare("UPDATE resumes SET path = ? || substr(path, ?) WHERE substr(path, 1, ?) = ?").run(to, from.length + 1, from.length, from);
      conn
        .prepare("UPDATE apply_runs SET screenshot_path = ? || substr(screenshot_path, ?) WHERE screenshot_path IS NOT NULL AND substr(screenshot_path, 1, ?) = ?")
        .run(to, from.length + 1, from.length, from);
    } finally {
      conn.close();
    }
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    for (const c of copied) fs.rmSync(c, { recursive: true, force: true });
    throw err;
  }
  // Point of no return: swap the account's (empty) app.db for the claimed one, then back up the legacy files.
  closeAccountDb(account.id);
  for (const ext of ["", "-wal", "-shm"]) fs.rmSync(path.join(dir, `app.db${ext}`), { force: true });
  fs.renameSync(tmp, path.join(dir, "app.db"));
  const backup = path.join(root, `legacy-backup-${stamp()}`);
  fs.mkdirSync(backup);
  for (const name of ["app.db", "app.db-wal", "app.db-shm", ...FOLDERS]) {
    const src = path.join(root, name);
    if (fs.existsSync(src)) fs.renameSync(src, path.join(backup, name));
  }
  setMeta(KEY, "claimed");
}
```

  If the `snapshotDb` call on a read-only source fails because the legacy `app.db` has no WAL, open it directly. `snapshotDb` already opens the source `readOnly`, so this should work. Report the case if it doesn't.

- [ ] **Step 4: Add the export**

  Add `"./legacy": "./src/legacy.ts"` to the exports.

- [ ] **Step 5: Run the tests**

  Run: `npx vitest run --project core packages/core/tests/legacy.test.ts`, then `npm test && npm run typecheck && npm run lint`.
  Expected: all pass.
  - The chmod-based failure test needs a non-root user. On macOS and on the CI ubuntu runner, tests run as a normal user.
  - If CI runs as root, replace the chmod with a `vi.spyOn(fs, "cpSync")` that throws on the second call, and keep the same assertions.

- [ ] **Step 6: Commit**

```bash
git add packages/core
git commit -m "feat(core): claim or decline the pre-upgrade data (all-or-nothing, backup kept)"
```

---

### Task 4: Per-account background, locks, apply slot, events and lifecycle

**Files:**
- Create: `packages/core/src/applySlot.ts`, `packages/core/src/lifecycle.ts`, `packages/core/tests/lifecycle.test.ts`, `packages/core/tests/applySlot.test.ts`
- Modify:
  - `packages/core/src/background.ts`
  - `packages/core/src/events.ts`
  - `packages/core/src/sync.ts` (lock)
  - `packages/core/src/engine/pipeline.ts` (lock and slot)
  - `packages/core/src/apply/engine.ts` (emit `accountId`)
  - `packages/core/src/discovery/postings.ts` (no change in the call; `notifyNeedsYou` reads the account)
  - `packages/core/tests/background.test.ts`
  - `packages/core/tests/events.test.ts`
  - `packages/core/tests/apply/engine.test.ts`
  - `packages/core/package.json`

**Interfaces:**
- Consumes: `Account`, `withAccount`, `currentAccount` (Task 1); `activeAccounts`, `revokeSession` (Task 2); `closeAccountDb` (Task 1)
- Produces:
```ts
// background.ts
export function startAccountBackground(account: Account, opts: { inboxSync: boolean; engine: boolean }, deps?: Partial<BackgroundDeps>): BackgroundHandle;
export function stopAccountBackground(accountId: number): Promise<void>;
export function stopAllBackground(): Promise<void>;
export function runningAccounts(): number[];
// (startBackground / stopBackground are removed)
// applySlot.ts
export function withApplySlot<T>(fn: () => Promise<T>): Promise<T>;
// events.ts — every payload gains accountId: number
export function forgetNeedsYou(accountId: number): void;
// lifecycle.ts
export function startAccount(account: Account, deps?: Partial<BackgroundDeps>): BackgroundHandle;   // inboxSync + engine
export function signOut(token: string): Promise<{ accountId: number; lastSession: boolean } | null>;
export function resumeActiveAccounts(deps?: Partial<BackgroundDeps>): number;                      // how many accounts started
```

- [ ] **Step 1: Write the failing tests**

  `packages/core/tests/applySlot.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { withApplySlot } from "../src/applySlot";

describe("apply slot", () => {
  it("runs one apply at a time across accounts, in arrival order", async () => {
    const log: string[] = [];
    let release!: () => void;
    const first = withApplySlot(async () => { log.push("A start"); await new Promise<void>((r) => (release = r)); log.push("A end"); });
    const second = withApplySlot(async () => { log.push("B start"); log.push("B end"); });
    await Promise.resolve();
    expect(log).toEqual(["A start"]);
    release();
    await Promise.all([first, second]);
    expect(log).toEqual(["A start", "A end", "B start", "B end"]);
  });

  it("a failing run releases the slot", async () => {
    await expect(withApplySlot(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(withApplySlot(async () => "ok")).resolves.toBe("ok");
  });
});
```

  `packages/core/tests/lifecycle.test.ts`:

```ts
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { currentAccount, withAccount } from "../src/account";
import { configureCore } from "../src/config";
import { db } from "../src/db";
import { createSession, findOrCreateAccount } from "../src/accounts";
import { runningAccounts, startAccountBackground, stopAllBackground } from "../src/background";
import { resumeActiveAccounts, signOut, startAccount } from "../src/lifecycle";
import { coreEvents } from "../src/events";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-life-"));
beforeAll(() => { vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", ""); configureCore({ dataDir: root }); });
afterEach(async () => { await stopAllBackground(); });

function fakeTimers() {
  const pending = new Map<number, () => void>();
  let n = 0;
  return {
    setTimer: (fn: () => void) => (pending.set(++n, fn), n),
    clearTimer: (t: unknown) => void pending.delete(t as number),
    fireAll: () => { const fns = [...pending.values()]; pending.clear(); fns.forEach((f) => f()); },
    count: () => pending.size,
  };
}
const quiet = (t: ReturnType<typeof fakeTimers>, extra: object = {}) => ({ ...t, syncOnce: async () => null, engineOnce: async () => {}, pollMinutes: () => 10, ...extra });

describe("per-account background", () => {
  it("ticks run inside their account's scope, even from a timer callback", async () => {
    const a = findOrCreateAccount({ email: "tick-a@example.com", provider: "google" });
    const b = findOrCreateAccount({ email: "tick-b@example.com", provider: "google" });
    const t = fakeTimers();
    const seen: number[] = [];
    const syncOnce = async () => { seen.push(currentAccount().id); return null; };
    startAccountBackground(a, { inboxSync: true, engine: false }, quiet(t, { syncOnce }));
    startAccountBackground(b, { inboxSync: true, engine: false }, quiet(t, { syncOnce }));
    t.fireAll();
    await vi.waitFor(() => expect(seen.sort()).toEqual([a.id, b.id].sort()));
  });

  it("signOut waits for in-flight work and closes only that account", async () => {
    const a = findOrCreateAccount({ email: "out-a@example.com", provider: "google" });
    const b = findOrCreateAccount({ email: "out-b@example.com", provider: "google" });
    const token = createSession(a.id).token;
    const bConn = withAccount(b, () => db());
    const aConn = withAccount(a, () => db());
    const t = fakeTimers();
    let release!: () => void;
    const engineOnce = () => new Promise<void>((r) => (release = r));
    startAccountBackground(a, { inboxSync: false, engine: true }, quiet(t, { engineOnce }));
    startAccountBackground(b, { inboxSync: false, engine: true }, quiet(t));
    t.fireAll();                                          // a's engine tick starts and hangs (a submit in progress)
    let done = false;
    const p = signOut(token).then((r) => { done = true; return r; });
    await new Promise((r) => setTimeout(r, 10));
    expect(done).toBe(false);                             // still waiting for the submit
    release();
    expect(await p).toEqual({ accountId: a.id, lastSession: true });
    expect(runningAccounts()).toEqual([b.id]);
    expect(withAccount(b, () => db())).toBe(bConn);       // b untouched
    expect(withAccount(a, () => db())).not.toBe(aConn);   // a was closed (reopens fresh)
  });

  it("signing out one of two sessions keeps the account running", async () => {
    const a = findOrCreateAccount({ email: "two-sess@example.com", provider: "google" });
    const s1 = createSession(a.id).token;
    createSession(a.id);
    startAccount(a, quiet(fakeTimers()));
    expect(await signOut(s1)).toEqual({ accountId: a.id, lastSession: false });
    expect(runningAccounts()).toContain(a.id);
  });

  it("resumeActiveAccounts restarts background for accounts with live sessions after a restart", () => {
    const live = findOrCreateAccount({ email: "restart@example.com", provider: "linkedin" });
    createSession(live.id);
    findOrCreateAccount({ email: "nosession@example.com", provider: "linkedin" });
    const n = resumeActiveAccounts(quiet(fakeTimers()));
    expect(n).toBeGreaterThanOrEqual(1);
    expect(runningAccounts()).toContain(live.id);
  });

  it("background errors carry the account id", async () => {
    const a = findOrCreateAccount({ email: "err@example.com", provider: "google" });
    const t = fakeTimers();
    const got: Array<{ accountId: number; message: string }> = [];
    const fn = (e: { accountId: number; message: string }) => got.push(e);
    coreEvents.on("background:error", fn);
    startAccountBackground(a, { inboxSync: false, engine: true }, quiet(t, { engineOnce: async () => { throw new Error("failed for x@y.co"); } }));
    t.fireAll();
    await vi.waitFor(() => expect(got).toEqual([{ accountId: a.id, source: "engine", message: "failed for [email]" }]));
    coreEvents.off("background:error", fn);
  });
});
```

- [ ] **Step 2: Run the tests and confirm they fail**

  Run: `npx vitest run --project core packages/core/tests/applySlot.test.ts packages/core/tests/lifecycle.test.ts`
  Expected: FAIL with missing modules and exports.

- [ ] **Step 3: Implement `packages/core/src/applySlot.ts`**

```ts
// One Playwright apply run at a time across every account (each run uses its own browser profile).
const g = globalThis as unknown as { __workedupApplySlot?: Promise<unknown> };

export function withApplySlot<T>(fn: () => Promise<T>): Promise<T> {
  const prev = g.__workedupApplySlot ?? Promise.resolve();
  const run = prev.then(fn, fn);
  g.__workedupApplySlot = run.catch(() => {});
  return run;
}
```

  The `prev.then(fn, fn)` call runs `fn` once `prev` settles either way. Each caller gets its own result or rejection.

- [ ] **Step 4: Make `background.ts` per account**

  Keep every timing constant and the tick bodies from the current file. Change:
  - the state store: `const g = globalThis as unknown as { __workedupBackgrounds?: Map<number, State> }`, with `const states = () => (g.__workedupBackgrounds ??= new Map());`;
  - `State` gains `account: Account`;
  - `startAccountBackground(account, opts, deps)`:
    1. `const existing = states().get(account.id); if (existing && !existing.stopping) return existing.handle;`
    2. `try { withAccount(account, () => primeNeedsYou()); } catch { /* DB not ready: the first change only records the baseline */ }`
    3. create the state, then `states().set(account.id, s)`;
    4. inside each tick, wrap the async body: `track(withAccount(account, async () => { …existing body… }))`;
  - every `coreEvents.emit` in the file adds `accountId: account.id`;
  - `stopAccountBackground(accountId)` has the same body as today's `stopBackground`, but reads `states().get(accountId)`. Its final step is `if (states().get(accountId) === s) states().delete(accountId);`
  - `stopAllBackground()`: `await Promise.all([...states().keys()].map(stopAccountBackground));`
  - `runningAccounts()`: `[...states().entries()].filter(([, s]) => !s.stopping).map(([id]) => id);`
  - delete `startBackground` and `stopBackground`.

  The default `pollMinutes` dep reads `getSetting("poll_minutes")`. It runs inside the tick, which is inside `withAccount`, so it reads that account's setting.

- [ ] **Step 5: Add `accountId` to events and make needs-you per account (`events.ts`)**

```ts
export type CoreEvents = {
  "apply:outcome": { accountId: number; postingId: number; company: string; title: string; result: ApplyResult; reason: string };
  "needsYou:changed": { accountId: number; count: number };
  "sync:done": { accountId: number; classified: number; created: number; updated: number; remaining: number };
  "background:error": { accountId: number; source: "inboxSync" | "engine"; message: string };
};
```

  Change the baseline store to `__workedupNeedsYou?: Map<number, number>`, with this helper:

```ts
const baselines = () => (g.__workedupNeedsYou ??= new Map<number, number>());

export function notifyNeedsYou() {
  const id = currentAccount().id;
  const n = needsYouCount();
  const prev = baselines().get(id);
  if (prev === n) return;
  baselines().set(id, n);
  if (prev !== undefined) coreEvents.emit("needsYou:changed", { accountId: id, count: n });
}

export function primeNeedsYou() {
  const id = currentAccount().id;
  if (!baselines().has(id)) baselines().set(id, needsYouCount());
}

export function forgetNeedsYou(accountId: number) {
  baselines().delete(accountId);
}
```

  In `apply/engine.ts` `finish`, add `accountId: currentAccount().id` to the `apply:outcome` emit, importing `currentAccount` from `../account`.

- [ ] **Step 6: Make the locks per account**

  In `sync.ts`, replace `__jobHuntSyncing?: Promise<SyncResult>` with a `Map<number, Promise<SyncResult>>` keyed by `currentAccount().id`:

```ts
const g = globalThis as unknown as { __jobHuntSyncing?: Map<number, Promise<SyncResult>> };
export function syncNow(): Promise<SyncResult> {
  const locks = (g.__jobHuntSyncing ??= new Map());
  const id = currentAccount().id;
  let p = locks.get(id);
  if (!p) {
    p = doSync().finally(() => locks.delete(id));
    locks.set(id, p);
  }
  return p;
}
```

  Keep the existing function name and the body of `doSync`. Match the existing export's signature exactly; read it first.

  In `engine/pipeline.ts`:
  - Replace `__jhEngineRunning?: boolean` with `__jhEngineRunning?: Set<number>`. `engineTick` checks and adds `currentAccount().id`, and deletes it in `finally`.
  - Wrap the body of `drainQueue` in the apply slot:
    ```ts
    export async function drainQueue(opts = {}) {
      return withApplySlot(async () => { /* existing body unchanged */ });
    }
    ```
    The slot is taken while this account's run waits. Another account's queue simply waits its turn.

- [ ] **Step 7: Implement `packages/core/src/lifecycle.ts`**

```ts
import type { Account } from "./account";
import { activeAccounts, revokeSession } from "./accounts";
import { startAccountBackground, stopAccountBackground, type BackgroundDeps, type BackgroundHandle } from "./background";
import { closeAccountDb } from "./db";
import { forgetNeedsYou } from "./events";

/** After a sign-in: start this account's inbox sync and auto-apply engine (engine still gated by AUTO_APPLY_ENABLED). */
export function startAccount(account: Account, deps?: Partial<BackgroundDeps>): BackgroundHandle {
  return startAccountBackground(account, { inboxSync: true, engine: true }, deps);
}

/** Revoke a session. On the account's last session: stop its background (waits for an in-flight submit), then close its DB. */
export async function signOut(token: string) {
  const r = revokeSession(token);
  if (r?.lastSession) {
    await stopAccountBackground(r.accountId);
    closeAccountDb(r.accountId);
    forgetNeedsYou(r.accountId);
  }
  return r;
}

/** Server start: resume background work for everyone still signed in. */
export function resumeActiveAccounts(deps?: Partial<BackgroundDeps>): number {
  const accounts = activeAccounts();
  for (const a of accounts) startAccount(a, deps);
  return accounts.length;
}
```

- [ ] **Step 8: Update the existing tests to the new API**

  - **`background.test.ts`:** replace `startBackground(opts, deps)` with `startAccountBackground(SINGLE_ACCOUNT, opts, deps)` and `stopBackground()` with `stopAllBackground()`, importing `SINGLE_ACCOUNT` from `../src/account`. Keep every assertion. Add `accountId: 0` to the expected `background:error` payload.
  - **`events.test.ts`:** expected `needsYou:changed` payloads gain `accountId: 0`.
  - **`apply/engine.test.ts`:** the expected `apply:outcome` gains `accountId: 0`.

- [ ] **Step 9: Add the exports**

  Add `"./lifecycle": "./src/lifecycle.ts"` to the package exports.

- [ ] **Step 10: Run the tests**

  Run: `npx vitest run --project core`, then `npm test && npm run typecheck && npm run lint`.
  Expected: all pass. `apps/web/instrumentation.ts` still imports `startBackground`, so typecheck fails until it changes. Change it now, minimally:
  ```ts
  const { resumeActiveAccounts } = await import("@workedup/core/lifecycle");
  resumeActiveAccounts();
  ```
  Task 5 finishes this file.

- [ ] **Step 11: Commit**

```bash
git add packages/core apps/web/instrumentation.ts
git commit -m "feat(core): per-account background, locks and events; one apply run at a time; signOut/resume lifecycle"
```

---

### Task 5: Web sessions, `scoped()`, sign-in, logout and startup

**Files:**
- Rewrite: `apps/web/lib/session.ts`
- Create: `apps/web/lib/signin.ts`, `apps/web/lib/profile.ts`, `apps/web/tests/session.test.ts`
- Modify:
  - `apps/web/app/api/auth/logout/route.ts`
  - `apps/web/app/api/auth/local/route.ts`
  - `apps/web/app/api/auth/linkedin/callback/route.ts`
  - `apps/web/app/login/page.tsx`
  - `apps/web/instrumentation.ts`
  - `packages/core/src/linkedin.ts` (type only)

**Interfaces:**
- Consumes: `withAccount`, `findOrCreateAccount`, `createSession`, `accountForSession`, `startAccount`, `signOut`, `resumeActiveAccounts`, `legacyPending`
- Produces:
```ts
// lib/session.ts
export const SESSION_COOKIE = "jh_session";
export const sessionAccount: () => Promise<AccountRow | null>;          // React cache(), once per request
export async function requireAccount(): Promise<AccountRow>;             // redirect("/login") if none
export async function scoped<T>(fn: (ctx: { account: AccountRow; user: User }) => T | Promise<T>): Promise<T>;
export async function scopedApi(fn: (ctx: { account: AccountRow; user: User }) => Response | Promise<Response>): Promise<Response>;   // 401 if none
export async function newOAuthState(name: string): Promise<string>;     // unchanged
export async function checkOAuthState(name: string, state: string | null): Promise<boolean>;   // unchanged
// lib/signin.ts
export async function completeSignIn(p: { email: string; provider: Provider; sub?: string | null; name?: string | null; picture?: string | null }): Promise<string>;   // returns the path to redirect to
```

- [ ] **Step 1: Write the failing test** in `apps/web/tests/session.test.ts`

  It covers `ensureProfile` and `localSignInEnabled`. Both live in `lib/profile.ts`, which has no Next imports, so the vitest web project can load them.

```ts
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureCore } from "@workedup/core/config";
import { withAccount } from "@workedup/core/account";
import { findOrCreateAccount } from "@workedup/core/accounts";
import { get } from "@workedup/core/db";
import { ensureProfile, localSignInEnabled } from "../lib/profile";

configureCore({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "jh-signin-")) });

describe("sign-in helpers", () => {
  it("ensureProfile creates the account's profile row once, then refreshes name and picture", () => {
    const a = findOrCreateAccount({ email: "p@example.com", provider: "google" });
    withAccount(a, () => ensureProfile({ email: "p@example.com", name: "Pat", picture: null }));
    withAccount(a, () => ensureProfile({ email: "p@example.com", name: "Pat Q", picture: "https://x/p.png" }));
    const rows = withAccount(a, () => get<{ n: number; name: string }>("SELECT COUNT(*) n, MAX(name) name FROM user"));
    expect(rows).toEqual({ n: 1, name: "Pat Q" });
  });

  it("local sign-in is off unless LOCAL_SIGNIN=1", () => {
    vi.stubEnv("LOCAL_SIGNIN", "");
    expect(localSignInEnabled()).toBe(false);
    vi.stubEnv("LOCAL_SIGNIN", "1");
    expect(localSignInEnabled()).toBe(true);
    vi.unstubAllEnvs();
  });
});
```

  The web vitest project doesn't set `JOB_HUNT_SINGLE_ACCOUNT`, which is exactly what we want.

- [ ] **Step 2: Run the test and confirm it fails**

  Run: `npx vitest run --project web apps/web/tests/session.test.ts`
  Expected: FAIL with "Cannot find module '../lib/signin'".

- [ ] **Step 3: Rewrite `apps/web/lib/session.ts`**

```ts
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import crypto from "node:crypto";
import { withAccount } from "@workedup/core/account";
import { accountForSession, createSession, type AccountRow } from "@workedup/core/accounts";
import { get } from "@workedup/core/db";
import type { User } from "@workedup/core/profile";

export type { User };
export const SESSION_COOKIE = "jh_session";

export async function setSessionCookie(accountId: number) {
  const { token, expiresAt } = createSession(accountId);
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: false, path: "/", expires: new Date(expiresAt) });
}

/** The signed-in account for this request (validated against accounts.db), once per request. */
export const sessionAccount = cache(async (): Promise<AccountRow | null> => accountForSession((await cookies()).get(SESSION_COOKIE)?.value));

export async function requireAccount(): Promise<AccountRow> {
  const account = await sessionAccount();
  if (!account) redirect("/login");
  return account;
}

const profile = () => get<User>("SELECT * FROM user ORDER BY id LIMIT 1");

/**
 * Run fn inside the signed-in account's scope: every core call it makes (and everything it awaits) hits that
 * account's database. Every page, core-touching server component, server action and route wraps its body in this.
 */
export async function scoped<T>(fn: (ctx: { account: AccountRow; user: User }) => T | Promise<T>): Promise<T> {
  const account = await requireAccount();
  return withAccount(account, async () => {
    const user = profile();
    if (!user) redirect("/login");
    return fn({ account, user });
  });
}

/** scoped() for API routes: 401 instead of a redirect. */
export async function scopedApi(fn: (ctx: { account: AccountRow; user: User }) => Response | Promise<Response>): Promise<Response> {
  const account = await sessionAccount();
  if (!account) return new Response("Unauthorized", { status: 401 });
  return withAccount(account, async () => {
    const user = profile();
    if (!user) return new Response("Unauthorized", { status: 401 });
    return fn({ account, user });
  });
}

/** OAuth `state` helpers — a random nonce stored in a short-lived cookie. */
export async function newOAuthState(name: string): Promise<string> {
  const state = crypto.randomBytes(16).toString("hex");
  (await cookies()).set(`jh_state_${name}`, state, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600 });
  return state;
}

export async function checkOAuthState(name: string, state: string | null): Promise<boolean> {
  const jar = await cookies();
  const expected = jar.get(`jh_state_${name}`)?.value;
  jar.delete(`jh_state_${name}`);
  return !!state && !!expected && state === expected;
}
```

  `sign`, `unsign`, `startSession`, `endSession`, `currentUser` and `requireUser` are removed. Grep `apps/web` for every import of them. Task 6 converts pages and actions, but this task must leave typecheck green. So this step also adds temporary compatibility exports at the bottom of `session.ts`, which Task 6 deletes:

```ts
/** @deprecated Task 6 replaces every caller with scoped(). */
export async function requireUser(): Promise<User> {
  const account = await requireAccount();
  const user = withAccount(account, profile);
  if (!user) redirect("/login");
  return user;
}
/** @deprecated Task 6 replaces every caller with sessionAccount(). */
export async function currentUser(): Promise<User | null> {
  const account = await sessionAccount();
  return account ? (withAccount(account, profile) ?? null) : null;
}
```

  These shims let pages still type-check and run. They will throw "No account in scope" at runtime on any core call that sits outside a scope. That is expected until Task 6 (see the Global Constraints on intra-branch state).

- [ ] **Step 4: Implement `apps/web/lib/profile.ts` and `apps/web/lib/signin.ts`**

`apps/web/lib/profile.ts` (no Next imports):

```ts
import { get, run } from "@workedup/core/db";

export const localSignInEnabled = () => process.env.LOCAL_SIGNIN === "1";

/** The account's single profile row (its own app.db): created on first sign-in, refreshed after. Call inside withAccount. */
export function ensureProfile(p: { email: string; name?: string | null; picture?: string | null }) {
  const existing = get<{ id: number }>("SELECT id FROM user ORDER BY id LIMIT 1");
  if (!existing) run("INSERT INTO user(name, email, picture) VALUES(?, ?, ?)", p.name ?? p.email, p.email, p.picture ?? null);
  else run("UPDATE user SET name = COALESCE(?, name), email = ?, picture = COALESCE(?, picture) WHERE id = ?", p.name ?? null, p.email, p.picture ?? null, existing.id);
}
```

`apps/web/lib/signin.ts`:

```ts
import { withAccount } from "@workedup/core/account";
import { findOrCreateAccount, type Provider } from "@workedup/core/accounts";
import { legacyPending } from "@workedup/core/legacy";
import { startAccount } from "@workedup/core/lifecycle";
import { ensureProfile, localSignInEnabled } from "./profile";
import { setSessionCookie } from "./session";

export { ensureProfile, localSignInEnabled };

/** Shared by every provider once it has a verified email. Returns where to send the browser next. */
export async function completeSignIn(p: { email: string; provider: Provider; sub?: string | null; name?: string | null; picture?: string | null }): Promise<string> {
  const account = findOrCreateAccount({ email: p.email, provider: p.provider, sub: p.sub });
  withAccount(account, () => ensureProfile({ email: account.email, name: p.name, picture: p.picture }));
  await setSessionCookie(account.id);
  startAccount(account);
  if (p.provider !== "guest" && p.provider !== "test" && legacyPending()) return "/claim";
  return account.created ? "/profile" : "/";
}
```

- [ ] **Step 5: Update the auth routes**

  `app/api/auth/logout/route.ts`:

```ts
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { signOut } from "@workedup/core/lifecycle";
import { SESSION_COOKIE } from "@/lib/session";

export async function POST(req: Request) {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  jar.delete(SESSION_COOKIE);
  if (token) await signOut(token);   // last session: waits for an in-flight submit, then closes the account's DB
  const res = NextResponse.redirect(new URL("/login", req.url), 303);
  res.headers.set("Clear-Site-Data", '"cache", "storage"');
  res.headers.set("Cache-Control", "no-store");
  return res;
}
```

  `app/api/auth/local/route.ts`:

```ts
import { NextResponse } from "next/server";
import { completeSignIn, localSignInEnabled } from "@/lib/signin";

// Demo and tests only (LOCAL_SIGNIN=1): one shared guest account, no email verification.
export async function POST(req: Request) {
  if (!localSignInEnabled()) return new Response("Not found", { status: 404 });
  const next = await completeSignIn({ email: "guest@local", provider: "guest", name: "Guest" });
  return NextResponse.redirect(new URL(next, req.url), 303);
}
```

  `app/api/auth/linkedin/callback/route.ts`: keep the state and code checks, then replace the `try` body:

```ts
const p = await linkedinExchange(code);
if (!p.email || p.email_verified !== true) return fail("no_verified_email");
return NextResponse.redirect(new URL(await completeSignIn({ email: p.email, provider: "linkedin", sub: p.sub, name: p.name, picture: p.picture }), req.url));
```

  In `packages/core/src/linkedin.ts`, change the type:

```ts
export type LinkedInProfile = { sub: string; name: string; email?: string; email_verified?: boolean; picture?: string };
```

- [ ] **Step 6: Update `app/login/page.tsx`**

  1. Replace `if (await currentUser()) redirect("/")` with `if (await sessionAccount()) redirect("/")`.
  2. Add `no_verified_email: "That account didn't share a verified email address, so it can't open a WorkedUp account."` to `ERRORS`.
  3. Remove the `different_account` entry.
  4. Show the "Continue locally" form only when `localSignInEnabled()` is true, whether or not LinkedIn is configured.
  5. Rewrite the explanatory paragraph under it as: "Demo mode: a shared guest space, not tied to any email."

  Task 7 adds the Google button.

- [ ] **Step 7: Update `apps/web/instrumentation.ts`**

  After `configureCore(...)`:

```ts
if (process.env.JOB_HUNT_SINGLE_ACCOUNT === "1") {
  throw new Error("JOB_HUNT_SINGLE_ACCOUNT is for tests and CLI scripts only; the web app is multi-account.");
}
const { resumeActiveAccounts } = await import("@workedup/core/lifecycle");
const n = resumeActiveAccounts();
if (n) console.log(`[job-hunt] resumed background work for ${n} signed-in account(s)`);
```

- [ ] **Step 8: Run the tests**

  Run: `npx vitest run --project web`, then `npm test && npm run typecheck && npm run lint`.
  Expected: all pass. `security-web.test.ts` may assert on `/api/auth/local` or session code. Update path-based expectations only, never weaken a check, and say so in the report.

- [ ] **Step 9: Commit**

```bash
git add apps/web packages/core/src/linkedin.ts
git commit -m "feat(web): token sessions in accounts.db, scoped() request scope, sign-in/logout lifecycle"
```

---

### Task 6: Scope every page, action, route and core-touching component

**Files:**
- Modify:
  - every `apps/web/app/**/page.tsx` except `login`
  - `apps/web/app/actions.ts`
  - `apps/web/app/engine-actions.ts`
  - `apps/web/components/{Nav,AnswersBank,PrefsForm,EnginePanel}.tsx`
  - `apps/web/app/api/screenshots/[file]/route.ts`
  - `apps/web/app/api/google/{connect,callback}/route.ts`
  - `apps/web/next.config.ts`
  - `apps/web/lib/session.ts` (delete the shims)
  - `packages/core/src/resumes.ts` (`deleteResume`)
- Create: `apps/web/tests/scoping.test.ts`, `packages/core/tests/resumes-path.test.ts`

**Interfaces:**
- Consumes: `scoped`, `scopedApi`, `sessionAccount` (Task 5)
- Produces: no new exports. Every core call in the web app runs inside an account scope.

- [ ] **Step 1: Write the failing source-scan test** in `apps/web/tests/scoping.test.ts`

```ts
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const WEB = path.resolve(import.meta.dirname, "..");
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const rel = (f: string) => path.relative(WEB, f);
const src = (f: string) => fs.readFileSync(f, "utf8");
// Value imports from the core (not `import type`) mean the file can reach a database.
const importsCore = (s: string) => /^import\s+(?!type\b)[^;]*from\s+["']@workedup\/core\//m.test(s);

describe("every core-touching entry point runs inside an account scope", () => {
  it("pages (except login) wrap their body in scoped()", () => {
    const pages = walk(path.join(WEB, "app")).filter((f) => f.endsWith("page.tsx") && !f.includes(`${path.sep}login${path.sep}`));
    expect(pages.length).toBeGreaterThanOrEqual(8);
    const bad = pages.filter((f) => !/return\s+scoped\(/.test(src(f)));
    expect(bad.map(rel)).toEqual([]);
  });

  it("API routes outside /api/auth use scopedApi() or scoped()", () => {
    const routes = walk(path.join(WEB, "app/api")).filter((f) => f.endsWith("route.ts") && !f.includes(`${path.sep}auth${path.sep}`));
    expect(routes.length).toBeGreaterThanOrEqual(3);
    const bad = routes.filter((f) => !/scoped(Api)?\(/.test(src(f)));
    expect(bad.map(rel)).toEqual([]);
  });

  it("every exported server action is scoped", () => {
    const files = walk(path.join(WEB, "app")).filter((f) => /\.tsx?$/.test(f) && /^["']use server["']/m.test(src(f)));
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const f of files) {
      const s = src(f);
      const actions = (s.match(/^export async function \w+/gm) ?? []).length;
      const wrapped = (s.match(/^export async function \w+\([^)]*\)[^{]*\{\s*return scoped\(/gm) ?? []).length;
      expect({ file: rel(f), wrapped }).toEqual({ file: rel(f), wrapped: actions });
    }
  });

  it("server components that import the core wrap themselves in scoped()", () => {
    const comps = walk(path.join(WEB, "components")).filter((f) => f.endsWith(".tsx") && !/^["']use client["']/m.test(src(f)) && importsCore(src(f)));
    expect(comps.length).toBeGreaterThanOrEqual(4);
    const bad = comps.filter((f) => !/return\s+scoped\(/.test(src(f)));
    expect(bad.map(rel)).toEqual([]);
  });

  it("nothing imports the removed single-user helpers", () => {
    const all = walk(path.join(WEB, "app")).concat(walk(path.join(WEB, "components")), walk(path.join(WEB, "lib")));
    const bad = all.filter((f) => /\.(ts|tsx)$/.test(f) && /\b(requireUser|currentUser)\b/.test(src(f)));
    expect(bad.map(rel)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

  Run: `npx vitest run --project web apps/web/tests/scoping.test.ts`
  Expected: FAIL, listing every page, route, action and component that isn't scoped yet.

- [ ] **Step 3: Convert the pages**

  For each `app/**/page.tsx` except login, move the body into `scoped`. Example, `app/page.tsx`:

```tsx
export default async function Board(props: PageProps<"/">) {
  return scoped(async ({ user }) => {
    const sp = await props.searchParams;
    // … the existing body unchanged, minus `const user = await requireUser();` …
    return (/* existing JSX */);
  });
}
```

  Import `scoped` from `@/lib/session`.
  - Pages that use `user` take it from the context.
  - Pages that call `redirect` or `notFound` inside the body keep doing so, since those throw through `scoped`.

- [ ] **Step 4: Convert the server components**

  `Nav`, `AnswersBank`, `PrefsForm` and `EnginePanel` call the core while React renders them, which happens after the page function returns. Each becomes an async server component that scopes itself:

```tsx
export async function Nav({ user, active }: { user: User; active: string }) {
  return scoped(() => {
    // … existing body (its `get(...)` calls) unchanged …
    return (/* existing JSX */);
  });
}
```

  `requireAccount` is memoised with React `cache`, so this costs one indexed lookup per request. If any of these components is also used from a Client Component, stop and report: async server components can't be rendered there.

- [ ] **Step 5: Convert the server actions**

  In `actions.ts` and `engine-actions.ts`, wrap every exported action:

```ts
export async function addApplicationAction(fd: FormData) {
  return scoped(async () => {
    const company = str(fd, "company");
    // … existing body unchanged, minus `await requireUser();` …
  });
}
```

  Keep `revalidatePath` and `redirect` calls inside the wrapper. The scan test's regex requires the exact shape `export async function name(...) {` followed by `return scoped(`. Use one action per function, with no helpers in between.

- [ ] **Step 6: Convert the API routes**

  `api/screenshots/[file]/route.ts`:

```ts
export async function GET(_req: Request, ctx: RouteContext<"/api/screenshots/[file]">) {
  return scopedApi(async () => {
    const { file } = await ctx.params;
    // … existing name, dirname and realpath checks unchanged; screenshotDir() is now this account's folder …
  });
}
```

  `api/google/connect/route.ts` and `api/google/callback/route.ts`:
  - Replace `if (!(await currentUser())) return NextResponse.redirect(...)` with `return scoped(async () => { …rest… })`. For a page-like redirect, `scoped` already redirects to `/login`.
  - `googleExchange` saves tokens into the account's `app.db` because it now runs inside the scope.

- [ ] **Step 7: Delete the compatibility shims**

  Remove `requireUser` and `currentUser` from `lib/session.ts`. Grep `apps/web` and fix any remaining import.

- [ ] **Step 8: Add `no-store` to every app page** in `apps/web/next.config.ts`

```ts
async headers() {
  // Signed-in pages must never be served from the browser cache (Back after logout shows nothing).
  return [{ source: "/((?!_next/).*)", headers: [{ key: "Cache-Control", value: "no-store" }] }];
},
```

  Merge this into the existing config object.

- [ ] **Step 9: Fix the separator-aware resume delete**

  `packages/core/tests/resumes-path.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureCore } from "../src/config";
import { run } from "../src/db";
import { deleteResume } from "../src/resumes";

describe("deleteResume", () => {
  it("never deletes a file outside the account's resume folder, even with a shared prefix", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-del-"));
    configureCore({ dataDir: root });
    const sibling = path.join(root, "resumes-evil");                 // shares the "resumes" prefix
    fs.mkdirSync(sibling);
    const victim = path.join(sibling, "keep.pdf");
    fs.writeFileSync(victim, "x");
    const id = run("INSERT INTO resumes(filename, path, text, is_default) VALUES('keep.pdf', ?, '', 0)", victim);
    deleteResume(id);
    expect(fs.existsSync(victim)).toBe(true);
  });
});
```

  In `packages/core/src/resumes.ts`, replace `if (r.path.startsWith(resumeDir()))` with:

```ts
const rel = path.relative(path.resolve(resumeDir()), path.resolve(r.path));
if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) fs.rmSync(r.path, { force: true });
```

- [ ] **Step 10: Run everything**

  Run: `npx vitest run --project web apps/web/tests/scoping.test.ts`, then `npm test && npm run typecheck && npm run lint && npm run build`.
  Expected: all pass, and the build succeeds.

- [ ] **Step 11: Commit**

```bash
git add apps/web packages/core
git commit -m "feat(web): every page, action, route and core-touching component runs in the account scope; no-store"
```

---

### Task 7: Google sign-in, verified LinkedIn email, and the legacy claim screen

**Files:**
- Create:
  - `packages/core/src/googleSignIn.ts`, `packages/core/tests/googleSignIn.test.ts`
  - `apps/web/app/api/auth/google/route.ts`, `apps/web/app/api/auth/google/callback/route.ts`
  - `apps/web/app/claim/page.tsx`, `apps/web/app/claim-actions.ts`
- Modify:
  - `apps/web/app/login/page.tsx` (Google button)
  - `apps/web/app/settings/page.tsx` (a "Claim old data" card when declined legacy data exists)
  - `packages/core/package.json`

**Interfaces:**
- Consumes: `completeSignIn` (Task 5); `legacySummary`, `legacyPending`, `claimLegacy`, `declineLegacy` (Task 3); `scoped` (Task 5)
- Produces:
```ts
// googleSignIn.ts
export interface VerifiedIdentity { sub: string; email: string; name: string | null; picture: string | null }
export function googleSignInConfigured(): boolean;
export function googleSignInUrl(state: string): string;
export async function googleSignInExchange(code: string, verify?: IdTokenVerifier): Promise<VerifiedIdentity>;   // throws "No verified email"
export type IdTokenVerifier = (code: string) => Promise<{ sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string } | undefined>;
// claim-actions.ts ("use server")
export async function claimLegacyAction(): Promise<void>;
export async function declineLegacyAction(): Promise<void>;
```

- [ ] **Step 1: Write the failing test** in `packages/core/tests/googleSignIn.test.ts`

  The verifier is injected, so the test never hits the network.

```ts
import { describe, expect, it } from "vitest";
import { googleSignInExchange } from "../src/googleSignIn";

describe("google sign-in", () => {
  it("returns the identity only for a verified email", async () => {
    const ok = await googleSignInExchange("code", async () => ({ sub: "g1", email: "Pat@Example.com", email_verified: true, name: "Pat", picture: "p" }));
    expect(ok).toEqual({ sub: "g1", email: "Pat@Example.com", name: "Pat", picture: "p" });
  });

  it("refuses an unverified or missing email", async () => {
    await expect(googleSignInExchange("code", async () => ({ sub: "g2", email: "x@example.com", email_verified: false }))).rejects.toThrow("No verified email");
    await expect(googleSignInExchange("code", async () => ({ sub: "g3" }))).rejects.toThrow("No verified email");
    await expect(googleSignInExchange("code", async () => undefined)).rejects.toThrow("No verified email");
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

  Run: `npx vitest run --project core packages/core/tests/googleSignIn.test.ts`
  Expected: FAIL with "Cannot find module".

- [ ] **Step 3: Implement `packages/core/src/googleSignIn.ts`**

```ts
import { google } from "googleapis";
import { coreConfig, requireSecret, secret } from "./config";

// Sign-in only: proves who the person is. Separate from the Gmail connect flow, which runs later inside the account.
const SCOPES = ["openid", "email", "profile"];

export interface VerifiedIdentity { sub: string; email: string; name: string | null; picture: string | null }
export type IdTokenVerifier = (code: string) => Promise<{ sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string } | undefined>;

const client = () =>
  new google.auth.OAuth2(secret("GOOGLE_CLIENT_ID"), secret("GOOGLE_CLIENT_SECRET"), `${coreConfig().appUrl}/api/auth/google/callback`);

export function googleSignInConfigured(): boolean {
  return !!(secret("GOOGLE_CLIENT_ID") && secret("GOOGLE_CLIENT_SECRET"));
}

export function googleSignInUrl(state: string): string {
  return client().generateAuthUrl({ scope: SCOPES, state, prompt: "select_account" });
}

const verifyWithGoogle: IdTokenVerifier = async (code) => {
  const c = client();
  const { tokens } = await c.getToken(code);
  if (!tokens.id_token) return undefined;
  const ticket = await c.verifyIdToken({ idToken: tokens.id_token, audience: requireSecret("GOOGLE_CLIENT_ID") });
  return ticket.getPayload();
};

export async function googleSignInExchange(code: string, verify: IdTokenVerifier = verifyWithGoogle): Promise<VerifiedIdentity> {
  const p = await verify(code);
  if (!p?.sub || !p.email || p.email_verified !== true) throw new Error("No verified email");
  return { sub: p.sub, email: p.email, name: p.name ?? null, picture: p.picture ?? null };
}
```

  Add `"./googleSignIn": "./src/googleSignIn.ts"` to the exports.

- [ ] **Step 4: Add the Google routes**

  `app/api/auth/google/route.ts`:

```ts
import { NextResponse } from "next/server";
import { googleSignInConfigured, googleSignInUrl } from "@workedup/core/googleSignIn";
import { newOAuthState } from "@/lib/session";

export async function GET(req: Request) {
  if (!googleSignInConfigured()) return NextResponse.redirect(new URL("/login?error=google_not_configured", req.url));
  return NextResponse.redirect(googleSignInUrl(await newOAuthState("google_signin")));
}
```

  `app/api/auth/google/callback/route.ts`:

```ts
import { NextResponse } from "next/server";
import { googleSignInExchange } from "@workedup/core/googleSignIn";
import { checkOAuthState } from "@/lib/session";
import { completeSignIn } from "@/lib/signin";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const fail = (code: string) => NextResponse.redirect(new URL(`/login?error=${code}`, req.url));
  if (url.searchParams.get("error")) return fail("google_denied");
  if (!(await checkOAuthState("google_signin", url.searchParams.get("state")))) return fail("bad_state");
  const code = url.searchParams.get("code");
  if (!code) return fail("missing_code");
  try {
    const id = await googleSignInExchange(code);
    return NextResponse.redirect(new URL(await completeSignIn({ email: id.email, provider: "google", sub: id.sub, name: id.name, picture: id.picture }), req.url));
  } catch (err) {
    console.error("[auth] google sign-in failed:", err instanceof Error ? err.message : err);
    return fail(err instanceof Error && err.message === "No verified email" ? "no_verified_email" : "google_failed");
  }
}
```

- [ ] **Step 5: Add the Google button to the login page**

  Below the LinkedIn button, add a "Sign in with Google" button styled like the LinkedIn button (white background, ink border, Google "G" glyph). It links to `/api/auth/google` and has `aria-disabled={!googleSignInConfigured()}`. Add these `ERRORS` entries:
  - `google_not_configured: "Add GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET to .env first (see README)."`
  - `google_denied: "Google sign-in was cancelled."`
  - `google_failed: "Google sign-in failed. Check the server log."`

- [ ] **Step 6: Add the claim screen**

  `app/claim-actions.ts`:

```ts
"use server";

import { redirect } from "next/navigation";
import { claimLegacy, declineLegacy } from "@workedup/core/legacy";
import { scoped } from "@/lib/session";

export async function claimLegacyAction() {
  return scoped(async ({ account }) => {
    claimLegacy(account);
    redirect("/");
  });
}

export async function declineLegacyAction() {
  return scoped(async ({ account }) => {
    declineLegacy(account);
    redirect("/profile");
  });
}
```

  `app/claim/page.tsx`:
  - The page uses `scoped`. If `legacySummary()` is null, it calls `redirect("/")`.
  - Otherwise it shows a card in the app's existing style: the heading "Existing data found", a line with the counts ("80 applications · 464 emails · 10 resumes"), and the sentence "This data was on this computer before accounts were added. Is it yours?"
  - It has two forms. One has `action={claimLegacyAction}` with the button "Yes, this is mine". The other has `action={declineLegacyAction}` with the button "No, start fresh".
  - Under the buttons, add the small note: "Nothing is deleted. Choosing Yes moves it into your account and keeps a backup copy."

  `claimLegacy` throws "already has data" if the account isn't empty. Catch that in the page via `searchParams.error` and show the message. To do that, make `claimLegacyAction` catch the error and `redirect("/claim?error=busy")`. In the `catch`, let the redirect error rethrow: use `isRedirectError` from `next/dist/client/components/redirect-error`, or put the `redirect` after the `try`.

- [ ] **Step 7: Add the "Claim old data" card to Settings**

  In `app/settings/page.tsx`, when `legacySummary()` is non-null, show a card with the same counts and a form that posts to `claimLegacyAction`. This is how data that was declined earlier can still be claimed.

- [ ] **Step 8: Run everything**

  Run: `npx vitest run --project core packages/core/tests/googleSignIn.test.ts`, then `npm test && npm run typecheck && npm run lint && npm run build`.
  Expected: all pass.

- [ ] **Step 9: Commit**

```bash
git add packages/core apps/web
git commit -m "feat: Sign in with Google (verified email only); legacy claim screen and Settings card"
```

---

### Task 8: e2e harness, two-account flows, demo and scripts

**Files:**
- Create: `apps/web/app/api/auth/test-login/route.ts`, `apps/web/tests/e2e/accounts.test.ts`
- Modify:
  - `apps/web/tests/e2e/global-setup.ts`
  - `apps/web/tests/e2e/ui-flows.test.ts` (sign-in step unchanged: "Continue locally" still exists with `LOCAL_SIGNIN=1`)
  - `apps/web/tests/e2e/security-http.test.ts` (only if needed)
  - `apps/web/scripts/demo.ts`, `apps/web/scripts/seed.ts`, `apps/web/scripts/live-dry-run.ts`, `apps/web/scripts/compare-real.ts`

**Interfaces:**
- Consumes: `findOrCreateAccount`, `withAccount`, `completeSignIn`, `localSignInEnabled`
- Produces: the e2e-only `POST /api/auth/test-login` with form field `email`. It exists only when `LOCAL_SIGNIN=1` and `E2E_ACCOUNTS=1` are both set, and returns 404 otherwise.

- [ ] **Step 1: Add the test-only sign-in route**

  `app/api/auth/test-login/route.ts`:

```ts
import { NextResponse } from "next/server";
import { completeSignIn, localSignInEnabled } from "@/lib/signin";

// e2e only: sign in as a named account without OAuth. Needs BOTH LOCAL_SIGNIN=1 and E2E_ACCOUNTS=1.
export async function POST(req: Request) {
  if (!localSignInEnabled() || process.env.E2E_ACCOUNTS !== "1") return new Response("Not found", { status: 404 });
  const email = String((await req.formData()).get("email") ?? "").trim();
  if (!/^[^@\s]+@e2e\.test$/.test(email)) return new Response("Bad request", { status: 400 });
  return NextResponse.redirect(new URL(await completeSignIn({ email, provider: "test", name: email.split("@")[0] }), req.url), 303);
}
```

  The `@e2e.test` restriction keeps the route useless against real addresses even if both flags leak.

- [ ] **Step 2: Seed the guest account in `global-setup.ts`**

  The server's root data folder is `dataDir`. Seed through the guest account:

```ts
process.env.JOB_HUNT_DATA = dataDir;
const { configureCore } = await import("@workedup/core/config");
configureCore({ dataDir });
const { withAccount } = await import("@workedup/core/account");
const { findOrCreateAccount } = await import("@workedup/core/accounts");
const guest = findOrCreateAccount({ email: "guest@local", provider: "guest" });
await withAccount(guest, async () => {
  // … the existing seed(), run(...) inserts and project.provide("xssAppId", …) unchanged …
});
```

  The `ensureProfile` row comes from `seed()`, which inserts the user. Add these to the server spawn env: `LOCAL_SIGNIN: "1"`, `E2E_ACCOUNTS: "1"`, `JOB_HUNT_SINGLE_ACCOUNT: ""`. Delete `SESSION_SECRET` and `JOB_HUNT_DB` from the env.

- [ ] **Step 3: Write the two-account e2e test** in `apps/web/tests/e2e/accounts.test.ts`

```ts
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

const BASE = inject("baseUrl");
let browser: Browser;

async function signIn(email: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const res = await ctx.request.post(`${BASE}/api/auth/test-login`, { form: { email }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  await page.goto(`${BASE}/`);
  return { ctx, page };
}

async function addApp(page: Page, company: string) {
  await page.goto(`${BASE}/`);
  await page.click("summary:has-text('Add application')");
  await page.fill('details input[name="company"]', company);
  await page.click("text=Add to board");
  await page.waitForURL(/\/applications\/\d+$/);
}

beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
afterAll(() => browser.close());

describe("two people on one install", { timeout: 90_000 }, () => {
  it("each account sees only its own applications, at the same time", async () => {
    const a = await signIn("ada@e2e.test");
    const b = await signIn("bob@e2e.test");
    await addApp(a.page, "Ada Only Inc");
    await addApp(b.page, "Bob Only LLC");
    await a.page.goto(`${BASE}/`);
    await b.page.goto(`${BASE}/`);
    expect(await a.page.content()).toContain("Ada Only Inc");
    expect(await a.page.content()).not.toContain("Bob Only LLC");
    expect(await b.page.content()).toContain("Bob Only LLC");
    expect(await b.page.content()).not.toContain("Ada Only Inc");
    await a.ctx.close();
    await b.ctx.close();
  });

  it("after logout, the old tab and Back show the login page; the other account keeps working", async () => {
    const a = await signIn("cleo@e2e.test");
    const b = await signIn("dan@e2e.test");
    await addApp(a.page, "Cleo Secret Co");
    const detailUrl = a.page.url();
    await a.page.goto(`${BASE}/`);
    await a.page.click("button:has-text('Log out'), form[action='/api/auth/logout'] button");
    await a.page.waitForURL(/\/login/);
    await a.page.goBack();
    expect(a.page.url()).toMatch(/\/login/);
    expect(await a.page.content()).not.toContain("Cleo Secret Co");
    await a.page.goto(detailUrl);
    expect(a.page.url()).toMatch(/\/login/);
    await addApp(b.page, "Dan Still Here");
    expect(await b.page.content()).toContain("Dan Still Here");
    await a.ctx.close();
    await b.ctx.close();
  });

  it("the test sign-in route only accepts @e2e.test addresses", async () => {
    const ctx = await browser.newContext();
    const res = await ctx.request.post(`${BASE}/api/auth/test-login`, { form: { email: "real.person@gmail.com" }, maxRedirects: 0 });
    expect(res.status()).toBe(400);
    await ctx.close();
  });
});
```

  Read `components/Nav.tsx` for the real logout control and use its exact selector.

- [ ] **Step 4: Run e2e**

  Run: `npm run test:e2e`
  Expected: every e2e test passes: the existing 46 plus the new ones.
  - `security-http.test.ts` checks `/api/auth/local` behaviour: POST creates a session, and GET returns 405. With `LOCAL_SIGNIN=1` those still hold.
  - If any assertion relied on the old HMAC cookie format, update it to the token cookie without weakening it, and list it in the report.

- [ ] **Step 5: Update the demo** (`apps/web/scripts/demo.ts`)

  - **Seeding:** `seedDemo()` sets `process.env.JOB_HUNT_DATA = DATA`, calls `configureCore({ dataDir: DATA })`, then wraps all its existing seeding inside `withAccount(findOrCreateAccount({ email: "guest@local", provider: "guest" }), async () => { … })`.
  - **Layout check:** the "existing data" check becomes `fs.existsSync(path.join(DATA, "accounts.db"))`. If `DATA/app.db` exists but `accounts.db` doesn't (the old demo layout), print `demo-data/ is in the pre-accounts layout — re-seeding (it only ever held dummy data).`, then remove `DATA` and re-seed.
  - **Server env:** add `LOCAL_SIGNIN: "1"` and `JOB_HUNT_SINGLE_ACCOUNT: ""`. Delete `JOB_HUNT_DB`.
  - **Screenshots:** `renderShots` writes into `screenshotDir()`, so it must run inside the same `withAccount` call.

- [ ] **Step 6: Update the CLI scripts**

  `seed.ts` and `live-dry-run.ts` act on one account. Give each an `--email <address>` option:
  - **With `--email`:** look the account up with a new `findAccountByEmail(email): AccountRow | null` in `accounts.ts`. It never creates an account. Add a unit test in `accounts.test.ts`: it returns null for an unknown email and the row for a known one, case-insensitively. If it returns null, exit with `No account for <email>`; otherwise run the script body inside `withAccount`.
  - **Without `--email`:** set `process.env.JOB_HUNT_SINGLE_ACCOUNT = "1"` before importing the core. The script then acts on the root folder as it does today, and prints which mode it used.

  `compare-real.ts` gains a second mode, `--claimed <email>`:
  - It compares the counts of the legacy backup app.db against the claimed account's app.db.
  - Without it, it keeps today's behaviour (snapshot a given DB and print the counts), running in single-account mode.

- [ ] **Step 7: Run everything**

  Run: `npm test && npm run typecheck && npm run lint && npm run test:e2e`
  Expected: all pass.

- [ ] **Step 8: Commit**

```bash
git add apps/web packages/core
git commit -m "test(e2e): guest seeding and two-account isolation flows; demo and scripts are account-aware"
```

---

### Task 9: Agent onboarding docs, README and env example

**Files:**
- Modify: `AGENTS.md` (repo root; keep the Next.js block at the end), `README.md`, `.env.example`
- Create: `.claude/skills/workedup-dev/SKILL.md`, `apps/web/tests/docs.test.ts`

**Interfaces:**
- Consumes: the final names from Tasks 1–8 (`withAccount`, `scoped`, `scopedApi`, `LOCAL_SIGNIN`, `JOB_HUNT_SINGLE_ACCOUNT`, `E2E_ACCOUNTS`, `/api/auth/google/callback`)
- Produces: docs only, plus one test that keeps the docs honest

- [ ] **Step 1: Write the failing docs test** in `apps/web/tests/docs.test.ts`

```ts
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("onboarding docs", () => {
  it("AGENTS.md covers layout, commands, data rules, account scope and safety rules", () => {
    const s = read("AGENTS.md");
    for (const must of ["packages/core", "apps/web", "npm run test:e2e", "withAccount", "scoped(", "JOB_HUNT_SINGLE_ACCOUNT", "VACUUM INTO", "only when the user clicks Send", "CAPTCHA", "linkedin.com", "docs/superpowers/specs"])
      expect(s, must).toContain(must);
    expect(s).toContain("BEGIN:nextjs-agent-rules");
  });

  it("the workedup-dev skill has frontmatter and the core recipes", () => {
    const s = read(".claude/skills/workedup-dev/SKILL.md");
    expect(s).toMatch(/^---\nname: workedup-dev\ndescription: .+\n---/);
    for (const must of ["withAccount", "scoped(", "scopedApi(", "npm run typecheck", "globalThis"]) expect(s, must).toContain(must);
  });

  it("README and .env.example document the new settings", () => {
    const readme = read("README.md");
    for (const must of ["/api/auth/google/callback", "LOCAL_SIGNIN", "accounts.db"]) expect(readme, must).toContain(must);
    expect(readme).not.toContain("JOB_HUNT_DB");
    const env = read(".env.example");
    expect(env).toContain("LOCAL_SIGNIN");
    expect(env).not.toContain("JOB_HUNT_DB");
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

  Run: `npx vitest run --project web apps/web/tests/docs.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Write the root `AGENTS.md`**

  Insert this above the existing `<!-- BEGIN:nextjs-agent-rules -->` block, and keep that block byte-for-byte:

```markdown
# WorkedUp (Job Hunt HQ) — agent guide

WorkedUp is a local job-hunt tracker: it watches Gmail for application emails, keeps a board of applications, drafts recruiter replies (sent **only when the user clicks Send**), and can auto-apply to ATS postings (Greenhouse, Lever, Ashby) with a dry-run window. It runs on the user's machine; several people can share one install, each with their own data.

## Layout
- `packages/core` — `@workedup/core`: all app logic (TypeScript source, no build step). No Next/React imports (lint-enforced).
- `apps/web` — `@workedup/web`: the Next.js 16 app (read `apps/web/AGENTS.md` before touching Next APIs).
- `apps/desktop` — planned Electron app (P2), see `docs/superpowers/specs/2026-10-07-desktop-programme-and-shared-core-design.md`.
- `docs/superpowers/specs` (designs) and `docs/superpowers/plans` (implementation plans). Work goes spec → plan → TDD tasks → review.

## Commands (repo root)
`npm run dev` · `npm run demo` (sandbox on :3100 with dummy data) · `npm test` · `npm run test:coverage` · `npm run test:e2e` · `npm run typecheck` · `npm run lint` · `npm run build`

## Data rules
- Real data lives in `data/` (`accounts.db` + `users/<id>/app.db` per person). Secrets live in `.env`. Never read, write or commit either.
- To test against real data, work on a copy made with SQLite `VACUUM INTO`, never the live file.
- Only kill processes you started (by PID). Never `pkill -f next-server`: the user's servers may be running.

## Account scope (the one rule that matters most)
- Every database access runs inside an account scope. In the core: `withAccount(account, fn)`. In the web app: wrap pages, server actions, routes and any server component that imports the core in `scoped(...)` (`scopedApi(...)` for API routes).
- With no scope, `db()` throws `No account in scope`. Never "fix" that by opening a default database.
- `JOB_HUNT_SINGLE_ACCOUNT=1` is for core tests and CLI scripts only; the web app refuses to start with it.
- Shared state goes on `globalThis` (Next compiles separate module copies for instrumentation and routes).

## Safety rules
- Emails are sent only when the user clicks Send.
- Never bypass a CAPTCHA; hand it to the user.
- Never load linkedin.com or indeed.com pages from the engine.
- Tests never hit the network or submit real applications.
```

- [ ] **Step 4: Write `.claude/skills/workedup-dev/SKILL.md`**

```markdown
---
name: workedup-dev
description: Use when working on the WorkedUp / Job Hunt HQ codebase — adding core features, web pages, routes or server actions, running the app safely, or onboarding to the repo.
---

# Working on WorkedUp

1. **Orient.** Read `AGENTS.md`, then the newest spec in `docs/superpowers/specs/`. Check `git log --oneline -15`.

2. **Add a core feature** (`packages/core/src`), test first:
   ```ts
   // packages/core/tests/thing.test.ts — core tests run in single-account mode (JOB_HUNT_SINGLE_ACCOUNT=1)
   import fs from "node:fs"; import os from "node:os"; import path from "node:path";
   import { configureCore } from "../src/config";
   configureCore({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "jh-thing-")) });
   // For behaviour that differs per account, use withAccount({ id, folder }, () => …) and assert isolation.
   ```
   No Next/React imports in core. Put cross-request state on `globalThis`, keyed by `currentAccount().id` when it is per person.

3. **Add a web page, action or route** (`apps/web`):
   ```tsx
   export default async function Page() {
     return scoped(async ({ account, user }) => { /* core calls here */ return <main/>; });
   }
   export async function doThingAction(fd: FormData) {
     return scoped(async () => { /* … */ });
   }
   export async function GET() {
     return scopedApi(async () => Response.json({ ok: true }));
   }
   ```
   Server components that import the core wrap themselves in `scoped(` too. `apps/web/tests/scoping.test.ts` fails if you forget.

4. **Run it safely.** `npm run demo` (dummy data, :3100, guest sign-in). For real data, copy it first:
   `node -e "const {DatabaseSync}=require('node:sqlite');const s=new DatabaseSync(process.argv[1],{readOnly:true});s.exec(\"VACUUM INTO '\"+process.argv[2]+\"'\")" <src> <dest>`
   then start with `JOB_HUNT_DATA=<copy-folder> LOCAL_SIGNIN=1 npm run dev -- -p 3211`. Kill only that PID.

5. **Before committing:** `npm run typecheck && npm run lint && npm test`, then `npm run test:e2e` for anything user-facing.

6. **Pitfalls:**
   - Turbopack compiles separate module copies, so shared state must live on `globalThis`.
   - `AsyncLocalStorage.enterWith` inside an awaited helper does not reach the caller. Use `scoped()` / `withAccount()`.
   - Never resolve paths from `process.cwd()` in core (the web app runs from `apps/web`).
   - `@next/env` caches the first `loadEnvConfig`. The root `.env` is force-reloaded in `next.config.ts`.
```

- [ ] **Step 5: Update `README.md`**

  - Rewrite the sign-in section. Cover:
    - LinkedIn and Google sign-in, both verified email only, one account per email;
    - add `${APP_URL}/api/auth/google/callback` to the Google OAuth client's redirect URIs;
    - `LOCAL_SIGNIN=1` is for demo and tests only.
  - Replace the data section with the `data/accounts.db` + `data/users/<id>/` layout and the one-time "Existing data found" claim.
  - Remove every `JOB_HUNT_DB` mention.

- [ ] **Step 6: Update `.env.example`**

  Remove `JOB_HUNT_DB`. Add this commented line:

```
# LOCAL_SIGNIN=1   # demo/tests only: shows "Continue locally" (shared guest space, no email)
```

- [ ] **Step 7: Run the tests and commit**

  Run: `npx vitest run --project web apps/web/tests/docs.test.ts && npm test && npm run lint`
  Expected: pass.

```bash
git add AGENTS.md README.md .env.example .claude/skills/workedup-dev apps/web/tests/docs.test.ts
git commit -m "docs: agent onboarding (AGENTS.md + workedup-dev skill); README/env for accounts and Google sign-in"
```

  `.claude/` may be gitignored at the repo root. If `git add` refuses, add `!.claude/skills/` to `.gitignore` and include that change in the commit.

---

### Task 10: Real-data claim on a copy, then final verification (controller-run)

The controller runs this task on the owner's Mac. It reads a copy of the real data and never writes to `../job-hunt/data`.

**Files:** none new, unless a defect turns up.

- [ ] **Step 1: Make a working copy**

```bash
C=/private/tmp/claude-501/-Users-me-Documents-Resumes/d13430f5-798a-466f-a34d-8757af7fb302/scratchpad/claimcopy
rm -rf "$C" && mkdir -p "$C"
node -e "const {DatabaseSync}=require('node:sqlite');const s=new DatabaseSync(process.argv[1],{readOnly:true});s.exec(\"VACUUM INTO '\"+process.argv[2]+\"'\");s.close()" ../job-hunt/data/app.db "$C/app.db"
cp -R ../job-hunt/data/resumes ../job-hunt/data/screenshots "$C/"
node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);d.prepare('UPDATE resumes SET path = replace(path, ?, ?)').run(process.argv[2],process.argv[3])" "$C/app.db" "~/Documents/Resumes/job-hunt/data/" "$C/"
stat -f %m ../job-hunt/data/app.db
```

- [ ] **Step 2: Claim the copy as a test account and compare**

  Start `JOB_HUNT_DATA=$C LOCAL_SIGNIN=1 E2E_ACCOUNTS=1 npm run start -- -p 3213`, with `APP_URL` set and blank Google and LinkedIn credentials, after `npm run build`. Then:
  1. `POST /api/auth/test-login email=owner@e2e.test`. It should redirect to `/claim`.
  2. POST the "Yes, this is mine" form. Use a Playwright one-off in the scratchpad.
  3. Check that the board shows Applied 56 and Buried 15.
  4. Run `npm -w @workedup/web exec tsx scripts/compare-real.ts -- --claimed owner@e2e.test` with `JOB_HUNT_DATA=$C`. The backup and the claimed counts must be identical in all 9 tables.
  5. Check that `$C/legacy-backup-*/app.db` exists and `$C/app.db` is gone.
  6. Kill only that PID.

- [ ] **Step 3: Confirm the real data wasn't touched**

  `stat -f %m ../job-hunt/data/app.db` must be unchanged.

- [ ] **Step 4: Final verification**

  Run: `npm run typecheck && npm run lint && npm run test:coverage && npm run test:e2e && npm run build`
  Expected: all green. Then `git status` must show no `data/`, `demo-data/` or `.env` changes.

- [ ] **Step 5: Record the result**

  Record the counts in the ledger. No commit is needed unless Step 2 found a defect; fixes go in their own `fix:` commit with a test.
