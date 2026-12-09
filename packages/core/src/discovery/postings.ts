import { all, get, run } from "../db";
import { notifyNeedsYou } from "../events";
import { companyKey, pickMatch, type MatchCandidate } from "../match";
import type { BoardJob } from "../ats/boards";

export type PostingSource = "favorite" | "alert" | "feed" | "company";
export type PostingState = "new" | "filtered" | "matched" | "queued" | "dry_run" | "applied" | "needs_you" | "skipped" | "check_manually";

export type Posting = {
  id: number;
  source: PostingSource;
  source_ref: string;
  company: string;
  company_key: string;
  title: string;
  location: string | null;
  remote: number;
  url: string | null;
  apply_url: string | null;
  ats: string;
  board: string | null;
  ats_job_id: string | null;
  description: string | null;
  posted_at: string | null;
  state: PostingState;
  state_reason: string | null;
  match_score: number | null;
  match_json: string | null;
  resume_id: number | null;
  mode: "dry_run" | "live" | null;
  created_at: string;
  updated_at: string;
};

export type NewPosting = {
  source: PostingSource;
  sourceRef: string;
  company: string;
  title: string;
  location: string | null;
  remote: boolean;
  url: string | null;
  applyUrl: string | null;
  ats: string;
  board: string | null;
  atsJobId: string | null;
  description: string | null;
  postedAt: string | null;
  state?: PostingState;
  stateReason?: string;
};

export function postingFromBoardJob(j: BoardJob, source: PostingSource, sourceRef?: string): NewPosting {
  return {
    source,
    sourceRef: sourceRef ?? `${j.ats}:${j.board}:${j.jobId}`,
    company: j.company,
    title: j.title,
    location: j.location || null,
    remote: j.remote,
    url: j.url,
    applyUrl: j.applyUrl,
    ats: j.ats,
    board: j.board,
    atsJobId: j.jobId,
    description: j.description,
    postedAt: j.postedAt,
  };
}

export function alreadyOnBoard(company: string, title: string): boolean {
  const candidates = all<MatchCandidate>("SELECT id, company_key, role FROM applications");
  return !!pickMatch(candidates, company, title);
}

export function upsertPosting(p: NewPosting): { id: number; created: boolean } {
  const existing =
    (p.applyUrl ? get<{ id: number }>("SELECT id FROM postings WHERE apply_url = ?", p.applyUrl) : undefined) ??
    (p.ats && p.board && p.atsJobId
      ? get<{ id: number }>("SELECT id FROM postings WHERE ats = ? AND board = ? AND ats_job_id = ?", p.ats, p.board, p.atsJobId)
      : undefined) ??
    get<{ id: number }>("SELECT id FROM postings WHERE source = ? AND source_ref = ?", p.source, p.sourceRef);
  if (existing) return { id: existing.id, created: false };

  let state: PostingState = p.state ?? "new";
  let reason: string | null = p.stateReason ?? null;
  if (state === "new" && alreadyOnBoard(p.company, p.title)) {
    state = "skipped";
    reason = "Already on your board";
  }
  const id = run(
    `INSERT INTO postings(source, source_ref, company, company_key, title, location, remote, url, apply_url, ats, board, ats_job_id, description, posted_at, state, state_reason)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    p.source,
    p.sourceRef,
    p.company,
    companyKey(p.company),
    p.title,
    p.location,
    p.remote ? 1 : 0,
    p.url,
    p.applyUrl,
    p.ats,
    p.board,
    p.atsJobId,
    p.description,
    p.postedAt,
    state,
    reason,
  );
  return { id, created: true };
}

export function getPosting(id: number): Posting | undefined {
  return get<Posting>("SELECT * FROM postings WHERE id = ?", id);
}

const stateIn = (states: PostingState[]) => `state IN (${states.map(() => "?").join(", ")})`;

export function listPostings(state?: PostingState | PostingState[], limit = 500): Posting[] {
  const states = state === undefined ? [] : [state].flat();
  return states.length
    ? all<Posting>(`SELECT * FROM postings WHERE ${stateIn(states)} ORDER BY COALESCE(match_score, -1) DESC, created_at DESC LIMIT ?`, ...states, limit)
    : all<Posting>("SELECT * FROM postings ORDER BY created_at DESC LIMIT ?", limit);
}

/** Number of postings in any of `states`, or all postings. */
export function countPostings(states: PostingState[] = []): number {
  const where = states.length ? ` WHERE ${stateIn(states)}` : "";
  return get<{ n: number }>(`SELECT COUNT(*) AS n FROM postings${where}`, ...states)?.n ?? 0;
}

export function setPostingState(
  id: number,
  state: PostingState,
  reason?: string | null,
  extra: { match_score?: number; match_json?: string; resume_id?: number | null; mode?: "dry_run" | "live" } = {},
) {
  run(
    `UPDATE postings SET state = ?, state_reason = ?,
       match_score = COALESCE(?, match_score), match_json = COALESCE(?, match_json),
       resume_id = COALESCE(?, resume_id), mode = COALESCE(?, mode), updated_at = ?
     WHERE id = ?`,
    state,
    reason ?? null,
    extra.match_score ?? null,
    extra.match_json ?? null,
    extra.resume_id ?? null,
    extra.mode ?? null,
    new Date().toISOString(),
    id,
  );
  notifyNeedsYou();
}
