# Desktop programme, and Project 1: shared core — design

**Status:** approved in conversation on 2026-10-07; this document awaits written review.
**Supersedes:** the "M3: Electron packaging" line in `2026-10-06-auto-apply-engine-design.md`. Packaging is now Projects 2–5 below.

## Why

The user wants an installable desktop app that paying users eventually get. It should run the job-application automation without them stepping in, keep their data local, and use their own AI. The web app must keep working as it does today.

The user chose a native Electron UI that calls the app's logic directly, with no local web server inside the desktop app. They also want the design to account for the commercial risks from the start:
- liability for applications sent under the user's name
- AI costs
- support and debugging without leaking personal data

## Programme

Each project gets its own spec, plan and build, in this order:

| # | Project | Delivers | Depends on |
|---|---|---|---|
| 1 | **Shared core** (this spec) | All app logic in `packages/core`. The web app moves to `apps/web` with unchanged behaviour. | — |
| 2 | **Desktop app: auto-apply part** | See the detail below this table. | 1 |
| 3 | **Commercial safeguards** | See the detail below this table. | 1 (core parts), 2 (desktop parts) |
| 4 | **Desktop full parity** | Board, application detail, drafts, profile and resumes in the desktop app. | 2 |
| 5 | **Distribution and business** | Accounts, licensing and payments; signing and notarisation; auto-update; Windows; a hosted-AI tier. | 2–4 |

**Project 2 detail:** an Electron app with a native UI for:
- Needs you, Postings and Favorites
- Answers bank and Preferences
- First-run setup, with secrets stored in the macOS Keychain (`safeStorage`)
- A menu-bar app that keeps running when its window is closed, with Needs-you, applied and error notifications

Sign-in uses LinkedIn and Google through a short-lived loopback redirect on `127.0.0.1:3210`. The first build is an unsigned macOS `.dmg` for the owner's Mac only, and it starts with no data.

**Project 3 detail:**
- Accepting terms of service on first run
- Safe defaults locked on
- Per-site rate limits
- A local audit log of submissions
- Opt-in crash and error reporting that strips personal data

The rate limits and the audit log live in the core, so the web app benefits too.

Decisions already made for Projects 2–5, recorded here so they aren't re-asked:
- The first desktop build is for the owner only: unsigned, macOS, no auto-update.
- Closing the window keeps the engine running in the menu bar. macOS notifications fire for Needs-you items and submissions.
- The desktop app starts with no data; the owner re-imports resumes and reconnects Gmail. It never reads `job-hunt/data/`.
- Keep LinkedIn sign-in, on fixed port `3210`. The owner adds the `:3210` redirect URLs in the LinkedIn and Google consoles; the web app's `:3000` URLs stay.
- Secrets are entered on a setup screen and stored with `safeStorage`. Nothing secret goes in plain files or the app bundle.
- AI stays bring-your-own (Claude key, LM Studio, and Ollama later). A hosted-AI tier waits for Project 5.
- Electron 44 bundles Node 24.21. The core must run on it (see Testing).

## Project 1: shared core

### Goal

Move every piece of app logic out of the Next.js app into a workspace package that both the web app and the future desktop app import. The web app's behaviour, data, commands and tests stay exactly as they are.

### Layout

npm workspaces in the existing repo. Files move with `git mv` so their history is kept.

```
job-hunt/                       repo root. data/, .env and demo-data/ stay HERE and are never moved.
  package.json                  "workspaces": ["packages/*", "apps/*"]; root scripts forward to workspaces
  packages/core/                @workedup/core
    src/**                      today's lib/** except session.ts
    skills/                     the vendored ResumeSkills (MIT), moved from ./skills
    tests/**                    the unit, feature and security tests for core code, plus tests/fixtures
  apps/web/                     today's app/, components/, public/, instrumentation.ts, next.config.ts,
                                lib/session.ts, scripts/, e2e tests, vitest e2e config
  .github/workflows/ci.yml      updated paths, plus the core-on-electron job
```

- **Your data stays where it is.** `apps/web/next.config.ts`:
  - loads the root `.env` with `@next/env`'s `loadEnvConfig(<repo root>)`;
  - sets `process.env.JOB_HUNT_DATA ??= <repo root>/data`.

  Your real database, resumes, screenshots and secrets are used in place.
