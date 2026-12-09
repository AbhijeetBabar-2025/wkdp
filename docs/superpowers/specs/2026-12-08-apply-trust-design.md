# Phase 3 — Trust what it did

**Status:** Approved (decisions made in auto mode, listed under "Decisions") · **Date:** 2026-12-08

## Why
Phases 1 and 2 let WorkedUp find more jobs and fill forms on more sites. This phase is about knowing whether the work actually happened and what it cost:
- After Submit, today's check is one regex per site. When it misses (a new confirmation wording, a page that reloads), the run lands in "Check manually" even when it went through, and a validation error after Submit looks the same as a success that wasn't recognised.
- The apply agent stops when it repeats the *same* call four times, goes idle, or reaches 40 calls. A loop between two or three steps (open dropdown, pick, reopen…) burns all 40 calls before stopping.
- Every AI call costs money (Claude) or time (LM Studio), and nothing shows how much.

## Goals
1. **Submit verdict.** After Submit, every run records a verdict (submitted / rejected / unknown), who decided it (the page's confirmation text, or the AI check), and a one-line reason. The verdict is shown with the run.
2. **Stuck-loop detection.** The agent stops early when it cycles between a few steps (no AI needed), and an AI judge reviews progress at intervals and stops a run that's going nowhere.
3. **AI usage and cost.** Every AI call records its tokens, with a cost estimate for Claude. Settings shows the last 30 days by purpose and model. Each apply run shows what it cost.

## Non-goals
- No retry after Submit, whatever the verdict. A click may have created an application; the existing invariant stays.
- No screenshots sent to the AI. The verdict reads page text only, so LM Studio text models work and it stays cheap. The screenshot is still saved for the user.
- No budgets or spending caps (could come later, built on the usage table).
- No billing data from Anthropic's admin API. Costs are estimates from published prices.

## Anti-goals
- An AI verdict must never turn a visible error into "submitted".
- Usage tracking must never break or slow an AI call: if recording fails, the call's result still returns (the failure is logged).
- Page text is untrusted: both judges treat it as data, never instructions.

## Approaches considered
**Submit verdict**
- A. *Regex first, AI only when it misses* (chosen). The regex is free and already right on known sites; the AI is called only in the uncertain case.
- B. AI on every submit. Costs a call per application and can contradict a regex that's definitely right.
- C. Screenshot to a vision model. More robust to odd layouts, but rules out LM Studio text models and costs more.

**Stuck detection**
- A. *Deterministic cycle check every call + AI judge every 10 calls* (chosen). The cycle check catches A-B-A-B loops for free; the judge catches slow loops with changing inputs (retyping the same field with different values).
- B. AI judge only. Misses quick loops between judge calls and costs more.
- C. Lower MAX_CALLS. Cuts long legitimate forms (Workday) short.

**Usage tracking**
- A. *Record in the provider layer (`claude.ts`, `lmstudio.ts`) into an `ai_usage` table, with an async-local "run" tag* (chosen). Every call site is covered without changing call signatures; the engine tags its calls with the run id.
- B. Return usage from every function. Touches every caller.
- C. Anthropic's usage/cost admin API. Needs an admin key, covers the whole organisation (not this app), and nothing for LM Studio.

## Design
### 1. Submit verdict (`packages/core/src/apply/verdict.ts`)
- `apply_runs` gains `verdict TEXT` (`submitted` | `rejected` | `unknown`), `verdict_by TEXT` (`page` | `ai` | `none`), `verdict_reason TEXT`.
- After Submit the engine waits for the site's confirmation as today (20 s). Then:
  - confirmation seen → `submitted`, by `page`.
  - a CAPTCHA is visible → `unknown`, by `none`, "Verification challenge after Submit" → check_manually. No AI call.
  - otherwise, if AI is set up → `judgeSubmission({ url, text, company, title })` via `llm.json()` with a zod schema `{ verdict, reason }`. Page text is the first 4,000 characters of the body, wrapped as data.
    - `submitted` → run result **submitted**, application created as today, reason "Submitted — confirmed by the AI check: …".
    - `rejected` → **check_manually**, reason "The site showed a problem after Submit: …".
    - `unknown` → **check_manually**, "No confirmation seen after Submit", with the AI's reason as verdict_reason.
  - AI not set up, or the call fails → `unknown`, by `none`, check_manually as today. A failure is logged with the reason.
- The judge prompt says: answer `submitted` only when the page clearly says the application was received; `rejected` when it shows an error, a required-field message or the form again with problems; otherwise `unknown`.

### 2. Stuck-loop detection (`packages/core/src/apply/agent.ts`)
- **Cycle check (every call):** keep the keys (`tool + input + result`) of the last calls. If the last 3 repetitions of a period-2 or period-3 pattern are identical (6 or 9 calls), stop with blocked `stuck`: "The AI went round the same steps without progress." The existing same-call repeat stop stays.
- **AI judge (every `JUDGE_EVERY` = 10 calls):** `AgentContext` gains an optional `judge(log) => Promise<{ stuck: boolean; reason: string }>`. The log is the last 10 calls as `tool(input) → result` lines (results cut to 200 characters) plus the current URL. On `stuck: true` → blocked `stuck`, summary "AI check: …". A judge error is logged and the run carries on.
- The engine supplies the judge (`judgeProgress` in `verdict.ts`, via `llm.json()`) when AI is set up.

### 3. AI usage and cost (`packages/core/src/usage.ts`)
- New table `ai_usage(id, at, provider, model, purpose, run_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)`; `cost_usd` is null when the model's price isn't known (LM Studio: 0).
- `recordUsage(entry)` writes a row in the current account's database. With no account in scope, it's skipped with a console warning; any database error is logged, never thrown.
- `withUsageTag({ runId }, fn)` (AsyncLocalStorage on `globalThis`, like the account scope) tags every call made inside `fn`. The engine wraps each apply run.
- Purposes: `write` (writing), `classify` (JSON), `agent` (agent turns), `judge` (both judges, tagged by the engine).
- Prices (USD per million tokens; input / output / cache read; cache write = 1.25 × input), from Anthropic's published prices, December 2026: Opus 5.5 4 / 20 / 0.20; Sonnet 5.5 2 / 10 / 0.10; Haiku 4.5 1 / 5 / 0.10; Haiku 5.5 0.10 / 0.50 / 0.01; Fable 5.2 8 / 40 / 0.20. The cost uses the model the response names (a server-side fallback may answer with another model). Unknown model → tokens only.
- Claude: read `usage` from each response (`input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`). LM Studio: `usage.prompt_tokens` / `completion_tokens`, cost 0.
- `usageSummary(days = 30)` → totals by purpose and by model; `runCost(runId)`.
- **Settings:** a "🧾 AI usage (last 30 days)" card: total estimated cost, calls and tokens, a small table by purpose and by model, and the note "Estimates from published prices; your Anthropic bill is the source of truth."
- **Application page:** the auto-apply block shows the verdict ("Confirmed by the page" / "Confirmed by the AI check: …") and "AI cost for this application: $x.xx".

## Decisions (made in auto mode, open to change)
1. An AI "submitted" verdict counts as submitted (the screenshot is kept, and the reason says it was the AI check). Leaving these in Check manually would make the check pointless.
2. "Rejected" goes to Check manually, never retried: the click happened, and some sites save partial applications.
3. Text-only judging, so it works on LM Studio and costs about a cent or less per call on Haiku.
4. Judge every 10 agent calls; the cycle check looks for period 2 and 3 repeated 3 times.
5. The judges use the classify model (`CLASSIFY_MODEL`, default Haiku 4.5), not the agent's model.
6. Usage is per account (in `app.db`), like all other data.

## Testing
- Verdict: the engine with a fake fetcher, a fixture page that doesn't confirm, and an injected judge → each verdict gives the right result, reason and columns; a CAPTCHA skips the judge; a throwing judge → unknown.
- Agent: a scripted model alternating two calls stops at the cycle check; a judge returning stuck stops at call 10; a throwing judge doesn't stop the run.
- Usage: cost maths per model, unknown model → null, LM Studio → 0; `withUsageTag` tags rows; recording with no account doesn't throw; Claude and LM Studio paths record from mocked responses.
- Web: the settings card renders with data and with none; `scoping.test.ts` still passes.
- No network in any test.
