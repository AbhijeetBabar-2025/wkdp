import { DatabaseSync } from "node:sqlite";

/** A consistent copy of a live WAL database via VACUUM INTO (copyFileSync can miss pages still in the -wal file). */
export function snapshotDb(src: string, dest: string) {
  const conn = new DatabaseSync(src, { readOnly: true });
  try {
    conn.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  } finally {
    conn.close();
  }
}