- **Root commands keep working.** `npm run dev | build | start | test | test:e2e | test:coverage | seed | demo | demo:fresh | live:dry` still run from the repo root and forward with `npm -w <workspace>`. The dev server stays on `:3000` and the demo on `:3100`.
- **What stays in the web app:**
  - `lib/session.ts`, which uses `next/headers`;
  - server actions (`app/actions.ts`, `app/engine-actions.ts`) and their `revalidatePath` calls;
  - pages, components and route handlers.
- **Turbopack.** `next.config.ts` sets `turbopack.root` to the repo root, so the workspace package is resolved and the stray-lockfile warning goes away. `transpilePackages: ["@workedup/core"]` lets Next compile the core's TypeScript source directly. The core has no build step of its own.
- **Server external packages.** `serverExternalPackages` keeps `pdf-parse`, `playwright` and `playwright-core`. The dependencies they belong to move to `packages/core/package.json`.

### Public surface

`packages/core/package.json` has an `exports` map of subpaths that mirror today's layout:
- `@workedup/core/db`, `/applications`, `/apply/engine`, `/engine/pipeline` and so on, one per module the web app imports today
- plus `@workedup/core/config` and `@workedup/core/events`

Anything not listed can't be imported from outside the core. Updating the web app is a mechanical rewrite of `@/lib/<x>` to `@workedup/core/<x>`.

### Configuration: `@workedup/core/config`

```ts
type SecretName =
  | "ANTHROPIC_API_KEY" | "ANTHROPIC_AUTH_TOKEN"
  | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET"
  | "LINKEDIN_CLIENT_ID" | "LINKEDIN_CLIENT_SECRET";

type SettingName =
  | "AI_PROVIDER" | "LMSTUDIO_URL" | "LMSTUDIO_MODEL" | "LMSTUDIO_CONTEXT"
  | "CLASSIFY_MODEL" | "WRITE_MODEL";

interface CoreConfig {
  dataDir: string;                       // required (see "Never guess the data folder")
  dbFile?: string;                       // default <dataDir>/app.db
  skillsDirs: string[];                  // searched in order
  resumeFolder: string | null;           // "Import from my Resumes folder"; null hides the button
  appUrl: string;                        // base for OAuth redirect URIs
  secrets: { get(name: SecretName): string | undefined };
  settings: { get(name: SettingName): string | undefined };
  flags: { headless: boolean; allowFileUrls: boolean; engineEnabled: boolean };
}

configureCore(partial: Partial<CoreConfig>): void;   // merges over the env-derived defaults
coreConfig(): Readonly<CoreConfig>;                    // resolved at call time
```

**Env-derived defaults.** These match today's behaviour exactly.

| Field | Default |
|---|---|
| `dataDir` | `JOB_HUNT_DATA` |
| `dbFile` | `JOB_HUNT_DB` |
| `skillsDirs` | `[<core>/skills, <repo>/../.claude/skills, <repo>/../.agents/skills]` |
| `resumeFolder` | `<repo>/..` |
| `appUrl` | `APP_URL ?? "http://localhost:3000"` |
| `secrets`, `settings` | read from `process.env` |
| `flags` | `APPLY_HEADLESS !== "0"`, `JOB_HUNT_ALLOW_FILE_URLS === "1"`, `AUTO_APPLY_ENABLED !== "0"` |

The `skillsDirs` default keeps the repo's own copy first, as today.

**Read at the moment of use.** Every place that reads a setting today, such as `lmstudio.ts` `BASE`, `LMSTUDIO_MODEL` and `CONTEXT`, `claude.ts` model names, and `gmail.ts` and `linkedin.ts` client IDs and redirect URIs, reads `coreConfig()` when it is called. Nothing is captured when the module loads. A setting changed in the desktop setup screen therefore takes effect without a restart.

**Never guess the data folder.** If neither `configureCore({ dataDir })` nor `JOB_HUNT_DATA` provides one, the first database access throws:

> `Core data folder not configured (set JOB_HUNT_DATA or call configureCore).`

Today the code silently falls back to `<cwd>/data`. After the move the working directory is `apps/web`, so that fallback would quietly create a new, empty database.

**Error messages name the setting, never its value.** A missing secret produces an error such as `GOOGLE_CLIENT_ID is not set`, without the value.

### Background work: `@workedup/core/background`

```ts
startBackground(opts: { inboxSync: boolean; engine: boolean }): BackgroundHandle;
stopBackground(): Promise<void>;
```

