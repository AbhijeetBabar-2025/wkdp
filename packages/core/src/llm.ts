import type { z } from "zod";
import { setting } from "./config";
import type { AgentModel } from "./apply/agent";
import { claudeAgentTurn, claudeConfigured, claudeJson, claudeReady, claudeWrite, classifyModel, writeModel } from "./claude";
import { foundClaudeSignIn, foundLocalAi, refreshAiChoice } from "./localAi";
import { lmstudioAgentTurn, lmstudioConfigured, lmstudioJson, lmstudioWrite, lmstudioModel } from "./lmstudio";

// One switch for every AI call in the app. AI_PROVIDER=claude | lmstudio ("lmstudio" covers any
// OpenAI-compatible local server, Ollama included). With no choice made, in order: LMSTUDIO_URL; a Claude
// key, token or Console sign-in; a local server found on this computer (localAi.ts); otherwise Claude.
export type Provider = "claude" | "lmstudio";

export function provider(): Provider {
  const p = setting("AI_PROVIDER")?.toLowerCase();
  if (p === "claude" || p === "lmstudio") return p;
  if (setting("LMSTUDIO_URL")) return "lmstudio";
  if (claudeConfigured() || foundClaudeSignIn()) return "claude";
  return foundLocalAi() ? "lmstudio" : "claude";
}

/** The chosen provider is usable. Claude counts with a key or a Console sign-in (`ant auth login`). Looks again for what's installed first. */
export async function aiReady(): Promise<boolean> {
  await refreshAiChoice();
  return provider() === "lmstudio" ? lmstudioConfigured() : claudeReady();
}

/** What the last look found on this computer: a local model server and a Claude Console sign-in. */
export function aiFound() {
  return { local: foundLocalAi(), claudeSignIn: foundClaudeSignIn() };
}

/** Looks again now (Setup's "Check this Mac again"). */
export async function recheckAi(): Promise<void> {
  await refreshAiChoice({ force: true });
}

export function aiLabel(): string {
  if (provider() === "claude") return `Claude · classify ${classifyModel()} · write ${writeModel()}`;
  const found = setting("LMSTUDIO_URL") ? null : foundLocalAi();
  if (found) return `${found.kind === "ollama" ? "Ollama" : "LM Studio"} · ${lmstudioModel()} (found on this computer)`;
  return `LM Studio · ${lmstudioModel()} @ ${setting("LMSTUDIO_URL") ?? "(LMSTUDIO_URL not set)"}`;
}

export function aiSetupHint(): string {
  return provider() === "lmstudio"
    ? "LMSTUDIO_URL in .env, or start LM Studio or Ollama with a model on this computer"
    : "ANTHROPIC_API_KEY in .env, run `ant auth login` once, or start LM Studio or Ollama with a model on this computer";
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
