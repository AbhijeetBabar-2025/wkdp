import Link from "next/link";
import { scoped } from "@/lib/session";
import { countPostings, listPostings, type PostingState } from "@offerward/core/discovery/postings";
import { safeJson } from "@offerward/core/json";
import { safeUrl } from "@offerward/core/safe";
import { canAutoApply } from "@offerward/core/ats/detect";
import { Nav } from "@/components/Nav";
import { dismissCheckManuallyAction, queuePostingAction, skipPostingAction } from "@/app/engine-actions";

const FILTERS = [
  { key: "all", label: "All", states: [], empty: "The bot hasn't found any postings yet." },
  { key: "needs_me", label: "Needs me", states: ["needs_you", "check_manually"], empty: "Nothing needs you right now." },
  { key: "applied", label: "Applied", states: ["applied"], empty: "No applications submitted yet." },
  { key: "queued", label: "Auto-apply queued", states: ["queued"], empty: "Nothing is queued for auto-apply." },
] as const satisfies readonly { key: string; label: string; states: readonly PostingState[]; empty: string }[];

export default async function PostingsPage(props: PageProps<"/postings">) {
  return scoped(async ({ user }) => {
    const sp = await props.searchParams;
    const filter = FILTERS.find((f) => f.key === sp.state) ?? FILTERS[0];
    const postings = listPostings([...filter.states], 300);
    return (
      <>
        <Nav user={user} active="/postings" />
        <main className="mx-auto max-w-6xl px-4 py-8">
          <p className="kicker">What the bot found</p>
          <h1 className="mb-6 text-4xl font-bold tracking-tight">POSTINGS</h1>
          <nav className="mb-6 flex flex-wrap gap-2" aria-label="Filter">
            {FILTERS.map((f) => (
              <Link
                key={f.key}
                href={{ pathname: "/postings", query: f.key === "all" ? {} : { state: f.key } }}
                aria-current={filter.key === f.key ? "page" : undefined}
                className={`btn btn-sm ${filter.key === f.key ? "btn-ink" : ""}`}
              >
                {f.label} ({countPostings([...f.states])})
              </Link>
            ))}
          </nav>
          {postings.length === 0 && (
            <div className="card grid place-items-center p-12 text-center">
              <p className="text-lg font-bold">{filter.empty}</p>
            </div>
          )}
          <ul className="flex flex-col gap-3">
            {postings.map((p) => {
              const raw = safeJson<{ reasons?: unknown; gaps?: unknown; titleRank?: { score?: unknown; hits?: unknown; arcs?: unknown } }>(p.match_json, {});
              const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
              const m = p.match_json ? { reasons: strs(raw.reasons), gaps: strs(raw.gaps) } : null;
              const objs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
              const rank = raw.titleRank && typeof raw.titleRank.score === "number"
                ? {
                    score: raw.titleRank.score,
                    hits: objs(raw.titleRank.hits).map((h) => `“${String(h.form)}” +${Number(h.points).toFixed(2)}`),
                    arcs: objs(raw.titleRank.arcs).map((a) => `“${String(a.when)}” ×${Number(a.multiplier)}`),
                  }
                : null;
              const link = safeUrl(p.apply_url ?? p.url);
              return (
                <li key={p.id} className="card p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tag bg-white">{p.state.replace("_", " ")}</span>
                    {p.match_score !== null && <span className="tag bg-gold-soft">{p.match_score}%</span>}
                    <span className="font-bold">{p.company}</span>
                    <span>— {p.title}</span>
                    <span className="font-mono text-[11px] text-muted">{p.source} · {p.ats}</span>
                    <span className="ml-auto flex gap-2">
                      {link && <a href={link} target="_blank" rel="noreferrer" className="btn btn-sm">Open</a>}
                      {p.apply_url && canAutoApply(p.ats) && !["applied", "queued", "check_manually"].includes(p.state) && (
                        <form action={queuePostingAction.bind(null, p.id, true)}><button className="btn btn-sm btn-primary">Queue</button></form>
                      )}
                      {p.state === "check_manually" && (
                        <form action={dismissCheckManuallyAction.bind(null, p.id)}><button className="btn btn-sm">Not submitted — dismiss</button></form>
                      )}
                      {!["applied", "skipped", "check_manually"].includes(p.state) && (
                        <form action={skipPostingAction.bind(null, p.id)}><button className="btn btn-sm">Skip</button></form>
                      )}
                    </span>
                  </div>
                  {p.state_reason && <p className="mt-2 font-mono text-xs text-muted">{p.state_reason}</p>}
                  {m && (
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer font-mono text-xs uppercase">Why this score</summary>
                      <p className="mt-1"><b>Strengths:</b> {m.reasons.join(" · ") || "—"}</p>
                      <p><b>Gaps:</b> {m.gaps.join(" · ") || "—"}</p>
                      {rank && (
                        <p className="mt-1 font-mono text-xs text-muted">
                          <b>Why this ranked:</b> title score {rank.score.toFixed(2)} · {rank.hits.join(" · ") || "no title match"}
                          {rank.arcs.length > 0 && ` · ${rank.arcs.join(" · ")}`}
                        </p>
                      )}
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </main>
      </>
    );
  });
}
