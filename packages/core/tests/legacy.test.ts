import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withAccount } from "../src/account";
import { configureCore, resetCoreConfigForTests } from "../src/config";
import { closeAllDbsForTests, get, run } from "../src/db";
import { findOrCreateAccount, getMeta } from "../src/accounts";
import { claimLegacy, declineLegacy, legacyPending, legacySummary } from "../src/legacy";
import { engineTick } from "../src/engine/pipeline";
import { getPref, setPref } from "../src/engine/prefs";
import { gmailAccount } from "../src/gmail";
import { getSetting } from "../src/db";
import { primeNeedsYou } from "../src/events";

let root = "";

/** A legacy layout: <root>/app.db with one application and a resume row pointing at <root>/resumes/cv.pdf. */
function makeLegacy() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-legacy-"));
  fs.mkdirSync(path.join(root, "resumes"));
  fs.writeFileSync(path.join(root, "resumes", "cv.pdf"), "pdf");
  fs.mkdirSync(path.join(root, "screenshots"));
  fs.writeFileSync(path.join(root, "screenshots", "posting-1-run-1.png"), "png");
  resetCoreConfigForTests();
  closeAllDbsForTests();               // closes app and accounts DBs and forgets the open root
  configureCore({ dataDir: root });
  // Single-account mode writes the legacy root app.db with the real schema.
  run("INSERT INTO applications(company, company_key, role, status, last_activity_at) VALUES('Acme', 'acme', 'Eng', 'applied', '2026-10-01')");
  run("INSERT INTO resumes(filename, path, text, is_default) VALUES('cv.pdf', ?, 'cv', 1)", path.join(root, "resumes", "cv.pdf"));
  run("INSERT INTO resumes(filename, path, text, is_default) VALUES('x.pdf', ?, 'x', 0)", `${root}-other/x.pdf`);
  run("INSERT INTO postings(id, source, source_ref, company, company_key, title, ats) VALUES(1, 'test', 'e1', 'Acme', 'acme', 'Eng', 'greenhouse')");
  run("INSERT INTO apply_runs(posting_id, started_at, mode, screenshot_path) VALUES(1, '2026-10-01', 'dry', ?)", path.join(root, "screenshots", "posting-1-run-1.png"));
  closeAllDbsForTests();
}

beforeEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); makeLegacy(); vi.stubEnv("JOB_HUNT_SINGLE_ACCOUNT", ""); });

