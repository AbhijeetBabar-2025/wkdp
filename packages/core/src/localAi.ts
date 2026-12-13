import { claudeSignedIn } from "./claude";

// Finds an AI the person already has, so nothing needs pasting: a local model server on this computer
// (LM Studio or Ollama), and whether there's a Claude Console sign-in (`ant auth login`). Only 127.0.0.1
// is ever asked. The result is kept on globalThis (Next compiles separate module copies) and reused for
// a minute; provider() reads it synchronously, and aiReady() and each engine cycle refresh it.

export type LocalAi = { kind: "lmstudio" | "ollama"; url: string; model: string; context: number };
type Choice = { signedIn: boolean; local: LocalAi | null; at: number };

const LMSTUDIO = "http://127.0.0.1:1234";
const OLLAMA = "http://127.0.0.1:11434";
const PROBE_MS = 800;
const FRESH_MS = 60_000;
const LMSTUDIO_DEFAULT_CONTEXT = 8192;
/** Ollama's OpenAI-compatible endpoint can't be told a context size, so assume its usual default. */
const OLLAMA_DEFAULT_CONTEXT = 4096;

const g = globalThis as unknown as { __offerwardAiChoice?: Choice | null };

const isEmbedding = (id: string) => /embed/i.test(id);

async function getJson(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(PROBE_MS) });
    return res.ok ? await res.json() : null;
  } catch {
    return null; // nothing listening, or too slow: treated as not there
  }
}

const list = (body: unknown): Record<string, unknown>[] => {
  const data = (body as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? data.filter((m): m is Record<string, unknown> => !!m && typeof m === "object" && typeof m.id === "string") : [];
};

async function lmstudio(): Promise<LocalAi | null> {
  const url = `${LMSTUDIO}/v1`;
  // LM Studio's own list says which model is loaded and with what context window. Only a model the person
  // loaded counts: asking for another makes LM Studio load it on the spot, and it could be far too big.
  const native = list(await getJson(`${LMSTUDIO}/api/v0/models`)).filter((m) => (m.type === "llm" || m.type === "vlm") && !isEmbedding(String(m.id)));
  if (native.length) {
    const m = native.find((x) => x.state === "loaded");
    if (!m) return null;
    const ctx = Number(m.loaded_context_length);
    return { kind: "lmstudio", url, model: String(m.id), context: ctx > 0 ? ctx : LMSTUDIO_DEFAULT_CONTEXT };
  }
  const m = list(await getJson(`${url}/models`)).find((x) => !isEmbedding(String(x.id)));
  return m ? { kind: "lmstudio", url, model: String(m.id), context: LMSTUDIO_DEFAULT_CONTEXT } : null;
}

async function ollama(): Promise<LocalAi | null> {
  const url = `${OLLAMA}/v1`;
  const m = list(await getJson(`${url}/models`)).find((x) => !isEmbedding(String(x.id)));
  return m ? { kind: "ollama", url, model: String(m.id), context: OLLAMA_DEFAULT_CONTEXT } : null;
}

/** A local model server on this computer with a chat model available, or null. LM Studio first. */
export async function detectLocalAi(): Promise<LocalAi | null> {
  return (await lmstudio()) ?? (await ollama());
}

/** OFFERWARD_LOCAL_AI=off never looks for a local model (tests set it, so a developer's own server never counts). */
const lookForLocal = () => process.env.OFFERWARD_LOCAL_AI?.toLowerCase() !== "off";

/** Looks again unless the last look is under a minute old (or force). */
export async function refreshAiChoice(opts: { force?: boolean; signedIn?: () => Promise<boolean> } = {}): Promise<void> {
  const prev = g.__offerwardAiChoice;
  if (!opts.force && prev && Date.now() - prev.at < FRESH_MS) return;
  const [signedIn, local] = await Promise.all([(opts.signedIn ?? claudeSignedIn)(), lookForLocal() ? detectLocalAi() : null]);
  g.__offerwardAiChoice = { signedIn, local, at: Date.now() };
}

/** What the last look found; nothing until the first look. */
export function foundLocalAi(): LocalAi | null {
  return g.__offerwardAiChoice?.local ?? null;
}
export function foundClaudeSignIn(): boolean {
  return g.__offerwardAiChoice?.signedIn ?? false;
}

export function forgetAiChoiceForTests() {
  g.__offerwardAiChoice = null;
}
