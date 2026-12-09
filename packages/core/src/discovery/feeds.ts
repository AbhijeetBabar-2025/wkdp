import { currentAccount } from "../account";
import { accountStopping } from "../background";
import { all, get, run } from "../db";
import { detectApplySite, detectFromHtml, detectFromUrl } from "../ats/detect";
import { prefList } from "../engine/prefs";
import { safeFetch, type Fetcher } from "../net";
import { htmlToText } from "../text";
import { rememberCompany } from "./companies";
import { upsertPosting, type NewPosting } from "./postings";

/**
 * Public job feeds with documented JSON APIs. Each is fetched at most every 6 hours (Remotive asks
 * for no more than 4 calls a day). Their terms ask for the source and a link back, so the posting
 * keeps the feed's URL and the feed's name as `ats` unless the link is on a company ATS.
 */
export type FeedName = "remotive" | "arbeitnow" | "himalayas" | "remoteok";

type FeedJob = { id: string; title: string; company: string; location: string; remote: boolean; url: string; html: string; postedAt: string | null };

const iso = (d: string | number | null | undefined) => {
  if (d === null || d === undefined || d === "") return null;
  const t = new Date(typeof d === "number" ? d * 1000 : d);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};
const str = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

export const FEEDS: Record<FeedName, { label: string; url: string; parse: (data: unknown) => FeedJob[] }> = {
  remotive: {
    label: "Remotive (remote jobs)",
    url: "https://remotive.com/api/remote-jobs",
    parse: (d) =>
      arr((d as { jobs?: unknown } | null)?.jobs).map((j) => ({
        id: str(j.id),
        title: str(j.title),
        company: str(j.company_name),
        location: str(j.candidate_required_location),
        remote: true,
        url: str(j.url),
        html: str(j.description),
        // Remotive dates have no zone; they're UTC.
        postedAt: iso(str(j.publication_date) ? `${str(j.publication_date).replace(/Z$/, "")}Z` : null),
      })),
  },
  arbeitnow: {
    label: "Arbeitnow (Europe, mostly Germany)",
    url: "https://www.arbeitnow.com/api/job-board-api",
    parse: (d) =>
      arr((d as { data?: unknown } | null)?.data).map((j) => ({
        id: str(j.slug),
        title: str(j.title),
        company: str(j.company_name),
        location: str(j.location),
        remote: j.remote === true,
        url: str(j.url),
        html: str(j.description),
        postedAt: iso(typeof j.created_at === "number" ? j.created_at : null),
      })),
  },
  himalayas: {
    label: "Himalayas (remote jobs)",
    url: "https://himalayas.app/jobs/api?limit=100",
    parse: (d) =>
      arr((d as { jobs?: unknown } | null)?.jobs).map((j) => ({
        id: str(j.guid),
        title: str(j.title),
        company: str(j.companyName),
        location: (Array.isArray(j.locationRestrictions) ? j.locationRestrictions.map(str) : []).join(", ") || "Remote",
        remote: true,
        url: str(j.applicationLink) || str(j.guid),
        html: str(j.description),
        postedAt: iso(typeof j.pubDate === "number" ? j.pubDate : null),
      })),
  },
  remoteok: {
    label: "Remote OK (remote jobs)",
    url: "https://remoteok.com/api",
    // The first element is the legal notice, not a job.
    parse: (d) =>
      arr(d)
        .filter((j) => j.id !== undefined && j.position !== undefined)
        .map((j) => ({
          id: str(j.id),
          title: str(j.position),
          company: str(j.company),
          location: str(j.location) || "Remote",
          remote: true,
          url: str(j.url) || str(j.apply_url),
          html: str(j.description),
          postedAt: iso(str(j.date)),
        })),
  },
};

export const FEED_NAMES = Object.keys(FEEDS) as FeedName[];
const isFeed = (s: string): s is FeedName => Object.hasOwn(FEEDS, s);
const RECHECK_MS = 6 * 3_600_000;

export function enabledFeeds(): FeedName[] {
  return prefList("feeds").filter(isFeed);
}

export type FeedCheck = { name: string; last_checked_at: string | null; last_error: string | null; last_added: number };

export function feedChecks(): FeedCheck[] {
  return all<FeedCheck>("SELECT * FROM feed_checks ORDER BY name");
}

/** A feed job as a posting. A link to a company ATS makes it that ATS's posting (and a known board). */
export function postingFromFeedJob(feed: FeedName, j: FeedJob): NewPosting {
  const ref = detectFromUrl(j.url);
  return {
    source: "feed",
    sourceRef: `${feed}:${j.id}`,
    company: j.company || "Unknown company",
    title: j.title,
    location: j.location || null,
    remote: j.remote,
    url: j.url || null,
    applyUrl: j.url || null,
    ats: ref?.ats ?? detectApplySite(j.url) ?? feed,
    board: ref?.board ?? null,
    atsJobId: ref?.jobId ?? null,
    description: htmlToText(j.html) || null,
    postedAt: j.postedAt,
  };
}

/** Fetch every enabled feed that's due (every 6 h, or now with force). Boards linked from postings join the company crawl list. */
export async function ingestFeeds(opts: { force?: boolean; fetcher?: Fetcher; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const result = { checked: 0, added: 0, companies: 0, errors: [] as string[] };
  const acct = currentAccount().id;
  for (const name of enabledFeeds()) {
    if (accountStopping(acct)) break;
    const last = get<FeedCheck>("SELECT * FROM feed_checks WHERE name = ?", name)?.last_checked_at;
    if (!opts.force && last && now.getTime() - new Date(last).getTime() < RECHECK_MS) continue;
    result.checked++;
    let added = 0;
    let error: string | null = null;
    try {
      const res = await (opts.fetcher ?? safeFetch)(FEEDS[name].url);
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${FEEDS[name].label}`);
      for (const j of FEEDS[name].parse(await res.json())) {
        if (!j.id || !j.title) continue;
        const p = postingFromFeedJob(name, j);
        if (upsertPosting(p).created) added++;
        const ref = detectFromUrl(j.url) ?? detectFromHtml(j.html);
        if (ref && rememberCompany(ref, p.company, "feed")) result.companies++;
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      result.errors.push(`${FEEDS[name].label}: ${error}`);
    }
    result.added += added;
    run(
      `INSERT INTO feed_checks(name, last_checked_at, last_error, last_added) VALUES(?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET last_checked_at = excluded.last_checked_at, last_error = excluded.last_error, last_added = excluded.last_added`,
      name,
      now.toISOString(),
      error,
      added,
    );
  }
  return result;
}
