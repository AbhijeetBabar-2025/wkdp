# Contributing to Offerward

Thanks for helping. Offerward helps people apply for jobs, so a bug can send a wrong application in someone's name. Changes are welcome, and the safety rules below are not optional.

## Set up

You need Node 26 (see `.nvmrc`) and, for the Mac app, macOS on Apple Silicon.

```bash
git clone https://github.com/AbhijeetBabar-2025/wkdp.git offerward && cd offerward
npm install
npx playwright install chromium   # the browser the engine fills forms in
npm run demo                      # the web app with dummy data on http://localhost:3100
npm run desktop                   # the Mac app (keeps its data in ~/Library/Application Support/Offerward)
```

You don't need any keys to run the tests or the demo. To try the AI parts, use your own Claude API key or LM Studio (see the README).

## Where things are

- `packages/core`: all app logic (TypeScript, no build step).
- `apps/web`: the Next.js app.
- `apps/desktop`: the Electron Mac app.
- `packages/core/apply-guides/*.md`: one guide per job site for the AI apply agent. Writing a guide is the easiest way to add a site (see the README, "The AI apply agent").
- `docs/superpowers/specs`: design docs. Read the newest one for the area you change.
- `AGENTS.md`: the rules for the codebase, for people and coding agents alike.

## Before you open a pull request

```bash
npm run typecheck && npm run lint && npm test
npm run test:e2e        # anything a user can see in the web app
npm run test:desktop    # anything in apps/desktop (needs a Mac)
```

- Sign off every commit: `git commit -s` (see below).
- Write a test for new behaviour, and a failing test first for a bug fix.
- Keep pull requests small and focused; explain why, not only what.
- Don't weaken a test or a check to make it pass.

## Safety rules (these get a pull request closed)

- **Nothing is submitted without the user's say-so:** the usage notice, the dry run, the daily, company and site limits, and **Needs you** for anything uncertain must keep working.
- **Emails are sent only when the user clicks Send.**
- **Never bypass a CAPTCHA** or other bot detection, never create accounts or type passwords for the user.
- **Never load linkedin.com or indeed.com pages from the engine.**
- **Tests never touch the network or submit real applications.** Use the fixtures and fakes already in `tests/`.
- **No telemetry,** and no personal data in issues, fixtures or screenshots: use `example.com`/`example.test` and made-up names.
- Every database access runs inside an account scope (`withAccount` in the core, `scoped()`/`scopedApi()` in the web app). `apps/web/tests/scoping.test.ts` checks it.

## Reporting bugs and ideas

Use the issue templates. For a security problem, don't open an issue: see [SECURITY.md](SECURITY.md).

## Sign off your commits (DCO)

Every commit must be signed off, certifying the [Developer Certificate of Origin](https://developercertificate.org): that you wrote it, or otherwise have the right to submit it under the project's license. Use `git commit -s`, which adds a line like:

```
Signed-off-by: Your Name <you@example.com>
```

It must match the commit's author. Commits by bots such as Dependabot are exempt. A CI check (`dco`) fails pull requests with commits that aren't signed off; to fix them, run `git rebase --signoff main` and push again with `--force-with-lease`.

By contributing, you agree that your contribution is licensed under the Apache License 2.0, like the rest of the project. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
