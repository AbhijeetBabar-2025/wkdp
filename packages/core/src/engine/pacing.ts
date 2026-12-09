import { all } from "../db";
import { prefNum } from "./prefs";

// Per-site pacing: at most `site_hourly_cap` applications per job site in any rolling hour.
// A site is the registrable domain of the apply URL, so every Greenhouse board counts as greenhouse.io
// and every Workday tenant as myworkdayjobs.com: the platform is what gets loaded.

const SHORT_SLD = /^(co|com|org|net|ac|gov|edu)$/;

export function siteOf(url: string | null | undefined): string | null {
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".") || null;
  const [sld, tld] = parts.slice(-2);
  // acme.co.uk, acme.com.au: keep three labels
  return tld.length === 2 && SHORT_SLD.test(sld) ? parts.slice(-3).join(".") : parts.slice(-2).join(".");
}

/** Every run that loaded the site counts, whatever its result. */
const TOUCHED = "('submitted','dry_run_ok','submitting','check_manually','needs_you','failed')";

export function siteRunsLastHour(site: string, now = new Date()): number {
  const since = new Date(now.getTime() - 3_600_000).toISOString();
  const urls = all<{ apply_url: string | null }>(
    `SELECT p.apply_url FROM apply_runs r JOIN postings p ON p.id = r.posting_id WHERE r.started_at >= ? AND r.result IN ${TOUCHED}`,
    since,
  );
  return urls.filter((u) => siteOf(u.apply_url) === site).length;
}

/** True when this apply URL's site has had its hourly allowance. */
export function siteAtLimit(applyUrl: string | null, now = new Date()): boolean {
  const site = siteOf(applyUrl);
  return !!site && siteRunsLastHour(site, now) >= prefNum("site_hourly_cap");
}
