# Desktop app, Project 2: auto-apply part — design

**Status:** approved in conversation on 2026-12-08 ("yes go ahead").
**Builds on:** `2026-10-07-desktop-programme-and-shared-core-design.md` (the programme, and Project 1: the shared core, done). Decisions recorded there are not repeated here unless this design changes them.

## Why

The owner wants an installable Mac app that keeps applying to jobs without them stepping in. It keeps all data on their machine and uses their own AI. This first build is for the owner's Mac only. It is the base that Projects 3–5 (safeguards, full parity, distribution) build on.

## What changed since the October design

| October decision | Now | Why |
|---|---|---|
| Sign in with LinkedIn or Google through a loopback redirect on `127.0.0.1:3210` | **No sign-in.** The app opens straight into one local account. | The app has had per-person accounts since October. For a build only the owner uses, sign-in adds OAuth console changes and nothing else. It returns in Project 5, when other people install the app. |
| Gmail reconnected in the app | **Added in a follow-up PR** (see "Gmail" below). | It needs a Google "Desktop app" OAuth client, which the owner creates once. |

## Goals

- A Mac app (`apps/desktop`, Electron 44, which bundles Node 24) runs the same core as the web app.
- **Screens:**
  - Needs you
  - Postings
  - Favorites
  - Answers bank
  - Preferences, including the monthly AI limit
  - First-run setup: AI provider and key, plus a resume file
- **Menu-bar icon.** Closing the window keeps the engine running. The menu has Open, Pause/Resume, Check jobs now and Quit.
- **macOS notifications** when something needs the owner, when an application is submitted, and when a dry run fills a form.
- **Secrets** are stored with Electron's `safeStorage`, which is backed by the macOS Keychain. Nothing secret goes in plain files.
- An unsigned `.dmg` built with `npm run desktop:dist`.

## Non-goals

- Board, application detail, drafts and profile screens (Project 4).
- Terms, rate limits, audit log (Project 3).
- Signing, notarisation, auto-update, Windows, payments (Project 5).
- Sign-in (above).

## Gmail (follow-up)

- **Client:** the owner's own Google OAuth client of type *Desktop app*. Its ID and secret are saved together through `saveGoogleClient` (the ID must end in `.apps.googleusercontent.com`) into the Keychain-backed store; `saveSecret` stays limited to the AI keys.
- **Sign-in:** `connectGmail` starts a listener on `127.0.0.1` on a random port, only for that sign-in. It opens Google in the system browser with a random `state` and a PKCE (S256) challenge, and accepts only `GET /callback` with the same `state`. It exchanges the code with the verifier and the same redirect address, then closes. It gives up after 5 minutes. One sign-in at a time. The callback pages carry a `default-src 'none'` content security policy.
- **Core:** `googleAuthUrl` and `googleExchange` take an optional loopback redirect and PKCE values; the web app's flow is unchanged.
- **After connecting:** the existing background inbox sync picks the account up. `syncInbox` runs one sync now; `disconnectGmail` deletes the stored tokens (the owner can revoke access fully in their Google account).
- **Same scopes** as the web app: Gmail read and compose (drafts), plus `openid` and `email`.

## Anti-goals

These would make it a failure even if it works:
- The desktop app reads or writes the web app's `data/`.
- A safety rule (never re-queue a finished run, no submit outside the dry-run rules, CAPTCHA goes to the user) differs between web and desktop.
- The page in the window can reach Node or the file system.

## Approaches considered

1. **Run the Next.js server inside Electron and show it in a window.** This is the least new UI, but the owner explicitly rejected a local web server in October.
2. **Native renderer calling the core over IPC (chosen).**
   - The main process bundles the core and exposes a fixed list of named calls.
   - The renderer is a small React app with no Node access.
   - This was the owner's October choice.
3. **The renderer calls the core directly** (`nodeIntegration`). This is simpler, but any injected text in a job posting would then run with full file-system access. Rejected.

## Design

### Layout

```
apps/desktop/                     @workedup/desktop
  src/main/        index.ts (Electron wiring only), api.ts (the named calls), store.ts (secrets and settings),
                   local.ts (the local account), notify.ts (events → notifications), paths.ts
  src/preload.ts   exposes window.workedup.{invoke, on} for the allowed names only
  src/renderer/    React UI (index.html, styles.css, *.tsx)
  scripts/build.mjs   esbuild: main + preload (CommonJS, Node 24), renderer (browser)
  electron-builder.yml   unsigned macOS dmg
  tests/           vitest unit tests; e2e/ launches the built app with Playwright's Electron support
```

### Data and configuration

