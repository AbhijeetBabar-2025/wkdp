import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureCore, coreConfig, resetCoreConfigForTests, rootDataDir, secret, setting } from "../src/config";

const REPO = path.resolve(import.meta.dirname, "../../..");

afterEach(() => { resetCoreConfigForTests(); vi.unstubAllEnvs(); });

describe("core config", () => {
  it("never guesses the data folder", () => {
    vi.stubEnv("JOB_HUNT_DATA", "");
    expect(() => rootDataDir()).toThrow("Core data folder not configured (set JOB_HUNT_DATA or call configureCore).");
  });
  it("uses JOB_HUNT_DATA when not configured, configureCore when given", () => {
    vi.stubEnv("JOB_HUNT_DATA", "/tmp/from-env");
    expect(rootDataDir()).toBe("/tmp/from-env");
    configureCore({ dataDir: "/tmp/from-config" });
    expect(rootDataDir()).toBe("/tmp/from-config");
  });
  it("reads settings at call time (no restart needed)", () => {
    vi.stubEnv("LMSTUDIO_MODEL", "a");
    expect(setting("LMSTUDIO_MODEL")).toBe("a");
    vi.stubEnv("LMSTUDIO_MODEL", "b");
    expect(setting("LMSTUDIO_MODEL")).toBe("b");
    configureCore({ settings: { get: (n) => (n === "LMSTUDIO_MODEL" ? "c" : undefined) } });
    expect(setting("LMSTUDIO_MODEL")).toBe("c");
  });
  it("secrets come from the configured source, not process.env, when overridden", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "env-key");
    configureCore({ secrets: { get: () => undefined } });
    expect(secret("ANTHROPIC_API_KEY")).toBeUndefined();
  });
  it("defaults match today's behaviour", () => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("APPLY_HEADLESS", "0");
    vi.stubEnv("AUTO_APPLY_ENABLED", "0");
    const c = coreConfig();
    expect(c.appUrl).toBe("http://localhost:3000");
    expect(c.flags).toEqual({ headless: false, allowFileUrls: false, engineEnabled: false });
    expect(c.skillsDirs[0]).toBe(path.resolve(import.meta.dirname, "../skills"));
    expect(c.resumeFolder).toBe(path.resolve(import.meta.dirname, "../../../.."));
  });
  it("flags follow the environment at call time", () => {
    vi.stubEnv("JOB_HUNT_ALLOW_FILE_URLS", "1");
    expect(coreConfig().flags.allowFileUrls).toBe(true);
    vi.stubEnv("JOB_HUNT_ALLOW_FILE_URLS", "0");
    expect(coreConfig().flags.allowFileUrls).toBe(false);
  });
  it("resumeFolder can be switched off with null", () => {
    configureCore({ resumeFolder: null });
    expect(coreConfig().resumeFolder).toBeNull();
  });
});

describe("running from another working directory (npm -w sets cwd to apps/web)", () => {
  for (const cwd of [path.join(REPO, "apps", "web"), fs.mkdtempSync(path.join(os.tmpdir(), "jh-cwd-"))]) {
    it(`defaults never depend on cwd (${path.basename(cwd)})`, async () => {
      const before = process.cwd();
      process.chdir(cwd);
      try {
        vi.stubEnv("JOB_HUNT_DATA", "");
        const { loadSkill, installedSkills } = await import("../src/skills");
        const vendored = fs.readFileSync(path.join(REPO, "packages/core/skills/resume-tailor/SKILL.md"), "utf8").replace(/^---[\s\S]*?---\s*/, "");
        expect(loadSkill("resume-tailor")).toBe(vendored);
        expect(installedSkills()).toContain("resume-tailor");
        expect(coreConfig().resumeFolder).toBe(path.dirname(REPO));
        const { sourceFolder } = await import("../src/resumes");
        expect(sourceFolder()).toBe(path.dirname(REPO));
        expect(() => rootDataDir()).toThrow("Core data folder not configured (set JOB_HUNT_DATA or call configureCore).");
      } finally {
        process.chdir(before);
      }
    });
  }
});

