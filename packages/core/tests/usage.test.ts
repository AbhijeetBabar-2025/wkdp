import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { configureCore, resetCoreConfigForTests } from "../src/config";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-usage-"));
configureCore({ dataDir: dir });

const { AiLimitError, aiLimitReached, assertWithinAiLimit, costOf, monthSpend, recordUsage, runCost, usageSummary, withUsageTag } = await import("../src/usage");
const { setPref } = await import("../src/engine/prefs");
const { run } = await import("../src/db");
const { claudeAgentTurn, claudeJson } = await import("../src/claude");
const { lmstudioJson } = await import("../src/lmstudio");
const { z } = await import("zod");

afterEach(() => {
  run("DELETE FROM ai_usage");
  setPref("ai_monthly_cap_usd", "");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  configureCore({ dataDir: dir, settings: { get: () => undefined }, secrets: { get: () => undefined } });
});

const M = 1_000_000;

describe("AI cost estimates", () => {
  it("prices each Claude model per million tokens, cache reads and writes included", () => {
    expect(costOf({ provider: "claude", model: "claude-opus-5-5", inputTokens: M, outputTokens: M })).toBeCloseTo(24);
    expect(costOf({ provider: "claude", model: "claude-sonnet-5-5", inputTokens: M, outputTokens: 0, cacheReadTokens: M, cacheWriteTokens: M })).toBeCloseTo(2 + 0.1 + 2.5);
    expect(costOf({ provider: "claude", model: "claude-haiku-4-5-20251001", inputTokens: M, outputTokens: M })).toBeCloseTo(6);
  });
  it("is null for a model with no known price, and free on LM Studio", () => {
    expect(costOf({ provider: "claude", model: "claude-future-9", inputTokens: 10, outputTokens: 10 })).toBeNull();
    expect(costOf({ provider: "lmstudio", model: "qwen", inputTokens: M, outputTokens: M })).toBe(0);
  });
});

describe("usage records", () => {
  it("tags calls made inside a run and sums them per run, purpose and model", async () => {
    recordUsage({ provider: "claude", model: "claude-haiku-4-5", purpose: "classify", inputTokens: 1000, outputTokens: 100 });
    await withUsageTag({ runId: 7 }, async () => {
      await Promise.resolve();
      recordUsage({ provider: "claude", model: "claude-opus-5-5", purpose: "agent", inputTokens: 2000, outputTokens: 500 });
      await withUsageTag({ purpose: "judge" }, async () => recordUsage({ provider: "claude", model: "claude-haiku-4-5", purpose: "classify", inputTokens: 300, outputTokens: 50 }));
    });
    recordUsage({ provider: "claude", model: "claude-future-9", purpose: "write", inputTokens: 10, outputTokens: 10 });

    const r = runCost(7)!;
    expect(r.calls).toBe(2);
    expect(r.cost).toBeCloseTo((2000 * 4 + 500 * 20 + 300 * 1 + 50 * 5) / M);

    const s = usageSummary(30);
    expect(s.total).toMatchObject({ calls: 4, inputTokens: 3310, outputTokens: 660, unpriced: 1 });
    expect(s.byPurpose.map((p) => p.key).sort()).toEqual(["agent", "classify", "judge", "write"]);
    expect(s.byModel.find((m) => m.key === "claude-haiku-4-5")).toMatchObject({ calls: 2 });
    expect(runCost(999)).toBeNull();
  });

  it("leaves out calls older than the window", () => {
    recordUsage({ provider: "claude", model: "claude-haiku-4-5", purpose: "classify", inputTokens: 1, outputTokens: 1 });
    run("UPDATE ai_usage SET at = ?", new Date(Date.now() - 40 * 86_400_000).toISOString());
    expect(usageSummary(30).total.calls).toBe(0);
  });

  it("never throws: with no account in scope it skips the record and says why", () => {
    configureCore({ singleAccount: false });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(() => recordUsage({ provider: "claude", model: "m", purpose: "write", inputTokens: 1, outputTokens: 1 })).not.toThrow();
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/AI usage not recorded/));
    } finally {
      configureCore({ singleAccount: true });
    }
  });
});

