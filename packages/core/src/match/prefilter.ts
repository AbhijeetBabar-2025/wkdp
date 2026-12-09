import { companyKey } from "../match";
import { getPref, prefList, prefNum, targetTitles } from "../engine/prefs";

export type Prefs = { titles: string[]; keywords: string[]; excludeKeywords: string[]; locations: string[]; remoteOk: boolean; seniority: string[]; blocklist: string[]; maxAgeDays: number };

export function loadPrefs(): Prefs {
  return {
    titles: targetTitles().titles,
    keywords: prefList("keywords"),
    excludeKeywords: prefList("exclude_keywords"),
    locations: prefList("locations"),
    remoteOk: getPref("remote_ok") === "1",
    seniority: prefList("seniority"),
    blocklist: prefList("blocklist"),
    maxAgeDays: prefNum("max_age_days"),
  };
}

const has = (hay: string, needle: string) => new RegExp(`(?<![A-Za-z0-9_])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`, "i").test(hay);

/** Cheap rules applied before any AI call. */
export function prefilter(
  p: { title: string; company: string; location: string | null; remote: boolean; description: string | null; postedAt: string | null },
  prefs: Prefs,
  now = new Date(),
): { pass: true } | { pass: false; reason: string } {
  const ck = companyKey(p.company);
  if (prefs.blocklist.some((b) => ck === companyKey(b))) return { pass: false, reason: "Company is blocked" };
  if (p.postedAt) {
    const age = (now.getTime() - new Date(p.postedAt).getTime()) / 86_400_000;
    if (age > prefs.maxAgeDays) return { pass: false, reason: `Posting is ${Math.floor(age)} days old` };
  }
  if (prefs.titles.length && !prefs.titles.some((t) => has(p.title, t))) return { pass: false, reason: "Title not in your target titles" };
  const excluded = prefs.excludeKeywords.find((k) => has(p.title, k));
  if (excluded) return { pass: false, reason: `Title has excluded keyword "${excluded}"` };
  if (prefs.seniority.length && !prefs.seniority.some((s) => has(p.title, s))) return { pass: false, reason: "Seniority doesn't match" };
  if (prefs.locations.length) {
    const okRemote = p.remote && prefs.remoteOk;
    const okPlace = !!p.location && prefs.locations.some((l) => has(p.location!, l));
    if (!okRemote && !okPlace) return { pass: false, reason: "Location doesn't match" };
  }
  if (prefs.keywords.length && !prefs.keywords.some((k) => has(`${p.title}\n${p.description ?? ""}`, k))) return { pass: false, reason: "None of your keywords appear" };
  return { pass: true };
}
