# Multi-account local data — design

**Status:** approved in conversation, 2026-10-07 · **Branch:** `feat/multi-account` (on top of `feat/shared-core`)
**Related:** `2026-10-07-desktop-programme-and-shared-core-design.md` (Project 1 shared core; P2 desktop)

## Goal

One local install of WorkedUp serves several people. Each person's data lives in its own SQLite database, keyed by their verified sign-in email. Several people can be signed in at the same time (for example two browsers against one server), and each sees only their own data. Signing out revokes the session, stops that person's background work and leaves the app showing nothing of theirs until someone signs in.

## Decisions (from the brainstorming Q&A)

| # | Question | Decision |
|---|---|---|
| 1 | One person at a time, or concurrent? | **Concurrent.** Several accounts can be signed in at once. |
| 2 | What proves the email? | **Only verified sign-in** (LinkedIn OIDC, or new *Sign in with Google*) opens an account. |
| 3 | Existing `data/app.db`? | **Ask** on the first verified sign-in: "Existing data found — is this yours?" |
| 4 | "Continue locally"? | **Kept only behind `LOCAL_SIGNIN=1`** (demo and tests), opening a shared guest account. |
| 5 | When does background work run? | **Only while the account has an active session.** Last sign-out stops it. |
| 6 | How does core find the right DB? | **Per-request account scope** via `AsyncLocalStorage` (`withAccount`). No scope → throw. |

Also requested: a project-level `AGENTS.md` and an onboarding skill so other agents can work on the project.

## Non-goals

- Sharing data between accounts, roles or admin views.
- Password accounts or typed emails without verification.
- Changing what a single account can do (tracker, Gmail, drafts, auto-apply behave as today).
- Shipping the desktop app. This design only keeps P2 compatible.

## Storage layout

```
data/                          ← root data folder (configureCore({ dataDir }))
  accounts.db                  ← accounts and sessions only
  users/<folder-id>/           ← one folder per account
    app.db                     ← the existing schema, unchanged
    resumes/  screenshots/  browser-profile/
  guest/                       ← guest account, only with LOCAL_SIGNIN=1
  legacy-backup-<yyyymmdd-hhmm>/  ← created when legacy data is claimed
  app.db (+ resumes/, screenshots/)  ← legacy single-user data until claimed
```

- `<folder-id>` is 16 random bytes in hex. It never contains the email, so emails don't appear in paths or logs.
- The per-account `app.db` keeps today's schema. The single-row `user` table remains as the account's profile.

### `accounts.db` schema

```sql
CREATE TABLE IF NOT EXISTS accounts (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,      -- lowercased, trimmed
  provider      TEXT NOT NULL,             -- 'linkedin' | 'google' | 'guest'
  provider_sub  TEXT,
  folder        TEXT NOT NULL UNIQUE,      -- 'users/<hex>' or 'guest'
  created_at    TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,            -- sha256(base64url token)
  account_id  INTEGER NOT NULL REFERENCES accounts(id),
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,               -- created_at + 30 days
  revoked_at  TEXT
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);  -- e.g. legacy_claim = 'pending'|'claimed'|'declined:<account_id>'
```

The guest account uses `email = 'guest@local'`, `provider = 'guest'`.

## Core changes (`packages/core`)

### New module `account.ts` (`@workedup/core/account`)

```ts
export interface Account { id: number; folder: string }   // folder relative to the root data folder
export function withAccount<T>(account: Account, fn: () => T): T;   // AsyncLocalStorage.run
export function currentAccount(): Account;                // throws "No account in scope"
export function accountDir(account?: Account): string;     // <root>/<folder>, defaults to currentAccount()
```

The AsyncLocalStorage instance lives on `globalThis` (`__workedupAccountScope`), so Next bundle copies share one scope.

### `config.ts` and `db.ts`

