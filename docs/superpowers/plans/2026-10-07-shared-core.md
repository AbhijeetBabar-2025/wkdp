# Shared Core (Project 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move all app logic from `lib/` into an npm-workspace package `@workedup/core`, and move the Next app into `apps/web`. Behaviour, data, commands and tests stay unchanged. Add the seams the desktop app needs: runtime config, start/stop background work, and typed events.

**Architecture:** npm workspaces in the existing repo.
- `packages/core` is plain TypeScript with no build step. Next compiles it via `transpilePackages`.
- `apps/web` is today's Next 16 app.
- Real `data/`, `.env` and `demo-data/` stay at the repo root. The web app points the core at them explicitly.
- A lint boundary keeps `next` and `react` out of the core.
- A CI job proves the core runs on Electron 44's Node 24.

**Tech Stack:** Node 26 (dev) and Node 24.21 (Electron 44), npm workspaces, Next.js 16.3 (Turbopack), TypeScript, `node:sqlite`, vitest 5 (projects), Playwright, ESLint 9 flat config, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-10-07-desktop-programme-and-shared-core-design.md`

## Global Constraints

- The repo root keeps `data/`, `.env`, `demo-data/`, `.github/`, `docs/`, `infra/`, `README.md`, `AGENTS.md` and `CLAUDE.md`. Never move, read-write or delete `data/` or `.env`. They hold the user's real data and secrets.
- Move files with `git mv` only, so history is kept.
- Package names: `@workedup/core` (in `packages/core`) and `@workedup/web` (in `apps/web`).
- Root commands keep working from the repo root: `npm run dev | build | start | lint | typecheck | test | test:coverage | test:e2e | test:e2e:run | seed | demo | demo:fresh | live:dry`.
- Ports: dev `:3000`, demo `:3100`, e2e `:3123`. Never start, stop or kill anything on `:3000` or `:3100`. Never use `pkill` or `killall`; kill only PIDs you started.
- `packages/core/**` must not import `next`, `next/*`, `react`, `react-dom`, `@/*`, or anything under `apps/`.
- The core never guesses the data folder. With no `configureCore({ dataDir })` and no `JOB_HUNT_DATA`, it throws `Core data folder not configured (set JOB_HUNT_DATA or call configureCore).`
- Error messages name a setting or secret but never include its value.
- Coverage thresholds stay at lines 80, functions 70, branches 70, statements 75. They are measured over `packages/core/src/**`, excluding `claude.ts` and `browser/driver.ts`, as today.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never commit `data/`, `.env`, `demo-data/`, `coverage/`, `.next/` or `.next-demo/`.
- Tests never hit the network and never submit anything.
- Before writing Next code, read the relevant guide in `node_modules/next/dist/docs/`. This Next version differs from training data.

## Review Focus

1. **Running from `apps/web`.** The working directory becomes `apps/web` (`npm -w` sets it), so every cwd-relative default would point inside `apps/web`. The real DB, skills, resume folder, `.env` and `demo-data/` must still resolve at the repo root.
   - Task 2: tests for `repoRoot()`, plus a read-only smoke check that `npm run dev` serves real data.
   - Task 3: tests for the config defaults (skills, resume folder).
   - Task 8: the comparison against a copy of the real database.
2. **Opening the database before it is configured.** If something opens the DB before configuration, it would bind to the wrong folder for the life of the process. `configureCore({ dataDir })` after the DB is open must throw instead of being silently ignored. Task 3 tests this.
3. **Changing the AI key or LM Studio settings while the app is running.** The next AI call must use the new value without a restart. This includes the Anthropic client built with the old key. Task 3 tests this.
4. **Quitting or pausing during a submit.** It must not cut the submit off, and no new tick may start afterwards. Task 4 tests this.
5. **Event listeners.** A listener that throws, or error text containing personal data, must not affect the engine or leak. Task 5 tests this.

---

### Task 1: Create `packages/core` and move `lib/`, skills and the core tests into it

The web app stays at the repo root for this task. It imports `@workedup/core/*`, so the tree is green at the end.

**Files:**
- Move: `lib/**` (except `lib/session.ts`) to `packages/core/src/**`
- Move: `skills/` to `packages/core/skills/`
- Move: all of `tests/**` except `tests/e2e/**`, `tests/engine/actions.test.ts` and the web-only parts of `tests/security.test.ts` to `packages/core/tests/**`. Fixtures and helpers go with them.
- Move: `lib/session.ts` stays in place for now. Task 2 moves it.
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/vitest.config.mts`
- Create: `tests/web/security-web.test.ts`. These are the web-only checks split out of `tests/security.test.ts`, and they stay at the root until Task 2.
- Modify: the root `package.json` (workspaces, dependencies), `vitest.config.mts` (projects), `tsconfig.json`, `next.config.ts`, every `@/lib/...` import in `app/`, `components/`, `instrumentation.ts`, `scripts/`, `tests/e2e/`, `tests/engine/actions.test.ts`

**Interfaces:**
- Produces: the importable subpaths `@workedup/core/<path>`. Each one mirrors the old `lib/<path>`; for example `@workedup/core/apply/engine` replaces `lib/apply/engine`.
- Produces: `@workedup/core/testing/seed` and `@workedup/core/testing/browser`, which are `tests/helpers/*` re-exposed for web scripts and e2e tests.

- [ ] **Step 1: Record the baseline**

Run: `npm test 2>&1 | grep -E "Test Files|Tests "` and `npm run test:e2e 2>&1 | grep -E "Test Files|Tests "`

Expected: `420 passed` for unit tests and `46 passed` for e2e. Write both numbers in your report. The same totals must pass at the end of Task 2.

- [ ] **Step 2: Move the files**

```bash
mkdir -p packages/core
git mv skills packages/core/skills
mkdir -p packages/core/src
for f in $(git ls-files lib | grep -v '^lib/session.ts$'); do
  dest="packages/core/src/${f#lib/}"; mkdir -p "$(dirname "$dest")"; git mv "$f" "$dest"
done
mkdir -p packages/core/tests
for f in $(git ls-files tests | grep -vE '^tests/(e2e/|engine/actions\.test\.ts$)'); do
  dest="packages/core/tests/${f#tests/}"; mkdir -p "$(dirname "$dest")"; git mv "$f" "$dest"
done
```

- [ ] **Step 3: Create `packages/core/package.json`**

```json
{
  "name": "@workedup/core",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    "./config": "./src/config.ts",
    "./events": "./src/events.ts",
    "./background": "./src/background.ts",
    "./testing/seed": "./tests/helpers/seed.ts",
    "./testing/browser": "./tests/helpers/browser.ts",
    "./*": "./src/*.ts"
  },
  "dependencies": {
    "@anthropic-ai/sdk": "^0.131.0",
    "googleapis": "^183.0.0",
    "mammoth": "^1.13.0",
    "pdf-parse": "^2.4.5",
    "playwright": "^1.63.0",
    "zod": "^4.6.5"
  }
}
```

Copy the exact version ranges from the current root `package.json`. The `./config`, `./events` and `./background` entries point at files created in Tasks 3–5. Until then they are only declared and nothing imports them.

- [ ] **Step 4: Root `package.json`**

Add `"workspaces": ["packages/*"]`, which becomes `["packages/*", "apps/*"]` in Task 2. Remove the six dependencies above from the root `dependencies`. Add `"@workedup/core": "*"`. Then run `npm install` and confirm that `node_modules/@workedup/core` is a symlink to `packages/core`.

- [ ] **Step 5: Core `tsconfig.json` and vitest project**

`packages/core/tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022", "lib": ["ES2023"], "module": "esnext", "moduleResolution": "bundler",
    "strict": true, "noEmit": true, "skipLibCheck": true, "esModuleInterop": true,
    "resolveJsonModule": true, "isolatedModules": true, "types": ["node"]
  },
  "include": ["src/**/*.ts", "tests/**/*.ts", "*.mts"]
}
```
Note: `dom` is not in `lib`. If a file under `src/apply/dom.ts` or `src/apply/adapters.ts` needs DOM types for code passed to `page.evaluate`, add `"DOM"` to `lib` and say so in your report. Do not add `jsx`.

`packages/core/vitest.config.mts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { name: "core", include: ["tests/**/*.test.ts"], root: import.meta.dirname },
});
```

Temporary root-level web project, `vitest.web.config.mts`. Task 2 deletes it:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: { name: "web", include: ["tests/web/**/*.test.ts", "tests/engine/actions.test.ts"] },
});
```

Root `vitest.config.mts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/core", "./vitest.web.config.mts"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: ["packages/core/src/**/*.ts"],
      exclude: ["packages/core/src/claude.ts", "packages/core/src/browser/driver.ts"],
      thresholds: { lines: 80, functions: 70, branches: 70, statements: 75 },
    },
  },
});
```