describe("legacy data", () => {
  it("summarises unclaimed legacy data and starts pending", () => {
    expect(legacySummary()).toEqual({ applications: 1, emails: 0, resumes: 2 });
    expect(legacyPending()).toBe(true);
  });

  it("claim moves data into the account, rewrites paths and keeps a backup", () => {
    const me = findOrCreateAccount({ email: "me@example.com", provider: "linkedin" });
    withAccount(me, () => run("INSERT INTO user(name, email) VALUES('Me', 'me@example.com')"));   // profile row created at sign-in
    claimLegacy(me);
    const dir = path.join(root, me.folder);
    expect(withAccount(me, () => get<{ n: number }>("SELECT COUNT(*) n FROM applications")!.n)).toBe(1);
    const p = withAccount(me, () => get<{ path: string }>("SELECT path FROM resumes WHERE filename = 'cv.pdf'")!.path);
    expect(p).toBe(path.join(dir, "resumes", "cv.pdf"));
    expect(fs.readFileSync(p, "utf8")).toBe("pdf");
    // A sibling path that merely shares the root as a string prefix is never rewritten.
    expect(withAccount(me, () => get<{ path: string }>("SELECT path FROM resumes WHERE filename = 'x.pdf'")!.path)).toBe(`${root}-other/x.pdf`);
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(false);
    const backups = fs.readdirSync(root).filter((f) => f.startsWith("legacy-backup-"));
    expect(backups).toHaveLength(1);
    expect(fs.existsSync(path.join(root, backups[0], "app.db"))).toBe(true);
    expect(withAccount(me, () => get<{ p: string }>("SELECT screenshot_path p FROM apply_runs")!.p)).toBe(path.join(dir, "screenshots", "posting-1-run-1.png"));
    const backup = path.join(root, backups[0]);
    expect(fs.readFileSync(path.join(backup, "resumes", "cv.pdf"), "utf8")).toBe("pdf");
    expect(fs.existsSync(path.join(backup, "screenshots", "posting-1-run-1.png"))).toBe(true);
    expect(fs.existsSync(path.join(backup, "account-before-claim", "app.db"))).toBe(true);   // the account's own db is kept, never deleted
    expect(legacySummary()).toBeNull();
    expect(getMeta("legacy_claim")).toBe("claimed");
  });

  it("refuses an account that only has favorites or only has answers", () => {
    const a = findOrCreateAccount({ email: "fav@example.com", provider: "google" });
    withAccount(a, () => run("INSERT INTO favorites(company, careers_url, ats, board) VALUES('F', 'https://f.test', 'greenhouse', 'f')"));
    expect(() => claimLegacy(a)).toThrow("already has data");
    const b = findOrCreateAccount({ email: "ans@example.com", provider: "google" });
    withAccount(b, () => run("INSERT INTO answers(key, value) VALUES('k', 'v')"));
    expect(() => claimLegacy(b)).toThrow("already has data");
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(true);
  });

  it("C1: background bookkeeping written with no user action (a full quiet tick) does not block the claim", async () => {
    const me = findOrCreateAccount({ email: "ticked@example.com", provider: "google" });
    withAccount(me, () => run("INSERT INTO user(name, email) VALUES('Me', 'ticked@example.com')"));
    // What the background does on a fresh account: prime needs-you, inbox sync with no Gmail, poll interval, engine tick.
    await withAccount(me, async () => {
      primeNeedsYou();
      expect(gmailAccount()).toBeNull();
      getSetting("poll_minutes");
      await engineTick();
    });
    expect(withAccount(me, () => getPref("dry_run_until"))).not.toBe("");   // the tick did write its bookkeeping
    claimLegacy(me);
    expect(withAccount(me, () => get<{ n: number }>("SELECT COUNT(*) n FROM applications")!.n)).toBe(1);
  });

  it("C1: a preference the user saved still blocks the claim", () => {
    const me = findOrCreateAccount({ email: "prefs@example.com", provider: "google" });
    withAccount(me, () => { setPref("dry_run_until", "2026-10-15T00:00:00.000Z"); setPref("min_score", "60"); });
    expect(() => claimLegacy(me)).toThrow("already has data");
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(true);
  });

  it("I3: the guest and test accounts can never claim legacy data", () => {
    for (const a of [findOrCreateAccount({ email: "guest@local", provider: "guest" }), findOrCreateAccount({ email: "t@e2e.test", provider: "test" })]) {
      expect(() => claimLegacy(a)).toThrow(expect.objectContaining({ code: "not_allowed" }));
      expect(fs.existsSync(path.join(root, a.folder, "app.db.claim"))).toBe(false);
    }
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(true);
    expect(legacyPending()).toBe(true);
  });

  it("I3: the guest can't decline on the owner's behalf either", () => {
    const g = findOrCreateAccount({ email: "guest@local", provider: "guest" });
    expect(() => declineLegacy(g)).toThrow(expect.objectContaining({ code: "not_allowed" }));
    expect(legacyPending()).toBe(true);
  });

  it("C1: an account with its own data is refused with code has_data", () => {
    const me = findOrCreateAccount({ email: "coded@example.com", provider: "google" });
    withAccount(me, () => run("INSERT INTO answers(key, value) VALUES('k', 'v')"));
    expect(() => claimLegacy(me)).toThrow(expect.objectContaining({ code: "has_data" }));
  });

  it("claims a legacy db from before auto-apply (no postings or apply_runs tables)", () => {
    fs.rmSync(path.join(root, "app.db"), { force: true });
    fs.rmSync(path.join(root, "app.db-wal"), { force: true });
    fs.rmSync(path.join(root, "app.db-shm"), { force: true });
    const old = new DatabaseSync(path.join(root, "app.db"));
    old.exec(`CREATE TABLE applications (id INTEGER PRIMARY KEY, company TEXT NOT NULL, company_key TEXT NOT NULL, role TEXT, status TEXT NOT NULL, last_activity_at TEXT NOT NULL);
      CREATE TABLE resumes (id INTEGER PRIMARY KEY, filename TEXT NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0);
      INSERT INTO applications(company, company_key, role, status, last_activity_at) VALUES('Old', 'old', 'Eng', 'applied', '2026-01-01');
      INSERT INTO resumes(filename, path, text, is_default) VALUES('cv.pdf', '${path.join(root, "resumes", "cv.pdf").replace(/'/g, "''")}', 'cv', 1);`);
    old.close();
    const me = findOrCreateAccount({ email: "old@example.com", provider: "google" });
    claimLegacy(me);
    expect(withAccount(me, () => get<{ n: number }>("SELECT COUNT(*) n FROM applications")!.n)).toBe(1);
    expect(withAccount(me, () => get<{ path: string }>("SELECT path FROM resumes")!.path)).toBe(path.join(root, me.folder, "resumes", "cv.pdf"));
    expect(withAccount(me, () => get<{ n: number }>("SELECT COUNT(*) n FROM apply_runs")!.n)).toBe(0);   // migrated to the current schema
  });

  it("a corrupt root app.db reads as no legacy data instead of throwing", () => {
    fs.writeFileSync(path.join(root, "app.db"), "this is not a database at all, just text padding".repeat(20));
    expect(legacySummary()).toBeNull();
    expect(legacyPending()).toBe(false);
  });

  it("copying skips Chrome lock files and sockets", () => {
    fs.mkdirSync(path.join(root, "browser-profile"));
    fs.writeFileSync(path.join(root, "browser-profile", "Cookies"), "c");
    fs.writeFileSync(path.join(root, "browser-profile", "SingletonLock"), "l");
    const me = findOrCreateAccount({ email: "chrome@example.com", provider: "google" });
    claimLegacy(me);
    expect(fs.existsSync(path.join(root, me.folder, "browser-profile", "Cookies"))).toBe(true);
    expect(fs.existsSync(path.join(root, me.folder, "browser-profile", "SingletonLock"))).toBe(false);
  });

  it("rolls back a half-copied folder and clears a stale claim file", () => {
    const me = findOrCreateAccount({ email: "stale@example.com", provider: "google" });
    const dir = path.join(root, me.folder);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "app.db.claim"), "stale");
    const real = fs.cpSync;
    vi.spyOn(fs, "cpSync").mockImplementation((...args: Parameters<typeof fs.cpSync>) => {
      real(...args);                                    // the copy lands, then reports failure
      throw new Error("late failure");
    });
    expect(() => claimLegacy(me)).toThrow("late failure");
    expect(fs.existsSync(path.join(dir, "resumes"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "app.db.claim"))).toBe(false);
  });

  it("decline leaves legacy data untouched and stops prompting", () => {
    const me = findOrCreateAccount({ email: "no@example.com", provider: "google" });
    declineLegacy(me);
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(true);
    expect(legacyPending()).toBe(false);
    expect(legacySummary()).not.toBeNull();             // still claimable later from Settings
  });

  it("refuses to claim into an account that already has tracker data", () => {
    const me = findOrCreateAccount({ email: "busy@example.com", provider: "google" });
    withAccount(me, () => run("INSERT INTO applications(company, company_key, status, last_activity_at) VALUES('X', 'x', 'applied', '2026-10-01')"));
    expect(() => claimLegacy(me)).toThrow("already has data");
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(true);
  });

  it("a failure part-way removes the partial copy and leaves legacy pending", () => {
    const me = findOrCreateAccount({ email: "fail@example.com", provider: "google" });
    // chmod 000 makes Node's native cpSync abort the whole process, so fail the second copy (screenshots) instead.
    const real = fs.cpSync;
    let calls = 0;
    vi.spyOn(fs, "cpSync").mockImplementation((...args: Parameters<typeof fs.cpSync>) => {
      if (++calls === 2) throw new Error("disk full");
      return real(...args);
    });
    expect(() => claimLegacy(me)).toThrow("disk full");
    expect(fs.existsSync(path.join(root, me.folder, "resumes"))).toBe(false);      // the first copy was rolled back
    expect(fs.existsSync(path.join(root, "app.db"))).toBe(true);
    expect(fs.existsSync(path.join(root, me.folder, "app.db.claim"))).toBe(false);
    expect(legacyPending()).toBe(true);
  });
});
