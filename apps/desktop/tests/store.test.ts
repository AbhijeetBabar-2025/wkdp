import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Store, type Encryptor } from "../src/main/store";

// Stands in for Electron's safeStorage: reversible, and never leaves the plain text in the output.
const fakeEnc = (available = true): Encryptor => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from(Buffer.from(s, "utf8").map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString("utf8"),
});
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wu-store-"));

describe("desktop store", () => {
  it("keeps secrets encrypted on disk and reads them back after a restart", () => {
    const dir = tmp();
    new Store(dir, fakeEnc()).setSecret("ANTHROPIC_API_KEY", "sk-ant-test-0123456789");
    const raw = fs.readFileSync(path.join(dir, "secrets.bin"));
    expect(raw.toString("utf8")).not.toContain("sk-ant-test");
    const again = new Store(dir, fakeEnc());
    expect(again.secret("ANTHROPIC_API_KEY")).toBe("sk-ant-test-0123456789");
    expect(again.secretsSet()).toEqual({ ANTHROPIC_API_KEY: true, ANTHROPIC_AUTH_TOKEN: false, GOOGLE_CLIENT_ID: false, GOOGLE_CLIENT_SECRET: false });
  });

  it("clears a secret with an empty value", () => {
    const s = new Store(tmp(), fakeEnc());
    s.setSecret("ANTHROPIC_API_KEY", "sk-x");
    s.setSecret("ANTHROPIC_API_KEY", "  ");
    expect(s.secret("ANTHROPIC_API_KEY")).toBeUndefined();
  });

  it("refuses to save a secret without system encryption, and never writes it in plain text", () => {
    const dir = tmp();
    const s = new Store(dir, fakeEnc(false));
    expect(() => s.setSecret("ANTHROPIC_API_KEY", "sk-x")).toThrow(/Keychain/);
    expect(fs.existsSync(path.join(dir, "secrets.bin"))).toBe(false);
  });

  it("refuses unknown secret names", () => {
    expect(() => new Store(tmp(), fakeEnc()).setSecret("GITHUB_TOKEN" as never, "x")).toThrow(/Unknown secret/);
  });

  it("saves only known settings, validating the provider and the LM Studio address", () => {
    const dir = tmp();
    const s = new Store(dir, fakeEnc());
    s.setSettings({ AI_PROVIDER: "lmstudio", LMSTUDIO_URL: "http://localhost:1234/v1", EVIL: "x" } as never);
    expect(new Store(dir, fakeEnc()).settings()).toEqual({ AI_PROVIDER: "lmstudio", LMSTUDIO_URL: "http://localhost:1234/v1" });
    expect(() => s.setSettings({ AI_PROVIDER: "gpt" })).toThrow(/claude or lmstudio/);
    expect(() => s.setSettings({ LMSTUDIO_URL: "file:///etc/passwd" })).toThrow(/http/);
    s.setSettings({ LMSTUDIO_URL: "" });
    expect(s.setting("LMSTUDIO_URL")).toBeUndefined();
  });

  it("an unreadable secrets file starts empty instead of crashing, and says so", () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "secrets.bin"), "garbage");
    const s = new Store(dir, { ...fakeEnc(), decryptString: () => { throw new Error("bad"); } });
    expect(s.secret("ANTHROPIC_API_KEY")).toBeUndefined();
    expect(s.problem()).toMatch(/couldn't be read/);
  });
});
