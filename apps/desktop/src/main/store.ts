import fs from "node:fs";
import path from "node:path";

// Secrets (encrypted with Electron's safeStorage, which the macOS Keychain backs) and plain settings,
// in the app's own folder. Values are read into memory once and handed to the core on demand; the
// renderer only ever learns whether a secret is set.

export interface Encryptor {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
}

// The Google pair is the Desktop-app OAuth client the person creates for Gmail (its "secret" is not
// confidential for desktop clients, but it stays in the Keychain with the rest).
export const SECRET_NAMES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] as const;
export type DesktopSecret = (typeof SECRET_NAMES)[number];
export const SETTING_NAMES = ["AI_PROVIDER", "LMSTUDIO_URL", "LMSTUDIO_MODEL"] as const;
export type DesktopSetting = (typeof SETTING_NAMES)[number];

const isSecret = (n: string): n is DesktopSecret => (SECRET_NAMES as readonly string[]).includes(n);
const isSetting = (n: string): n is DesktopSetting => (SETTING_NAMES as readonly string[]).includes(n);

function checkSetting(name: DesktopSetting, value: string) {
  if (name === "AI_PROVIDER" && !["claude", "lmstudio"].includes(value)) throw new Error("AI provider must be claude or lmstudio.");
  if (name === "LMSTUDIO_URL") {
    let u: URL;
    try {
      u = new URL(value);
    } catch {
      throw new Error("LM Studio address must be an http or https URL, such as http://localhost:1234/v1.");
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("LM Studio address must be an http or https URL, such as http://localhost:1234/v1.");
  }
}

export class Store {
  private secrets: Partial<Record<DesktopSecret, string>> = {};
  private values: Partial<Record<DesktopSetting, string>> = {};
  private loadProblem: string | null = null;

  constructor(private dir: string, private enc: Encryptor) {
    fs.mkdirSync(dir, { recursive: true });
    this.load();
  }

  private get secretsFile() { return path.join(this.dir, "secrets.bin"); }
  private get settingsFile() { return path.join(this.dir, "settings.json"); }

  private load() {
    if (fs.existsSync(this.secretsFile)) {
      try {
        const parsed = JSON.parse(this.enc.decryptString(fs.readFileSync(this.secretsFile))) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) if (isSecret(k) && typeof v === "string") this.secrets[k] = v;
      } catch {
        this.loadProblem = "Your saved AI key couldn't be read (the Keychain may have been reset). Enter it again in Setup.";
      }
    }
    if (fs.existsSync(this.settingsFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.settingsFile, "utf8")) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) if (isSetting(k) && typeof v === "string") this.values[k] = v;
      } catch {
        this.loadProblem = "Your saved settings couldn't be read. Choose them again in Setup.";
      }
    }
  }

  /** Why stored values couldn't be loaded, if they couldn't. */
  problem(): string | null { return this.loadProblem; }

  secret(name: DesktopSecret): string | undefined { return this.secrets[name]; }
  secretsSet(): Record<DesktopSecret, boolean> {
    return Object.fromEntries(SECRET_NAMES.map((n) => [n, !!this.secrets[n]])) as Record<DesktopSecret, boolean>;
  }

  /** An empty value clears the secret. Refuses when the system can't encrypt: never a plain-text fallback. */
  setSecret(name: DesktopSecret, value: string) {
    if (!isSecret(name)) throw new Error("Unknown secret name.");
    if (!this.enc.isEncryptionAvailable()) throw new Error("macOS Keychain encryption isn't available, so the key wasn't saved. Unlock your login keychain and try again.");
    const v = value.trim();
    const next = { ...this.secrets };
    if (v) next[name] = v;
    else delete next[name];
    const tmp = `${this.secretsFile}.tmp`;
    fs.writeFileSync(tmp, this.enc.encryptString(JSON.stringify(next)), { mode: 0o600 });
    fs.renameSync(tmp, this.secretsFile);
    this.secrets = next;
    this.loadProblem = null;
  }

  setting(name: DesktopSetting): string | undefined { return this.values[name]; }
  settings(): Partial<Record<DesktopSetting, string>> { return { ...this.values }; }

  /** Known names only; an empty value clears one. Validated before anything is written. */
  setSettings(partial: Partial<Record<DesktopSetting, string>>) {
    const next = { ...this.values };
    for (const [k, raw] of Object.entries(partial)) {
      if (!isSetting(k)) continue;
      const v = String(raw ?? "").trim().slice(0, 500);
      if (!v) {
        delete next[k];
        continue;
      }
      checkSetting(k, v);
      next[k] = v;
    }
    fs.writeFileSync(this.settingsFile, JSON.stringify(next, null, 2), { mode: 0o600 });
    this.values = next;
  }
}
