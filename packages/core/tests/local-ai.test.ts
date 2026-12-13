import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureCore, resetCoreConfigForTests } from "../src/config";
import { detectLocalAi, forgetAiChoiceForTests, refreshAiChoice } from "../src/localAi";
import { aiLabel, provider } from "../src/llm";
import { lmstudioConfigured, lmstudioModel } from "../src/lmstudio";

// Every request goes to a stub: tests never touch the network. Each key is a URL the stub answers.
function stubServers(routes: Record<string, unknown>) {
  const fetchMock = vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url in routes) return new Response(JSON.stringify(routes[url]), { status: 200, headers: { "content-type": "application/json" } });
    throw new TypeError("fetch failed"); // nothing listening
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const LMS_NATIVE = "http://127.0.0.1:1234/api/v0/models";
const LMS_OPENAI = "http://127.0.0.1:1234/v1/models";
const OLLAMA = "http://127.0.0.1:11434/v1/models";

function useSettings(values: Record<string, string> = {}, secrets: Record<string, string> = {}) {
  configureCore({ settings: { get: (n) => values[n] }, secrets: { get: (n) => secrets[n] } });
}

beforeEach(() => {
  vi.stubEnv("OFFERWARD_LOCAL_AI", "on"); // the test config turns looking off; these tests stub every server
  resetCoreConfigForTests();
  forgetAiChoiceForTests();
  useSettings();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("finding a local model", () => {
  it("prefers LM Studio's loaded chat model and its loaded context length", async () => {
    stubServers({
      [LMS_NATIVE]: { data: [
        { id: "text-embedding-nomic", type: "embeddings", state: "loaded" },
        { id: "llama-3.2-3b", type: "llm", state: "not-loaded", max_context_length: 131072 },
        { id: "qwen2.5-14b-instruct", type: "llm", state: "loaded", max_context_length: 32768, loaded_context_length: 16384 },
      ] },
    });
    expect(await detectLocalAi()).toEqual({ kind: "lmstudio", url: "http://127.0.0.1:1234/v1", model: "qwen2.5-14b-instruct", context: 16384 });
  });

  it("never picks an LM Studio model nobody loaded (it could be huge): that counts as not found", async () => {
    stubServers({
      [LMS_NATIVE]: { data: [
        { id: "nanbeige4.3-33b", type: "llm", state: "not-loaded", max_context_length: 524288, loaded_context_length: null },
        { id: "google/gemma-4-12b-qat", type: "vlm", state: "not-loaded", max_context_length: 262144 },
      ] },
      [LMS_OPENAI]: { data: [{ id: "nanbeige4.3-33b" }, { id: "google/gemma-4-12b-qat" }] },
    });
    expect(await detectLocalAi()).toBeNull();
  });

  it("falls back to LM Studio's OpenAI list, skipping embedding models", async () => {
    stubServers({ [LMS_OPENAI]: { data: [{ id: "text-embedding-nomic-embed-text-v1.5" }, { id: "mistral-7b-instruct" }] } });
    expect(await detectLocalAi()).toEqual({ kind: "lmstudio", url: "http://127.0.0.1:1234/v1", model: "mistral-7b-instruct", context: 8192 });
  });

  it("finds Ollama when LM Studio isn't running, with Ollama's smaller default window", async () => {
    stubServers({ [OLLAMA]: { data: [{ id: "nomic-embed-text:latest" }, { id: "qwen2.5:14b" }] } });
    expect(await detectLocalAi()).toEqual({ kind: "ollama", url: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b", context: 4096 });
  });

  it("finds nothing when no server answers, or one answers with only embedding models", async () => {
    stubServers({});
    expect(await detectLocalAi()).toBeNull();
    stubServers({ [OLLAMA]: { data: [{ id: "nomic-embed-text:latest" }] } });
    expect(await detectLocalAi()).toBeNull();
  });

  it("only ever asks this computer", async () => {
    const f = stubServers({});
    await detectLocalAi();
    for (const [u] of f.mock.calls) expect(new URL(String(u)).hostname).toBe("127.0.0.1");
  });
});

describe("choosing the AI when the person hasn't", () => {
  it("uses a detected local model when there's no Claude key or sign-in", async () => {
    stubServers({ [OLLAMA]: { data: [{ id: "qwen2.5:14b" }] } });
    await refreshAiChoice({ signedIn: async () => false });
    expect(provider()).toBe("lmstudio");
    expect(lmstudioConfigured()).toBe(true);
    expect(lmstudioModel()).toBe("qwen2.5:14b");
    expect(aiLabel()).toBe("Ollama · qwen2.5:14b (found on this computer)");
  });

  it("prefers a Claude sign-in over a local model", async () => {
    stubServers({ [OLLAMA]: { data: [{ id: "qwen2.5:14b" }] } });
    await refreshAiChoice({ signedIn: async () => true });
    expect(provider()).toBe("claude");
  });

  it("prefers a Claude key over a local model", async () => {
    useSettings({}, { ANTHROPIC_API_KEY: "sk-test" });
    stubServers({ [OLLAMA]: { data: [{ id: "qwen2.5:14b" }] } });
    await refreshAiChoice({ signedIn: async () => false });
    expect(provider()).toBe("claude");
  });

  it("never overrides an explicit choice or address", async () => {
    stubServers({ [OLLAMA]: { data: [{ id: "qwen2.5:14b" }] } });
    useSettings({ AI_PROVIDER: "claude" });
    await refreshAiChoice({ signedIn: async () => false });
    expect(provider()).toBe("claude");
    useSettings({ LMSTUDIO_URL: "http://10.0.0.5:1234/v1", LMSTUDIO_MODEL: "big-model" });
    expect(provider()).toBe("lmstudio");
    expect(lmstudioModel()).toBe("big-model");
  });

  it("stays on Claude (not set up) when nothing is found, as before", async () => {
    stubServers({});
    await refreshAiChoice({ signedIn: async () => false });
    expect(provider()).toBe("claude");
    expect(lmstudioConfigured()).toBe(false);
  });

  it("never looks when OFFERWARD_LOCAL_AI is off", async () => {
    vi.stubEnv("OFFERWARD_LOCAL_AI", "off");
    const f = stubServers({ [OLLAMA]: { data: [{ id: "qwen2.5:14b" }] } });
    await refreshAiChoice({ signedIn: async () => false });
    expect(f).not.toHaveBeenCalled();
    expect(provider()).toBe("claude");
  });

  it("reuses a recent check instead of asking again", async () => {
    const f = stubServers({ [OLLAMA]: { data: [{ id: "qwen2.5:14b" }] } });
    await refreshAiChoice({ signedIn: async () => false });
    const calls = f.mock.calls.length;
    await refreshAiChoice({ signedIn: async () => false });
    expect(f.mock.calls.length).toBe(calls);
    await refreshAiChoice({ signedIn: async () => false, force: true });
    expect(f.mock.calls.length).toBeGreaterThan(calls);
  });
});