- [ ] **Step 6: Fix imports inside the moved tests**

The moved tests import `../lib/x` or `../../lib/x`. Rewrite these to point at `src`. The same rewrite applies to `vi.mock("../lib/...")` and `vi.mock("../../lib/...")` paths.

```bash
cd packages/core/tests
grep -rl '\.\./lib/' . | xargs sed -i '' -E 's#\.\./\.\./lib/#../../src/#g; s#\.\./lib/#../src/#g'
cd -
```

Check with `grep -rn "lib/" packages/core/tests | grep -v fixtures`. Only string literals that mention `lib/` should remain. Then fix the static file scans in `packages/core/tests/security.test.ts`. They read paths such as `lib/drafts.ts` relative to the cwd. Make them relative to the core package:
- `const CORE = path.resolve(import.meta.dirname, "..")`
- `fs.readFileSync(path.join(CORE, "src/drafts.ts"), "utf8")`
- the expected caller list becomes `["src/drafts.ts", "src/gmail.ts"]`

- [ ] **Step 7: Split the web-only checks out of the core security test**

From `packages/core/tests/security.test.ts`, move these into a new `tests/web/security-web.test.ts` at the root:
- the `sign` / `unsign` (session) cases
- the `Markdown` component rendering case
- the `vi.mock("next/headers")`
- the `app/engine-actions.ts` "never calls applyPosting" scan
- the "every server action checks the session first" scan

Copy them verbatim, with imports from `@/lib/session`, `@/components/Markdown` and `node:fs`. Delete them from the core file, along with its `react`, `react-dom/server` and `next/headers` imports. The core file must import nothing from `next` or `react` afterwards.

- [ ] **Step 8: Point the web app at the core**

```bash
grep -rl '@/lib/' app components instrumentation.ts scripts tests | xargs sed -i '' -E 's#@/lib/session#@@KEEP@@#g; s#@/lib/#@workedup/core/#g; s#@@KEEP@@#@/lib/session#g'
grep -rl '\.\./lib/' scripts | xargs sed -i '' -E 's#\.\./lib/#@workedup/core/#g'
grep -rl 'tests/helpers/' scripts tests/e2e | xargs sed -i '' -E 's#(\.\./)+tests/helpers/(seed|browser)#@workedup/core/testing/\2#g; s#\.\./helpers/(seed|browser)#@workedup/core/testing/\1#g'
```

Also apply these targeted edits:
- In `tests/engine/actions.test.ts`, change mock paths such as `vi.mock("../../lib/...")` to `@workedup/core/...`. Its `../../app/engine-actions` import stays unchanged.
- In `scripts/demo.ts`, the fixtures path becomes `path.join(process.cwd(), "packages/core/tests/fixtures/forms", file)`. Task 2 makes this cwd-independent.
- The core keeps its internal relative imports (`./db`, `../db`). Do not rewrite those.

- [ ] **Step 9: Make Next compile the workspace package**

In `next.config.ts`, add `transpilePackages: ["@workedup/core"]` and `turbopack: { root: import.meta.dirname }`.

Before writing this, read `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/transpilePackages.md` and the `turbopack.md` file in the same folder. If `import.meta.dirname` is not supported in `next.config.ts`, use `path.resolve(".")` and note it in the report.

Keep `serverExternalPackages` unchanged.

- [ ] **Step 10: Verify, then commit**

Run: `npx next typegen && npx tsc --noEmit && npx tsc --noEmit -p packages/core && npm run lint && npm test && npm run test:e2e`

Expected: the same totals as Step 1, with tests split across the `core` and `web` projects, and the build succeeds.

Then confirm that the dev server would still find the real data. The cwd is still the repo root in this task, so `JOB_HUNT_DATA` is unchanged. Run `node -e "console.log(require('fs').existsSync('data/app.db'))"` and expect `true` (read-only check).