- `configureCore({ dataDir })` keeps its meaning: the **root** data folder. The "can't move once open" guard applies to the root.
- `dataDir()` now returns `accountDir()`, so the current account's folder. Every existing path helper (`resumeDir`, `screenshotDir`, browser profile) already builds on `dataDir()` and follows automatically. A new `rootDataDir()` returns the root.
- `db()` returns the connection for `currentAccount()`. Connections are cached on `globalThis` in a `Map<accountId, DatabaseSync>`. First open runs the existing `SCHEMA` and `ensureColumn` steps.
- `closeAccountDb(accountId)` closes and evicts one connection.
- **Single-account hosts:** `configureCore({ singleAccount: true })` makes `currentAccount()` fall back to `{ id: 0, folder: "." }` (the root data folder itself) when no scope is active. Only the core test setup and the CLI scripts set it; the web app and the desktop app never do. That keeps every existing core test and script working. It is an explicit opt-in by the host, not a guess, and the leak-guard test runs with it off.
- `accountsDb()` opens `<root>/accounts.db` with its own schema. Only the account, session and legacy modules use it.
- `dbFile` (`JOB_HUNT_DB`) is removed. It only made sense for one database. The demo and e2e already use `JOB_HUNT_DATA`.

### New module `accounts.ts` (`@workedup/core/accounts`)

```ts
export function findOrCreateAccount(p: { email: string; provider: "linkedin" | "google" | "guest"; sub?: string }): Account & { created: boolean };
export function createSession(accountId: number): { token: string; expiresAt: string };   // token returned once, only its hash stored
export function accountForSession(token: string | undefined): Account | null;          // null if unknown, revoked or expired
export function revokeSession(token: string): { accountId: number; lastSession: boolean } | null;
export function activeAccounts(): Account[];                                           // accounts with ≥1 live session
```

- Email is normalised by `trim().toLowerCase()`. `findOrCreateAccount` throws on an empty email.
- Folder creation is idempotent. A missing `app.db` for an existing account is recreated from the schema and logged.

### New module `legacy.ts` (`@workedup/core/legacy`)

```ts
export function legacySummary(): { applications: number; emails: number; resumes: number } | null;   // null if no unclaimed legacy data
export function claimLegacy(account: Account): void;    // move + backup + rewrite paths; all-or-nothing
export function declineLegacy(account: Account): void;  // record decision; legacy data untouched
```

`claimLegacy`:
1. Snapshot `<root>/app.db` with `VACUUM INTO` into the account folder as `app.db.tmp`, then copy `resumes/` and `screenshots/`.
2. Rewrite `resumes.path` and `apply_runs.screenshot_path` from the old root prefix to the account folder, using a separator-aware prefix match.
3. Move the legacy files into `legacy-backup-<stamp>/`, then rename `app.db.tmp` to `app.db`.
4. Set `meta.legacy_claim = 'claimed'`.

On any error the partial copy is deleted, the legacy files stay where they were, and `legacy_claim` stays `pending`. The account must not already have a non-empty `app.db`; if it does, the claim is refused.

A declined claim can be claimed later from Settings by any signed-in account, until someone claims it.

### Background per account (`background.ts`)

```ts
export function startAccountBackground(account: Account, opts: { inboxSync: boolean; engine: boolean }, deps?: Partial<BackgroundDeps>): BackgroundHandle;
export function stopAccountBackground(accountId: number): Promise<void>;
export function stopAllBackground(): Promise<void>;
```

- State is a `Map<accountId, State>` on `globalThis`. Each account has its own timers and in-flight set.
- Every tick runs inside `withAccount(account, …)`.
- Everything Project 1 decided still holds per account:
  - stop waits for in-flight work;
  - start-during-stop is safe;
  - ticks always reschedule;
  - `primeNeedsYou` runs per account at start.
- `startBackground` and `stopBackground` are removed. The web app is the only caller.

### Locks

- The sync lock and engine lock become per account, held in a Map on `globalThis` keyed by account ID.
- A new global **apply slot** allows only one Playwright apply run at a time across all accounts. Others wait in FIFO order. Each run uses its own account's browser profile.

### Events (`events.ts`)

- Every `CoreEvents` payload gains `accountId: number`.
- The needs-you baseline becomes a `Map<accountId, number>`.
- `sanitizeError` is unchanged.

### Exports

`packages/core/package.json` gains `./account`, `./accounts` and `./legacy`.

## Web changes (`apps/web`)

### Sessions

- `lib/session.ts` replaces the HMAC'd user-ID cookie.
  - The cookie `jh_session` holds the random token. It is httpOnly, `sameSite: lax`, path `/`, and lasts 30 days.
  - `SESSION_SECRET` is no longer needed for sessions. It stays for OAuth state if used there.
