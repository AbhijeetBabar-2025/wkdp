import fs from "node:fs";
import path from "node:path";

/** Remove only the app.db files of one folder (an account's, or the single-account root). Never touches sibling files or folders. */
export function removeDbFiles(dir: string): void {
  for (const f of ["app.db", "app.db-wal", "app.db-shm"]) fs.rmSync(path.join(dir, f), { force: true });
}

/**
 * Seeding without --email writes the root app.db. Once the folder has accounts.db, that root app.db is the owner's
 * pre-accounts data waiting to be claimed, so single-account seeding is refused. Returns the reason, or null.
 */
export function singleAccountSeedRefusal(dataDir: string): string | null {
  if (!fs.existsSync(path.join(dataDir, "accounts.db"))) return null;
  return `${dataDir}: this data folder has accounts — pass --email <address> to seed one of them (its root app.db is unclaimed legacy data).`;
}