```bash
git add -A packages/core package.json package-lock.json vitest.config.mts vitest.web.config.mts tsconfig.json next.config.ts app components instrumentation.ts scripts tests
git commit -m "refactor: move lib/, skills and core tests into packages/core (@workedup/core)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

Before committing, check `git status` and make sure `data/`, `.env` and `demo-data/` are not staged.

---

### Task 2: Move the Next app into `apps/web`, with root commands and root data unchanged

**Files:**
- Move: `app/`, `components/`, `public/` (if it exists), `instrumentation.ts`, `next.config.ts`, `postcss.config.mjs`, `next-env.d.ts` (if tracked), `scripts/`, `lib/session.ts` to `apps/web/lib/session.ts`, `tests/e2e/` to `apps/web/tests/e2e/`, `tests/engine/actions.test.ts` to `apps/web/tests/actions.test.ts`, `tests/web/security-web.test.ts` to `apps/web/tests/security-web.test.ts`, `vitest.e2e.config.mts` to `apps/web/vitest.e2e.config.mts`, `eslint.config.mjs` (it stays at the root; see Step 4)
- Create: `apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/vitest.config.mts`, `apps/web/lib/root.ts`
- Modify: the root `package.json` (workspaces, scripts, dependencies), root `vitest.config.mts`, root `tsconfig.json`, `apps/web/next.config.ts`, `apps/web/instrumentation.ts`, `apps/web/scripts/{seed,demo,live-dry-run}.ts`, `apps/web/tests/e2e/global-setup.ts`

**Interfaces:**
- Consumes: `@workedup/core/*` (Task 1).
- Produces: `repoRoot(): string` from `apps/web/lib/root.ts`. It walks up from `process.cwd()` to the first `package.json` that has a `workspaces` field, and throws `Repo root not found from <cwd>` if there is none.

- [ ] **Step 1: Write the failing test for `repoRoot`**

`apps/web/tests/root.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { repoRoot } from "../lib/root";

describe("repoRoot", () => {
  it("finds the workspace root from apps/web", () => {
    const root = repoRoot(path.resolve(import.meta.dirname, ".."));
    expect(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).workspaces).toBeTruthy();
    expect(fs.existsSync(path.join(root, "packages/core/package.json"))).toBe(true);
  });
  it("throws outside the repo", () => {
    expect(() => repoRoot(fs.mkdtempSync(path.join(os.tmpdir(), "jh-root-")))).toThrow(/Repo root not found/);
  });
});
```

- [ ] **Step 2: Move the files**

```bash
mkdir -p apps/web/lib apps/web/tests
for p in app components instrumentation.ts next.config.ts postcss.config.mjs scripts vitest.e2e.config.mts; do [ -e "$p" ] && git mv "$p" "apps/web/$p"; done
[ -e public ] && git mv public apps/web/public
git ls-files --error-unmatch next-env.d.ts >/dev/null 2>&1 && git mv next-env.d.ts apps/web/next-env.d.ts
git mv lib/session.ts apps/web/lib/session.ts
git mv tests/e2e apps/web/tests/e2e
git mv tests/engine/actions.test.ts apps/web/tests/actions.test.ts
git mv tests/web/security-web.test.ts apps/web/tests/security-web.test.ts
```

After this, `lib/` and `tests/` at the root should be empty. Remove any leftover empty folders.

- [ ] **Step 3: Create `apps/web/lib/root.ts`**

```ts
import fs from "node:fs";
import path from "node:path";

/** The npm-workspaces root (where data/, .env and demo-data/ live), found by walking up from `from`. */
export function repoRoot(from: string = process.cwd()): string {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    const pkg = path.join(dir, "package.json");
    if (fs.existsSync(pkg) && JSON.parse(fs.readFileSync(pkg, "utf8")).workspaces) return dir;
    if (path.dirname(dir) === dir) throw new Error(`Repo root not found from ${from}`);
  }
}
```

- [ ] **Step 4: Packages and configs**

`apps/web/package.json`:
```json
{
  "name": "@workedup/web",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "test:e2e:run": "vitest run -c vitest.e2e.config.mts",
    "seed": "tsx scripts/seed.ts",
    "live:dry": "tsx scripts/live-dry-run.ts",
    "demo": "tsx scripts/demo.ts",
    "demo:fresh": "tsx scripts/demo.ts --fresh"
  },
  "dependencies": {
    "@workedup/core": "*",
    "next": "16.3.8",
    "react": "19.2.8",
    "react-dom": "19.2.8",
    "react-markdown": "^10.1.0",
    "remark-gfm": "^4.0.1"
  },
  "devDependencies": {
    "@tailwindcss/postcss": "^4",
    "tailwindcss": "^4"
  }
}
```
Copy the exact versions from the root `package.json`. Remove these dependencies from the root. Dev tooling stays at the root: TypeScript, ESLint, vitest, coverage, tsx, `@types/*` and `eslint-config-next`.

Set the root `package.json` `"workspaces"` to `["packages/*", "apps/*"]`, then set the root scripts:
```json
"dev": "npm -w @workedup/web run dev",
"build": "npm -w @workedup/web run build",
"start": "npm -w @workedup/web run start",
"lint": "eslint",
"typecheck": "npm -w @workedup/web exec next typegen && tsc --noEmit -p apps/web && tsc --noEmit -p packages/core",
"test": "vitest run",
"test:coverage": "vitest run --coverage",
"test:e2e:run": "npm -w @workedup/web run test:e2e:run",
"test:e2e": "npm run build && npm run test:e2e:run",
"test:all": "npm test && npm run test:e2e",
"seed": "npm -w @workedup/web run seed --",
"live:dry": "npm -w @workedup/web run live:dry --",
"demo": "npm -w @workedup/web run demo",
"demo:fresh": "npm -w @workedup/web run demo:fresh"
```

`apps/web/tsconfig.json` is the current root `tsconfig.json`, moved and unchanged, so `paths` `@/*` maps to `./*` (now `apps/web`). Replace the root `tsconfig.json` with:
```json
{ "files": [], "references": [] }
```
Root type-checking now goes through `npm run typecheck`.

`apps/web/vitest.config.mts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: { name: "web", root: import.meta.dirname, include: ["tests/*.test.ts"] },
});
```

Root `vitest.config.mts`: set `projects: ["packages/core", "apps/web"]` and keep the `coverage` block from Task 1. Delete `vitest.web.config.mts` with `git rm`.

`eslint.config.mjs` stays at the root. Add `"**/.next/**"`, `"**/.next-demo/**"` and `"**/coverage/**"` to `globalIgnores`. If `eslint-config-next` needs to know where the Next app is, set `settings: { next: { rootDir: "apps/web" } }` in a config object scoped to `files: ["apps/web/**"]`. Read the plugin's README in `node_modules/@next/eslint-plugin-next` first.

- [ ] **Step 5: `apps/web/next.config.ts` loads the root `.env` and finds the real data**

At the top of `apps/web/next.config.ts`:
```ts
import path from "node:path";
import { loadEnvConfig } from "@next/env";
import { repoRoot } from "./lib/root";

const ROOT = repoRoot(import.meta.dirname);
// Secrets and settings live in the repo-root .env, not in apps/web.
loadEnvConfig(ROOT);
```
Set `turbopack: { root: ROOT }` and keep `transpilePackages`, `serverExternalPackages`, `headers`, the `NEXT_DIST_DIR` distDir and `poweredByHeader`.

Read `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/turbopack.md` for `root`. If `import.meta.dirname` is undefined in the config, use `repoRoot()`, which starts from the cwd, `apps/web`.

- [ ] **Step 6: `apps/web/instrumentation.ts` configures the data folder explicitly**

Task 3 adds `configureCore`. Until then, set the environment variable the core reads today:
```ts
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const path = await import("node:path");
    const { loadEnvConfig } = await import("@next/env");
    const { repoRoot } = await import("./lib/root");
    const root = repoRoot();
    loadEnvConfig(root);
    // Real data lives at <repo>/data; e2e and demo pass their own JOB_HUNT_DATA.
    process.env.JOB_HUNT_DATA ??= path.join(root, "data");
    const { startPoller, startEngine } = await import("@workedup/core/poller");
    startPoller();
    startEngine();
  }
}
```

Watch for this: `lib/db.ts` (now `packages/core/src/db.ts`) reads `JOB_HUNT_DATA` at module load. `instrumentation.register` must set it before anything imports the core. That's why every import above is dynamic and comes after the assignment. Task 3 removes this fragility.

- [ ] **Step 7: Make the scripts use the repo root instead of the cwd**

In `apps/web/scripts/seed.ts`, `demo.ts` and `live-dry-run.ts`, add `import { repoRoot } from "../lib/root";` and `const ROOT = repoRoot();`. Then make these replacements:
- In `seed.ts`, `path.join(process.cwd(), "data")` becomes `path.join(ROOT, "data")`.
- In `demo.ts`, `path.join(process.cwd(), "demo-data")` becomes `path.join(ROOT, "demo-data")`. The fixtures path becomes `path.join(ROOT, "packages/core/tests/fixtures/forms", file)`.
- In `live-dry-run.ts`, every `"data/..."` relative path becomes `path.join(ROOT, "data", ...)`.

Each script must set `process.env.JOB_HUNT_DATA` before its first dynamic `import("@workedup/core/...")`. They already use dynamic imports after setting it, so keep that order.

- [ ] **Step 8: e2e setup**

In `apps/web/tests/e2e/global-setup.ts`, update the imports to `@workedup/core/testing/seed` and `@workedup/core/db`. Spawn `npx next start` with `cwd: path.resolve(import.meta.dirname, "../..")`, which is `apps/web`. The `.next/BUILD_ID` check uses the same directory.

The UI-flow tests that load fixture forms use `@workedup/core/testing/browser`.

- [ ] **Step 9: Verify**

Run:
```bash
npm install
npm run typecheck && npm run lint && npm test && npm run test:coverage && npm run test:e2e
```
Expected: the same totals as the Task 1 Step 1 baseline plus the 2 new `repoRoot` tests, coverage thresholds met, and the build succeeds.

Then check, read-only, that the real data still resolves:
1. Start `PORT=3210 npm run dev -- -p 3210` in the background. Use :3210 so you don't touch :3000.
2. Run `curl -s localhost:3210/login -o /dev/null -w "%{http_code}"`. Expect `200`.
3. Run `ls data/app.db` and confirm the file's mtime did not change during this check. Use `stat -f %m data/app.db` before and after; any change means something wrote to it. Note: opening the DB in WAL mode can touch `-wal` and `-shm` files. Only compare `app.db` itself and report what you see.
4. Kill only the PID you started.

- [ ] **Step 10: Commit**

```bash
git add -A apps package.json package-lock.json vitest.config.mts tsconfig.json eslint.config.mjs
git status --short   # data/, .env, demo-data/ must not appear
git commit -m "refactor: move the Next app into apps/web; root commands, data/ and .env unchanged

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: `@workedup/core/config` — runtime config, read at the moment of use, that never guesses the data folder

**Files:**
- Create: `packages/core/src/config.ts`, `packages/core/tests/config.test.ts`
- Modify: these files in `packages/core/src/`:
  - `db.ts`: replace `DATA_DIR` with `dataDir()`, keeping the guard
  - `resumes.ts`: `RESUME_DIR` and `SOURCE_FOLDER` become functions
  - `skills.ts`: `SKILL_DIRS` comes from config
  - `claude.ts`: models and the client key come from config
  - `lmstudio.ts`: `BASE`, `LMSTUDIO_MODEL` and `CONTEXT` become functions
  - `llm.ts`
  - `gmail.ts` and `linkedin.ts`: client IDs, secrets and `appUrl`
  - `apply/engine.ts`: `SCREENSHOT_DIR` and `WORK_DIR` become functions; also the file-URL flag
  - `browser/driver.ts`: `dataDir()` and the `headless` flag
  - `poller.ts`: the `engineEnabled` flag
- Modify: every importer of `DATA_DIR`, `SCREENSHOT_DIR`, `SOURCE_FOLDER`, `LMSTUDIO_MODEL`, `CLASSIFY_MODEL` or `WRITE_MODEL`. Grep for each name across `packages/core` and `apps/web`.
- Modify: `apps/web/instrumentation.ts` to call `configureCore` and drop the `JOB_HUNT_DATA` hack.

**Interfaces:**
- Produces:

```ts
export type SecretName = "ANTHROPIC_API_KEY" | "ANTHROPIC_AUTH_TOKEN" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "LINKEDIN_CLIENT_ID" | "LINKEDIN_CLIENT_SECRET";
export type SettingName = "AI_PROVIDER" | "LMSTUDIO_URL" | "LMSTUDIO_MODEL" | "LMSTUDIO_CONTEXT" | "CLASSIFY_MODEL" | "WRITE_MODEL";
export interface CoreConfig {
  dataDir: string; dbFile?: string; skillsDirs: string[]; resumeFolder: string | null; appUrl: string;
  secrets: { get(name: SecretName): string | undefined };
  settings: { get(name: SettingName): string | undefined };
  flags: { headless: boolean; allowFileUrls: boolean; engineEnabled: boolean };
}
export function configureCore(partial: Partial<CoreConfig>): void;
export function coreConfig(): Readonly<CoreConfig>;   // throws the data-folder error only when dataDir is read
export function dataDir(): string;                     // coreConfig().dataDir, with the guard
export function secret(name: SecretName): string | undefined;
export function setting(name: SettingName): string | undefined;
export function resetCoreConfigForTests(): void;
```
- Produces: `screenshotDir(): string` from `apply/engine.ts`, replacing `SCREENSHOT_DIR`; `sourceFolder(): string | null` from `resumes.ts`, replacing `SOURCE_FOLDER`; `lmstudioModel(): string` from `lmstudio.ts`; `classifyModel()` and `writeModel()` from `claude.ts`.

- [ ] **Step 1: Write the failing tests**

`packages/core/tests/config.test.ts`:
```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureCore, coreConfig, dataDir, resetCoreConfigForTests, secret, setting } from "../src/config";

afterEach(() => { resetCoreConfigForTests(); vi.unstubAllEnvs(); });

describe("core config", () => {
  it("never guesses the data folder", () => {
    vi.stubEnv("JOB_HUNT_DATA", "");
    expect(() => dataDir()).toThrow("Core data folder not configured (set JOB_HUNT_DATA or call configureCore).");
  });
  it("uses JOB_HUNT_DATA when not configured, configureCore when given", () => {
    vi.stubEnv("JOB_HUNT_DATA", "/tmp/from-env");
    expect(dataDir()).toBe("/tmp/from-env");
    configureCore({ dataDir: "/tmp/from-config" });
    expect(dataDir()).toBe("/tmp/from-config");
  });
  it("reads settings at call time (no restart needed)", () => {
    vi.stubEnv("LMSTUDIO_MODEL", "a");
    expect(setting("LMSTUDIO_MODEL")).toBe("a");
    vi.stubEnv("LMSTUDIO_MODEL", "b");
    expect(setting("LMSTUDIO_MODEL")).toBe("b");
    configureCore({ settings: { get: (n) => (n === "LMSTUDIO_MODEL" ? "c" : undefined) } });
    expect(setting("LMSTUDIO_MODEL")).toBe("c");
  });
  it("secrets come from the configured source, not process.env, when overridden", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "env-key");
    configureCore({ secrets: { get: () => undefined } });
    expect(secret("ANTHROPIC_API_KEY")).toBeUndefined();
  });
  it("defaults match today's behaviour", () => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("APPLY_HEADLESS", "0");
    vi.stubEnv("AUTO_APPLY_ENABLED", "0");
    const c = coreConfig();
    expect(c.appUrl).toBe("http://localhost:3000");
    expect(c.flags).toEqual({ headless: false, allowFileUrls: false, engineEnabled: false });
    expect(c.skillsDirs[0]).toBe(path.resolve(import.meta.dirname, "../skills"));
    expect(c.resumeFolder).toBe(path.resolve(import.meta.dirname, "../../../.."));
  });
  it("refuses to move the data folder after the database is open", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-cfg-"));
    configureCore({ dataDir: dir });
    const { db } = await import("../src/db");
    db();
    expect(() => configureCore({ dataDir: dir + "-other" })).toThrow(/already open/);
    expect(() => configureCore({ dataDir: dir })).not.toThrow();
  });
});

describe("modules read config when called", () => {
  afterEach(() => { resetCoreConfigForTests(); vi.unstubAllEnvs(); });
  it("lmstudio model and URL change without re-import", async () => {
    const { lmstudioModel, lmstudioConfigured } = await import("../src/lmstudio");
    configureCore({ settings: { get: (n) => ({ LMSTUDIO_MODEL: "m1", LMSTUDIO_URL: "http://x:1/v1" } as Record<string, string>)[n] } });
    expect(lmstudioModel()).toBe("m1");
    expect(lmstudioConfigured()).toBe(true);
    configureCore({ settings: { get: () => undefined } });
    expect(lmstudioModel()).toBe("qwen2.5-14b-instruct");
    expect(lmstudioConfigured()).toBe(false);
  });
  it("the Anthropic client is rebuilt when the key changes", async () => {
    const { claude } = await import("../src/claude");
    configureCore({ secrets: { get: (n) => (n === "ANTHROPIC_API_KEY" ? "k1" : undefined) } });
    const a = claude();
    configureCore({ secrets: { get: (n) => (n === "ANTHROPIC_API_KEY" ? "k2" : undefined) } });
    expect(claude()).not.toBe(a);
    expect(claude()).toBe(claude());
  });
  it("oauth redirect URIs follow appUrl", async () => {
    const { linkedinAuthUrl } = await import("../src/linkedin");
    configureCore({ appUrl: "http://localhost:3210", secrets: { get: (n) => (n === "LINKEDIN_CLIENT_ID" ? "id" : "s") } });
    expect(decodeURIComponent(linkedinAuthUrl("st"))).toContain("http://localhost:3210/api/auth/linkedin/callback");
  });
  it("missing-secret errors name the key, never a value", async () => {
    configureCore({ secrets: { get: () => undefined } });
    const { requireSecret } = await import("../src/config");
    expect(() => requireSecret("GOOGLE_CLIENT_ID")).toThrow("GOOGLE_CLIENT_ID is not set");
  });
});
```

Also add `export function requireSecret(name: SecretName): string;` to the interface. It throws `` `${name} is not set` ``.

The "refuses to move the data folder" test opens a real DB in a temp folder, so it must not share a process with other DB tests that rely on a different folder. Put it in its own file, `packages/core/tests/config-db.test.ts`. Vitest isolates files by default.

- [ ] **Step 2: Run to confirm the tests fail**

Run: `npx vitest run --project core packages/core/tests/config.test.ts packages/core/tests/config-db.test.ts`
Expected: they fail because `../src/config` doesn't exist.

- [ ] **Step 3: Implement `packages/core/src/config.ts`**

```ts
import path from "node:path";

export type SecretName = "ANTHROPIC_API_KEY" | "ANTHROPIC_AUTH_TOKEN" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "LINKEDIN_CLIENT_ID" | "LINKEDIN_CLIENT_SECRET";
export type SettingName = "AI_PROVIDER" | "LMSTUDIO_URL" | "LMSTUDIO_MODEL" | "LMSTUDIO_CONTEXT" | "CLASSIFY_MODEL" | "WRITE_MODEL";
export interface CoreConfig {
  dataDir: string;
  dbFile?: string;
  skillsDirs: string[];
  resumeFolder: string | null;
  appUrl: string;
  secrets: { get(name: SecretName): string | undefined };
  settings: { get(name: SettingName): string | undefined };
  flags: { headless: boolean; allowFileUrls: boolean; engineEnabled: boolean };
}

const NO_DATA = "Core data folder not configured (set JOB_HUNT_DATA or call configureCore).";
// packages/core/src → packages/core
const CORE_DIR = path.resolve(/*turbopackIgnore: true*/ import.meta.dirname, "..");
// packages/core → repo root → the folder that holds the repo (the user's Resumes folder)
const REPO_PARENT = path.resolve(CORE_DIR, "../../..");