- These replace `startPoller` and `startEngine` and their timers held on `globalThis`. The intervals don't change: inbox sync uses the `poll_minutes` setting (minimum 2) with a 30 s backlog mode, and the engine runs every 15 minutes with its first tick after 60 s.
- Only one background handle exists per process. A second `startBackground` call returns the existing handle.
- `stopBackground()`:
  - cancels pending timers;
  - waits for the in-flight inbox sync and engine tick to finish, so a submit is never cut off;
  - starts nothing after it resolves.
- The engine is not started when `flags.engineEnabled` is false.
- `apps/web/instrumentation.ts` calls `startBackground({ inboxSync: true, engine: true })`, so web behaviour is unchanged.

### Events: `@workedup/core/events`

```ts
type CoreEvents = {
  "apply:outcome": { postingId: number; company: string; title: string; result: ApplyResult; reason: string };
  "needsYou:changed": { count: number };
  "sync:done": { classified: number; created: number; updated: number; remaining: number };
  "background:error": { source: "inboxSync" | "engine"; message: string };
};
coreEvents.on(name, listener); coreEvents.off(name, listener);
```

- `apply:outcome` is emitted from the engine's `finish`, for every result.
- `needsYou:changed` is emitted whenever the count of postings in `needs_you` or `check_manually` changes, after a run or after a user action.
- **Listeners are isolated.** They run inside try/catch, so a listener that throws is logged and ignored and can never affect the engine or sync.
- **Error text is sanitised.** `background:error.message` passes through a sanitiser that removes email addresses, phone numbers, URLs with query strings, and anything longer than 300 characters. It never contains form values or answer-bank values.
- The web app subscribes to nothing in Project 1.

### Lint boundary

ESLint `no-restricted-imports` applies to `packages/core/**`. It forbids:
- `next` and `next/*`
- `react`, `react-dom`
- `@/*`
- any path into `apps/`

The core must stay runnable in plain Node and in Electron.

## Testing

**The move must not change behaviour.**
- The full existing suite passes unchanged, apart from import paths:
  - 420 unit, feature and security tests, now under `packages/core/tests`;
  - 46 web e2e tests, under `apps/web/tests/e2e`. These cover HTTP security plus real-browser UI↔backend flows.
- Coverage thresholds apply per workspace and stay at today's levels: lines 80, functions 70, branches 70, statements 75.

**New tests.**
- `config`:
  - throws when there's no data folder;
  - `configureCore` overrides take precedence over env values;
  - a changed setting is seen without re-import;
  - secrets come from the provided source and not from `process.env` when overridden;
  - error messages name the key but not the value.
- `background`:
  - `stopBackground` waits for a slow in-flight engine tick, using a mocked `engineTick` that resolves later;
  - no tick starts after stop;
  - a second start returns the same handle;
  - with `engineEnabled: false` the engine never ticks.
- `events`:
  - the engine emits `apply:outcome` for each result kind;
  - `needsYou:changed` fires on a transition into and out of needs-you;
  - a throwing listener doesn't change the engine's outcome;
  - the sanitiser strips an email, a phone number and a long string.
- **Lint boundary:** a fixture file in core that imports `next/cache` must make `npm run lint` fail. Assert this by running ESLint on that fixture in a test.

**Electron compatibility.** A CI job named `core-on-electron`:
- installs `electron@44`;
- runs `ELECTRON_RUN_AS_NODE=1 npx electron ./node_modules/vitest/vitest.mjs run --project core`.

This proves `node:sqlite` and the rest of the core work on Electron's Node 24 before Project 2 starts. If something fails there, the fix goes into the core in this project. Typical causes are a Node 26-only API, or `DatabaseSync` options missing in Node 24.

**Real-data check on the owner's Mac.** This is a manual step in the plan's last task:
1. Copy `data/app.db` with `VACUUM INTO` to a temporary folder.
2. Run the restructured web app on that copy.
3. Check that the counts of applications, postings, drafts and emails, and the Board page, match the old layout run against the same copy.

The real `data/` is never written during this check.

**CI.**
- `verify` and `security` run across all workspaces.
- The upload paths for `coverage/lcov.info` become per-workspace.
- `sonar-project.properties` sources become `packages/core/src` and `apps/web/{app,components,lib,instrumentation.ts}`.

## Error handling summary