- `requireAccount()` reads the cookie, calls `accountForSession` and redirects to `/login` if it returns null. It is memoised per request with React `cache()`.
- **Scoping is explicit, never `enterWith`.** Node's `AsyncLocalStorage.enterWith` inside an awaited helper does not carry over to the caller; this was checked during planning, and the store comes back `undefined`. So every page, server component that touches the core, server action and route handler wraps its body in `scoped(async ({ account, user }) => …)`, which calls `requireAccount()` and then `withAccount(account, fn)`.
  - Child server components that call the core (Nav, AnswersBank, PrefsForm, EnginePanel) wrap themselves too. React renders them after the page function has returned, which is outside the page's scope.
- `requireUser()` is replaced at every call site.

### Sign-in routes

- **LinkedIn callback:** `findOrCreateAccount({ email, provider: 'linkedin', sub })`. A LinkedIn profile without a verified email is refused with a clear message.
- **New `/api/auth/google` and `/api/auth/google/callback`:** OIDC with the `openid email profile` scopes, using the existing `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Sign-in is accepted only if `email_verified` is true.
  - The redirect URI is `${APP_URL}/api/auth/google/callback`.
  - The README notes that this URI must be added to the Google OAuth client.
- **Gmail connect** (`/api/google/connect`) stays a separate step after sign-in. It stores tokens in the account's `app.db`. The Gmail address may differ from the sign-in email.
- **`/api/auth/local`:** returns 404 unless `LOCAL_SIGNIN=1`. With the flag, it signs in the guest account.

### After sign-in

1. Create a session and set the cookie.
2. Run `startAccountBackground(account, { inboxSync: true, engine: true })`. The engine stays gated by `AUTO_APPLY_ENABLED`.
3. If `legacySummary()` is non-null and `meta.legacy_claim = 'pending'`, redirect to `/claim`.
   - `/claim` shows the counts with **"Yes, this is mine"** and **"No, start fresh"** buttons.
   - The guest account is never offered the claim.

### Logout (`/api/auth/logout`)

1. Call `revokeSession(token)` and delete the cookie.
2. If it was the account's last session:
   - `await stopAccountBackground(id)`, which waits for any in-flight submit;
   - `closeAccountDb(id)`;
3. The response carries `Clear-Site-Data: "cache", "storage"` and redirects to `/login`.

### Caching

Every page and route behind `requireAccount()` sends `Cache-Control: no-store`, through middleware or route config, so Back after logout shows nothing.

### File routes

The `/api/screenshots/[file]` route and any resume download serve only files inside `accountDir()`. The check is separator-aware: `path.relative` must not start with `..` or be absolute. This also fixes the deferred `deleteResume` prefix finding.

### Startup (`instrumentation.ts`)

1. `configureCore({ dataDir: root/data, … })` as today.
2. For each of `activeAccounts()`, call `startAccountBackground`. Background work resumes after a server restart for people who are still signed in.

## Failure handling

| Situation | Behaviour |
|---|---|
| Provider gives no verified email | Sign-in refused: "Your LinkedIn/Google account didn't share a verified email." |
| `accounts.db` can't open | Every signed-in page shows a setup error. Nothing falls back to the legacy DB. |
| Account exists, `app.db` missing | Fresh `app.db` from the schema; logged. |
| Legacy claim fails part-way | Partial copy removed, legacy untouched, `pending` kept, user asked again next sign-in. |
| Session token unknown, revoked or expired | Redirect to `/login`; old tabs get nothing. |
| Core code calls `db()` with no scope | Throws `No account in scope`, with no fallback. |
| Two accounts' engine ticks at once | Sync runs concurrently; apply runs queue on the global apply slot. |
| Server restart | Live sessions survive (in `accounts.db`); their background work restarts. |

## Security rules

- Cookie = 32 random bytes (base64url). Only `sha256(token)` is stored.
- Sessions are checked against `accounts.db` on every request. Logout is real revocation, not just cookie deletion.
- Account folders have random names, and only `accounts.db` maps an email to a folder.
- No `db()` without a scope, enforced by a test.
- Everything already in force continues:
  - email is sent only on the person's explicit Send click, inside their own scope;
  - no CAPTCHA bypass;
  - linkedin.com and indeed.com pages are never loaded;
  - tests never hit the network or submit real applications;
  - `data/` and `.env` are never committed.

## Desktop (P2) compatibility

- The desktop app reuses `accounts`, `sessions`, `withAccount` and per-account background unchanged.
- Its IPC handlers run each call inside `withAccount` for the signed-in account.
- Every notification event carries `accountId`.
- "Desktop starts empty" means an empty `accounts.db` and no legacy data.

The P2 carry-forwards from Project 1 still apply. Carry-forward (h) becomes "call `configureCore` before `startAccountBackground`".

## Agent onboarding deliverables

- **Root `AGENTS.md`** (`CLAUDE.md` already contains `@AGENTS.md`). It covers:
  - what WorkedUp is and the programme (P1–P5);
  - the repo layout (`packages/core`, `apps/web`, planned `apps/desktop`, `docs/superpowers/{specs,plans}`);
  - commands: `dev`, `demo`, `test`, `test:coverage`, `test:e2e`, `typecheck`, `lint`, `build`;
  - the data rules:
    - never read or write `data/` or `.env` directly;
    - test on a `VACUUM INTO` copy;
    - only kill PIDs you started;
  - the account-scope rule: all DB access happens inside `withAccount`/`requireAccount`;
  - the safety rules listed above;
  - the workflow: spec → plan → TDD → review.
  - The Next.js block that `next dev` re-adds stays at the end.
- **Project skill `.claude/skills/workedup-dev/SKILL.md`**: a step-by-step guide with frontmatter `name` and `description` covering:
  1. orient (read `AGENTS.md` and the latest spec);
  2. add a core feature with an account-scoped test (template);
  3. add a web page or route through `requireAccount()` (template);
  4. run the app safely on a copy of real data (exact commands);
  5. the pre-commit check order;
  6. the common pitfalls: module copies under Turbopack, `globalThis` state, cwd, and the `@next/env` cache.

## Testing

- **Core unit tests:**
  - `withAccount` isolation across interleaved `await`s;
  - `currentAccount()` and `db()` throw with no scope;
  - two accounts write two files;
  - `closeAccountDb` closes only one;
  - sessions: create, validate, revoke, expire, and hash-only storage;
  - `findOrCreateAccount` normalises email and is idempotent;
  - legacy claim, decline and failure rollback, including the path rewrite;
  - per-account background: logging one account out stops only its loop, and stop waits for in-flight work;
  - the global apply slot serialises two accounts;
  - every event carries `accountId`;
  - per-account needs-you baselines.
- **Leak guards:**
  - Running each core module's public functions with no scope throws rather than silently opening a database. This is checked by a scope assertion inside `db()` plus a test.
  - A source-scan test checks that every `apps/web/app/**/page.tsx`, every route under `app/api/**` except auth and login, and every server action file calls `requireAccount()`, with a minimum file count so the scan can't pass vacuously.
- **e2e tests (two browser contexts against one server, `LOCAL_SIGNIN=1`):**
  - There is a test-only route to sign in as a named test account. It is enabled only when `LOCAL_SIGNIN=1` and the e2e flag `E2E_ACCOUNTS=1` are both set.
  - A and B each see only their own applications.
  - A logs out; A's old tab and Back show the login page.
  - B continues working.
- **Kept from before:** `core-on-electron`, the import boundary, the security scans, and the real-data comparison script (updated to compare `legacy app.db` against the claimed account DB).

## Rollout on the owner's machine

1. Upgrade. The legacy `data/app.db` stays in place, and the app shows the login page.
2. Sign in with LinkedIn or Google, then answer the claim prompt. "Yes" moves the data into the new account folder and keeps a backup.
3. The demo (`npm run demo`, :3100) sets `LOCAL_SIGNIN=1` and uses the guest account in `demo-data/`.

## Review focus

The inputs most likely to bite that no single task naturally exercises:
1. A request path that reaches `db()` before `requireAccount()` runs, for example a layout or a `generateMetadata`. The expectation: it throws, it never shows another account's data.
2. Background work that awaits outside `withAccount`, for example a `setTimeout` callback. The expectation: the tick re-enters its account's scope.
3. An email differing only in case or whitespace across LinkedIn and Google. The expectation: same account.
4. Logout while that account's auto-apply is mid-submit. The expectation: logout waits, the submit completes, then the database closes.
5. A server restart with live sessions. The expectation: the same people are still signed in and their background resumes.