const env = (k: string) => (process.env[k] ? process.env[k] : undefined);

function envDefaults(): CoreConfig {
  return {
    get dataDir() {
      const d = env("JOB_HUNT_DATA");
      if (!d) throw new Error(NO_DATA);
      return d;
    },
    dbFile: env("JOB_HUNT_DB"),
    skillsDirs: [path.join(CORE_DIR, "skills"), path.join(REPO_PARENT, ".claude", "skills"), path.join(REPO_PARENT, ".agents", "skills")],
    resumeFolder: REPO_PARENT,
    appUrl: env("APP_URL") ?? "http://localhost:3000",
    secrets: { get: (n) => env(n) },
    settings: { get: (n) => env(n) },
    flags: {
      headless: process.env.APPLY_HEADLESS !== "0",
      allowFileUrls: process.env.JOB_HUNT_ALLOW_FILE_URLS === "1",
      engineEnabled: process.env.AUTO_APPLY_ENABLED !== "0",
    },
  } as CoreConfig;
}

const g = globalThis as unknown as { __workedupCore?: { overrides: Partial<CoreConfig>; openDataDir: string | null } };
const state = () => (g.__workedupCore ??= { overrides: {}, openDataDir: null });

/** Merge over the env-derived defaults. dataDir can't change once the database is open. */
export function configureCore(partial: Partial<CoreConfig>): void {
  const s = state();
  if (partial.dataDir !== undefined && s.openDataDir !== null && path.resolve(partial.dataDir) !== path.resolve(s.openDataDir)) {
    throw new Error("Core data folder can't change: the database is already open.");
  }
  s.overrides = { ...s.overrides, ...partial };
}

export function coreConfig(): Readonly<CoreConfig> {
  const o = state().overrides;
  const d = envDefaults();
  return {
    get dataDir() {
      return o.dataDir ?? d.dataDir;
    },
    dbFile: o.dbFile ?? d.dbFile,
    skillsDirs: o.skillsDirs ?? d.skillsDirs,
    resumeFolder: o.resumeFolder !== undefined ? o.resumeFolder : d.resumeFolder,
    appUrl: o.appUrl ?? d.appUrl,
    secrets: o.secrets ?? d.secrets,
    settings: o.settings ?? d.settings,
    flags: { ...d.flags, ...o.flags },
  } as CoreConfig;
}

