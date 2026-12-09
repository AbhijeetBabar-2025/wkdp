import { listBoardJobs } from "../ats/boards";
import { isAts } from "../ats/detect";
import { safeFetch, type Fetcher } from "../net";

/**
 * One HTTP request before a browser opens: is the job still on its board's public API?
 * "unknown" (no board, an apply-only site like Workday, any error) never blocks the run: the page checks still apply.
 */
export async function stillOpen(p: { ats: string; board: string | null; ats_job_id: string | null }, fetcher: Fetcher = safeFetch): Promise<"open" | "closed" | "unknown"> {
  if (!p.board || !p.ats_job_id || !isAts(p.ats)) return "unknown";
  try {
    // SmartRecruiters boards can list thousands of jobs, more than one listing returns: ask about this job alone.
    if (p.ats === "smartrecruiters") {
      const res = await fetcher(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(p.board)}/postings/${encodeURIComponent(p.ats_job_id)}`);
      return res.ok ? "open" : res.status === 404 ? "closed" : "unknown";
    }
    const jobs = await listBoardJobs({ ats: p.ats, board: p.board }, fetcher);
    return jobs.some((j) => j.jobId === p.ats_job_id) ? "open" : "closed";
  } catch {
    return "unknown";
  }
}
