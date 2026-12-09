import { safeFetch, type Fetcher } from "../net";
import { htmlToText } from "../text";
import { roleKey } from "../match";
import { ALL_ATS, boardCandidates, type Ats } from "./detect";

export type BoardJob = {
  ats: Ats;
  board: string;
  jobId: string;
  company: string;
  title: string;
  location: string;
  remote: boolean;
  url: string;
  applyUrl: string;
  description: string;
  postedAt: string | null;
};

export class BoardNotFoundError extends Error {}

const titleCase = (s: string) => s.replace(/(^|[-_ ])(\w)/g, (_, sep, c) => (sep ? " " : "") + c.toUpperCase()).trim();
const iso = (d: string | number | null | undefined) => {
  if (d === null || d === undefined || d === "") return null;
  try {
    return new Date(d).toISOString();
  } catch {
    return null;
  }
};

const SR_MAX_PAGES = 10;

async function getJson(url: string, fetcher: Fetcher): Promise<unknown> {
  const res = await fetcher(url);
  if (res.status === 404) throw new BoardNotFoundError(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

type GhJob = { id: number; title: string; company_name?: string; location?: { name?: string }; absolute_url: string; content?: string; first_published?: string; updated_at?: string };
type LeverJob = { id: string; text: string; categories?: { location?: string }; workplaceType?: string; hostedUrl: string; applyUrl: string; descriptionPlain?: string; lists?: { text: string; content: string }[]; additionalPlain?: string; createdAt?: number };
type WorkableJob = { title: string; shortcode: string; telecommuting?: boolean; url: string; application_url?: string; published_on?: string; created_at?: string; city?: string; state?: string; country?: string; description?: string };
type SrJob = { id: string; name: string; company?: { name?: string }; releasedDate?: string; location?: { city?: string; country?: string; remote?: boolean; fullLocation?: string } };
type SrDetail = { applyUrl?: string; postingUrl?: string; jobAd?: { sections?: Record<string, { title?: string; text?: string }> } };
type RecruiteeOffer = { id: number; slug: string; title: string; company_name?: string; location?: string; remote?: boolean; careers_url: string; careers_apply_url?: string; description?: string; requirements?: string; published_at?: string; status?: string };
type AshbyJob = { id: string; title: string; location?: string; isRemote?: boolean; isListed?: boolean; jobUrl: string; applyUrl: string; descriptionPlain?: string; publishedAt?: string };

export async function listBoardJobs(ref: { ats: Ats; board: string }, fetcher: Fetcher = safeFetch): Promise<BoardJob[]> {
  const b = encodeURIComponent(ref.board);
  if (ref.ats === "greenhouse") {
    const data = (await getJson(`https://boards-api.greenhouse.io/v1/boards/${b}/jobs?content=true`, fetcher)) as { jobs?: GhJob[] };
    return (data.jobs ?? []).map((j) => {
      const location = j.location?.name ?? "";
      return {
        ats: "greenhouse",
        board: ref.board,
        jobId: String(j.id),
        company: j.company_name || titleCase(ref.board),
        title: j.title,
        location,
        remote: /remote/i.test(location),
        url: j.absolute_url,
        applyUrl: `https://job-boards.greenhouse.io/${b}/jobs/${j.id}`,
        description: htmlToText(j.content ?? ""),
        postedAt: iso(j.first_published ?? j.updated_at),
      };
    });
  }
  if (ref.ats === "lever") {
    const data = (await getJson(`https://api.lever.co/v0/postings/${b}?mode=json`, fetcher)) as LeverJob[];
    return (Array.isArray(data) ? data : []).map((j) => {
      const location = j.categories?.location ?? "";
      const lists = (j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n");
      return {
        ats: "lever",
        board: ref.board,
        jobId: j.id,
        company: titleCase(ref.board),
        title: j.text,
        location,
        remote: j.workplaceType === "remote" || /remote/i.test(location),
        url: j.hostedUrl,
        applyUrl: j.applyUrl,
        description: [j.descriptionPlain, lists, j.additionalPlain].filter(Boolean).join("\n").trim(),
        postedAt: iso(j.createdAt),
      };
    });
  }
  if (ref.ats === "workable") {
    const data = (await getJson(`https://apply.workable.com/api/v1/widget/accounts/${b}?details=true`, fetcher)) as { name?: string; jobs?: WorkableJob[] };
    return (data.jobs ?? []).map((j) => {
      const location = [j.city, j.state, j.country].filter(Boolean).join(", ");
      return {
        ats: "workable" as const,
        board: ref.board,
        jobId: j.shortcode,
        company: data.name || titleCase(ref.board),
        title: j.title,
        location,
        remote: !!j.telecommuting || /remote/i.test(`${j.title} ${location}`),
        url: j.url,
        applyUrl: j.application_url || j.url,
        description: htmlToText(j.description ?? ""),
        postedAt: iso(j.published_on ?? j.created_at),
      };
    });
  }
  if (ref.ats === "smartrecruiters") {
    // The list has no description; hydrateDescription() fetches it for the postings worth an AI look.
    // 100 jobs a page; big employers list hundreds, so read pages until totalFound (at most SR_MAX_PAGES).
    const all: SrJob[] = [];
    for (let page = 0; page < SR_MAX_PAGES; page++) {
      const offset = page * 100;
      const data = (await getJson(`https://api.smartrecruiters.com/v1/companies/${b}/postings?limit=100${offset ? `&offset=${offset}` : ""}`, fetcher)) as { content?: SrJob[]; totalFound?: number };
      const content = data.content ?? [];
      all.push(...content);
      if (content.length < 100 || all.length >= (data.totalFound ?? 0)) break;
    }
    return all.map((j) => {
      const location = j.location?.fullLocation ?? [j.location?.city, j.location?.country].filter(Boolean).join(", ");
      const url = `https://jobs.smartrecruiters.com/${b}/${j.id}`;
      return {
        ats: "smartrecruiters" as const,
        board: ref.board,
        jobId: j.id,
        company: j.company?.name || titleCase(ref.board),
        title: j.name,
        location,
        remote: !!j.location?.remote || /remote/i.test(location),
        url,
        applyUrl: url,
        description: "",
        postedAt: iso(j.releasedDate),
      };
    });
  }
  if (ref.ats === "recruitee") {
    const data = (await getJson(`https://${b}.recruitee.com/api/offers/`, fetcher)) as { offers?: RecruiteeOffer[] };
    return (data.offers ?? [])
      .filter((o) => !o.status || o.status === "published")
      .map((o) => ({
        ats: "recruitee" as const,
        board: ref.board,
        jobId: String(o.id),
        company: o.company_name || titleCase(ref.board),
        title: o.title,
        location: o.location ?? "",
        remote: !!o.remote || /remote/i.test(o.location ?? ""),
        url: o.careers_url,
        applyUrl: o.careers_apply_url || o.careers_url,
        description: [htmlToText(o.description ?? ""), htmlToText(o.requirements ?? "")].filter(Boolean).join("\n"),
        postedAt: iso(o.published_at?.replace(" UTC", "Z").replace(" ", "T")),
      }));
  }
  const data = (await getJson(`https://api.ashbyhq.com/posting-api/job-board/${b}`, fetcher)) as { jobs?: AshbyJob[] };
  return (data.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map((j) => ({
      ats: "ashby" as const,
      board: ref.board,
      jobId: j.id,
      company: titleCase(ref.board),
      title: j.title,
      location: j.location ?? "",
      remote: !!j.isRemote || /remote/i.test(j.location ?? ""),
      url: j.jobUrl,
      applyUrl: j.applyUrl,
      description: j.descriptionPlain ?? "",
      postedAt: iso(j.publishedAt),
    }));
}

/** Fetch the full description for ATSs whose list endpoint leaves it out (SmartRecruiters). Null when there's nothing to fetch. */
export async function hydrateDescription(p: { ats: string; board: string | null; ats_job_id: string | null }, fetcher: Fetcher = safeFetch): Promise<string | null> {
  if (p.ats !== "smartrecruiters" || !p.board || !p.ats_job_id) return null;
  const d = (await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(p.board)}/postings/${encodeURIComponent(p.ats_job_id)}`, fetcher)) as SrDetail;
  const sections = Object.values(d.jobAd?.sections ?? {});
  return sections.map((x) => [x.title, htmlToText(x.text ?? "")].filter(Boolean).join("\n")).join("\n\n").trim() || null;
}

const SYNONYMS: [RegExp, string][] = [
  [/\bml\b/g, "machine learning"],
  [/\bai\b/g, "artificial intelligence"],
  [/\bswe\b/g, "software engineer"],
  [/\beng\b/g, "engineer"],
  [/\bfde\b/g, "forward deployed engineer"],
];

function titleTokens(title: string): Set<string> {
  let s = roleKey(title);
  for (const [re, rep] of SYNONYMS) s = s.replace(re, rep);
  return new Set(s.split(" ").filter((w) => w.length > 1 && !["and", "the", "of", "for", "remote", "hybrid"].includes(w)));
}

/** Jaccard similarity of normalized title words (0–1). */
export function titleSimilarity(a: string, b: string): number {
  const x = titleTokens(a);
  const y = titleTokens(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / (x.size + y.size - inter);
}

const MATCH_THRESHOLD = 0.6;
const CACHE_MS = 6 * 3_600_000;
const cache = new Map<string, { at: number; jobs: BoardJob[] }>();

export function clearBoardCache() {
  cache.clear();
}

async function jobsForCompany(company: string, fetcher: Fetcher): Promise<BoardJob[]> {
  const key = company.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.jobs;
  let jobs: BoardJob[] = [];
  let lastError: Error | null = null;
  outer: for (const board of boardCandidates(company)) {
    for (const ats of ALL_ATS) {
      try {
        const found = await listBoardJobs({ ats, board }, fetcher);
        if (found.length) {
          jobs = found;
          break outer;
        }
      } catch (e) {
        if (e instanceof BoardNotFoundError) {
          // 404: try the next candidate
        } else {
          // Transient error (5xx, timeout, bad JSON, etc.): save and rethrow if no jobs found
          lastError = e as Error;
        }
      }
    }
  }
  // Only cache if we successfully found jobs or got a 404 (BoardNotFoundError)
  // If we have a transient error and no jobs, rethrow instead of caching
  if (jobs.length || !lastError) {
    cache.set(key, { at: Date.now(), jobs });
  } else {
    throw lastError;
  }
  return jobs;
}

/** Find the company's own ATS posting for a job seen elsewhere (e.g. a LinkedIn alert). */
export async function findJobOnBoards(company: string, title: string, fetcher: Fetcher = safeFetch): Promise<BoardJob | null> {
  const jobs = await jobsForCompany(company, fetcher);
  let best: BoardJob | null = null;
  let bestScore = 0;
  for (const j of jobs) {
    const s = titleSimilarity(title, j.title);
    if (s > bestScore) [best, bestScore] = [j, s];
  }
  return bestScore >= MATCH_THRESHOLD ? best : null;
}