export const dataDir = () => coreConfig().dataDir;
export const secret = (n: SecretName) => coreConfig().secrets.get(n);
export const setting = (n: SettingName) => coreConfig().settings.get(n);
export function requireSecret(n: SecretName): string {
  const v = secret(n);
  if (!v) throw new Error(`${n} is not set`);
  return v;
}

/** db.ts calls this when it opens the database, so later moves are refused. */
export function markDatabaseOpen(dir: string) {
  state().openDataDir = dir;
}

export function resetCoreConfigForTests() {
  g.__workedupCore = { overrides: {}, openDataDir: state().openDataDir };
}
```

If `import.meta.dirname` doesn't resolve correctly when Next bundles the core, check it in Step 7. If it fails, `apps/web/instrumentation.ts` passes `skillsDirs` and `resumeFolder` explicitly from `repoRoot()`; that is the configuration-first design anyway. In that case keep the `import.meta.dirname` defaults for scripts and tests, and note it in the report.

- [ ] **Step 4: Convert the readers. The exact replacements are below.**

`db.ts`:
- Remove `export const DATA_DIR`.
- In `db()`:
```ts
const dir = dataDir();
fs.mkdirSync(dir, { recursive: true });
const file = coreConfig().dbFile ?? path.join(dir, "app.db");
const conn = new DatabaseSync(file);
markDatabaseOpen(dir);
```
- Re-export `export { dataDir } from "./config";` for importers.

`resumes.ts`: replace `RESUME_DIR` with `const resumeDir = () => path.join(dataDir(), "resumes")`, and `SOURCE_FOLDER` with `export const sourceFolder = () => coreConfig().resumeFolder;`. `importFromFolder` returns `{ imported: 0, skipped: 0 }` immediately when `sourceFolder()` is `null`. Keep the existing return shape; read the function first.

`skills.ts`: replace `SKILL_DIRS` with `const skillDirs = () => coreConfig().skillsDirs;`, and loop over `skillDirs()`. Clear the `cache` in `configureCore` by exporting `clearSkillCache()` and calling it from `configureCore` when `skillsDirs` changes. To avoid a circular import, `config.ts` keeps an array of change listeners: `onConfigChange(fn)`. `skills.ts` and `claude.ts` register on load.

`claude.ts`:
```ts
export const classifyModel = () => setting("CLASSIFY_MODEL") ?? "claude-haiku-4-5";
export const writeModel = () => setting("WRITE_MODEL") ?? "claude-sonnet-5-5";
let client: Anthropic | null = null;
let clientKey = "";
export function claude(): Anthropic {
  const apiKey = secret("ANTHROPIC_API_KEY") ?? null;
  const authToken = secret("ANTHROPIC_AUTH_TOKEN") ?? null;
  const key = `${apiKey ?? ""}|${authToken ?? ""}`;
  if (!client || key !== clientKey) {
    client = new Anthropic({ apiKey, authToken });
    clientKey = key;
  }
  return client;
}
export function claudeConfigured(): boolean {
  return !!(secret("ANTHROPIC_API_KEY") || secret("ANTHROPIC_AUTH_TOKEN"));
}
```
Replace `model: WRITE_MODEL` with `model: writeModel()`, and do the same for `CLASSIFY_MODEL`.

Check the SDK constructor in `node_modules/@anthropic-ai/sdk` for the exact option names. Passing `apiKey: null` must not make it fall back to reading env. If it does, pass `undefined` and rely on our `secret()`, which reads env by default anyway.

`lmstudio.ts`:
- `const base = () => (setting("LMSTUDIO_URL") ?? "http://localhost:1234/v1").replace(/\/+$/, "");`
- `export const lmstudioModel = () => setting("LMSTUDIO_MODEL") ?? "qwen2.5-14b-instruct";`
- `const context = () => Number(setting("LMSTUDIO_CONTEXT") ?? 8192);`
- `lmstudioConfigured = () => !!setting("LMSTUDIO_URL")`
- `fitToContext(..., context = context())` becomes `fitToContext(..., ctx = context())`.

`llm.ts`: use `setting("AI_PROVIDER")`, `lmstudioModel()`, `setting("LMSTUDIO_URL")`, `classifyModel()` and `writeModel()`.

`gmail.ts`: `googleConfigured = () => !!(secret("GOOGLE_CLIENT_ID") && secret("GOOGLE_CLIENT_SECRET"))`, and `oauthClient()` uses `secret(...)` plus `` `${coreConfig().appUrl}/api/google/callback` ``.

`linkedin.ts`: replace the same `process.env` reads with `secret(...)` and `coreConfig().appUrl`.

`apply/engine.ts`:
- `export const screenshotDir = () => path.join(dataDir(), "screenshots");`
- `const workDir = () => path.join(dataDir(), "apply-tmp");`
- `urlAllowed`, and the `file:` check in the host guard, use `coreConfig().flags.allowFileUrls`.

`browser/driver.ts`: `path.join(dataDir(), "browser-profile")` and `headless: opts.headless ?? coreConfig().flags.headless`.

`poller.ts`: `if (... || !coreConfig().flags.engineEnabled) return;`

Then update the importers:
- `apps/web/app/api/screenshots/[file]/route.ts` uses `screenshotDir()`.
- `apps/web/scripts/demo.ts` uses `screenshotDir()`.
- `packages/core/tests/apply/engine.test.ts` uses `dataDir()`.
- Grep for any other uses of the removed names.

Finally, confirm that `process.env` no longer appears in `packages/core/src` outside `config.ts`: run `grep -rn "process.env" packages/core/src | grep -v src/config.ts`. Expected output is empty.

- [ ] **Step 5: The web app configures the core explicitly**

`apps/web/instrumentation.ts` replaces the `JOB_HUNT_DATA ??=` line with:
```ts
const { configureCore } = await import("@workedup/core/config");
configureCore({
  dataDir: process.env.JOB_HUNT_DATA || path.join(root, "data"),
  skillsDirs: [path.join(root, "packages/core/skills"), path.join(root, "..", ".claude", "skills"), path.join(root, "..", ".agents", "skills")],
  resumeFolder: path.join(root, ".."),
});
```
Keep this before the `@workedup/core/poller` import.

Next can render a page in a module graph where `instrumentation` hasn't run, for example during `next build` page-data collection. Those pages fall back to env, and `next.config.ts` has already loaded the root `.env`. To keep that path safe too, add `process.env.JOB_HUNT_DATA ??= path.join(ROOT, "data")` in `apps/web/next.config.ts` right after `loadEnvConfig(ROOT)`, so build-time and runtime agree.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run --project core packages/core/tests/config.test.ts packages/core/tests/config-db.test.ts`, then `npm test`.
Expected: all pass. The existing tests still pass because their env-based setup (`JOB_HUNT_DATA` in `vi.hoisted`) is honoured by the defaults.

- [ ] **Step 7: Full check, then commit**

Run: `npm run typecheck && npm run lint && npm run test:coverage && npm run test:e2e`
Expected: everything passes.

Then repeat the read-only `:3210` dev check from Task 2 Step 9. Also load `/profile` and check the response mentions the AI label: `curl -s localhost:3210/profile` redirects to login without a session, which is fine. The point is that the server starts without config errors in its output.

