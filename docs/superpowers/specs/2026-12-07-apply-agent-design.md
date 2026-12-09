# Apply agent with site guides (Phase 2)

Date: 2026-12-07 · Branch: `feat/apply-agent` · Roadmap: Phase 2 of the AIHawk-inspired plan (Phase 1: `2026-12-07-discovery-expansion-design.md`).

## Why
Phase 1 finds jobs on Workable, SmartRecruiters and Recruitee (and feeds link to Workday), but the apply engine only has fixed adapters for Greenhouse, Lever and Ashby. Those postings currently go straight to "Needs you". Writing a fixed adapter per site is slow and brittle. AIHawk solves this with an AI that drives the browser step by step, guided by a short Markdown note per site. We port that idea (not its code) into the existing engine, keeping every safety rule the engine already has.

## Approaches considered
1. **Fixed adapters per site** (like greenhouse/lever/ashby): predictable and cheap, but one adapter per site, and multi-step or shadow-DOM forms (SmartRecruiters, Workday) are a lot of code each.
2. **AI agent with site guides** (chosen by the user): one tool-calling loop over a small set of browser tools, plus one Markdown guide per site. Covers many sites, Workday included; costs AI tokens per application and is less predictable, so it sits behind stricter gates.
3. **AI fills a one-page form read once** (extend the generic adapter): cheap, but can't handle multi-step forms, which is most of the new sites.

## Goals
- Postings on an ATS with a guide (Workable, SmartRecruiters, Recruitee, Workday) are filled by the agent instead of going to Needs you.
- The engine's existing gates still apply: dry-run window, pause, C1 re-check before submit, `submitting` → `check_manually`, idempotency, blocked job boards, CAPTCHA → user.
- The run leaves the same record as today (fields, AI answers, screenshots) so the "What the bot submitted" card works.

## Non-goals / anti-goals
- **No account creation.** The agent never creates a candidate account, never types a password, never reads email codes. Sites that need a sign-in (Workday) work only if the user has signed in once in the app's browser profile; otherwise → Needs you ("Sign in to … once").
- **Never "Sign in with Google/LinkedIn"**, never leaves the guide's hosts, never loads linkedin.com/indeed.com.
- **The model never submits.** Clicking a final submit control is refused by the click tool; the code clicks the control the model names in `finish_form`, and only after every gate passes.
- **Never guesses** ID numbers, references, or qualifications the profile doesn't claim; demographic questions get "decline to answer".
- No CAPTCHA handling: hand it to the user.

## Design
- **Guides**: `packages/core/apply-guides/<ats>.md`, our own words. Front matter: `name` (ATS id), `hosts` (comma list; the agent may only be on these, or their subdomains), optional `confirm` (regex of confirmation text). The body is site notes for the model. Loaded by `src/apply/guides.ts`; the folder resolves next to the core's vendored skills folder, so a configured host needs no new setting.
- **Liveness check** (`src/apply/liveness.ts`): before a browser opens, one HTTP request re-lists the posting's board through the existing `listBoardJobs`; if the job is gone → `skipped: Posting is closed`. Network errors don't block (unknown = go ahead).
- **Agent** (`src/apply/agent.ts`): a manual tool-use loop.
  - Tools: `look` (a numbered list of visible form controls, including open shadow roots, plus a short page-text excerpt), `fill`, `choose` (select / radio / checkbox), `upload` (resume or a cover letter written by the app), `click` (refuses final-submit controls), `finish_form` (`ready | blocked`, `blocked_by`, `summary`, `submit_ref`, `missing`).
  - The candidate's answers bank, profile and job are in the first user message; page content is marked untrusted.
  - Stops: `finish_form`; a turn cap (40 tool calls); the same call with the same result 4 times in a row; 3 replies in a row without a tool call; the page leaving the guide's hosts; a visible CAPTCHA.
  - Model call through `src/claude.ts` `claudeAgentTurn` (Messages API, beta endpoint for server-side refusal fallback, top-level prompt caching, strict tool schemas, `tool_choice: auto`). The model is `AGENT_MODEL`, default `claude-opus-5-5`. The agent needs Claude: with the LM Studio provider the run goes to Needs you with a clear reason.
- **Engine integration**: `applyPosting` picks the agent when the posting's ATS has no fixed adapter but has a guide. The agent's result maps to the engine's outcomes: `blocked` → needs_you (with the reason), `ready` → screenshot, then the same gates as fixed adapters. Live submit additionally needs the new pref `agent_submit = "1"` (default off), so by default an agent run ends as "Filled by the AI agent — review and submit" in Needs you after the dry-run window. Confirmation after submit: the guide's `confirm` regex or the generic confirmation text, with the submit control gone.
- **canAutoApply** includes ATSs with a guide, so Queue shows and the pipeline queues them.
- **Workday** is detected (`<tenant>.<wdN>.myworkdayjobs.com`) for the apply step only; it has no board fetcher (Phase 1 didn't add one), so it's left out of the board crawl list.

## Builder's calls
- Tool-call cap 40, repeat stop at 4, idle stop at 3: AIHawk's numbers, adjusted.
- Element refs are `data-wu-ref` attributes set by `look`; a stale ref returns an error to the model, which calls `look` again.
- Tests use a scripted fake model and local HTML fixtures; no network, no real submissions.