| Situation | Behaviour |
|---|---|
| No data folder configured | Throw a clear error on first database access. Never create a database anywhere else. |
| Missing secret or setting | Each feature reports "not connected", as it does today, and the error names the key without its value. |
| Event listener throws | Log it and ignore it. Engine and sync are unaffected. |
| `stopBackground` during a submit | Wait for the run to finish, so the `submitting` → outcome trail stays intact. |
| Core imported in Electron's Node and something is missing | Caught by the `core-on-electron` CI job. Fixed in core. |

## Out of scope for Project 1

- Any Electron code, desktop UI, Keychain or menu bar (Project 2).
- Terms of service, rate limits, audit log and crash reporting (Project 3). Project 1 only adds the events and config seams they will use.
- Any change to web UI behaviour, data schema or engine logic.

## Success criteria

1. `npm run dev` on `:3000` shows your real data exactly as before. The demo still runs on `:3100` with `npm run demo`.
2. All existing tests pass, the new tests pass, coverage meets the thresholds, and `verify`, `security` and `core-on-electron` are green on the PR.
3. `packages/core` has no imports of `next`, `react` or anything in `apps/`, and the lint check enforces it.
4. In the real-data check on a copy, the counts and the Board page match.

### P2 carry-forwards (from the P1 final review)

- (a) **Package exports:** the `"./*"` wildcard in the `packages/core` exports exposes internals, and `./testing/*` ships test helpers. Replace them with an explicit list before P2 imports the core.
- (b) **Runtime and paths:** the core is TS source with extensionless imports, so it only runs through a transformer. P2 bundles the core (electron-vite or esbuild) and always passes `dataDir`, `skillsDirs` and `resumeFolder` explicitly, because the `import.meta.url` defaults are not valid in a bundled or CJS main process.
- (c) **Background stop and start:** `stopBackground` waits for a whole engine tick, which can take minutes. Add an abort signal that is checked between postings, never mid-submit. A second `startBackground` with different options is ignored.
- (d) **Apply outcome text:** `apply:outcome.reason` is not sanitised. Run it through `sanitizeError` before showing it in an OS notification.
- (e) **Lint boundary:** it does not catch dynamic `import()` or `require`.
- (f) **Database file after open:** `configureCore({ dbFile })` after the DB is open is not guarded.
- (g) **Timers:** background timers are not `unref`'d.
- (h) **Order of calls:** call `configureCore` before `startBackground`, or the first needs-you transition becomes the baseline.
- (i) **Core-to-web dependency:** `packages/core/tests/snapshot.test` reads `apps/web/scripts/live-dry-run.ts`. Move it to the web tests so the core project doesn't depend on a web file.
- **Status (2026-10-10, branch `chore/p2-prep`):**
  - (a) **Done.** `packages/core/package.json` lists every subpath, and only `./testing/seed` ships from `tests/` (for `npm run seed` and the demo). It is guarded by `apps/web/tests/core-exports.test.ts`.
  - (b) **Proven.** `packages/core/tests/bundle.test.ts` bundles the core to CommonJS with esbuild and runs it with explicit `dataDir`, `skillsDirs` and `resumeFolder`, on Electron's Node in the `core-on-electron` job. A bundle left on the path defaults now throws "pass skillsDirs and resumeFolder to configureCore". The Electron build config itself is P2.
  - (c) **Done in multi-account.**
    - Signing out wakes the polite pause.
    - Matching, favorites, the inbox batch and the apply queue check `accountStopping` between items, never mid-submit.
    - `lifecycle.startAccount` is the only caller, always with the same options.
  - (d) **Done.** The `apply:outcome` event carries `sanitizeError(reason)`. The stored reason is unchanged.
  - (e) **Done.** `no-restricted-syntax` rejects `import()` and `require()` of Next.js, React, `@/` and the web app. Guarded by `apps/web/tests/lint-boundary.test.ts`.
  - (f) **Obsolete.** Multi-account removed `dbFile`. `dataDir` already refuses to change once the database is open.
  - (g) **Done.** The background loop's default timers are unref'd. The session sweep and the polite pause already were.
  - (h) **Still a host rule for P2:** call `configureCore` before `startAccount` or `resumeActiveAccounts`. A failed baseline is logged and only records the first change.
  - (i) **Done.** The live-dry-run script check moved to `apps/web/tests/live-dry-run.test.ts`.