```bash
git add -A packages/core apps/web
git commit -m "feat(core): runtime config read at call time; never guess the data folder

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: `@workedup/core/background` — start/stop that waits for in-flight work

**Files:**
- Create: `packages/core/src/background.ts`, `packages/core/tests/background.test.ts`
- Delete: `packages/core/src/poller.ts`. Its logic moves into `background.ts`.
- Modify: `apps/web/instrumentation.ts`

**Interfaces:**
- Consumes: `syncNow()` from `./sync`, `gmailAccount()` from `./gmail`, `getSetting()` from `./db`, `engineTick()` from `./engine/pipeline`, `coreConfig()` from `./config`
- Produces:
```ts
export interface BackgroundHandle { readonly running: boolean }
export function startBackground(opts: { inboxSync: boolean; engine: boolean }, deps?: Partial<BackgroundDeps>): BackgroundHandle;
export function stopBackground(): Promise<void>;
export interface BackgroundDeps {
  syncOnce(): Promise<{ remaining: number } | null>;   // null = Gmail not connected
  engineOnce(): Promise<void>;
  pollMinutes(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
}
```

- [ ] **Step 1: Write the failing tests**

`packages/core/tests/background.test.ts`:
```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { startBackground, stopBackground } from "../src/background";
import { configureCore, resetCoreConfigForTests } from "../src/config";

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

afterEach(async () => { await stopBackground(); resetCoreConfigForTests(); });

describe("background", () => {
  it("stop waits for an in-flight engine tick and starts nothing after", async () => {
    const t = fakeTimers();
    let release!: () => void;
    const engineOnce = vi.fn(() => new Promise<void>((r) => (release = r)));
    startBackground({ inboxSync: false, engine: true }, { ...t, engineOnce, syncOnce: async () => null, pollMinutes: () => 10 });
    t.fireAll();                       // first engine tick starts and hangs
    expect(engineOnce).toHaveBeenCalledTimes(1);
    let stopped = false;
    const p = stopBackground().then(() => (stopped = true));
    await Promise.resolve();
    expect(stopped).toBe(false);       // still waiting for the submit to finish
    release();
    await p;
    expect(stopped).toBe(true);
    expect(t.count()).toBe(0);         // the tick's reschedule was suppressed
  });

  it("a second start returns the same handle", () => {
    const t = fakeTimers();
    const deps = { ...t, engineOnce: async () => {}, syncOnce: async () => null, pollMinutes: () => 10 };
    expect(startBackground({ inboxSync: true, engine: true }, deps)).toBe(startBackground({ inboxSync: true, engine: true }, deps));
  });

  it("engineEnabled=false never ticks the engine", () => {
    configureCore({ flags: { headless: true, allowFileUrls: false, engineEnabled: false } });
    const t = fakeTimers();
    const engineOnce = vi.fn(async () => {});
    startBackground({ inboxSync: false, engine: true }, { ...t, engineOnce, syncOnce: async () => null, pollMinutes: () => 10 });
    t.fireAll();
    expect(engineOnce).not.toHaveBeenCalled();
  });

  it("a backlog reschedules sync in 30 s, otherwise poll_minutes (min 2)", () => {
    const t = fakeTimers();
    const delays: number[] = [];
    const setTimer = (fn: () => void, ms: number) => (delays.push(ms), t.setTimer(fn));
    startBackground({ inboxSync: true, engine: false }, { ...t, setTimer, engineOnce: async () => {}, syncOnce: async () => ({ remaining: 5 }), pollMinutes: () => 1 });
    expect(delays[0]).toBe(15_000);
    return vi.waitFor(async () => {
      t.fireAll();
      await Promise.resolve();
      expect(delays).toContain(30_000);
    });
  });

  it("a failing tick is reported and the loop continues", async () => {
    const t = fakeTimers();
    const engineOnce = vi.fn(async () => { throw new Error("boom"); });
    startBackground({ inboxSync: false, engine: true }, { ...t, engineOnce, syncOnce: async () => null, pollMinutes: () => 10 });
    t.fireAll();
    await vi.waitFor(() => expect(t.count()).toBe(1));   // rescheduled after the failure
  });
});
```

- [ ] **Step 2: Run to confirm they fail**

Run: `npx vitest run --project core packages/core/tests/background.test.ts`
Expected: they fail because the module doesn't exist.

- [ ] **Step 3: Implement `packages/core/src/background.ts`**

```ts
import { coreConfig } from "./config";
import { getSetting } from "./db";

export interface BackgroundDeps {
  syncOnce(): Promise<{ remaining: number } | null>;
  engineOnce(): Promise<void>;
  pollMinutes(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
}
export interface BackgroundHandle { readonly running: boolean }

const ENGINE_MS = 15 * 60_000;
const ENGINE_FIRST_MS = 60_000;
const SYNC_FIRST_MS = 15_000;
const BACKLOG_MS = 30_000;

const defaultDeps: BackgroundDeps = {
  async syncOnce() {
    const { gmailAccount } = await import("./gmail");
    if (!gmailAccount()) return null;
    const { syncNow } = await import("./sync");
    const r = await syncNow();
    if (r.classified) console.log(`[job-hunt] sync: ${r.classified} new, +${r.created} apps, ${r.updated} updated, ${r.drafts} drafts, ${r.remaining} left`);
    return r;
  },
  async engineOnce() {
    const { engineTick } = await import("./engine/pipeline");
    await engineTick();
  },
  // db.ts opens the database only when db() is called, so this static import is safe on load.
  pollMinutes: () => Number(getSetting("poll_minutes")) || 10,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t as NodeJS.Timeout),
};

type State = { handle: BackgroundHandle & { running: boolean }; stopping: boolean; timers: Set<unknown>; inflight: Set<Promise<unknown>>; deps: BackgroundDeps };
const g = globalThis as unknown as { __workedupBackground?: State };

export function startBackground(opts: { inboxSync: boolean; engine: boolean }, deps: Partial<BackgroundDeps> = {}): BackgroundHandle {
  if (g.__workedupBackground && !g.__workedupBackground.stopping) return g.__workedupBackground.handle;
  const d: BackgroundDeps = { ...defaultDeps, ...deps };
  const s: State = { handle: { running: true }, stopping: false, timers: new Set(), inflight: new Set(), deps: d };
  g.__workedupBackground = s;

  const schedule = (fn: () => void, ms: number) => {
    if (s.stopping) return;
    const t = d.setTimer(() => { s.timers.delete(t); fn(); }, ms);
    s.timers.add(t);
  };
  const track = <T>(p: Promise<T>) => { s.inflight.add(p); p.finally(() => s.inflight.delete(p)).catch(() => {}); return p; };

  if (opts.inboxSync) {
    const tick = () => {
      let backlog = false;
      track(d.syncOnce().then((r) => { backlog = !!r && r.remaining > 0; }))
        .catch((err) => console.error("[job-hunt] sync failed:", err instanceof Error ? err.message : err))
        .finally(() => schedule(tick, backlog ? BACKLOG_MS : Math.max(2, d.pollMinutes()) * 60_000));
    };
    schedule(tick, SYNC_FIRST_MS);
  }
  if (opts.engine && coreConfig().flags.engineEnabled) {
    const tick = () => {
      track(d.engineOnce())
        .catch((err) => console.error("[job-hunt] engine failed:", err instanceof Error ? err.message : err))
        .finally(() => schedule(tick, ENGINE_MS));
    };
    schedule(tick, ENGINE_FIRST_MS);
  }
  return s.handle;
}

/** Cancel pending ticks, wait for running ones (a submit is never cut off), start nothing after. */
export async function stopBackground(): Promise<void> {
  const s = g.__workedupBackground;
  if (!s) return;
  s.stopping = true;
  for (const t of s.timers) s.deps.clearTimer(t);
  s.timers.clear();
  await Promise.allSettled([...s.inflight]);
  s.handle.running = false;
  g.__workedupBackground = undefined;
}

```

The Task 5 `background:error` emit hooks into the two `.catch` handlers.

- [ ] **Step 4: Remove the poller and update instrumentation**

Delete `packages/core/src/poller.ts` with `git rm`. In `apps/web/instrumentation.ts`, replace the poller import and the two calls with:
```ts
const { startBackground } = await import("@workedup/core/background");
startBackground({ inboxSync: true, engine: true });
```
Grep `apps/` and `packages/` for `startPoller` and `startEngine`. Expect no results.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run --project core packages/core/tests/background.test.ts`, then `npm test`.
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add -A packages/core apps/web/instrumentation.ts
git commit -m "feat(core): startBackground/stopBackground; stop waits for in-flight work

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: `@workedup/core/events` — typed events, isolated listeners and sanitised errors

**Files:**
- Create: `packages/core/src/events.ts`, `packages/core/tests/events.test.ts`
- Modify:
  - `packages/core/src/apply/engine.ts`: emit `apply:outcome` in `finish`
  - `packages/core/src/discovery/postings.ts`: emit `needsYou:changed` from `setPostingState`
  - `packages/core/src/background.ts`: emit `sync:done` and `background:error`

**Interfaces:**
- Consumes: `ApplyResult` from `./apply/engine`, `all` and `get` from `./db`
- Produces:
```ts
export type CoreEvents = {
  "apply:outcome": { postingId: number; company: string; title: string; result: ApplyResult; reason: string };
  "needsYou:changed": { count: number };
  "sync:done": { classified: number; created: number; updated: number; remaining: number };
  "background:error": { source: "inboxSync" | "engine"; message: string };
};
export const coreEvents: {
  on<K extends keyof CoreEvents>(name: K, fn: (e: CoreEvents[K]) => void): void;
  off<K extends keyof CoreEvents>(name: K, fn: (e: CoreEvents[K]) => void): void;
  emit<K extends keyof CoreEvents>(name: K, e: CoreEvents[K]): void;
};
export function sanitizeError(message: string): string;
export function needsYouCount(): number;   // postings in needs_you or check_manually
```

- [ ] **Step 1: Write the failing tests**

`packages/core/tests/events.test.ts`:
```ts
import { afterEach, describe, expect, it, vi } from "vitest";

await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  process.env.JOB_HUNT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "jh-events-"));
});

import { coreEvents, needsYouCount, sanitizeError } from "../src/events";
import { setPostingState, upsertPosting } from "../src/discovery/postings";

const listeners: Array<[string, (e: unknown) => void]> = [];
const on = <K extends Parameters<typeof coreEvents.on>[0]>(k: K, fn: (e: never) => void) => { coreEvents.on(k, fn as never); listeners.push([k, fn as never]); };
afterEach(() => { for (const [k, fn] of listeners.splice(0)) coreEvents.off(k as never, fn as never); });

describe("sanitizeError", () => {
  it("strips emails, phone numbers, query strings and long text", () => {
    const s = sanitizeError("failed for jane.doe@example.com at +1 (303) 555-0100 via https://x.com/a?token=abc " + "x".repeat(400));
    expect(s).not.toMatch(/jane\.doe|555-0100|token=abc/);
    expect(s).toContain("[email]");
    expect(s).toContain("[phone]");
    expect(s.length).toBeLessThanOrEqual(300);
  });
});

describe("listeners are isolated", () => {
  it("a throwing listener doesn't stop other listeners or the emitter", () => {
    const seen: number[] = [];
    on("needsYou:changed", () => { throw new Error("listener bug"); });
    on("needsYou:changed", (e: { count: number }) => seen.push(e.count));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => coreEvents.emit("needsYou:changed", { count: 3 })).not.toThrow();
    expect(seen).toEqual([3]);
    err.mockRestore();
  });
});

describe("needsYou:changed", () => {
  it("fires when a posting moves into and out of needs-you, not on unrelated changes", () => {
    const counts: number[] = [];
    on("needsYou:changed", (e: { count: number }) => counts.push(e.count));
    const { id } = upsertPosting({ source: "favorite", sourceRef: "ev:1", company: "Acme", title: "Engineer", location: "Remote", remote: true, url: null, applyUrl: "https://boards.greenhouse.io/acme/jobs/1", ats: "greenhouse", board: "acme", atsJobId: "1", description: "", postedAt: null });
    const before = needsYouCount();
    setPostingState(id, "matched", null);
    setPostingState(id, "needs_you", "Missing: phone");
    setPostingState(id, "skipped", "Skipped by you");
    expect(counts).toEqual([before + 1, before]);
  });
});
```

Add an engine test to `packages/core/tests/apply/engine.test.ts`. It uses the existing dry-run case: subscribe to `apply:outcome`, run `applyPosting` in `dry_run` mode, and assert one event `{ result: "dry_run_ok", postingId: id }`. Add a second case: a listener that throws during the challenge test must leave the result unchanged (`needs_you`).

- [ ] **Step 2: Run to confirm they fail**

Run: `npx vitest run --project core packages/core/tests/events.test.ts`
Expected: they fail because `../src/events` doesn't exist.

- [ ] **Step 3: Implement `packages/core/src/events.ts`**

```ts
import type { ApplyResult } from "./apply/engine";
import { get } from "./db";

export type CoreEvents = {
  "apply:outcome": { postingId: number; company: string; title: string; result: ApplyResult; reason: string };
  "needsYou:changed": { count: number };
  "sync:done": { classified: number; created: number; updated: number; remaining: number };
  "background:error": { source: "inboxSync" | "engine"; message: string };
};
type Name = keyof CoreEvents;
type Fn<K extends Name> = (e: CoreEvents[K]) => void;

const g = globalThis as unknown as { __workedupEvents?: Map<Name, Set<Fn<Name>>>; __workedupNeedsYou?: number };
const map = () => (g.__workedupEvents ??= new Map());

export const coreEvents = {
  on<K extends Name>(name: K, fn: Fn<K>) {
    if (!map().has(name)) map().set(name, new Set());
    map().get(name)!.add(fn as Fn<Name>);
  },
  off<K extends Name>(name: K, fn: Fn<K>) {
    map().get(name)?.delete(fn as Fn<Name>);
  },
  emit<K extends Name>(name: K, e: CoreEvents[K]) {
    for (const fn of map().get(name) ?? []) {
      try {
        fn(e);
      } catch (err) {
        console.error(`[core] ${name} listener failed:`, err instanceof Error ? sanitizeError(err.message) : "unknown");
      }
    }
  },
};

export function sanitizeError(message: string): string {
  return message
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/https?:\/\/[^\s?#]+\?[^\s]*/gi, (u) => u.split("?")[0] + "?[redacted]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[phone]")
    .slice(0, 300);
}

export function needsYouCount(): number {
  return get<{ n: number }>("SELECT COUNT(*) n FROM postings WHERE state IN ('needs_you','check_manually')")!.n;
}

/** Call after any posting state change; emits only when the count actually changed. */
export function notifyNeedsYou() {
  const n = needsYouCount();
  if (g.__workedupNeedsYou === n) return;
  const first = g.__workedupNeedsYou === undefined;
  g.__workedupNeedsYou = n;
  if (!first) coreEvents.emit("needsYou:changed", { count: n });
}
```

The first call to `notifyNeedsYou` only records the baseline. That's why the test calls `setPostingState(id, "matched")` first and expects only the two real transitions. If the test's expected array doesn't match, because an earlier test in the same file already set the baseline, adjust the expected values. Do not weaken the "doesn't fire on unrelated changes" assertion.

- [ ] **Step 4: Emit from the engine, postings and background**

- `discovery/postings.ts` `setPostingState`: after the `run(...)` call, add `notifyNeedsYou();`, imported from `../events`.
- `apply/engine.ts` `finish`: before `return { ...outcome, runId }`, add:
  ```ts
  coreEvents.emit("apply:outcome", { postingId, company: p.company, title: p.title, result: outcome.result, reason: outcome.reason });
  ```
  `p` is the posting fetched at the top of `applyPosting`. If `finish` is defined before `p`, move `finish` below it, or capture `company` and `title` once they're known. Read the function first.
- `background.ts`:
  - In the sync `.then`, emit `sync:done` with the counts from the `syncNow` result. Widen the `syncOnce` return type to the full `SyncResult | null`.
  - In both `.catch` handlers, emit `background:error` with `{ source, message: sanitizeError(String(err instanceof Error ? err.message : err)) }`.
  - Add a background test asserting that `background:error` is emitted with a sanitised message when `engineOnce` throws `"failed for a@b.co"`.

- [ ] **Step 5: Run the tests, then commit**

Run: `npx vitest run --project core packages/core/tests/events.test.ts packages/core/tests/apply/engine.test.ts packages/core/tests/background.test.ts`, then `npm run test:coverage`.
Expected: all pass, and the thresholds hold.

```bash
git add -A packages/core
git commit -m "feat(core): typed events (apply outcomes, needs-you count, sync, errors) with isolated listeners

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Lint boundary — the core can't import Next, React or the web app

**Files:**
- Modify: `eslint.config.mjs`
- Create: `packages/core/tests/boundary.test.ts`, `packages/core/tests/fixtures/boundary/bad-import.ts`

**Interfaces:**
- Consumes: ESLint's Node API (`import { ESLint } from "eslint"`)
- Produces: a `no-restricted-imports` rule on `packages/core/**`

- [ ] **Step 1: Write the failing test**

`packages/core/tests/fixtures/boundary/bad-import.ts`:
```ts
import { revalidatePath } from "next/cache";
export const x = revalidatePath;
```

`packages/core/tests/boundary.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import path from "node:path";
import { ESLint } from "eslint";

const ROOT = path.resolve(import.meta.dirname, "../../..");

describe("core import boundary", () => {
  it("rejects next/* imports inside packages/core", async () => {
    const eslint = new ESLint({ cwd: ROOT });
    const [r] = await eslint.lintFiles([path.join(import.meta.dirname, "fixtures/boundary/bad-import.ts")]);
    expect(r.messages.map((m) => m.ruleId)).toContain("no-restricted-imports");
  });
  it("the real core source is clean", async () => {
    const eslint = new ESLint({ cwd: ROOT });
    const results = await eslint.lintFiles([path.join(ROOT, "packages/core/src")]);
    const hits = results.flatMap((r) => r.messages.filter((m) => m.ruleId === "no-restricted-imports").map((m) => `${r.filePath}: ${m.message}`));
    expect(hits).toEqual([]);
  });
});
```

The `.semgrepignore` and `globalIgnores` already exclude `tests/fixtures/`. Make sure ESLint still lints `packages/core/tests/fixtures/boundary/**` when the file is passed explicitly. If a global ignore blocks it, use `ignore: false` in the `ESLint` options.

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run --project core packages/core/tests/boundary.test.ts`
Expected: the first case fails because no `no-restricted-imports` message is reported.

- [ ] **Step 3: Add the rule**

In `eslint.config.mjs`, append:
```js
{
  files: ["packages/core/**/*.ts"],
  rules: {
    "no-restricted-imports": ["error", {
      patterns: [
        { group: ["next", "next/*"], message: "packages/core must not depend on Next.js." },
        { group: ["react", "react-dom", "react/*", "react-dom/*"], message: "packages/core must not depend on React." },
        { group: ["@/*"], message: "Use relative imports inside packages/core." },
        { group: ["**/apps/**", "@workedup/web", "@workedup/web/*"], message: "packages/core must not import the web app." },
      ],
    }],
  },
},
```

- [ ] **Step 4: Run, then commit**

Run: `npx vitest run --project core packages/core/tests/boundary.test.ts && npm run lint`
Expected: the tests pass, and `npm run lint` passes because the fixture is outside the default lint run, or is excluded through `globalIgnores` while the test lints it with `ignore: false`.

```bash
git add eslint.config.mjs packages/core/tests/boundary.test.ts packages/core/tests/fixtures/boundary
git commit -m "chore(core): lint boundary — no next/react/web imports in packages/core

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: CI, SonarQube/Semgrep paths, and the Electron-Node job

