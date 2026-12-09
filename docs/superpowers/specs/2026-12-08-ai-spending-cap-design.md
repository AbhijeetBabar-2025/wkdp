# AI spending cap

**Status:** Approved (decisions made in auto mode, listed below) · **Date:** 2026-12-08

## Why
Phase 3 records what every AI call costs. Nothing stops the cost growing: a big inbox backlog or a long apply queue on Opus can add up without anyone noticing. A monthly limit per account makes the spend predictable.

## Goals
- An optional monthly limit in US dollars, set in Settings → AI usage (blank = no limit).
- Before every Claude call, the month's estimated spend is checked; at or over the limit, the call isn't made.
- Reaching the limit loses no work: anything that couldn't run waits for the next month or a higher limit.
- Settings shows "This month: $X of $Y"; the engine panel says when the limit is holding the queue.

## Non-goals
- No per-call or per-run limits, and no warnings by email or notification.
- LM Studio is never limited: it costs nothing.
- Not exact: the check runs before a call, so the last call can take the month slightly over the limit.

## Approaches
- A. *Check in the Claude provider layer and stop the callers gracefully* (chosen): one check covers every Claude call; each caller already has a "try later" path (the outage path in matching, the unsynced backlog in inbox sync, the hold in the apply queue).
- B. Check at each call site: many places to keep in step, easy to miss one.
- C. Use Anthropic's workspace spend limits: per organisation, not per account, needs the Console, and doesn't cover the app's own accounting.

## Design
- Pref `ai_monthly_cap_usd` (blank by default). Month = calendar month in the server's local time.
- `usage.ts`: `monthSpend()`, `aiCap()`, `aiLimitReached()`, `AiLimitError`, `assertWithinAiLimit()`. With no account in scope, the check is skipped (there's no limit to read).
- `claude.ts`: `claudeWrite`, `claudeJson` and `claudeAgentTurn` call `assertWithinAiLimit()` first.
- Callers:
  - **Matching** (`pipeline.ts`): an `AiLimitError` stops the batch like an outage; no failure is counted against the posting.
  - **Apply queue** (`drainQueue`): holds (like Pause) while the provider is Claude and the limit is reached.
  - **Apply run** (`engine.ts`): a limit reached mid-run ends it in Needs you: "Monthly AI limit reached during this run…".
  - **Inbox sync** (`sync.ts`): stops at the first `AiLimitError`; the rest of the batch stays unsynced, and the sync window doesn't move.
- **Settings:** a number field in the AI usage card (`saveAiCapAction`, scoped), and "This month: $X of $Y".
- **Engine panel:** a "AI limit reached" tag when it holds the queue.

## Decisions (auto mode)
1. Calendar month, not a rolling 30 days: it matches how bills work.
2. Reaching the limit holds work rather than skipping it.
3. No default limit: existing users see no change until they set one.

## Testing
Month spend and the limit check (blank, under, at, other month); Claude calls refused at the limit without a request; LM Studio unaffected; matching stops without counting attempts; the queue holds; an in-run limit ends in Needs you; sync keeps the backlog; the settings action validates input; the card and panel render.
