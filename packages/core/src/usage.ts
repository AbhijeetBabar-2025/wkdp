import { AsyncLocalStorage } from "node:async_hooks";
import { currentAccount } from "./account";
import { all, get, run } from "./db";
import { getPref } from "./engine/prefs";

// What every AI call used, per account, with a cost estimate from published prices (Anthropic's bill is the
// source of truth). Recording never breaks or slows the call it records.

export type Purpose = "write" | "classify" | "agent" | "judge";
export type UsageEntry = {
  provider: "claude" | "lmstudio";
  model: string;
  purpose: Purpose;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
};

// USD per million tokens: input, output, cache read. A 5-minute cache write is 1.25 × input. Prices as of December 2026.
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
};
const CACHE_WRITE = 1.25;

/** The price row for a model id, dated snapshots included (claude-haiku-4-5-20251001). */
function priceFor(model: string) {
  const key = Object.keys(PRICES).find((k) => model === k || model.startsWith(`${k}-`));
  return key ? PRICES[key] : null;
}

/** Estimated USD for one call; null when the model's price isn't known. A local model costs nothing. */
export function costOf(e: Omit<UsageEntry, "purpose">): number | null {
  if (e.provider === "lmstudio") return 0;
  const p = priceFor(e.model);
  if (!p) return null;
  return (e.inputTokens * p.input + e.outputTokens * p.output + (e.cacheReadTokens ?? 0) * p.cacheRead + (e.cacheWriteTokens ?? 0) * p.input * CACHE_WRITE) / 1_000_000;
}

type Tag = { runId?: number; purpose?: Purpose };
// On globalThis so every bundle copy shares one tag store (like the account scope).
const g = globalThis as unknown as { __offerwardUsageTag?: AsyncLocalStorage<Tag> };
const tags = () => (g.__offerwardUsageTag ??= new AsyncLocalStorage<Tag>());

/** Tag every AI call made inside fn (and what it awaits): the apply run it belongs to, or a purpose that overrides the call's own. */
export function withUsageTag<T>(tag: Tag, fn: () => T): T {
  return tags().run({ ...tags().getStore(), ...tag }, fn);
}

export function recordUsage(e: UsageEntry): void {
  try {
    currentAccount();
  } catch {
    console.warn(`[usage] AI usage not recorded (${e.model}, ${e.purpose}): no account in scope for this call.`);
    return;
  }
  const tag = tags().getStore() ?? {};
  try {
    run(
      "INSERT INTO ai_usage(at, provider, model, purpose, run_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      new Date().toISOString(),
      e.provider,
      e.model,
      tag.purpose ?? e.purpose,
      tag.runId ?? null,
      e.inputTokens,
      e.outputTokens,
      e.cacheReadTokens ?? 0,
      e.cacheWriteTokens ?? 0,
      costOf(e),
    );
  } catch (err) {
    console.error(`[usage] AI usage not recorded (${e.model}, ${e.purpose}): ${err instanceof Error ? err.message : err}`);
  }
}

export type UsageRow = { key: string; calls: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; cost: number; unpriced: number };
const COLS = "COUNT(*) calls, COALESCE(SUM(input_tokens),0) inputTokens, COALESCE(SUM(output_tokens),0) outputTokens, COALESCE(SUM(cache_read_tokens),0) cacheReadTokens, COALESCE(SUM(cache_write_tokens),0) cacheWriteTokens, COALESCE(SUM(cost_usd),0) cost, COALESCE(SUM(cost_usd IS NULL),0) unpriced";

/** Totals for the last `days` days, overall, by purpose and by model (most expensive first). */
export function usageSummary(days = 30): { total: Omit<UsageRow, "key">; byPurpose: UsageRow[]; byModel: UsageRow[] } {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const by = (col: string) => all<UsageRow>(`SELECT ${col} key, ${COLS} FROM ai_usage WHERE at >= ? GROUP BY ${col} ORDER BY cost DESC, calls DESC`, since);
  return { total: get<Omit<UsageRow, "key">>(`SELECT ${COLS} FROM ai_usage WHERE at >= ?`, since)!, byPurpose: by("purpose"), byModel: by("model") };
}

/** What one apply run's AI calls cost, or null when it made none. */
export function runCost(runId: number): { calls: number; cost: number; unpriced: number } | null {
  const r = get<{ calls: number; cost: number; unpriced: number }>("SELECT COUNT(*) calls, COALESCE(SUM(cost_usd),0) cost, COALESCE(SUM(cost_usd IS NULL),0) unpriced FROM ai_usage WHERE run_id = ?", runId);
  return r && r.calls > 0 ? r : null;
}

// ---- Monthly spending limit (Settings → AI usage). Checked before every Claude call; LM Studio is free. ----

/** Estimated spend since the start of this calendar month (server's local time). */
export function monthSpend(now = new Date()): number {
  const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  return get<{ cost: number }>("SELECT COALESCE(SUM(cost_usd),0) cost FROM ai_usage WHERE at >= ?", start)!.cost;
}

/** The monthly limit in USD, or null for none. */
export function aiCap(): number | null {
  const n = Number(getPref("ai_monthly_cap_usd"));
  return getPref("ai_monthly_cap_usd").trim() && Number.isFinite(n) && n > 0 ? n : null;
}

export function aiLimitReached(): boolean {
  const cap = aiCap();
  return cap !== null && monthSpend() >= cap;
}

/** A Claude call refused because this month's estimated spend reached the limit. Callers hold their work for later. */
export class AiLimitError extends Error {
  constructor(cap: number, spent: number) {
    super(`The monthly AI limit of $${cap.toFixed(2)} reached ($${spent.toFixed(2)} spent this month). Raise it in Settings → AI usage, or wait for next month.`);
    this.name = "AiLimitError";
  }
}

/** Throw AiLimitError at or over the limit. With no account in scope there's no limit to read, so nothing is checked. */
export function assertWithinAiLimit(): void {
  try {
    currentAccount();
  } catch {
    return;
  }
  const cap = aiCap();
  if (cap === null) return;
  const spent = monthSpend();
  if (spent >= cap) throw new AiLimitError(cap, spent);
}
