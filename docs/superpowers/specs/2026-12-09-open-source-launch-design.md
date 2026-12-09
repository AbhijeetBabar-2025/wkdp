# Open-source launch — design

Date: 2026-12-09. Status: decisions from the owner, the rest marked as the builder's calls.

## Why
WorkedUp goes open source (through Krantikari) so the community can run it and improve it. Each person runs their own copy with their own AI key and their own Google client, so there is no hosted service, no shared Google app to verify, and no data leaves the user's computer except to the AI and job sites they choose.

Because strangers will run an auto-apply engine against job sites nobody here controls, the launch must ship with the safety rails, not after them.

## Owner's decisions
- **License:** Apache-2.0.
- **Public home:** `github.com/AbhijeetBabar-2025/wkdp` (empty, private today). The owner makes it public.
- **History:** the public repo starts as one fresh commit of the current tree, authored with a GitHub noreply address. The private repo and its history stay untouched (the old commits hold the owner's name, local paths and email).
- **Scope before launch:** community files, safety for strangers, release automation.

## Goals
1. **Agreement before anything is submitted.**
   - The engine submits nothing (live or dry run) until the account has accepted the current usage notice.
   - Discovery and matching still run, so the first screens are not empty.
   - The notice is short and plain:
     - the user is responsible for what is sent in their name;
     - some job sites' terms forbid automated applications, so check them;
     - the AI can be wrong;
     - the first 7 days are a dry run;
     - data stays on this computer;
     - the software comes with no warranty (Apache-2.0).
   - Acceptance is stored per account (`terms_accepted` pref = notice version), so a new notice version asks again.
2. **Per-site pacing.**
   - At most `site_hourly_cap` applications per job site per rolling hour (default 4, bounds 1–20). A "site" is the registrable domain of the apply URL: `greenhouse.io`, `lever.co`, `myworkdayjobs.com`.
   - When the head of the queue is on a site that's at its cap, the engine moves to the next queued job on another site. When every queued job is on a capped site, it stops until the next tick.
   - The existing limits stay:
     - daily cap;
     - per-company cap;
     - a 30–90 s pause between applications;
     - one application at a time;
     - the 7-day dry run;
     - agent submit off by default.
3. **History people can see.**
   - A History screen in the Mac app and a `/history` page in the web app list every run, newest first: when, company, role, site, dry run or live, the result, the reason, and the check after submitting.
   - The data is the existing `apply_runs` table.
4. **No telemetry.** Bugs are reported through GitHub issues; this is stated in the README.
5. **Community files:**
   - `LICENSE` (Apache-2.0, GitHub's canonical text), `NOTICE` (credits AIHawk for ideas; no code copied), `license` fields in every `package.json`;
   - newcomer README;
   - `CONTRIBUTING.md`, `SECURITY.md` (GitHub private vulnerability reporting), `CODE_OF_CONDUCT.md` (adopts Contributor Covenant 2.1 by reference);
   - issue and PR templates.
6. **Release automation:**
   - `.github/workflows/release.yml` builds the unsigned arm64 `.dmg` on a macOS runner when a `v*` tag is pushed, and attaches it to a GitHub Release with `gh`. No third-party release action.
   - CI runs `npm run test:desktop` on a macOS runner.

## Non-goals
- Signing and notarization ($99/year Apple account; later).
- Windows and Linux builds (welcome from the community).
- Crash reporting or analytics.
- A hosted version.

## Builder's calls
- The usage notice lives in core (`packages/core/src/terms.ts`) with a version string, so web and desktop show the same words.
- **Site = registrable domain.** Its last two labels, or three for a two-letter country code under a short second-level domain such as `co.uk`. Workday tenants share `myworkdayjobs.com`, which is the platform being protected.
- **Pacing counts** runs started in the last hour with results that touch the site (submitted, dry run ok, submitting, check manually, needs you, failed): every one of them loaded the site.
- **History** shows up to 200 runs; no export yet.
