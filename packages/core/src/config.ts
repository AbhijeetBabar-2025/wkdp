import path from "node:path";
import { fileURLToPath } from "node:url";
import { accountDir } from "./account";

// Runtime configuration for the core. Every value is read at the moment of use, so a changed
// setting or secret applies to the next call without a restart. The host (the web app's
// instrumentation, or the desktop app) calls configureCore(); anything it leaves out falls back
// to process.env. This is the only file in the core that reads process.env.

export type SecretName = "ANTHROPIC_API_KEY" | "ANTHROPIC_AUTH_TOKEN" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "LINKEDIN_CLIENT_ID" | "LINKEDIN_CLIENT_SECRET";
export type SettingName = "AI_PROVIDER" | "LMSTUDIO_URL" | "LMSTUDIO_MODEL" | "LMSTUDIO_CONTEXT" | "CLASSIFY_MODEL" | "WRITE_MODEL" | "AGENT_MODEL";
export interface CoreConfig {
  dataDir: string;
  singleAccount: boolean;
  skillsDirs: string[];
  resumeFolder: string | null;
  appUrl: string;
  secrets: { get(name: SecretName): string | undefined };
  settings: { get(name: SettingName): string | undefined };
  flags: { headless: boolean; allowFileUrls: boolean; engineEnabled: boolean };
}

const NO_DATA = "Core data folder not configured (set JOB_HUNT_DATA or call configureCore).";
const MOVED = "Core data folder can't change: the database is already open.";
// packages/core/src → packages/core. Based on this file's location, never on the working directory.
// import.meta.url, not import.meta.dirname: Turbopack bundles define only the former (as the
// source file's URL under the project root). Computed lazily so importing the core never throws.
const NO_PATHS = "Core skills and resume folders not configured: this build has no source location (a CommonJS bundle), so pass skillsDirs and resumeFolder to configureCore.";
const coreDir = () => {
  if (!import.meta.url) throw new Error(NO_PATHS);
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
};
// packages/core → repo root → the folder that holds the repo (the user's Resumes folder)
const repoParent = () => path.resolve(coreDir(), "../../..");

const env = (k: string) => (process.env[k] ? process.env[k] : undefined);

function envDefaults(): CoreConfig {
  return {
    get dataDir() {
      const d = env("JOB_HUNT_DATA");
      if (!d) throw new Error(NO_DATA);
      return d;
    },
    get singleAccount() {
      return env("JOB_HUNT_SINGLE_ACCOUNT") === "1";
    },
    get skillsDirs() {
      const parent = repoParent();
      return [path.join(coreDir(), "skills"), path.join(parent, ".claude", "skills"), path.join(parent, ".agents", "skills")];
    },
    get resumeFolder() {
      return repoParent();
    },
    appUrl: env("APP_URL") ?? "http://localhost:3000",
    secrets: { get: (n) => env(n) },
    settings: { get: (n) => env(n) },
    flags: {
      headless: process.env.APPLY_HEADLESS !== "0",
      allowFileUrls: process.env.JOB_HUNT_ALLOW_FILE_URLS === "1",
      engineEnabled: process.env.AUTO_APPLY_ENABLED !== "0",
    },
  } as CoreConfig;
}

// On globalThis so every bundle copy of this module (Next compiles instrumentation and routes
// separately) shares one configuration and one "database is open" record.
const g = globalThis as unknown as { __offerwardCore?: { overrides: Partial<CoreConfig>; openDataDir: string | null } };
const state = () => (g.__offerwardCore ??= { overrides: {}, openDataDir: null });

const sameDir = (a: string, b: string) => path.resolve(a) === path.resolve(b);

/** Merge over the env-derived defaults. dataDir can't change once the database is open. */
export function configureCore(partial: Partial<CoreConfig>): void {
  const s = state();
  if (partial.dataDir !== undefined && s.openDataDir !== null && !sameDir(partial.dataDir, s.openDataDir)) {
    throw new Error(MOVED);
  }
  s.overrides = { ...s.overrides, ...partial };
}

export function coreConfig(): Readonly<CoreConfig> {
  const o = state().overrides;
  const d = envDefaults();
  return {
    get dataDir() {
      return o.dataDir ?? d.dataDir;
    },
    get singleAccount() {
      return o.singleAccount ?? d.singleAccount;
    },
    get skillsDirs() {
      return o.skillsDirs ?? d.skillsDirs;
    },
    get resumeFolder() {
      return o.resumeFolder !== undefined ? o.resumeFolder : d.resumeFolder;
    },
    appUrl: o.appUrl ?? d.appUrl,
    secrets: o.secrets ?? d.secrets,
    settings: o.settings ?? d.settings,
    flags: { ...d.flags, ...o.flags },
  } as CoreConfig;
}

/** The root data folder, with the guard: never guessed, and never different from the open databases'. */
export function rootDataDir(): string {
  const dir = coreConfig().dataDir;
  const open = state().openDataDir;
  if (open !== null && !sameDir(dir, open)) throw new Error(MOVED);
  return dir;
}
/** The current account's folder (resumes, screenshots, browser profile and app.db live here). */
export function dataDir(): string {
  return accountDir();
}
export const secret = (n: SecretName) => coreConfig().secrets.get(n);
export const setting = (n: SettingName) => coreConfig().settings.get(n);
/** Errors name the missing key, never a value. */
export function requireSecret(n: SecretName): string {
  const v = secret(n);
  if (!v) throw new Error(`${n} is not set`);
  return v;
}

/** db.ts calls this when it opens a database, so later moves of the root are refused. */
export function markDatabaseOpen(dir: string) {
  state().openDataDir = dir;
}

/** Tests only: forget which root is open (call only after closing every connection). */
export function forgetOpenDatabaseForTests() {
  state().openDataDir = null;
}

/** Clears overrides. Keeps the open-database record, since the connection is still bound to it. */
export function resetCoreConfigForTests() {
  g.__offerwardCore = { overrides: {}, openDataDir: state().openDataDir };
}