**Files:**
- Modify: `.github/workflows/ci.yml`, `sonar-project.properties`, `.semgrepignore`, `README.md`, `docs/ci.md`, `.gitignore`

**Interfaces:**
- Consumes: the root scripts from Task 2 (`typecheck`, `test:coverage`, `build`, `test:e2e:run`)
- Produces: a required check `ci / core-on-electron`

- [ ] **Step 1: Update `verify`**

Replace the steps after `npm ci` with:
```yaml
      - run: npx playwright install --with-deps chromium
      - run: npm run typecheck
      - run: npm run lint
      - run: npm run test:coverage
      - run: npm run build
      # e2e global-setup requires the apps/web/.next build from the previous step
      - run: npm run test:e2e:run
      - uses: actions/upload-artifact@v7
        if: always()
        with:
          name: coverage
          path: coverage/lcov.info
          if-no-files-found: ignore
```
The coverage report is written at the repo root, because the root vitest config owns coverage.

- [ ] **Step 2: Add `core-on-electron`**

```yaml
  core-on-electron:
    name: core-on-electron (Electron 44 / Node 24)
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - name: Install Electron 44 (binary only, not a dependency)
        run: npm install --no-save electron@44.7.0
      - name: Core tests on Electron's Node
        env:
          ELECTRON_RUN_AS_NODE: "1"
        run: |
          npx electron --version
          npx electron -e "console.log('node', process.versions.node); require('node:sqlite')"
          npx electron ./node_modules/vitest/vitest.mjs run --project core
```

