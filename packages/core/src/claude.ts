import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { loadConfig } from "@anthropic-ai/sdk/core/credentials";
import { secret, setting } from "./config";
import { assertWithinAiLimit, recordUsage, type Purpose } from "./usage";

// Models chosen in the approved plan; override via settings (.env by default). Read per call.
export const classifyModel = () => setting("CLASSIFY_MODEL") ?? "claude-haiku-4-5";
export const writeModel = () => setting("WRITE_MODEL") ?? "claude-sonnet-5-5";
/** The apply agent drives a browser for many turns, so it gets the most capable default. */
export const agentModel = () => setting("AGENT_MODEL") ?? "claude-opus-5-5";

let client: Anthropic | null = null;
let clientKey = "";
/** Rebuilt whenever the configured key changes, so a new key applies to the next call. */
export function claude(): Anthropic {
  // null (not undefined) stops the SDK reading ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN from env itself:
  // secrets come only from config. With neither set, the SDK still tries an `ant auth login` profile.
  // The SDK takes one credential per client (1.x throws on two): the API key wins over a token, as in the SDK's own order.
  const apiKey = secret("ANTHROPIC_API_KEY") ?? null;
  const authToken = apiKey ? null : (secret("ANTHROPIC_AUTH_TOKEN") ?? null);
  const key = `${apiKey ?? ""}\0${authToken ?? ""}`;
  if (!client || key !== clientKey) {
    client = new Anthropic({ apiKey, authToken });
    clientKey = key;
  }
  return client;
}

/** Record what one response used, priced by the model that answered (a server-side fallback may differ from the one asked). */
function recordClaude(purpose: Purpose, msg: { model: string; usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } }) {
  const u = msg.usage;
  recordUsage({ provider: "claude", model: msg.model, purpose, inputTokens: u.input_tokens, outputTokens: u.output_tokens, cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheWriteTokens: u.cache_creation_input_tokens ?? 0 });
}

export function claudeConfigured(): boolean {
  return !!(secret("ANTHROPIC_API_KEY") || secret("ANTHROPIC_AUTH_TOKEN"));
}

/** A Claude Console sign-in (`ant auth login`) on this computer. With no key set, the SDK uses it. */
export async function claudeSignedIn(): Promise<boolean> {
  try {
    return (await loadConfig()) !== null;
  } catch {
    return false; // an unreadable profile counts as no sign-in; the setup checklist says how to fix it
  }
}

/** Claude is usable: a key or token in settings, or a Console sign-in. */
export async function claudeReady(): Promise<boolean> {
  return claudeConfigured() || (await claudeSignedIn());
}

/** Long-form writing with a ResumeSkill as the system prompt. Streams to avoid HTTP timeouts. */
export async function claudeWrite(system: string, user: string, maxTokens = 8000): Promise<string> {
  assertWithinAiLimit();
  const stream = claude().messages.stream({
    model: writeModel(),
    max_tokens: maxTokens,
    output_config: { effort: "medium" },
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: user }],
  });
  const msg = await stream.finalMessage();
  recordClaude("write", msg);
  if (msg.stop_reason === "refusal") throw new Error("Claude declined this request.");
  return msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

/** Schema-constrained JSON (structured outputs) for classification. Returns null on refusal. */
export async function claudeJson<T extends z.ZodType>(schema: T, system: string, user: string): Promise<unknown> {
  assertWithinAiLimit();
  const res = await claude().messages.parse({
    model: classifyModel(),
    max_tokens: 1024,
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: user }],
    output_config: { format: zodOutputFormat(schema) },
  });
  recordClaude("classify", res);
  return res.stop_reason === "refusal" ? null : res.parsed_output;
}

/**
 * One turn of the apply agent (apply/agent.ts): tools are strict and tool_choice stays auto (forcing a tool is
 * refused by current models). The system prompt and tools are identical every turn, so top-level caching reuses
 * the growing conversation. A safety decline is retried server-side on a fallback model before it reaches us.
 */
export async function claudeAgentTurn(req: { system: string; tools: Anthropic.Beta.BetaTool[]; messages: Anthropic.Beta.BetaMessageParam[] }): Promise<Anthropic.Beta.BetaMessage> {
  assertWithinAiLimit();
  const msg = await claude().beta.messages.create({
    model: agentModel(),
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    cache_control: { type: "ephemeral" },
    output_config: { effort: "medium" },
    system: req.system,
    tools: req.tools,
    messages: req.messages,
  });
  recordClaude("agent", msg);
  return msg;
}
