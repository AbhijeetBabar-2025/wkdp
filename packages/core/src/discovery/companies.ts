import { currentAccount } from "../account";
import { accountStopping } from "../background";
import { all, get, run } from "../db";
import { listBoardJobs } from "../ats/boards";
import { isAts, type AtsRef } from "../ats/detect";
import { getPref } from "../engine/prefs";
import { safeFetch, type Fetcher } from "../net";
import { postingFromBoardJob, upsertPosting } from "./postings";

const RECHECK_MS = 12 * 3_600_000;
const PER_TICK = 10;

export type Company = { id: number; ats: string; board: string; company: string; origin: string; enabled: number; last_checked_at: string | null; last_error: string | null };

export const discoverCompaniesOn = () => getPref("discover_companies") === "1";

/** Add an ATS board seen in a feed or alert to the crawl list. Favorites are crawled on their own, so they're skipped. */
export function rememberCompany(ref: Pick<AtsRef, "ats" | "board">, company: string, origin: "feed" | "alert"): boolean {
  if (!ref.board || get("SELECT 1 FROM favorites WHERE ats = ? AND board = ?", ref.ats, ref.board)) return false;
  const before = get<{ n: number }>("SELECT COUNT(*) n FROM companies")!.n;
  run("INSERT OR IGNORE INTO companies(ats, board, company, origin) VALUES(?, ?, ?, ?)", ref.ats, ref.board, company.trim() || ref.board, origin);
  return get<{ n: number }>("SELECT COUNT(*) n FROM companies")!.n > before;
}

export function listCompanies(): Company[] {
  return all<Company>("SELECT * FROM companies ORDER BY company");
}

/** Crawl up to 10 due boards from the list (each every 12 h), when "Discover companies" is on. */
export async function watchCompanies(opts: { force?: boolean; fetcher?: Fetcher; now?: Date; max?: number } = {}) {
  const result = { checked: 0, added: 0, errors: [] as string[] };
  if (!discoverCompaniesOn()) return result;
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - RECHECK_MS).toISOString();
  const due = opts.force
    ? all<Company>("SELECT * FROM companies WHERE enabled = 1 ORDER BY last_checked_at IS NOT NULL, last_checked_at LIMIT ?", opts.max ?? PER_TICK)
    : all<Company>("SELECT * FROM companies WHERE enabled = 1 AND (last_checked_at IS NULL OR last_checked_at <= ?) ORDER BY last_checked_at IS NOT NULL, last_checked_at LIMIT ?", cutoff, opts.max ?? PER_TICK);
  const acct = currentAccount().id;
  for (const c of due) {
    if (accountStopping(acct)) break;
    if (!isAts(c.ats)) continue;
    result.checked++;
    try {
      const jobs = await listBoardJobs({ ats: c.ats, board: c.board }, opts.fetcher ?? safeFetch);
      for (const j of jobs) if (upsertPosting(postingFromBoardJob({ ...j, company: c.company }, "company")).created) result.added++;
      run("UPDATE companies SET last_checked_at = ?, last_error = NULL WHERE id = ?", now.toISOString(), c.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`${c.company}: ${msg}`);
      run("UPDATE companies SET last_checked_at = ?, last_error = ? WHERE id = ?", now.toISOString(), msg, c.id);
    }
  }
  return result;
}
