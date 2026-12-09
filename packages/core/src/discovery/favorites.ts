import { currentAccount } from "../account";
import { accountStopping } from "../background";
import { all, get, run } from "../db";
import { detectAts, type Ats } from "../ats/detect";
import { listBoardJobs } from "../ats/boards";
import { safeFetch, type Fetcher } from "../net";
import { safeUrl } from "../safe";
import { ensureDryRunWindow } from "../engine/prefs";
import { postingFromBoardJob, upsertPosting } from "./postings";

export const MAX_FAVORITES = 10;
const RECHECK_MS = 6 * 3_600_000;

export type Favorite = { id: number; company: string; careers_url: string; ats: string; board: string; enabled: number; last_checked_at: string | null; last_error: string | null };

export function listFavorites(): Favorite[] {
  return all<Favorite>("SELECT * FROM favorites ORDER BY company");
}

export async function addFavorite(company: string, careersUrl: string, fetcher: Fetcher = safeFetch): Promise<Favorite> {
  const url = safeUrl(careersUrl);
  if (!url || !company.trim()) throw new Error("Enter a company name and an http(s) careers URL.");
  if (listFavorites().length >= MAX_FAVORITES) throw new Error(`You can follow up to ${MAX_FAVORITES} companies. Remove one first.`);
  const ref = await detectAts(url, fetcher);
  if (!ref) throw new Error("Couldn't find a Greenhouse, Lever, Ashby, Workable, SmartRecruiters or Recruitee job board on that page — paste the job board URL instead (e.g. https://boards.greenhouse.io/acme).");
  if (get("SELECT 1 FROM favorites WHERE ats = ? AND board = ?", ref.ats, ref.board)) throw new Error(`${company} is already a favorite.`);
  const id = run("INSERT INTO favorites(company, careers_url, ats, board) VALUES(?, ?, ?, ?)", company.trim(), url, ref.ats, ref.board);
  ensureDryRunWindow();
  return get<Favorite>("SELECT * FROM favorites WHERE id = ?", id)!;
}

export function removeFavorite(id: number) {
  run("DELETE FROM favorites WHERE id = ?", id);
}

export function setFavoriteEnabled(id: number, enabled: boolean) {
  run("UPDATE favorites SET enabled = ? WHERE id = ?", enabled ? 1 : 0, id);
}

/** Pull open jobs from every enabled favorite that's due (every 6 h, or now with force). */
export async function watchFavorites(opts: { force?: boolean; fetcher?: Fetcher; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const result = { checked: 0, added: 0, errors: [] as string[] };
  const acct = currentAccount().id;
  for (const f of listFavorites().filter((x) => x.enabled)) {
    if (accountStopping(acct)) break; // signed out: the rest stay due for the next start
    const due = opts.force || !f.last_checked_at || now.getTime() - new Date(f.last_checked_at).getTime() >= RECHECK_MS;
    if (!due) continue;
    result.checked++;
    try {
      const jobs = await listBoardJobs({ ats: f.ats as Ats, board: f.board }, opts.fetcher ?? safeFetch);
      for (const j of jobs) if (upsertPosting(postingFromBoardJob({ ...j, company: f.company }, "favorite")).created) result.added++;
      run("UPDATE favorites SET last_checked_at = ?, last_error = NULL WHERE id = ?", now.toISOString(), f.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`${f.company}: ${msg}`);
      run("UPDATE favorites SET last_checked_at = ?, last_error = ? WHERE id = ?", now.toISOString(), msg, f.id);
    }
  }
  return result;
}
