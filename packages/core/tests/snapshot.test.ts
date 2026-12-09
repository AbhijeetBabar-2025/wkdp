import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { snapshotDb } from "../src/sqliteSnapshot";

describe("live dry-run data copy (M4)", () => {
  it("snapshotDb copies rows still sitting in the WAL file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-snap-"));
    const src = path.join(dir, "app.db");
    const live = new DatabaseSync(src);
    live.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t(v TEXT); INSERT INTO t VALUES ('in-wal');");
    expect(fs.statSync(`${src}-wal`).size).toBeGreaterThan(0); // the row is not in app.db yet
    const dest = path.join(dir, "it's a copy.db"); // quotes in the path are escaped
    snapshotDb(src, dest);
    live.close();
    const copy = new DatabaseSync(dest, { readOnly: true });
    expect(copy.prepare("SELECT v FROM t").all()).toEqual([{ v: "in-wal" }]);
    copy.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
