# Offerward

**An open-source job-hunt assistant that runs on your own computer.** It finds jobs that fit your resume, fills company application forms for you (a 7-day dry run first, so you can check its work), keeps a board of every application up to date from your Gmail, and drafts recruiter replies that are sent only when you click Send.

- **Yours, locally.** No accounts with us, no server, no telemetry. Your data stays on your computer and goes only to the AI you choose (Claude, or a free local model through LM Studio or Ollama) and to the job sites it applies to.
- **Bring your own AI.** A Claude API key or Claude sign-in, or a local model in LM Studio or Ollama, which Offerward finds by itself; for Gmail, your own Google OAuth client (5 minutes, steps in the app).
- **Careful by default.** Nothing is submitted until you accept a short usage notice. Then: a 7-day dry run, at most 15 applications a day, 2 per company per 30 days and 4 per job site per hour, one at a time with a pause between, a History of every run, and **Needs you** for anything uncertain (CAPTCHAs, legal questions, missing answers).
- **Two ways to run it:** the Mac app (menu bar, no sign-in) or the web app (`npm run dev`; several people can share one install, each with a private account).

> **Use it responsibly.** You are responsible for every application sent in your name. Some job sites' terms forbid automated applications: check the terms of the sites you use. Offerward is provided as is, without warranty (Apache License 2.0). Read [Responsible use](docs/RESPONSIBLE_USE.md) and [Privacy](PRIVACY.md) before you start.

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Built with ideas from [AIHawk](https://github.com/feder-cr/Jobs_Applier_AI_Agent) and the [ResumeSkills](https://github.com/Paramchoudhary/ResumeSkills) prompts (see [NOTICE](NOTICE)); part of the Krantikari mission of making complex systems simple for everyone.

## What it does

- **LinkedIn or Google sign-in** (verified email only; one account per email) plus **profile and resume import**. You can upload files or import them from a resume folder (`~/Documents/Resumes` by default).
- **Gmail monitoring**: job emails are classified by Claude, and the board updates itself.
  - **Green**: applied
  - **Red**: rejected (🪦 Graveyard)
  - **Blue**: interviewing
  - **Gold**: offer (💰 Loot)
  - **Orange**: recruiter ping
  - **Grey**: ghosted (30 days with no activity)
- **Manual control**: set any status yourself (manual always wins over email), and keep interview notes for each round.
- **Human-in-the-loop recruiter replies**: when this is turned on, recruiter and interview emails get an AI-drafted reply.
  - The reply is saved as a **Gmail draft in the same thread** and shown on the Drafts page.
  - Nothing is ever sent unless you press **Send → Yes, send**.
- **ResumeSkills tools on each job**: fit analysis (`job-description-analyzer`), tailored resume (`resume-tailor`) and cover letter (`cover-letter-generator`).

## Repository layout

- `packages/core` holds the app logic (`@offerward/core`).
- `apps/web` holds the Next.js app.
- `apps/desktop` holds the Mac app (Electron); see [The Mac app](#the-mac-app-desktop).
- All `npm run …` commands still run from the repo root.
- `data/` and `.env` stay at the root. `data/accounts.db` holds accounts and sessions, and each person's tracker data lives in `data/users/<id>/`.

## Run

```bash
git clone https://github.com/AbhijeetBabar-2025/wkdp.git offerward && cd offerward
cp .env.example .env    # fill in the keys below
npm install
npm run dev             # http://localhost:3000
npm run seed            # optional: dummy data. Before any account exists it fills the root data/app.db (offered to the first sign-in to claim; "Continue locally" uses data/guest/, not the root). Once data/accounts.db exists, pass --email you@x.com to seed that account. --force replaces only that app.db
```

To use it like an installed Mac app (it starts at login and lives in the Dock), see [docs/install-mac.md](docs/install-mac.md).

## The Mac app (desktop)

A Mac app that keeps auto-apply running from the menu bar. It runs the same core as the web app, with its own data in `~/Library/Application Support/Offerward/`; it never reads the web app's `data/`. Download the `.dmg` from the GitHub Releases page, or build it yourself. It is unsigned (see below) and built for Apple Silicon Macs.

```bash
npm run desktop          # build and open it from the repo
npm run desktop:dist     # build apps/desktop/release/Offerward-<version>-arm64.dmg
npx playwright install chromium   # once per Mac: the browser the engine fills forms in
```

- **First start** opens Setup: choose Claude (your API key goes in the macOS Keychain through Electron's `safeStorage`, or use an `ant auth login` sign-in) or a local model (found automatically when LM Studio or Ollama is running), add a resume file, and fill the answers bank. There is no sign-in: the app uses one local account.
- **First of all**, a short usage notice: nothing is filled or sent until you accept it.
- **Screens:** Needs you, Postings, History (every run, dry run or live), Favorites, Answers, Preferences (including job sources and the monthly AI limit) and Setup. The board and drafts come later.
- **Gmail (optional, Setup step 4):** create an OAuth client ID of type **Desktop app** in Google Cloud Console (Gmail API enabled, your address added as a test user), and paste its ID and secret into Setup; they go in the Keychain. **Connect Gmail** opens Google in your browser and finishes on a one-time `127.0.0.1` address with PKCE, so no redirect URI needs registering. The inbox then syncs in the background, as in the web app; replies are still sent only when you click Send.
- **Closing the window** keeps the engine running; the menu-bar icon shows how many jobs need you and has Pause, Check jobs now and Quit. Quit waits for a running application to finish. macOS notifications say when a job was applied, filled in a dry run, or needs you.
- **The unsigned app:** macOS blocks it the first time. Right-click Offerward in Applications → Open, then Open again.
- **Safety:** the window has no Node or file access; it can only make the named calls in `apps/desktop/src/shared/names.ts`, checked again in the main process. Queue, skip and mark-applied use the same core checks as the web app (`packages/core/src/engine/actions.ts`).
- **Logo:** the robot fist in `apps/desktop/assets/brand/` (app icon, mark, one-colour versions, horizontal lockup). All are drawn by `apps/desktop/scripts/make-logo.py`: change the colours there and rerun it.
- **Tests:** `npm test` includes the desktop's unit tests; `npm run test:desktop` builds the app and drives it with Playwright (needs a display, so it runs on a Mac).

## Tests

| Command | What it runs |
|---|---|
| `npm test` | Unit + **feature automation** + **security** suites (offline; Gmail/Claude mocked, real SQLite) |
| `npm run test:e2e` | Builds, boots the app on :3123 with seeded data, runs **HTTP security tests** |
| `npm run test:all` | Both |
| `npm run test:desktop` | Builds the Mac app and launches it with Playwright: Setup, answers, postings, window security, the menu-bar close (Mac only) |

All suites are driven by `packages/core/tests/fixtures/dummy-data.json`: a profile, resumes, applications, and an inbox with every email type. It also contains hostile payloads (XSS, SQL injection, header injection, path traversal, a prompt-injection email, a forged cookie).

CI runs all of this on every push/PR, plus secret scanning, Semgrep SAST, dependency audit and (optionally) SonarQube on a self-hosted runner — see [docs/ci.md](docs/ci.md).

- `packages/core/tests/features.test.ts` covers:
  - profile and resumes, inbox sync (green/red/blue/gold)
  - matching and idempotency, the review queue
  - manual override, interview notes, ghosting
  - HITL drafts, including asserting **nothing is sent during sync**
  - ResumeSkills tools and the offline replay
- `packages/core/tests/security.test.ts` (plus `apps/web/tests/security-web.test.ts`) covers:
  - session signing and tampering
  - XSS (URLs, markdown), SQL injection, email header injection
  - path traversal and upload sanitization
  - secrets kept out of git and out of the source
  - "only one send path" and "every server action checks the session"
- `apps/web/tests/e2e/security-http.test.ts` covers:
  - auth gating on every page, forged cookies, cookie flags
  - OAuth `state` CSRF checks, XSS escaping in real rendered HTML
  - security headers, 404s for unknown or garbage ids
  - `npm audit` (fails on high or critical)

Known and accepted: `npm audit` reports 3 moderate findings in `sprintf-js`. It comes via `argparse`, which only mammoth's command-line tool uses; the library code the app calls never loads it, and no patched version exists yet.

## Sign-in and accounts

- Sign in with **LinkedIn** or **Google**. Both give a verified email, and the same email (case and spaces ignored) always opens the same account.
- Each account has its own database, resumes, screenshots and browser profile under `data/users/<id>/`, and its own Gmail connection and background work. Accounts cannot see each other's data.
- Add `${APP_URL}/api/auth/google/callback` (for example `http://localhost:3000/api/auth/google/callback`) to the Google OAuth client's redirect URIs. Connecting Gmail from Settings uses the separate `/api/google/callback` URI, so keep both.
- `LOCAL_SIGNIN=1` shows **Continue locally**, a shared guest space that isn't tied to any email. Use it for demos and tests only (`npm run demo` turns it on); leave it off for real use.
- **Upgrading from the single-user version:** the first time someone signs in with LinkedIn or Google, an **Existing data found** page offers the old `data/app.db` and resumes. Choosing **Yes, this is mine** moves them into that account and keeps a `data/legacy-backup-*` copy. Nothing is deleted.

## One-time setup

1. **Claude**: put `ANTHROPIC_API_KEY` in `.env`, or skip the key and run `ant auth login` once (a browser sign-in to your Claude Console account; usage is billed there the same way, and Max, Ultra and Team plans include monthly API credits you can claim in claude.ai under Settings, Billing). Emails are classified with Claude Haiku 4.5, and replies and documents are written with Claude Sonnet 5.5. You can override either with `CLASSIFY_MODEL` / `WRITE_MODEL`.
2. **Google (Gmail)**:
   - In Google Cloud Console, create a project and enable the **Gmail API**.
   - On the OAuth consent screen, choose External and add yourself as a **Test user**.
   - Under Credentials, create an OAuth client ID of type **Web application** with the redirect URIs `http://localhost:3000/api/google/callback` (Gmail) and `http://localhost:3000/api/auth/google/callback` (Google sign-in).
   - Copy the client ID and secret into `.env`, then use Settings → **Connect Gmail**.
3. **LinkedIn**:
   - Create an app at linkedin.com/developers and add the product **Sign In with LinkedIn using OpenID Connect**.
   - Set the redirect URL to `http://localhost:3000/api/auth/linkedin/callback`.
   - Copy the client ID and secret into `.env`.
   - LinkedIn's API only gives name, email and photo, so import your full profile with LinkedIn's **Save to PDF** on the Profile page.

## Local AI (LM Studio or Ollama) instead of Claude

**On the same computer, nothing to set.** Start LM Studio's server (Developer tab) with a model loaded, or run Ollama with a model pulled. With no Claude key or sign-in, Offerward finds it by itself:
- it asks only `127.0.0.1`, ports 1234 and 11434;
- it uses the model loaded in LM Studio, with its loaded context length;
- it never loads a model itself.

Settings, Setup or `AI_PROVIDER` always win, and `OFFERWARD_LOCAL_AI=off` turns the search off.

**On another computer**, set `AI_PROVIDER=lmstudio` and `LMSTUDIO_URL=http://<mac-mini-ip>:1234/v1` in `.env`. In LM Studio, open the Developer tab, start the server and turn on **Serve on Local Network**. Ollama works the same way at `http://<ip>:11434/v1`.

- Every AI call (email sorting, replies, fit, tailoring, cover letters) goes to the local model through `packages/core/src/llm.ts`.
- `LMSTUDIO_CONTEXT` must match the context length the model is loaded with (found automatically for LM Studio on the same computer; Ollama is assumed to use 4096). When a prompt is too long, the ResumeSkills framework text is trimmed. The rules, your resume and the email or job are never cut.
- Loading the model with 16k–32k context gives noticeably better replies and fit reports.
- With Qwen2.5-14B on a Mac mini, sorting takes about 3 s per email, a reply about 30 s and a fit analysis about 70 s.

## Auto-apply (milestone 1)

Applies **only on company application pages** (Greenhouse, Lever, Ashby; others are prepared for you to review).
Jobs come from up to 10 **Favorites** and from your **LinkedIn job-alert emails** (resolved to the company's own posting; LinkedIn pages are never opened).

1. Profile → **Answers bank**: fill contact, eligibility and consent answers. The bot never guesses anything that isn't there.
2. Settings → **Auto-apply preferences**: titles, locations, keywords, limits (default 15/day, 2 per company per 30 days, min match 75).
3. Favorites → add companies. The first 7 days are a **dry run**: forms are filled and screenshotted but not submitted. Review them on Postings / the Board, then **End dry run**.
4. Anything uncertain — CAPTCHAs, legal agreements, employer AI-policy questions, missing answers — lands in **Needs you** with the form link and a screenshot.

`npm run live:dry -- <job url>` fills one real posting in a visible browser and never submits. It works on a temporary copy of your data. Add `--email you@x.com` to use your signed-in account's data, and `--resume <file>` to use a specific resume file for the run (added to the copy only). Add `--app-browser` to use the app's own browser profile, so a site you signed in to there (Workday) stays signed in; the app mustn't be applying at the same time.

### The AI apply agent (Workable, SmartRecruiters, Recruitee, Workday, iCIMS)

Sites without a fixed adapter but with a **site guide** (`packages/core/apply-guides/<site>.md`) are filled by an AI agent that works through the form step by step. It runs on Claude (`AGENT_MODEL`, default `claude-opus-5-5`; an API key or `ant auth login`) or, free and private, on LM Studio when that's the provider. A local model needs tool-calling support (Qwen 2.5 works) and a 32k context (`LMSTUDIO_CONTEXT=32768`). Small local models get stuck or skip fields more often than Claude; with agent submit off, you review every form anyway. Before a browser opens, one request to the board's public API checks the job is still listed.

- The agent never creates accounts, types passwords, uses "Sign in with Google/LinkedIn", or solves CAPTCHAs. For Workday (and iCIMS sites that ask for a password), sign in to the company's site once in the app's browser profile; otherwise the posting lands in **Needs you** asking you to.
- iCIMS shows its form inside a frame; the app opens the job link with `in_iframe=1` (the guide's `open:` setting) so the agent sees the form itself. Any iCIMS button with "Submit" in it, "Submit Profile" included, counts as the final one: the agent never clicks it.
- The agent never clicks the final submit button. It names it, and the app clicks it only after the dry-run week, the pause and your-changes checks, **and** only when Settings → "the AI agent may submit" is ticked (off by default: filled forms wait in **Needs you**).
- To add a site, write a guide: front matter `name` (the posting's ATS id), `hosts` (where the agent may be), optional `confirm` (confirmation text regex), optional `open` (query settings added to the job link, e.g. `in_iframe=1`), then short notes for the model.
- The agent stops early when it goes round the same few steps, and every 10 steps a quick AI check (the classify model) asks whether it's still getting anywhere.

### Checking what happened, and what it cost

- **After Submit**, the app looks for the site's confirmation message. When it doesn't recognise one, a quick AI check reads the page text: a clear confirmation counts as submitted (the reason says the AI check decided), an error or validation message goes to **Check manually** with what the site said, and anything unclear goes to **Check manually** as before. Nothing is ever retried after the Submit click.
- **AI usage:** every AI call records its tokens. Settings → **AI usage** shows the last 30 days by use and by model, with a cost estimate from published Claude prices (LM Studio counts as free). Each auto-applied job shows what its run cost. Your Anthropic bill is the source of truth.
- **Monthly AI limit** (optional, Settings → AI usage): once this calendar month's estimated Claude spend reaches it, Claude isn't called until next month or a higher limit. Nothing is lost: job matching and inbox sync pick up where they stopped, and the apply queue waits like it does when paused. A run that reaches the limit midway goes to **Needs you**. Local models are never limited.

## How it works

- `apps/web/instrumentation.ts` starts a poller that checks Gmail every N minutes (set in Settings) while the app runs. **Sync inbox** checks immediately.
  - The first sync looks back 60 days.
  - Only job-related messages (a Gmail query prefilter) are sent to Claude.
- Emails are matched to applications by Gmail thread first, then by normalized company + role.
- If classification confidence is below the threshold, the email goes to **Needs a human** on the Board.
- Data lives in `data/` (gitignored): `accounts.db` for accounts and sessions, and per account `data/users/<id>/app.db` (SQLite via `node:sqlite`) plus its `resumes/`. Sign-in sessions last 30 days and survive restarts.
- The ResumeSkills SKILL.md files are read at runtime from `../.claude/skills/` and used as system prompts.

Key files:
- `packages/core/src/sync.ts`: the email pipeline
- `packages/core/src/status.ts`: status rules
- `packages/core/src/drafts.ts`: HITL replies; `sendPendingDraft` is the only send path
- `packages/core/src/gmail.ts`, `classify.ts`, `match.ts`

## Privacy

Offerward has no telemetry, analytics or crash reporting. Nothing about you or your use reaches the project. What it stores, what it sends and to whom, and how to delete it: [PRIVACY.md](PRIVACY.md). To report a bug, open a GitHub issue (remove personal details from logs and screenshots first). To report a security problem, see [SECURITY.md](SECURITY.md).

## License

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). The vendored ResumeSkills prompts in `packages/core/skills/` keep their MIT license. The Mac app lists every bundled package's license in `THIRD_PARTY_LICENSES.txt` (Setup → Open-source licenses), generated at build time by `apps/desktop/scripts/licenses.mjs`.
