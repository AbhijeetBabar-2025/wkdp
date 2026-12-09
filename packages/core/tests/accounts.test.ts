import { beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureCore } from "../src/config";
import { accountsDb } from "../src/db";
import { accountForSession, activeAccounts, createSession, findAccountByEmail, findOrCreateAccount, normaliseEmail, revokeSession } from "../src/accounts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jh-accounts-"));
beforeAll(() => configureCore({ dataDir: root }));

describe("accounts", () => {
  it("normalises email case and whitespace to one account and folder", () => {
    const a = findOrCreateAccount({ email: " Jane.Doe@Example.com ", provider: "linkedin", sub: "li-1" });
    const b = findOrCreateAccount({ email: "jane.doe@example.com", provider: "google", sub: "g-1" });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.id).toBe(a.id);
    expect(b.folder).toBe(a.folder);
    expect(a.folder).toMatch(/^users\/[0-9a-f]{32}$/);
    expect(a.folder).not.toContain("jane");
  });

  it("findAccountByEmail never creates: null for unknown, the row for known, case-insensitively", () => {
    expect(findAccountByEmail("nobody@example.com")).toBeNull();
    expect(accountsDb().prepare("SELECT COUNT(*) n FROM accounts WHERE email = 'nobody@example.com'").get()).toEqual({ n: 0 });
    const made = findOrCreateAccount({ email: "Known@Example.com", provider: "google" });
    const found = findAccountByEmail("  KNOWN@example.com ");
    expect(found).toMatchObject({ id: made.id, folder: made.folder, email: "known@example.com", provider: "google" });
  });

  it("rejects an empty email", () => {
    expect(() => normaliseEmail("   ")).toThrow("Email is required");
  });

  it("the guest account always uses the fixed guest folder", () => {
    expect(findOrCreateAccount({ email: "guest@local", provider: "guest" }).folder).toBe("guest");
  });

  it("stores only the token hash, and validates, expires and revokes sessions", () => {
    const acct = findOrCreateAccount({ email: "s@example.com", provider: "google" });
    const t0 = new Date("2026-10-07T00:00:00Z");
    const { token } = createSession(acct.id, t0);
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    const rows = accountsDb().prepare("SELECT token_hash FROM sessions").all() as { token_hash: string }[];
    expect(rows.map((r) => r.token_hash)).toContain(hash);
    expect(rows.map((r) => r.token_hash)).not.toContain(token);
    expect(accountForSession(token, new Date("2026-10-20T00:00:00Z"))?.id).toBe(acct.id);
    expect(accountForSession(token, new Date("2026-11-07T00:00:01Z"))).toBeNull();   // 30 days later
    expect(accountForSession("not-a-token", t0)).toBeNull();
    expect(accountForSession(undefined, t0)).toBeNull();
  });

  it("revoke reports whether it was the account's last live session", () => {
    const acct = findOrCreateAccount({ email: "two@example.com", provider: "google" });
    const s1 = createSession(acct.id).token;
    const s2 = createSession(acct.id).token;
    expect(revokeSession(s1)).toEqual({ accountId: acct.id, lastSession: false });
    expect(accountForSession(s1)).toBeNull();
    expect(revokeSession(s2)).toEqual({ accountId: acct.id, lastSession: true });
    expect(revokeSession(s2)).toBeNull();                                            // already revoked
  });

  it("activeAccounts lists accounts with a live session; sessions survive a reopen", async () => {
    const acct = findOrCreateAccount({ email: "live@example.com", provider: "linkedin" });
    createSession(acct.id);
    const { closeAccountsDbForTests } = await import("../src/db");
    closeAccountsDbForTests();                                                       // simulate a restart
    expect(activeAccounts().map((a) => a.email)).toContain("live@example.com");
  });
});