`npx electron --version` doesn't print Node's version, so the second line prints it. If `vitest.mjs` isn't the CLI entry, find the actual path with `node -p "require.resolve('vitest/vitest.mjs')"` and use that. Note the change in the report.

- [ ] **Step 3: Run the Electron job locally once and fix any Node 24 incompatibility in the core**

```bash
npm install --no-save electron@44.7.0
ELECTRON_RUN_AS_NODE=1 npx electron -e "console.log(process.versions.node); require('node:sqlite')"
ELECTRON_RUN_AS_NODE=1 npx electron ./node_modules/vitest/vitest.mjs run --project core
```

Expected: Node `24.x`, and all core tests pass.

If any test fails only under Electron, fix the core code; never skip the test. Likely causes are a Node 26-only API, `DatabaseSync` option differences, or `import.meta.dirname`. Put each fix in its own commit, `fix(core): run on Node 24 (Electron 44) — <what>`, and list the fixes in the report. If a failure is in test tooling and not core code, describe it and stop: report DONE_WITH_CONCERNS.

Afterwards, run `git checkout package.json package-lock.json` in case `--no-save` touched them.

- [ ] **Step 4: Update the Sonar, Semgrep, docs and gitignore paths**

`sonar-project.properties`:
```
sonar.sources=packages/core/src,apps/web/app,apps/web/components,apps/web/lib,apps/web/instrumentation.ts
sonar.tests=packages/core/tests,apps/web/tests
sonar.exclusions=**/*.test.ts,packages/core/skills/**,docs/**,**/.next/**,data/**
```

In `.semgrepignore`, change `skills/` to `packages/core/skills/` and `tests/fixtures/` to `packages/core/tests/fixtures/`.

In `.gitignore`, confirm that `/.next/`, `/.next-demo/` and `/coverage/` also cover `apps/web/.next/` and `apps/web/.next-demo/`. Add `apps/web/.next/` and `apps/web/.next-demo/` if the rules are root-anchored.

In `README.md`, add a short "Repository layout" section after the intro:
- `packages/core` holds the app logic (`@workedup/core`).
- `apps/web` holds the Next.js app.
- All `npm run …` commands still run from the repo root.
- `data/` and `.env` stay at the root.

In `docs/ci.md`, add a row for `core-on-electron` to the jobs table.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/ci.yml sonar-project.properties .semgrepignore README.md docs/ci.md .gitignore
git commit -m "ci: workspace-aware verify; core-on-electron job (Electron 44 / Node 24)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Real-data check on a copy, plus final verification (controller-run)

The controller (whoever executes the plan) runs this task on the owner's Mac. It reads a copy of the real database and never writes to `data/`.

**Files:**
- Create: `apps/web/scripts/compare-real.ts`, a read-only comparison helper. It is committed so it can be rerun.
- Modify: none

**Interfaces:**
- Consumes: `snapshotDatabase(src, dest)` from `@workedup/core/sqliteSnapshot` (existing `VACUUM INTO` helper), `all` from `@workedup/core/db`, `repoRoot()` from `apps/web/lib/root.ts`

- [ ] **Step 1: Write the comparison helper**

`apps/web/scripts/compare-real.ts`:
```ts
// Read-only: copies data/app.db with VACUUM INTO and prints row counts, so the old and new layouts can be compared.
// Usage: npm -w @workedup/web exec tsx scripts/compare-real.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { repoRoot } from "../lib/root";

async function main() {
  const root = repoRoot();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jh-compare-"));
  try {
    const { snapshotDatabase } = await import("@workedup/core/sqliteSnapshot");
    snapshotDatabase(path.join(root, "data", "app.db"), path.join(tmp, "app.db"));
    process.env.JOB_HUNT_DATA = tmp;
    const { all } = await import("@workedup/core/db");
    for (const t of ["applications", "postings", "drafts", "emails", "app_events", "resumes"]) {
      const rows = all<{ n: number }>(`SELECT COUNT(*) n FROM ${t}`);
      console.log(`${t.padEnd(14)} ${rows[0].n}`);
    }
    const byStatus = all<{ status: string; n: number }>("SELECT status, COUNT(*) n FROM applications GROUP BY status ORDER BY status");
    console.log("by status:", byStatus.map((r) => `${r.status}=${r.n}`).join(" "));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
main();
```

Read `packages/core/src/sqliteSnapshot.ts` for the exact export name and signature, and adjust the import to match. If the `emails` or `app_events` table names differ, read `packages/core/src/db.ts` `SCHEMA` and use the real names.

- [ ] **Step 2: Compare against the pre-move layout**

```bash
ROOT="$(pwd)"
git worktree add /tmp/jh-old origin/main
(cd /tmp/jh-old && node -e "
const {DatabaseSync}=require('node:sqlite');const src=new DatabaseSync(process.argv[1],{readOnly:true});
for (const t of ['applications','postings','drafts','emails','app_events','resumes']) { let n='n/a'; try { n=src.prepare('SELECT COUNT(*) n FROM '+t).get().n } catch {} console.log(t.padEnd(14), n); }
" "$ROOT/data/app.db")
npm -w @workedup/web exec tsx scripts/compare-real.ts
git worktree remove --force /tmp/jh-old
```
Expected: identical counts. Compare `stat -f %m data/app.db` before and after the run; it must be unchanged.

The old-layout read opens the DB read-only. If a table doesn't exist in the old schema, because it was created on first open in the new code, print `n/a` for it.

- [ ] **Step 3: Board page smoke test on the copy**

Start the new layout on a copy of the data: `JOB_HUNT_DATA=<tmp copy> npm run dev -- -p 3211` in the background. Sign in with `/api/auth/local`, the "Continue locally" form POST, and load `/`. Check that the stat tiles (APPLIED, INTERVIEWS, OFFERS, BURIED) match the counts by status from Step 2. Kill only that PID.

- [ ] **Step 4: Final verification**

Run: `npm run typecheck && npm run lint && npm run test:coverage && npm run test:e2e`
Expected: all green. The unit test count is the baseline plus the new tests from Tasks 2–6.

Confirm `git status` shows no `data/`, `.env` or `demo-data/` changes.

Check that the demo still resolves to the root without running it. `demo:fresh` would wipe the user's `demo-data/`, which their :3100 demo is using, so never run it here. Instead run this from `apps/web`:
`npx tsx -e 'import("./lib/root.ts").then(m=>console.log(require("node:path").join(m.repoRoot(),"demo-data")))'`
Expected: `<repo>/demo-data`.

- [ ] **Step 5: Commit**

```bash
git add apps/web/scripts/compare-real.ts
git commit -m "chore: read-only real-data comparison script for layout changes

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
