import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accountDir, currentAccount, withAccount } from "../src/account";
import { configureCore, resetCoreConfigForTests } from "../src/config";
import { closeAllDbsForTests, closeAccountDb, db, get, run } from "../src/db";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-acct-"));
beforeEach(() => configureCore({ dataDir: root }));
const A = { id: 1, folder: "users/aaaa" };
const B = { id: 2, folder: "users/bbbb" };

afterEach(() => { vi.unstubAllEnvs(); });

describe("account scope", () => {
  it("throws with no scope when single-account mode is off", () => {
    vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", "");
    expect(() => currentAccount()).toThrow("No account in scope");
    expect(() => db()).toThrow("No account in scope");
    expect(() => get("SELECT 1")).toThrow("No account in scope");
  });

  it("falls back to the root folder only in single-account mode", () => {
    vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", "1");
    expect(currentAccount()).toEqual({ id: 0, folder: "." });
    expect(accountDir()).toBe(path.resolve(root));
  });

  it("keeps two interleaved scopes isolated across awaits", async () => {
    const seen: number[] = [];
    const tick = () => new Promise((r) => setTimeout(r, 5));
    await Promise.all([
      withAccount(A, async () => { await tick(); seen.push(currentAccount().id); await tick(); seen.push(currentAccount().id); }),
      withAccount(B, async () => { await tick(); seen.push(currentAccount().id); await tick(); seen.push(currentAccount().id); }),
    ]);
    expect(seen.sort()).toEqual([1, 1, 2, 2]);
  });

  it("two accounts write to two separate files", () => {
    withAccount(A, () => run("INSERT INTO settings(key, value) VALUES('who', 'A')"));
    withAccount(B, () => run("INSERT INTO settings(key, value) VALUES('who', 'B')"));
    expect(withAccount(A, () => get<{ value: string }>("SELECT value FROM settings WHERE key = 'who'")!.value)).toBe("A");
    expect(withAccount(B, () => get<{ value: string }>("SELECT value FROM settings WHERE key = 'who'")!.value)).toBe("B");
    expect(fs.existsSync(path.join(root, "users/aaaa/app.db"))).toBe(true);
    expect(fs.existsSync(path.join(root, "users/bbbb/app.db"))).toBe(true);
  });

  it("closeAccountDb closes only that account", () => {
    const b = withAccount(B, () => db());
    closeAccountDb(A.id);
    expect(withAccount(B, () => db())).toBe(b);
    expect(withAccount(A, () => db())).not.toBe(b);
  });

  it("refuses an account folder outside the data root", () => {
    expect(() => accountDir({ id: 9, folder: "../escape" })).toThrow("outside the data folder");
  });

  it("only the single account may map to the root folder", () => {
    expect(() => accountDir({ id: 5, folder: "." })).toThrow("outside the data folder");
    expect(() => accountDir({ id: 5, folder: "" })).toThrow("outside the data folder");
    expect(accountDir({ id: 0, folder: "." })).toBe(path.resolve(root));
  });

  it("a failed open throws, caches nothing, and recovers once the file is fixed", () => {
    const C = { id: 7, folder: "users/cccc" };
    fs.mkdirSync(path.join(root, C.folder), { recursive: true });
    fs.writeFileSync(path.join(root, C.folder, "app.db"), "this is not a sqlite database, just text".repeat(50));
    expect(() => withAccount(C, () => db())).toThrow();
    fs.rmSync(path.join(root, C.folder, "app.db"));
    expect(() => withAccount(C, () => db())).not.toThrow();
  });

  it("dataDir() follows the scope", () => {
    expect(withAccount(A, () => accountDir())).toBe(path.join(path.resolve(root), "users/aaaa"));
  });
});

afterAll(() => { closeAllDbsForTests(); resetCoreConfigForTests(); fs.rmSync(root, { recursive: true, force: true }); });
