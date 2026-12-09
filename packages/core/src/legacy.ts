import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { accountDir, withAccount, type Account } from "./account";
import { findAccountById, getMeta, setMeta, type Provider } from "./accounts";
import { rootDataDir } from "./config";
import { all, closeAccountDb, migrateAppDb } from "./db";
import { snapshotDb } from "./sqliteSnapshot";

export interface LegacySummary { applications: number; emails: number; resumes: number }
const KEY = "legacy_claim";
const legacyFile = () => path.join(rootDataDir(), "app.db");
const FOLDERS = ["resumes", "screenshots", "browser-profile"] as const;

/** Counts from the pre-upgrade root app.db, or null if there is none or it was claimed. */
export function legacySummary(): LegacySummary | null {
  if (getMeta(KEY) === "claimed" || !fs.existsSync(legacyFile())) return null;
  try {
    const conn = new DatabaseSync(legacyFile(), { readOnly: true });
    try {
      const n = (t: string) => {
        try { return Number((conn.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n); } catch (err) {
          if (/no such table/i.test(String(err))) return 0;
          throw err;
        }
      };
      return { applications: n("applications"), emails: n("emails"), resumes: n("resumes") };
    } finally {
      conn.close();
    }
  } catch (err) {
    console.error("legacy app.db is unreadable; ignoring it", err);
    return null;
  }
}

/** True until someone answers the "is this yours?" prompt. */
export function legacyPending(): boolean {
  return getMeta(KEY) === null && legacySummary() !== null;
}

/** The shared guest space and e2e test accounts are never offered the legacy data, nor allowed to claim it. */
export function legacyClaimAllowed(provider: Provider): boolean {
  return provider !== "guest" && provider !== "test";
}

function assertClaimAllowed(account: Account) {
  const provider = findAccountById(account.id)?.provider;
  if (!provider || !legacyClaimAllowed(provider)) throw new LegacyClaimError("not_allowed", "Only a signed-in LinkedIn or Google account can answer for the legacy data");
}

export function declineLegacy(account: Account): void {
  assertClaimAllowed(account);
  setMeta(KEY, `declined:${account.id}`);
}

/** cpSync filter: skip Chrome's Singleton* lock files and anything that is a socket or FIFO. */
function skipUnsafe(src: string): boolean {
  if (path.basename(src).startsWith("Singleton")) return false;
  try {
    const st = fs.lstatSync(src);
    return !(st.isSocket() || st.isFIFO());
  } catch {
    return false;
  }
}

/** Per table: which rows count as the user's data. The engine's first tick writes preferences.dry_run_until (ensureDryRunWindow). */
const BOOKKEEPING: Record<string, string> = { preferences: "key <> 'dry_run_until'" };

/** A claim refused before anything was copied. `has_data`: the account already has its own data. */
export class LegacyClaimError extends Error {
  constructor(readonly code: "has_data" | "not_allowed", message: string) {
    super(message);
    this.name = "LegacyClaimError";
  }
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 13);

/** Move the legacy data into `account`. All-or-nothing: on failure the legacy files stay and the prompt stays pending. */
export function claimLegacy(account: Account): void {
  if (legacySummary() === null) throw new Error("No legacy data to claim");
  assertClaimAllowed(account);
  // Every table except the profile and settings rows (created at sign-in) counts as data, so new tables are covered automatically.
  // Rows the background writes with no user action (BOOKKEEPING) don't count, or the claim would be refused after the first tick.
  const hasData = withAccount(account, () =>
    all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('user', 'settings')").some(
      (t) => Number(all<{ n: number }>(`SELECT COUNT(*) n FROM "${t.name}"${BOOKKEEPING[t.name] ? ` WHERE ${BOOKKEEPING[t.name]}` : ""}`)[0].n) > 0,
    ),
  );
  if (hasData) throw new LegacyClaimError("has_data", "This account already has data; legacy data can only be claimed into an empty account");

  const root = path.resolve(rootDataDir());
  const dir = accountDir(account);
  const tmp = path.join(dir, "app.db.claim");
  const copied: string[] = [];
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(tmp, { force: true });                       // a stale claim file from an earlier crash
  try {
    snapshotDb(legacyFile(), tmp);
    for (const f of FOLDERS) {
      const src = path.join(root, f);
      const dest = path.join(dir, f);
      if (!fs.existsSync(src)) continue;
      if (!fs.existsSync(dest)) copied.push(dest);       // only roll back what this claim created
      fs.cpSync(src, dest, { recursive: true, errorOnExist: false, force: true, filter: skipUnsafe });
    }
    // Bring an older legacy schema up to date, then rewrite absolute paths that point into the old root
    // (separator-aware: /data/x but never /data-other/x).
    const conn = new DatabaseSync(tmp);
    try {
      migrateAppDb(conn);
      const from = root + path.sep;
      const to = dir + path.sep;
      conn.prepare("UPDATE resumes SET path = ? || substr(path, ?) WHERE substr(path, 1, ?) = ?").run(to, from.length + 1, from.length, from);
      conn
        .prepare("UPDATE apply_runs SET screenshot_path = ? || substr(screenshot_path, ?) WHERE screenshot_path IS NOT NULL AND substr(screenshot_path, 1, ?) = ?")
        .run(to, from.length + 1, from.length, from);
    } finally {
      conn.close();
    }
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    for (const c of copied) fs.rmSync(c, { recursive: true, force: true });
    throw err;
  }
  // Point of no return. Nothing below deletes anything: the account's previous db and the legacy files are both moved into the backup.
  closeAccountDb(account.id);
  const backup = path.join(root, `legacy-backup-${stamp()}`);
  const before = path.join(backup, "account-before-claim");
  fs.mkdirSync(before, { recursive: true });
  for (const ext of ["", "-wal", "-shm"]) {
    const prev = path.join(dir, `app.db${ext}`);
    if (fs.existsSync(prev)) fs.renameSync(prev, path.join(before, `app.db${ext}`));
  }
  fs.renameSync(tmp, path.join(dir, "app.db"));
  setMeta(KEY, "claimed");                               // the data is in place; never leave the user stuck on "already has data"
  for (const name of ["app.db", "app.db-wal", "app.db-shm", ...FOLDERS]) {
    const src = path.join(root, name);
    try {
      if (fs.existsSync(src)) fs.renameSync(src, path.join(backup, name));
    } catch (err) {
      console.error(`could not move legacy ${name} into ${backup}`, err);
    }
  }
}
