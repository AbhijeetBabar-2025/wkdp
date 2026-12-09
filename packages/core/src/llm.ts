import type { z } from "zod";
import { setting } from "./config";
import type { AgentModel } from "./apply/agent";
import { claudeAgentTurn, claudeJson, claudeReady, claudeWrite, classifyModel, writeModel } from "./claude";
import { lmstudioAgentTurn, lmstudioConfigured, lmstudioJson, lmstudioWrite, lmstudioModel } from "./lmstudio";

// One switch for every AI call in the app. AI_PROVIDER=claude | lmstudio
// (default: lmstudio if LMSTUDIO_URL is set, otherwise claude).
export type Provider = "claude" | "lmstudio";

export function provider(): Provider {
  const p = setting("AI_PROVIDER")?.toLowerCase();
  if (p === "claude" || p === "lmstudio") return p;
  return lmstudioConfigured() ? "lmstudio" : "claude";
}

/** The chosen provider is usable. Claude counts with a key or a Console sign-in (`ant auth login`). */
export async function aiReady(): Promise<boolean> {
  return provider() === "lmstudio" ? lmstudioConfigured() : claudeReady();
}

export function aiLabel(): string {
  return provider() === "lmstudio"
    ? `LM Studio · ${lmstudioModel()} @ ${setting("LMSTUDIO_URL") ?? "(LMSTUDIO_URL not set)"}`
    : `Claude · classify ${classifyModel()} · write ${writeModel()}`;
}

export function aiSetupHint(): string {
  return provider() === "lmstudio" ? "LMSTUDIO_URL in .env" : "ANTHROPIC_API_KEY in .env, or run `ant auth login` once";
}

/** Long-form writing (replies, fit analysis, tailored resume, cover letter). */
export function write(system: string, user: string, maxTokens?: number): Promise<string> {
  return provider() === "lmstudio" ? lmstudioWrite(system, user, maxTokens) : claudeWrite(system, user, maxTokens);
}

/** Schema-constrained JSON. Callers must still validate the result. */
export function json(schema: z.ZodType, system: string, user: string): Promise<unknown> {
  return provider() === "lmstudio" ? lmstudioJson(schema, system, user) : claudeJson(schema, system, user);
}

/** The apply agent's model on the chosen provider, or null when that provider isn't set up. */
export async function agentModel(): Promise<AgentModel | null> {
  if (provider() === "lmstudio") return lmstudioConfigured() ? lmstudioAgentTurn : null;
  return (await claudeReady()) ? claudeAgentTurn : null;
}