- **Data folder:** `<userData>/data`. On macOS, `userData` is `~/Library/Application Support/WorkedUp`. Tests set `WORKEDUP_DESKTOP_HOME` to a temporary folder.
- **Configuration:** `configureCore` gets the following before anything else starts (carry-forward h):
  - `dataDir`
  - `skillsDirs`: `packages/core/skills` in development, `<resources>/skills` when packaged
  - `resumeFolder: null`, so resumes are picked with a file dialog
  - `secrets` and `settings` from the store
- **Local account:** `findOrCreateAccount({ email: "local@desktop", provider: "guest" })` uses the core's existing shared local folder (`guest/`).
  - It's created on first start, along with its profile row.
  - `startAccount` then starts its background work.
  - The owner's real contact details live in the answers bank, as on the web.

### Secrets and settings (`store.ts`)

- **Secrets:** the Anthropic API key, or the token.
  - They're encrypted with `safeStorage.encryptString` into `<userData>/secrets.bin`.
  - They're read into memory at start and handed to the core through `secrets.get`.
- **Settings:** non-secret values (`AI_PROVIDER`, LM Studio URL and model) in `settings.json`.
- Values are never sent back to the renderer. It only sees `{ ANTHROPIC_API_KEY: true }`, meaning "set".
- If `safeStorage` isn't available, saving a secret fails with a clear message. There's never a plain-text fallback.

### Shared posting actions (core change)

The guards behind queue, skip, mark-applied and dismiss move from `apps/web/app/engine-actions.ts` into `packages/core/src/engine/actions.ts`:
- `isFinal`
- the run-in-progress check
- the states allowed for manual marking

So do Check now, saving preferences from a plain object, and the AI-limit parsing. The web's server actions become thin wrappers around them (scope, then revalidate). The desktop's named calls use the same functions, so the safety rules can't drift apart. The existing web action tests keep passing unchanged.

### Named calls (`api.ts`)

- **The list:** one object maps each name to a handler, run inside the local account's scope.
  - Read: `status`, `postings`, `needsYou`, `favorites`, `answers`, `prefs`, `setup`
  - Act: `checkNow`, `setPaused`, `endDryRun`, `queue`, `skip`, `markApplied`, `dismiss`, `addFavorite`, `removeFavorite`, `toggleFavorite`, `saveAnswers`, `savePrefs`, `saveAiCap`, `saveSecret`, `saveSettings`, `pickResume`
- **Validation:** every argument is checked: ids are positive integers and strings are capped. A rejected call returns `{ ok: false, message }` and never throws to the renderer.
- **The bridge:** `preload.ts` only forwards names on the list; the same list is checked again in `main`.
- **Refresh:** after any action, main sends `changed` to the window so the open screen reloads.

### Window security

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`.
- The page loads from a local file with a strict content security policy: `default-src 'self'`, no remote scripts.
- Navigation and new windows are refused. A posting link opens in the system browser through `shell.openExternal`, and only for `https:` addresses.
- A single-instance lock: opening the app again brings up the existing window.

### Background, menu bar, notifications

- `startAccount(local)` starts the background work. Quit waits for `stopAllBackground()`, so a submit is never cut off.
- **Notifications** (`notify.ts`, a pure function that's tested):
  - `apply:outcome` → "Applied", "Filled (dry run)", "Needs you" or "Check manually", using the sanitised reason. Skipped and failed outcomes don't notify.
  - `needsYou:changed` → only when the count goes up.
- The menu bar title shows the Needs-you count when it's above 0.

### Engine browser

- The core's Playwright engine is unchanged. It runs headless by default; the browser profile is in the account folder.
- Playwright's Chromium must be installed once (`npx playwright install chromium`). If it's missing, the run fails with the core's existing error, and the setup screen says so.

## Testing

- **Unit tests (vitest, a new `apps/desktop` project):**
  - `api.ts` against a temporary data folder: each call, argument rejection, and that a finished run is never re-queued
  - `store.ts` with a fake encryptor: round trip, no plain text on disk, refuses without encryption
  - `notify.ts`
  - `paths.ts`
- **Core:** tests for `engine/actions.ts`. The existing web action tests must pass unchanged.
- **App launch:** `npm run test:desktop` builds the app and launches it with Playwright's Electron support, using a temporary home and the engine off. It checks:
  - the setup screen shows on first start
  - saving answers works
  - the Postings screen lists a seeded posting
  - no console errors

  This runs on the owner's Mac. CI keeps running the unit tests; a CI job for launching the app (it needs a display) is a follow-up.
- The full suite, lint, typecheck and the web e2e tests stay green.

## Left to the builder

- Exact screen layouts. They reuse the web app's look (cards, tags, monospace details) so both apps feel like one product.
- The tray icon art: a simple template image.
- Whether the renderer bundles React, which is already used in the repo (the builder's call: yes).
