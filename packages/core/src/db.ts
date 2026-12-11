import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { accountDir, currentAccount } from "./account";
import { forgetOpenDatabaseForTests, markDatabaseOpen, rootDataDir } from "./config";

// The data folder comes from config (configureCore, or JOB_HUNT_DATA). It is never guessed.
export { dataDir } from "./config";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS user (
  id INTEGER PRIMARY KEY,
  linkedin_sub TEXT UNIQUE,
  name TEXT NOT NULL,
  email TEXT,
  picture TEXT,
  headline TEXT,
  profile_text TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS oauth_tokens (
  provider TEXT PRIMARY KEY,
  access_token TEXT,
  refresh_token TEXT,
  expiry INTEGER,
  scope TEXT,
  account_email TEXT
);
CREATE TABLE IF NOT EXISTS resumes (
  id INTEGER PRIMARY KEY,
  filename TEXT NOT NULL,
  path TEXT NOT NULL,
  text TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY,
  company TEXT NOT NULL,
  company_key TEXT NOT NULL,
  role TEXT,
  status TEXT NOT NULL,
  status_source TEXT NOT NULL DEFAULT 'auto',
  location TEXT,
  url TEXT,
  jd_text TEXT,
  fit_analysis TEXT,
  tailored_resume TEXT,
  cover_letter TEXT,
  auto_reply INTEGER,
  applied_at TEXT,
  last_activity_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_app_company ON applications(company_key);
CREATE TABLE IF NOT EXISTS app_events (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS emails (
  gmail_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  rfc_message_id TEXT,
  application_id INTEGER REFERENCES applications(id) ON DELETE SET NULL,
  from_addr TEXT,
  subject TEXT,
  snippet TEXT,
  received_at TEXT,
  classification TEXT,
  confidence REAL,
  needs_review INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_email_thread ON emails(thread_id);
CREATE TABLE IF NOT EXISTS interview_notes (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  round TEXT,
  scheduled_at TEXT,
  interviewer TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS drafts (
  id INTEGER PRIMARY KEY,
  application_id INTEGER REFERENCES applications(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  source_gmail_id TEXT NOT NULL UNIQUE,
  gmail_draft_id TEXT,
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS favorites (
  id INTEGER PRIMARY KEY,
  company TEXT NOT NULL,
  careers_url TEXT NOT NULL,
  ats TEXT NOT NULL,
  board TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_checked_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(ats, board)
);
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY,
  ats TEXT NOT NULL,
  board TEXT NOT NULL,
  company TEXT NOT NULL,
  origin TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_checked_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(ats, board)
);
CREATE TABLE IF NOT EXISTS feed_checks (
  name TEXT PRIMARY KEY,
  last_checked_at TEXT,
  last_error TEXT,
  last_added INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS postings (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  company TEXT NOT NULL,
  company_key TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  remote INTEGER NOT NULL DEFAULT 0,
  url TEXT,
  apply_url TEXT UNIQUE,
  ats TEXT NOT NULL,
  board TEXT,
  ats_job_id TEXT,
  description TEXT,
  posted_at TEXT,
  state TEXT NOT NULL DEFAULT 'new',
  state_reason TEXT,
  match_score INTEGER,
  match_json TEXT,
  resume_id INTEGER,
  mode TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source, source_ref)
);
CREATE INDEX IF NOT EXISTS idx_postings_state ON postings(state);
CREATE TABLE IF NOT EXISTS answers (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS preferences (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS apply_runs (
  id INTEGER PRIMARY KEY,
  posting_id INTEGER NOT NULL REFERENCES postings(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  adapter TEXT,
  mode TEXT NOT NULL,
  result TEXT,
  reason TEXT,
  fields_json TEXT,
  ai_answers_json TEXT,
  screenshot_path TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_posting ON apply_runs(posting_id);
CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  purpose TEXT NOT NULL,
  run_id INTEGER,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL
);
CREATE INDEX IF NOT EXISTS idx_usage_at ON ai_usage(at);
CREATE INDEX IF NOT EXISTS idx_usage_run ON ai_usage(run_id);
`;

/** Idempotent ALTER TABLE for columns added after the first release. */
function ensureColumn(conn: DatabaseSync, table: string, column: string, ddl: string) {
  const cols = conn.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

type Open = { dir: string; conn: DatabaseSync };
// On globalThis so every bundle copy shares one connection per account.
const g = globalThis as unknown as { __offerwardDbs?: Map<number, Open> };
const conns = () => (g.__offerwardDbs ??= new Map());

/** Bring an app database (possibly from an older release) up to the current schema. */
export function migrateAppDb(conn: DatabaseSync): void {
  conn.exec(SCHEMA);
  ensureColumn(conn, "applications", "posting_id", "posting_id INTEGER");
  ensureColumn(conn, "applications", "origin", "origin TEXT NOT NULL DEFAULT 'email'");
  ensureColumn(conn, "postings", "match_attempts", "match_attempts INTEGER NOT NULL DEFAULT 0");
  // After Submit: submitted | rejected | unknown, decided by the page's confirmation, the AI check, or neither.
  ensureColumn(conn, "apply_runs", "verdict", "verdict TEXT");
  ensureColumn(conn, "apply_runs", "verdict_by", "verdict_by TEXT");
  ensureColumn(conn, "apply_runs", "verdict_reason", "verdict_reason TEXT");
}

function openAppDb(file: string): DatabaseSync {
  const conn = new DatabaseSync(file);
  try {
    conn.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    migrateAppDb(conn);
  } catch (err) {
    conn.close(); // never leak a half-initialised connection
    throw err;
  }
  return conn;
}

/** The current account's database, opened (and schema-checked) on first use. */
export function db(): DatabaseSync {
  const account = currentAccount();
  const dir = accountDir(account);
  const open = conns().get(account.id);
  if (open) {
    if (open.dir !== dir) throw new Error("Account folder changed while its database is open");
    return open.conn;
  }
  fs.mkdirSync(dir, { recursive: true });
  const conn = openAppDb(path.join(dir, "app.db"));
  markDatabaseOpen(rootDataDir());
  conns().set(account.id, { dir, conn });
  return conn;
}

/** Close one account's database (on its last sign-out). Other accounts stay open. */
export function closeAccountDb(accountId: number): void {
  const open = conns().get(accountId);
  if (!open) return;
  conns().delete(accountId);
  open.conn.close();
}

/** Tests only: close every database and forget the open-root record, so the next test may use a fresh root. */
export function closeAllDbsForTests(): void {
  for (const id of [...conns().keys()]) closeAccountDb(id);
  closeAccountsDbForTests();
  forgetOpenDatabaseForTests();
}

const ACCOUNTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL,
  provider_sub TEXT,
  folder TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;

const ga = globalThis as unknown as { __offerwardAccountsDb?: DatabaseSync };

/** data/accounts.db: who can sign in and their live sessions. Never holds tracker data. */
export function accountsDb(): DatabaseSync {
  if (!ga.__offerwardAccountsDb) {
    const root = rootDataDir();
    fs.mkdirSync(root, { recursive: true });
    const conn = new DatabaseSync(path.join(root, "accounts.db"));
    try {
      conn.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
      conn.exec(ACCOUNTS_SCHEMA);
    } catch (err) {
      conn.close(); // never leak a half-initialised connection
      throw err;
    }
    markDatabaseOpen(root);
    ga.__offerwardAccountsDb = conn;
  }
  return ga.__offerwardAccountsDb;
}

export function closeAccountsDbForTests(): void {
  ga.__offerwardAccountsDb?.close();
  ga.__offerwardAccountsDb = undefined;
}

type Param = string | number | null;

// node:sqlite returns null-prototype rows, which React refuses to pass to Client
// Components — copy them into plain objects.
export function all<T>(sql: string, ...params: Param[]): T[] {
  return db().prepare(sql).all(...params).map((r) => ({ ...r })) as T[];
}

export function get<T>(sql: string, ...params: Param[]): T | undefined {
  const row = db().prepare(sql).get(...params);
  return row ? ({ ...row } as T) : undefined;
}

export function run(sql: string, ...params: Param[]): number {
  const res = db().prepare(sql).run(...params);
  return Number(res.lastInsertRowid);
}

// ---------- settings ----------

export const DEFAULT_SETTINGS = {
  poll_minutes: "10",
  auto_reply: "0", // global recruiter-draft toggle
  confidence_threshold: "0.6",
  last_sync_at: "",
  last_sync_error: "",
};
export type SettingKey = keyof typeof DEFAULT_SETTINGS;

export function getSetting(key: SettingKey): string {
  const row = get<{ value: string }>("SELECT value FROM settings WHERE key = ?", key);
  return row?.value ?? DEFAULT_SETTINGS[key];
}

export function setSetting(key: SettingKey, value: string) {
  run(
    "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}