describe("modules read config when called", () => {
  afterEach(() => { resetCoreConfigForTests(); vi.unstubAllEnvs(); });
  it("lmstudio model and URL change without re-import", async () => {
    const { lmstudioModel, lmstudioConfigured } = await import("../src/lmstudio");
    configureCore({ settings: { get: (n) => ({ LMSTUDIO_MODEL: "m1", LMSTUDIO_URL: "http://x:1/v1" } as Record<string, string>)[n] } });
    expect(lmstudioModel()).toBe("m1");
    expect(lmstudioConfigured()).toBe(true);
    configureCore({ settings: { get: () => undefined } });
    expect(lmstudioModel()).toBe("qwen2.5-14b-instruct");
    expect(lmstudioConfigured()).toBe(false);
  });
  it("the AI label follows settings", async () => {
    const { aiLabel, provider } = await import("../src/llm");
    configureCore({ settings: { get: (n) => ({ AI_PROVIDER: "lmstudio", LMSTUDIO_MODEL: "m2", LMSTUDIO_URL: "http://y:2/v1" } as Record<string, string>)[n] } });
    expect(provider()).toBe("lmstudio");
    expect(aiLabel()).toBe("LM Studio · m2 @ http://y:2/v1");
    configureCore({ settings: { get: (n) => (n === "WRITE_MODEL" ? "w1" : undefined) } });
    expect(provider()).toBe("claude");
    expect(aiLabel()).toBe("Claude · classify claude-haiku-4-5 · write w1");
  });
  it("the Anthropic client is rebuilt when the key changes", async () => {
    const { claude, claudeConfigured } = await import("../src/claude");
    configureCore({ secrets: { get: (n) => (n === "ANTHROPIC_API_KEY" ? "k1" : undefined) } });
    const a = claude();
    expect(claudeConfigured()).toBe(true);
    configureCore({ secrets: { get: (n) => (n === "ANTHROPIC_API_KEY" ? "k2" : undefined) } });
    expect(claude()).not.toBe(a);
    expect(claude()).toBe(claude());
    expect(claude().apiKey).toBe("k2");
  });
  it("with both an API key and a token saved, the client holds one credential: the API key (SDK 1.x allows only one)", async () => {
    const { claude } = await import("../src/claude");
    configureCore({ secrets: { get: (n) => ({ ANTHROPIC_API_KEY: "key", ANTHROPIC_AUTH_TOKEN: "tok" } as Record<string, string>)[n] } });
    const c = claude();
    expect(c.apiKey).toBe("key");
    expect(c.authToken).toBeNull();
    configureCore({ secrets: { get: (n) => (n === "ANTHROPIC_AUTH_TOKEN" ? "tok" : undefined) } });
    expect(claude().authToken).toBe("tok");
  });
  it("the Anthropic client never falls back to env keys when secrets are overridden", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "env-key");
    const { claude, claudeConfigured } = await import("../src/claude");
    configureCore({ secrets: { get: () => undefined } });
    expect(claudeConfigured()).toBe(false);
    expect(claude().apiKey).toBeNull();
  });
  it("a Claude Console sign-in (ant auth login) counts as Claude being ready, with no key", async () => {
    const { claudeReady, claudeSignedIn } = await import("../src/claude");
    const { aiReady } = await import("../src/llm");
    configureCore({ secrets: { get: () => undefined }, settings: { get: () => undefined } });
    expect(await claudeReady()).toBe(false); // the test config dir points nowhere
    expect(await aiReady()).toBe(false);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-ant-"));
    fs.mkdirSync(path.join(dir, "configs"));
    fs.writeFileSync(path.join(dir, "configs", "default.json"), JSON.stringify({ version: "1.0", authentication: { type: "user_oauth" } }));
    vi.stubEnv("ANTHROPIC_CONFIG_DIR", dir);
    expect(await claudeSignedIn()).toBe(true);
    expect(await claudeReady()).toBe(true);
    expect(await aiReady()).toBe(true);
    fs.writeFileSync(path.join(dir, "configs", "default.json"), "{not json");
    expect(await claudeSignedIn()).toBe(false);
  });
  it("oauth redirect URIs follow appUrl", async () => {
    const { linkedinAuthUrl } = await import("../src/linkedin");
    configureCore({ appUrl: "http://localhost:3210", secrets: { get: (n) => (n === "LINKEDIN_CLIENT_ID" ? "id" : "s") } });
    expect(decodeURIComponent(linkedinAuthUrl("st"))).toContain("http://localhost:3210/api/auth/linkedin/callback");
  });
  it("google and linkedin read secrets from config", async () => {
    const { googleConfigured } = await import("../src/gmail");
    const { linkedinConfigured } = await import("../src/linkedin");
    configureCore({ secrets: { get: () => "x" } });
    expect(googleConfigured()).toBe(true);
    expect(linkedinConfigured()).toBe(true);
    configureCore({ secrets: { get: () => undefined } });
    expect(googleConfigured()).toBe(false);
    expect(linkedinConfigured()).toBe(false);
  });
  it("missing-secret errors name the key, never a value", async () => {
    configureCore({ secrets: { get: () => undefined } });
    const { requireSecret } = await import("../src/config");
    expect(() => requireSecret("GOOGLE_CLIENT_ID")).toThrow("GOOGLE_CLIENT_ID is not set");
    const { linkedinAuthUrl } = await import("../src/linkedin");
    expect(() => linkedinAuthUrl("st")).toThrow("LINKEDIN_CLIENT_ID is not set");
  });
  it("skills follow skillsDirs changes (no stale cache)", async () => {
    const { loadSkill } = await import("../src/skills");
    const a = fs.mkdtempSync(path.join(os.tmpdir(), "jh-skills-a-"));
    const b = fs.mkdtempSync(path.join(os.tmpdir(), "jh-skills-b-"));
    for (const [dir, body] of [[a, "from A"], [b, "from B"]]) {
      fs.mkdirSync(path.join(dir, "x-skill"));
      fs.writeFileSync(path.join(dir, "x-skill", "SKILL.md"), `---\nname: x\n---\n${body}`);
    }
    configureCore({ skillsDirs: [a] });
    expect(loadSkill("x-skill")).toBe("from A");
    configureCore({ skillsDirs: [b] });
    expect(loadSkill("x-skill")).toBe("from B");
  });
});
