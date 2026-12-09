import { safeFetch, type Fetcher } from "../net";

export type Ats = "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters" | "recruitee";
export const ALL_ATS: readonly Ats[] = ["greenhouse", "lever", "ashby", "workable", "smartrecruiters", "recruitee"];

/** ATSs the apply engine has a fixed adapter for. */
export const AUTO_APPLY_ATS: readonly string[] = ["greenhouse", "lever", "ashby"];
/** ATSs the apply agent has a site guide for (packages/core/apply-guides; a test keeps the two in step). */
export const GUIDED_ATS: readonly string[] = ["workable", "smartrecruiters", "recruitee", "workday", "icims"];
/** Postings on any other ATS or feed are listed, never auto-applied. */
export const canAutoApply = (ats: string) => AUTO_APPLY_ATS.includes(ats) || GUIDED_ATS.includes(ats);
export const isAts = (s: string): s is Ats => (ALL_ATS as readonly string[]).includes(s);
export type AtsRef = { ats: Ats; board: string; jobId: string | null };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Order matters: the embed/API forms must win over the generic board form.
const PATTERNS: { ats: Ats; re: RegExp }[] = [
  { ats: "greenhouse", re: /greenhouse\.io\/embed\/job_board(?:\/js)?\?for=([A-Za-z0-9_-]+)/i },
  { ats: "greenhouse", re: /boards-api\.greenhouse\.io\/v1\/boards\/([A-Za-z0-9_-]+)/i },
  { ats: "greenhouse", re: /(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io\/(?!embed\b)([A-Za-z0-9_-]+)(?:\/jobs\/(\d+))?/i },
  { ats: "lever", re: new RegExp(`jobs\\.(?:eu\\.)?lever\\.co\\/([A-Za-z0-9_.-]+)(?:\\/(${UUID}))?`, "i") },
  { ats: "ashby", re: new RegExp(`jobs\\.ashbyhq\\.com\\/([A-Za-z0-9_.%-]+)(?:\\/(${UUID}))?`, "i") },
  { ats: "workable", re: /apply\.workable\.com\/api\/v\d\/(?:widget\/)?accounts\/([A-Za-z0-9_-]+)/i },
  // apply.workable.com/j/<code> links carry no account, so they can't name a board.
  { ats: "workable", re: /apply\.workable\.com\/(?!j\/|api\/)([A-Za-z0-9_-]+)(?:\/j\/([A-Za-z0-9]+))?/i },
  { ats: "smartrecruiters", re: /api\.smartrecruiters\.com\/v1\/companies\/([A-Za-z0-9_-]+)/i },
  { ats: "smartrecruiters", re: /(?:jobs|careers)\.smartrecruiters\.com\/([A-Za-z0-9_-]+)(?:\/(\d+))?/i },
  { ats: "recruitee", re: /\b(?!(?:www|api|app)\.)([a-z0-9-]+)\.recruitee\.com/i },
];

export function detectFromUrl(url: string): AtsRef | null {
  for (const { ats, re } of PATTERNS) {
    const m = url.match(re);
    if (m) {
      let board = m[1];
      try {
        board = decodeURIComponent(board).toLowerCase();
      } catch {
        board = board.toLowerCase();
      }
      return { ats, board, jobId: m[2] ?? null };
    }
  }
  return null;
}

/**
 * Apply sites with a guide but no public board to crawl (Workday, iCIMS): known from a posting's link only, so they
 * are not an `Ats` and never join the company crawl list.
 */
export function detectApplySite(url: string): "workday" | "icims" | null {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (h.endsWith(".myworkdayjobs.com") || h.endsWith(".myworkdaysite.com")) return "workday";
    return h.endsWith(".icims.com") ? "icims" : null;
  } catch {
    return null;
  }
}

/** Careers pages usually embed or link the ATS board somewhere in their HTML. */
export function detectFromHtml(html: string): AtsRef | null {
  const ref = detectFromUrl(html);
  return ref ? { ...ref, jobId: null } : null;
}

export async function detectAts(careersUrl: string, fetcher: Fetcher = safeFetch): Promise<AtsRef | null> {
  const direct = detectFromUrl(careersUrl);
  if (direct) return direct;
  const res = await fetcher(careersUrl);
  if (!res.ok) throw new Error(`Couldn't load ${careersUrl} (HTTP ${res.status})`);
  return detectFromUrl(res.url || "") ?? detectFromHtml(await res.text());
}

/** Likely board tokens for a company name, most likely first. */
export function boardCandidates(company: string): string[] {
  const words = company
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(inc|llc|ltd|corp|corporation|co|company|technologies|labs|hq)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return [];
  const out = [words.join(""), words.join("-"), words[0]];
  return [...new Set(out)];
}