describe("monthly AI spending limit", () => {
  const spend = (usd: number, at = new Date()) => {
    recordUsage({ provider: "claude", model: "claude-opus-5-5", purpose: "agent", inputTokens: Math.round((usd / 4) * M), outputTokens: 0 });
    run("UPDATE ai_usage SET at = ? WHERE id = (SELECT MAX(id) FROM ai_usage)", at.toISOString());
  };

  it("counts this calendar month only", () => {
    spend(1);
    spend(5, new Date(new Date().getFullYear(), new Date().getMonth() - 1, 15));
    expect(monthSpend()).toBeCloseTo(1);
  });

  it("no limit by default; at or over the limit, Claude calls are refused with a reason", () => {
    spend(3);
    expect(aiLimitReached()).toBe(false);
    setPref("ai_monthly_cap_usd", "5");
    expect(aiLimitReached()).toBe(false);
    expect(() => assertWithinAiLimit()).not.toThrow();
    spend(2);
    expect(aiLimitReached()).toBe(true);
    expect(() => assertWithinAiLimit()).toThrow(AiLimitError);
    expect(() => assertWithinAiLimit()).toThrow(/monthly AI limit of \$5\.00 reached \(\$5\.00 spent this month\)\. Raise it in Settings → AI usage/);
  });

  it("a Claude call at the limit is never sent; LM Studio still runs", async () => {
    setPref("ai_monthly_cap_usd", "1");
    spend(1);
    const fetch = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"a":3}' } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    configureCore({ secrets: { get: (k) => (k === "ANTHROPIC_API_KEY" ? `k-${Date.now()}` : undefined) } });
    await expect(claudeJson(z.object({ a: z.number() }), "s", "u")).rejects.toThrow(AiLimitError);
    await expect(claudeAgentTurn({ system: "s", tools: [], messages: [{ role: "user", content: "hi" }] })).rejects.toThrow(AiLimitError);
    expect(fetch).not.toHaveBeenCalled();
    configureCore({ settings: { get: (k) => (k === "LMSTUDIO_URL" ? "http://lm.test/v1" : undefined) } });
    expect(await lmstudioJson(z.object({ a: z.number() }), "s", "u")).toEqual({ a: 3 });
  });
});

describe("providers record what each call used", () => {
  const claudeMessage = (content: unknown[], model = "claude-opus-5-5") => ({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200 },
  });

  it("Claude: the agent turn and JSON calls, priced by the model that answered", async () => {
    let n = 0;
    vi.stubGlobal("fetch", async () => {
      n++;
      const body = n === 1 ? claudeMessage([{ type: "text", text: "ok" }], "claude-opus-5-5") : claudeMessage([{ type: "text", text: '{"a":1}' }], "claude-haiku-4-5");
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });
    configureCore({ secrets: { get: (k) => (k === "ANTHROPIC_API_KEY" ? `k-${Date.now()}` : undefined) } });
    await withUsageTag({ runId: 3 }, () => claudeAgentTurn({ system: "s", tools: [], messages: [{ role: "user", content: "hi" }] }));
    expect(await claudeJson(z.object({ a: z.number() }), "s", "u")).toEqual({ a: 1 });
    const s = usageSummary(30);
    expect(s.byPurpose.map((p) => p.key).sort()).toEqual(["agent", "classify"]);
    expect(s.total).toMatchObject({ calls: 2, inputTokens: 240, outputTokens: 60, cacheReadTokens: 2000, cacheWriteTokens: 400 });
    expect(runCost(3)!.cost).toBeCloseTo((120 * 4 + 30 * 20 + 1000 * 0.2 + 200 * 5) / M);
  });

  it("LM Studio: tokens from the OpenAI-style usage, at no cost", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"a":2}' } }], usage: { prompt_tokens: 50, completion_tokens: 5 } }), { status: 200 }));
    configureCore({ settings: { get: (k) => (k === "LMSTUDIO_URL" ? "http://lm.test/v1" : undefined) } });
    expect(await lmstudioJson(z.object({ a: z.number() }), "s", "u")).toEqual({ a: 2 });
    expect(usageSummary(30).total).toMatchObject({ calls: 1, inputTokens: 50, outputTokens: 5, cost: 0 });
  });
});

afterAll(() => resetCoreConfigForTests());
