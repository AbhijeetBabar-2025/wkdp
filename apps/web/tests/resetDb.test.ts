import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { removeDbFiles, singleAccountSeedRefusal } from "@/lib/resetDb";

describe("removeDbFiles (seed --force)", () => {
  it("removes only app.db files and keeps accounts.db, account folders and backups", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-reset-"));
    try {
      for (const f of ["app.db", "app.db-wal", "app.db-shm", "accounts.db"]) fs.writeFileSync(path.join(dir, f), "x");
      fs.mkdirSync(path.join(dir, "users/abc"), { recursive: true });
      fs.writeFileSync(path.join(dir, "users/abc/app.db"), "x");
      fs.mkdirSync(path.join(dir, "legacy-backup-1"));
      removeDbFiles(dir);
      expect(fs.readdirSync(dir).sort()).toEqual(["accounts.db", "legacy-backup-1", "users"]);
      expect(fs.existsSync(path.join(dir, "users/abc/app.db"))).toBe(true);
      expect(() => removeDbFiles(dir)).not.toThrow();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("seed without --email (m6)", () => {
  it("refuses a data folder that has accounts: its root app.db is the owner's unclaimed data", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jh-seed-guard-"));
    try {
      expect(singleAccountSeedRefusal(dir)).toBeNull();   // a fresh folder (or a pre-accounts one) is fine
      fs.writeFileSync(path.join(dir, "accounts.db"), "x");
      expect(singleAccountSeedRefusal(dir)).toMatch(/this data folder has accounts — pass --email <address>/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
