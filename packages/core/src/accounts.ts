import crypto from "node:crypto";
import type { Account } from "./account";
import { accountsDb } from "./db";

export type Provider = "linkedin" | "google" | "guest" | "test";
export interface AccountRow extends Account { email: string; provider: Provider }
export const SESSION_DAYS = 30;

const GUEST_FOLDER = "guest";
const hash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
const row = (r: Record<string, unknown>): AccountRow => ({ id: Number(r.id), folder: String(r.folder), email: String(r.email), provider: r.provider as Provider });

export function normaliseEmail(email: string): string {
  const e = (email ?? "").trim().toLowerCase();
  if (!e) throw new Error("Email is required");
  return e;
}

/** One account per normalised email. A new account gets a random folder name (never the email). */
export function findOrCreateAccount(p: { email: string; provider: Provider; sub?: string | null }): AccountRow & { created: boolean } {
  const email = normaliseEmail(p.email);
  const conn = accountsDb();
  const now = new Date().toISOString();
  const existing = conn.prepare("SELECT * FROM accounts WHERE email = ?").get(email) as Record<string, unknown> | undefined;
  if (existing) {
    conn.prepare("UPDATE accounts SET last_login_at = ? WHERE id = ?").run(now, Number(existing.id));
    return { ...row(existing), created: false };
  }
  const folder = p.provider === "guest" ? GUEST_FOLDER : `users/${crypto.randomBytes(16).toString("hex")}`;
  const res = conn
    .prepare("INSERT INTO accounts(email, provider, provider_sub, folder, created_at, last_login_at) VALUES(?, ?, ?, ?, ?, ?)")
    .run(email, p.provider, p.sub ?? null, folder, now, now);
  return { id: Number(res.lastInsertRowid), folder, email, provider: p.provider, created: true };
}

/** Lookup only: never creates an account. */
export function findAccountByEmail(email: string): AccountRow | null {
  const r = accountsDb().prepare("SELECT * FROM accounts WHERE email = ?").get(normaliseEmail(email)) as Record<string, unknown> | undefined;
  return r ? row(r) : null;
}

export function findAccountById(id: number): AccountRow | null {
  const r = accountsDb().prepare("SELECT * FROM accounts WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return r ? row(r) : null;
}

export function createSession(accountId: number, now = new Date()): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString();
  accountsDb()
    .prepare("INSERT INTO sessions(token_hash, account_id, created_at, expires_at) VALUES(?, ?, ?, ?)")
    .run(hash(token), accountId, now.toISOString(), expiresAt);
  return { token, expiresAt };
}

const LIVE = "s.revoked_at IS NULL AND s.expires_at > ?";

export function accountForSession(token: string | undefined | null, now = new Date()): AccountRow | null {
  if (!token) return null;
  const r = accountsDb()
    .prepare(`SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND ${LIVE}`)
    .get(hash(token), now.toISOString()) as Record<string, unknown> | undefined;
  return r ? row(r) : null;
}

export function revokeSession(token: string, now = new Date()): { accountId: number; lastSession: boolean } | null {
  const conn = accountsDb();
  const s = conn.prepare(`SELECT account_id FROM sessions s WHERE token_hash = ? AND ${LIVE}`).get(hash(token), now.toISOString()) as
    | { account_id: number }
    | undefined;
  if (!s) return null;
  conn.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").run(now.toISOString(), hash(token));
  const left = conn.prepare(`SELECT COUNT(*) n FROM sessions s WHERE account_id = ? AND ${LIVE}`).get(s.account_id, now.toISOString()) as { n: number };
  return { accountId: Number(s.account_id), lastSession: Number(left.n) === 0 };
}

/** The account a session token belongs to, whether or not the session is still live. */
export function sessionAccountId(token: string): number | null {
  const s = accountsDb().prepare("SELECT account_id FROM sessions WHERE token_hash = ?").get(hash(token)) as { account_id: number } | undefined;
  return s ? Number(s.account_id) : null;
}

export function activeAccounts(now = new Date()): AccountRow[] {
  return (
    accountsDb()
      .prepare(`SELECT DISTINCT a.* FROM accounts a JOIN sessions s ON s.account_id = a.id WHERE ${LIVE}`)
      .all(now.toISOString()) as Record<string, unknown>[]
  ).map(row);
}

export function getMeta(key: string): string | null {
  const r = accountsDb().prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

export function setMeta(key: string, value: string): void {
  accountsDb().prepare("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
