import { get, run } from "../db";

export const DEFAULT_PREFS = {
  titles: "", // comma/newline separated phrases; empty = the profile headline's title, else any title
  keywords: "", // at least one must appear in title/description; empty = no check
  exclude_keywords: "intern, internship", // none may appear in the title
  locations: "", // e.g. "denver, colorado, united states"; empty = anywhere
  remote_ok: "1",
  seniority: "", // e.g. "senior, staff, lead, principal"; empty = any
  blocklist: "", // company names never to apply to
  min_score: "75",
  daily_cap: "15",
  per_company_cap: "2",
  site_hourly_cap: "4", // applications per job site (registrable domain) in any rolling hour (pacing.ts)
  max_age_days: "30",
  run_retention_days: "90", // after this, a run's screenshots and filled-in values are deleted; its outcome stays (retention.ts)
  dry_run_until: "",
  paused: "0",
  ai_free_text: "1",
  search_plan: "", // JSON SearchPlan from "Build from my resume" (match/titleRank.ts); empty = one node per target title
  feeds: "", // comma list of enabled job feeds (discovery/feeds.ts); empty = none
  discover_companies: "0", // "1" = crawl ATS boards seen in feeds and alerts (discovery/companies.ts)
  agent_submit: "0", // "1" = the apply agent (sites with a guide) may submit live; "0" = it fills, then Needs you
  terms_accepted: "", // the usage notice version this account accepted (terms.ts); nothing is submitted until it matches
  ai_monthly_cap_usd: "20", // estimated Claude spend per calendar month at which AI calls stop (usage.ts); empty = no limit. A default, so a forgotten install can't run up a bill
};
export type PrefKey = keyof typeof DEFAULT_PREFS;

const DRY_RUN_DAYS = 7;

export function getPref(key: PrefKey): string {
  return get<{ value: string }>("SELECT value FROM preferences WHERE key = ?", key)?.value ?? DEFAULT_PREFS[key];
}

export function setPref(key: PrefKey, value: string) {
  run(
    "INSERT INTO preferences(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}

export function prefList(key: PrefKey): string[] {
  return getPref(key)
    .split(/[,\n]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

const SENIORITY_PREFIX = /^(?:(?:senior|sr\.?|staff|lead|principal|junior|jr\.?)\s+)+/i;

/** The job title in a profile headline: its first segment, minus seniority, e.g. "Senior AI Engineer | LLMs" → "ai engineer". */
export function headlineTitle(headline: string | null): string | null {
  const first = (headline ?? "").split(/\s*[|·•@,]\s*|\s+(?:-|at)\s+/i)[0] ?? "";
  const title = first.replace(SENIORITY_PREFIX, "").trim().toLowerCase();
  return title || null;
}

/** Titles the engine targets: Settings "Target titles", else the profile headline's title, else any title. */
export function targetTitles(): { titles: string[]; source: "settings" | "profile" | "any" } {
  const fromSettings = prefList("titles");
  if (fromSettings.length) return { titles: fromSettings, source: "settings" };
  const fromProfile = headlineTitle(get<{ headline: string | null }>("SELECT headline FROM user LIMIT 1")?.headline ?? null);
  return fromProfile ? { titles: [fromProfile], source: "profile" } : { titles: [], source: "any" };
}

export function prefNum(key: PrefKey): number {
  const n = Number(getPref(key));
  return Number.isFinite(n) ? n : Number(DEFAULT_PREFS[key]);
}

export const isPaused = () => getPref("paused") === "1";

/** No window yet counts as dry run — the safe default. */
export function isDryRun(now = new Date()): boolean {
  const until = getPref("dry_run_until");
  return !until || now.getTime() < new Date(until).getTime();
}

/** Starts the 7-day dry-run window the first time the engine is used. Never moves an existing window. */
export function ensureDryRunWindow(now = new Date()) {
  if (getPref("dry_run_until")) return;
  setPref("dry_run_until", new Date(now.getTime() + DRY_RUN_DAYS * 86_400_000).toISOString());
}

export function dryRunDaysLeft(now = new Date()): number {
  const until = getPref("dry_run_until");
  if (!until) return DRY_RUN_DAYS;
  return Math.max(0, Math.ceil((new Date(until).getTime() - now.getTime()) / 86_400_000));
}

export const NUMERIC_BOUNDS = {
  min_score: [0, 100],
  daily_cap: [1, 100],
  per_company_cap: [1, 20],
  site_hourly_cap: [1, 20],
  max_age_days: [1, 365],
  run_retention_days: [7, 3650],
} as const;

/** Parsed integer for a numeric pref form value, or null (blank / not a number / out of range) meaning keep the old value. */
export function parsePrefNumber(key: keyof typeof NUMERIC_BOUNDS, raw: unknown): number | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const n = Number(raw);
  const [lo, hi] = NUMERIC_BOUNDS[key];
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= lo && r <= hi ? r : null;
}
