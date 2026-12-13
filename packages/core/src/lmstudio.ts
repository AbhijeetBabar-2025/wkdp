import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { AgentReply, AgentRequest } from "./apply/agent";
import { setting } from "./config";
import { foundLocalAi } from "./localAi";
import { recordUsage, type Purpose } from "./usage";

// An OpenAI-compatible local server: LM Studio (e.g. a Mac mini on the LAN running Qwen) or Ollama. Read per
// call. Settings win; otherwise what localAi.ts found on this computer; otherwise the defaults.
const base = () => (setting("LMSTUDIO_URL") ?? foundLocalAi()?.url ?? "http://localhost:1234/v1").replace(/\/+$/, "");
export const lmstudioModel = () => setting("LMSTUDIO_MODEL") ?? (setting("LMSTUDIO_URL") ? undefined : foundLocalAi()?.model) ?? "qwen2.5-14b-instruct";
// Must match the context length the model is LOADED with (found automatically for LM Studio on this computer).
const context = () => Number(setting("LMSTUDIO_CONTEXT") ?? (setting("LMSTUDIO_URL") ? undefined : foundLocalAi()?.context) ?? 8192);
const TIMEOUT_MS = 5 * 60_000; // a 14B model can take a while on long documents

/** A local server is set (LMSTUDIO_URL) or was found on this computer. */
export function lmstudioConfigured(): boolean {
  return !!setting("LMSTUDIO_URL") || !!foundLocalAi();
}

// Rough token estimate — good enough to stay under the window (≈3.5 chars/token).
const tokens = (s: string) => Math.ceil(s.length / 3.5);

/**
 * Fit system + user + output into the loaded context window. The skill text (system
 * prompt) is trimmed first — the candidate's resume and the job/email are never cut.
 * Exported for tests.
 */
export function fitToContext(system: string, user: string, wantOutput: number, ctx = context()) {
  const margin = 256;
  const minOutput = Math.min(wantOutput, 1200);
  const output = Math.max(minOutput, Math.min(wantOutput, ctx - tokens(system) - tokens(user) - margin));
  const room = ctx - tokens(user) - output - margin;
  if (room <= 200) throw new Error(`Prompt too long for the ${ctx}-token context loaded in LM Studio. Increase the context length there (and LMSTUDIO_CONTEXT).`);
  const trimmed = tokens(system) > room ? system.slice(0, Math.floor(room * 3.5)) + "\n\n[…framework truncated to fit the local model's context…]" : system;
  return { system: trimmed, maxTokens: output };
}

type ToolCall = { id?: string; type?: string; function?: { name?: string; arguments?: string } };
type Choice = { message?: { content?: string | null; tool_calls?: ToolCall[] }; finish_reason?: string };

async function completion(body: Record<string, unknown>, purpose: Purpose): Promise<Choice> {
  const res = await fetch(`${base()}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: lmstudioModel(), stream: false, ...body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`LM Studio ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { choices?: Choice[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  recordUsage({ provider: "lmstudio", model: lmstudioModel(), purpose, inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 });
  const choice = data.choices?.[0];
  if (!choice) throw new Error("LM Studio returned no choices");
  return choice;
}

async function chat(body: Record<string, unknown>, purpose: Purpose): Promise<string> {
  const content = (await completion(body, purpose)).message?.content;
  if (!content) throw new Error("LM Studio returned an empty response");
  return content.trim();
}

export async function lmstudioWrite(system: string, user: string, maxTokens = 4000): Promise<string> {
  const fit = fitToContext(system, user, maxTokens);
  return chat({
    temperature: 0.4,
    max_tokens: fit.maxTokens,
    messages: [
      { role: "system", content: fit.system },
      { role: "user", content: user },
    ],
  }, "write");
}

/** JSON constrained by the schema via LM Studio's json_schema response_format. */
export async function lmstudioJson(schema: z.ZodType, system: string, user: string): Promise<unknown> {
  const fit = fitToContext(system, user, 512);
  const content = await chat({
    temperature: 0,
    max_tokens: fit.maxTokens,
    messages: [
      { role: "system", content: fit.system },
      { role: "user", content: user },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "result", strict: true, schema: z.toJSONSchema(schema) },
    },
  }, "classify");
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

// ---- Apply agent on a local model (apply/agent.ts speaks the Anthropic message format) ----

type OaMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

const AGENT_OUTPUT = 2000;
const KEEP_LISTINGS = 2; // full page listings kept; older ones are cut to fit a small context
const OMITTED = "[Earlier page listing omitted to save space. Call look for the current page.]";

const resultText = (c: Anthropic.Beta.BetaToolResultBlockParam["content"]): string =>
  typeof c === "string" ? c : (c ?? []).map((b) => (b.type === "text" ? b.text : "")).join("\n");

/** Anthropic-format agent conversation → OpenAI chat messages. Thinking blocks are dropped; long old tool results are cut. Exported for tests. */
export function toOpenAiMessages(system: string, messages: AgentRequest["messages"]): OaMessage[] {
  const out: OaMessage[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (typeof m.content === "string") {
      out.push(m.role === "user" ? { role: "user", content: m.content } : { role: "assistant", content: m.content });
      continue;
    }
    if (m.role === "assistant") {
      const text = m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
      const calls = m.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, type: "function" as const, function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }] : []));
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    for (const b of Array.isArray(m.content) ? m.content : []) { // a system message's content may be absent (SDK 1.x)
      if (b.type === "tool_result") out.push({ role: "tool", tool_call_id: b.tool_use_id, content: resultText(b.content) });
      else if (b.type === "text") out.push({ role: "user", content: b.text });
    }
  }
  const tools = out.flatMap((m, i) => (m.role === "tool" && m.content.length > 600 ? [i] : []));
  for (const i of tools.slice(0, -KEEP_LISTINGS)) (out[i] as { content: string }).content = OMITTED;
  return out;
}

/** OpenAI chat choice → the agent's reply shape. Unparseable tool arguments reach the agent as {} and come back as an input error. Exported for tests. */
export function fromOpenAiChoice(choice: Choice): AgentReply {
  const content: unknown[] = [];
  const text = choice.message?.content?.trim();
  if (text) content.push({ type: "text", text, citations: null });
  for (const [i, c] of (choice.message?.tool_calls ?? []).entries()) {
    let input: unknown = {};
    try {
      input = JSON.parse(c.function?.arguments || "{}");
    } catch {
      input = {};
    }
    content.push({ type: "tool_use", id: c.id || `call_${i}`, name: c.function?.name ?? "", input, caller: null });
  }
  const stop = choice.finish_reason === "length" ? "max_tokens" : (choice.message?.tool_calls?.length ?? 0) > 0 ? "tool_use" : "end_turn";
  return { stop_reason: stop, content: content as AgentReply["content"] };
}

/** One apply-agent turn on LM Studio's OpenAI-compatible tool calling. Needs a model with tool support and about 32k of context. */
export async function lmstudioAgentTurn(req: AgentRequest): Promise<AgentReply> {
  const messages = toOpenAiMessages(req.system, req.messages);
  const tools = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description ?? "", parameters: t.input_schema } }));
  const used = tokens(JSON.stringify(messages)) + tokens(JSON.stringify(tools)) + AGENT_OUTPUT + 256;
  if (used > context()) throw new Error(`The apply agent needs more than the ${context()}-token context loaded in LM Studio (about ${used} now). Load the model with a 32k context or more and set LMSTUDIO_CONTEXT to match.`);
  return fromOpenAiChoice(await completion({ temperature: 0.2, max_tokens: AGENT_OUTPUT, messages, tools, tool_choice: "auto" }, "agent"));
}
