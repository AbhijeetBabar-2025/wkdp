---
name: offerward-dev
description: Use when working on the Offerward / Job Hunt HQ codebase — adding core features, web pages, routes or server actions, running the app safely, or onboarding to the repo.
---

# Working on Offerward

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
   Import them from `@/lib/session`. Server components that import the core wrap themselves in `scoped(` too. `apps/web/tests/scoping.test.ts` fails if you forget.

4. **Run it safely.** `npm run demo` (dummy data, :3100, guest sign-in). Never point the app at the live `data/`. Its layout is `accounts.db` (accounts and sessions), one `users/<id>/app.db` per person, `guest/app.db` for the local guest, and possibly a pre-upgrade root `app.db`: legacy data still waiting to be claimed. Copy every database with `VACUUM INTO` into a scratch folder, keeping that layout, and drop the copied sessions so no one's background (inbox sync, auto-apply) resumes on the copy:
   `node -e "const fs=require('node:fs'),p=require('node:path'),{DatabaseSync}=require('node:sqlite');const [src,dest]=process.argv.slice(1);for(const f of fs.globSync('{accounts.db,app.db,guest/app.db,users/*/app.db}',{cwd:src})){fs.mkdirSync(p.dirname(p.join(dest,f)),{recursive:true});const s=new DatabaseSync(p.join(src,f),{readOnly:true});s.exec(\"VACUUM INTO '\"+p.resolve(dest,f).replace(/'/g,\"''\")+\"'\");s.close();console.log('copied',f)}if(fs.existsSync(p.join(dest,'accounts.db')))new DatabaseSync(p.join(dest,'accounts.db')).exec('DELETE FROM sessions')" data <copy-folder>`
   then start with `JOB_HUNT_DATA=<copy-folder> AUTO_APPLY_ENABLED=0 LOCAL_SIGNIN=1 npm run dev -- -p 3211`. "Continue locally" opens the copied `guest/`; a person's `users/<id>/` needs their real LinkedIn/Google sign-in (the OAuth redirect must match the port), and only such an account is offered the legacy root `app.db` to claim. Resume and screenshot paths in the copies still point into the live folder, so treat those files as read-only. Kill only that PID.

5. **Before committing:** `npm run typecheck && npm run lint && npm test`, then `npm run test:e2e` for anything user-facing.

6. **Pitfalls:**
   - Turbopack compiles separate module copies, so shared state must live on `globalThis`.
   - `AsyncLocalStorage.enterWith` inside an awaited helper does not reach the caller. Use `scoped()` / `withAccount()`.
   - Never resolve paths from `process.cwd()` in core (the web app runs from `apps/web`).
   - `@next/env` caches the first `loadEnvConfig`. The root `.env` is force-reloaded in `next.config.ts`.
