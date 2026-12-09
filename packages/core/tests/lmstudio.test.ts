import { describe, expect, it, vi } from "vitest";
import { fitToContext, fromOpenAiChoice, lmstudioAgentTurn, toOpenAiMessages } from "../src/lmstudio";
import { AGENT_SYSTEM, AGENT_TOOLS, type AgentRequest } from "../src/apply/agent";
import { claudeAgentTurn } from "../src/claude";
import { configureCore, resetCoreConfigForTests } from "../src/config";

describe("fitToContext (local model window)", () => {
  const rules = "RULES: never invent facts.";
  it("leaves short prompts alone", () => {
    const r = fitToContext(rules + " skill", "user", 1000, 8192);
    expect(r.system).toBe(rules + " skill");
    expect(r.maxTokens).toBe(1000);
  });

  it("trims the skill text — keeping the rules at the front and the user content intact", () => {
    const system = rules + "x".repeat(40_000); // ~11k tokens
    const user = "RESUME + JOB ".repeat(300); // ~1.1k tokens
    const r = fitToContext(system, user, 3000, 8192);
    expect(r.system.startsWith(rules)).toBe(true);
    expect(r.system).toContain("truncated");
    const used = Math.ceil(r.system.length / 3.5) + Math.ceil(user.length / 3.5) + r.maxTokens;
    expect(used).toBeLessThanOrEqual(8192);
    expect(r.maxTokens).toBeGreaterThanOrEqual(1200);
  });

  it("errors clearly when even the user content can't fit", () => {
    expect(() => fitToContext(rules, "y".repeat(40_000), 1000, 8192)).toThrow(/context/);
  });
});

describe("apply agent on LM Studio", () => {
  const listing = (n: number) => `URL: x\nControls:\n[${n}] input text "First name"\n${"filler ".repeat(120)}`;
  const convo: AgentRequest["messages"] = [
    { role: "user", content: "Start with look." },
    { role: "assistant", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: "Looking." }, { type: "tool_use", id: "a1", name: "look", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "a1", content: listing(1) }] },
    { role: "assistant", content: [{ type: "tool_use", id: "a2", name: "look", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "a2", content: listing(2) }] },
    { role: "assistant", content: [{ type: "tool_use", id: "a3", name: "fill", input: { ref: "2", value: "Ada" } }, { type: "tool_use", id: "a4", name: "look", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "a3", content: "Filled [2]." }, { type: "tool_result", tool_use_id: "a4", content: listing(3) }] },
    { role: "user", content: "Use a tool to keep going." },
  ];

  it("translates the conversation, drops thinking, and keeps only the latest page listings in full", () => {
    const out = toOpenAiMessages("SYS", convo);
    expect(out[0]).toEqual({ role: "system", content: "SYS" });
    expect(out[2]).toEqual({ role: "assistant", content: "Looking.", tool_calls: [{ id: "a1", type: "function", function: { name: "look", arguments: "{}" } }] });
    const tools = out.filter((m) => m.role === "tool") as { tool_call_id: string; content: string }[];
    expect(tools.map((t) => t.tool_call_id)).toEqual(["a1", "a2", "a3", "a4"]);
    expect(tools[0].content).toMatch(/omitted/);
    expect(tools[1].content).toContain("[2] input text");
    expect(tools[2].content).toBe("Filled [2].");
    expect(tools[3].content).toContain("[3] input text");
    expect(out.at(-1)).toEqual({ role: "user", content: "Use a tool to keep going." });
    expect(JSON.parse((out[6] as { tool_calls: { function: { arguments: string } }[] }).tool_calls[0].function.arguments)).toEqual({ ref: "2", value: "Ada" });
  });

  it("turns tool calls back into the agent's reply, tolerating bad arguments", () => {
    expect(fromOpenAiChoice({ message: { content: "ok", tool_calls: [{ id: "c1", function: { name: "fill", arguments: '{"ref":"1","value":"x"}' } }, { function: { name: "look", arguments: "{oops" } }] }, finish_reason: "tool_calls" })).toEqual({
      stop_reason: "tool_use",
      content: [
        { type: "text", text: "ok", citations: null },
        { type: "tool_use", id: "c1", name: "fill", input: { ref: "1", value: "x" }, caller: null },
        { type: "tool_use", id: "call_1", name: "look", input: {}, caller: null },
      ],
    });
    expect(fromOpenAiChoice({ message: { content: "done" }, finish_reason: "stop" }).stop_reason).toBe("end_turn");
    expect(fromOpenAiChoice({ message: { content: "cut" }, finish_reason: "length" }).stop_reason).toBe("max_tokens");
  });

  it("sends tools to LM Studio and refuses a context too small for the agent", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: "c9", function: { name: "look", arguments: "{}" } }] }, finish_reason: "tool_calls" }] }), { status: 200 });
    });
    configureCore({ settings: { get: (n) => ({ LMSTUDIO_URL: "http://lm.test/v1", LMSTUDIO_CONTEXT: "32768" })[n as string] } });
    try {
      const r = await lmstudioAgentTurn({ system: AGENT_SYSTEM, tools: AGENT_TOOLS, messages: convo });
      expect(r).toMatchObject({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "c9", name: "look" }] });
      expect(calls[0].url).toBe("http://lm.test/v1/chat/completions");
      expect(calls[0].body).toMatchObject({ tool_choice: "auto", tools: expect.arrayContaining([expect.objectContaining({ type: "function", function: expect.objectContaining({ name: "finish_form" }) })]) });
      configureCore({ settings: { get: (n) => ({ LMSTUDIO_URL: "http://lm.test/v1", LMSTUDIO_CONTEXT: "4096" })[n as string] } });
      await expect(lmstudioAgentTurn({ system: AGENT_SYSTEM, tools: AGENT_TOOLS, messages: convo })).rejects.toThrow(/32k context/);
      expect(calls).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
      resetCoreConfigForTests();
    }
  });

  it("the agent runs on LM Studio when it's the provider, and on Claude after ant auth login", async () => {
    const { agentModel } = await import("../src/llm");
    configureCore({ settings: { get: (n) => (n === "LMSTUDIO_URL" ? "http://lm.test/v1" : undefined) }, secrets: { get: () => undefined } });
    try {
      expect(await agentModel()).toBe(lmstudioAgentTurn);
      configureCore({ settings: { get: () => undefined } });
      expect(await agentModel()).toBeNull(); // Claude chosen, but no key and no sign-in
      configureCore({ secrets: { get: (n) => (n === "ANTHROPIC_API_KEY" ? "k" : undefined) } });
      expect(await agentModel()).toBe(claudeAgentTurn);
    } finally {
      resetCoreConfigForTests();
    }
  });
});
