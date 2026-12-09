import { findJobOnBoards } from "../ats/boards";
import { safeFetch, type Fetcher } from "../net";
import type { ParsedMessage } from "../gmail";
import { rememberCompany } from "./companies";
import { postingFromBoardJob, upsertPosting } from "./postings";

// LinkedIn job-alert and job-recommendation senders. Recruiter InMails use other addresses.
const ALERT_SENDERS = /\b(jobalerts-noreply|jobs-noreply)@linkedin\.com\b/i;

export function isJobAlert(from: string): boolean {
  return ALERT_SENDERS.test(from);
}

export type AlertJob = { title: string; company: string; location: string; link: string; sourceRef: string };

/** LinkedIn alerts list jobs as: title / company / location / "View job: <url>". */
export function parseLinkedInAlert(body: string): AlertJob[] {
  const lines = body.split(/\r?\n/).map((l) => l.trim());
  const jobs: AlertJob[] = [];
  lines.forEach((line, i) => {
    const m = line.match(/^View job:\s*(https:\/\/www\.linkedin\.com\/comm\/jobs\/view\/(\d+)\/?)/i);
    if (!m) return;
    const prev: string[] = [];
    for (let j = i - 1; j >= 0 && prev.length < 3; j--) {
      if (!lines[j] || /^-{5,}$/.test(lines[j])) {
        if (prev.length) break;
        continue;
      }
      prev.unshift(lines[j]);
    }
    if (prev.length < 3) return;
    const [title, company, location] = prev;
    jobs.push({ title, company, location, link: `https://www.linkedin.com/comm/jobs/view/${m[2]}/`, sourceRef: `linkedin:${m[2]}` });
  });
  return jobs;
}

export type IngestResult = { jobs: number; resolved: number; failed: number; failures: string[] };

/**
 * Turn an alert email into postings. Each job is resolved on the company's own ATS by
 * company + title via public job APIs — linkedin.com is never fetched.
 */
export async function ingestAlert(m: Pick<ParsedMessage, "from" | "body">, fetcher: Fetcher = safeFetch): Promise<IngestResult> {
  const jobs = parseLinkedInAlert(m.body);
  let resolved = 0;
  let failed = 0;
  const failures: string[] = [];
  for (const j of jobs) {
    try {
      const found = await findJobOnBoards(j.company, j.title, fetcher);
      if (found) {
        resolved++;
        upsertPosting({ ...postingFromBoardJob({ ...found, company: j.company }, "alert", j.sourceRef), url: j.link });
        rememberCompany(found, j.company, "alert");
      } else {
        upsertPosting({
          source: "alert",
          sourceRef: j.sourceRef,
          company: j.company,
          title: j.title,
          location: j.location,
          remote: /remote/i.test(`${j.title} ${j.location}`),
          url: j.link,
          applyUrl: null,
          ats: "unknown",
          board: null,
          atsJobId: null,
          description: null,
          postedAt: null,
          state: "skipped",
          stateReason: "Board-only: no posting found on this company's job board (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee)",
        });
      }
    } catch (err) {
      failed++;
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${j.company}: ${message}`);
      upsertPosting({
        source: "alert",
        sourceRef: j.sourceRef,
        company: j.company,
        title: j.title,
        location: j.location,
        remote: /remote/i.test(`${j.title} ${j.location}`),
        url: j.link,
        applyUrl: null,
        ats: "unknown",
        board: null,
        atsJobId: null,
        description: null,
        postedAt: null,
        state: "skipped",
        stateReason: `ATS lookup failed: ${message}`,
      });
    }
  }
  return { jobs: jobs.length, resolved, failed, failures };
}
