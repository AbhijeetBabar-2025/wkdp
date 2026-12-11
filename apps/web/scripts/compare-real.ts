// Read-only: copies a database with VACUUM INTO and prints row counts, so the old and new layouts can be compared.
// Usage: npm -w @offerward/web exec tsx scripts/compare-real.ts [path/to/app.db]            (default: <data root>/app.db; single-account mode)
//        npm -w @offerward/web exec tsx scripts/compare-real.ts --claimed you@x.com [path/to/legacy/app.db]
//          compares the legacy backup app.db (default: the newest <data root>/legacy-backup-*/app.db) against that
//          claimed account's app.db inside the data root.
// <data root> is $JOB_HUNT_DATA when set (as the app does), else <repo>/data.
// The sources are opened read-only and only counts are printed; the copies are deleted afterwards.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataRootFor } from "../lib/dataRoot";

const TABLES = ["applications", "postings", "drafts", "emails", "app_events", "resumes", "favorites", "apply_runs", "answers"];

type Counts = { tables: Record<string, number>; byStatus: string };

async function counts(): Promise<Counts> {
  const { all } = await import("@offerward/core/db");
  const tables: Record<string, number> = {};
  for (const t of TABLES) tables[t] = all<{ n: number }>(`SELECT COUNT(*) n FROM ${t}`)[0].n;
  const byStatus = all<{ status: string; n: number }>("SELECT status, COUNT(*) n FROM applications GROUP BY status ORDER BY status")
    .map((r) => `${r.status}=${r.n}`)
    .join(" ");
  return { tables, byStatus };
}

function print(c: Counts) {
  for (const t of TABLES) console.log(`${t.padEnd(14)} ${c.tables[t]}`);
  console.log("by status:", c.byStatus);
}

async function main() {
  const args = process.argv.slice(2);
  const ci = args.indexOf("--claimed");
  const email = ci >= 0 ? args[ci + 1] : null;
  if (ci >= 0 && (!email || email.startsWith("--"))) throw new Error("--claimed needs an address, e.g. --claimed you@example.com");
  const positional = args.find((a, i) => !a.startsWith("--") && i !== ci + 1);
  const dataRoot = dataRootFor();
  const newestBackup = () => {
    const dirs = fs.existsSync(dataRoot) ? fs.readdirSync(dataRoot).filter((d) => d.startsWith("legacy-backup-")).sort() : [];
    return dirs.length ? path.join(dataRoot, dirs[dirs.length - 1], "app.db") : path.join(dataRoot, "legacy-backup-NONE", "app.db");
  };
  const defaultSrc = email ? newestBackup() : path.join(dataRoot, "app.db");
  const src = path.resolve(positional ?? defaultSrc);
  if (!fs.existsSync(src)) throw new Error(`No database at ${src}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jh-compare-"));
  try {
    const { snapshotDb } = await import("@offerward/core/sqliteSnapshot");
    const { withAccount, SINGLE_ACCOUNT } = await import("@offerward/core/account");
    if (!email) {
      process.env.JOB_HUNT_SINGLE_ACCOUNT = "1";
      console.log("Single-account mode.");
      snapshotDb(src, path.join(tmp, "app.db"));
      const { configureCore } = await import("@offerward/core/config");
      configureCore({ dataDir: tmp });
      print(await withAccount(SINGLE_ACCOUNT, counts));
      return;
    }

    // Claimed mode: snapshot the registry and the account's app.db, plus the legacy backup, all into tmp.
    const accountsDb = path.join(dataRoot, "accounts.db");
    if (!fs.existsSync(accountsDb)) throw new Error(`No account for ${email}`);
    snapshotDb(accountsDb, path.join(tmp, "accounts.db"));
    const { configureCore } = await import("@offerward/core/config");
    configureCore({ dataDir: tmp });
    const { findAccountByEmail } = await import("@offerward/core/accounts");
    const account = findAccountByEmail(email);
    if (!account) throw new Error(`No account for ${email}`);
    const claimedDb = path.join(dataRoot, account.folder, "app.db");
    if (!fs.existsSync(claimedDb)) throw new Error(`Account ${email} has no app.db at ${claimedDb}`);
    fs.mkdirSync(path.join(tmp, account.folder), { recursive: true });
    snapshotDb(claimedDb, path.join(tmp, account.folder, "app.db"));
    const claimed = await withAccount(account, counts);

    // The legacy copy is opened as a second, separate single root so the two never share a connection.
    const legacyRoot = path.join(tmp, "legacy-root");
    fs.mkdirSync(legacyRoot);
    snapshotDb(src, path.join(legacyRoot, "app.db"));
    const legacy = await legacyCounts(legacyRoot);

    console.log(`legacy backup ${src}  vs  claimed account ${email}`);
    console.log(`${"table".padEnd(14)} ${"legacy".padStart(7)} ${"claimed".padStart(8)}`);
    for (const t of TABLES) console.log(`${t.padEnd(14)} ${String(legacy.tables[t]).padStart(7)} ${String(claimed.tables[t]).padStart(8)}${legacy.tables[t] === claimed.tables[t] ? "" : "  <-- differs"}`);
    console.log("legacy by status: ", legacy.byStatus);
    console.log("claimed by status:", claimed.byStatus);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Counts from a plain app.db file, read straight from SQLite (the core is already bound to the other root). */
async function legacyCounts(root: string): Promise<Counts> {
  const { DatabaseSync } = await import("node:sqlite");
  const conn = new DatabaseSync(path.join(root, "app.db"), { readOnly: true });
  try {
    const tables: Record<string, number> = {};
    for (const t of TABLES) tables[t] = Number((conn.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n);
    const byStatus = (conn.prepare("SELECT status, COUNT(*) n FROM applications GROUP BY status ORDER BY status").all() as { status: string; n: number }[])
      .map((r) => `${r.status}=${r.n}`)
      .join(" ");
    return { tables, byStatus };
  } finally {
    conn.close();
  }
}

main().catch((e) => {
  console.error("compare failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
