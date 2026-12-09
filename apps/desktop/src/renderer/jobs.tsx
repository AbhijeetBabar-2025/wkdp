import { useState } from "react";
import { useAction, useRead } from "./bridge";
import type { PostingView, Status as StatusT } from "./types";
import { JobLink, Loading, PageHead, StateTag, Status, STATE_LABEL, when } from "./ui";

/** Jobs the engine handed back: a CAPTCHA, a login, a question it won't guess, or a submit it couldn't confirm. */
export function NeedsYou() {
  const { data, error } = useRead<PostingView[]>("needsYou");
  const act = useAction();
  return (
    <>
      <PageHead kicker="Your turn" title="Needs you" />
      <Status result={act.result} />
      {!data ? <Loading error={error} /> : data.length === 0 ? (
        <div className="card empty">Nothing needs you. The engine keeps going in the menu bar.</div>
      ) : (
        <div className="stack">
          {data.map((p) => (
            <article key={p.id} className={`card ${p.state === "check_manually" ? "soft-gold" : ""}`} aria-label={`${p.title} at ${p.company}`}>
              <div className="row between">
                <div>
                  <h3><JobLink url={p.link}>{p.title}</JobLink> <span className="muted">· {p.company}</span></h3>
                  <p className="small" style={{ marginTop: 4 }}>{p.reason ?? "Waiting for you."}</p>
                </div>
                <StateTag state={p.state} />
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                {p.link && <JobLink url={p.link}><span className="btn btn-sm">Open job</span></JobLink>}
                <button className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => act.run("markApplied", { id: p.id })}>I applied</button>
                {p.state === "check_manually" ? (
                  <button className="btn btn-sm" disabled={act.busy} onClick={() => act.run("dismiss", { id: p.id })}>It wasn&apos;t submitted</button>
                ) : (
                  <>
                    {p.canApply && <button className="btn btn-sm" disabled={act.busy} onClick={() => act.run("queue", { id: p.id, live: false })}>Try again (dry run)</button>}
                    <button className="btn btn-sm" disabled={act.busy} onClick={() => act.run("skip", { id: p.id })}>Skip</button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}

const FILTERS = ["", "matched", "queued", "dry_run", "needs_you", "check_manually", "applied", "skipped", "filtered", "new"];

export function Postings({ status }: { status: StatusT | null }) {
  const [state, setState] = useState("");
  const { data, error } = useRead<PostingView[]>("postings", { state: state || undefined });
  const act = useAction();
  const final = (s: string) => s === "applied" || s === "check_manually";
  return (
    <>
      <PageHead kicker="Found for you" title="Postings">
        <label className="field">
          <span className="label">Show</span>
          <select className="input" value={state} onChange={(e) => setState(e.target.value)} aria-label="Filter postings by state">
            {FILTERS.map((f) => <option key={f} value={f}>{f ? STATE_LABEL[f]?.[0] ?? f : "All"}</option>)}
          </select>
        </label>
      </PageHead>
      <Status result={act.result} />
      {!data ? <Loading error={error} /> : data.length === 0 ? (
        <div className="card empty">No postings here yet. Follow companies on Favorites, turn on job feeds in Preferences, then Check jobs now.</div>
      ) : (
        <div className="card" style={{ padding: 0 }}>
          <table className="list">
            <thead><tr><th>Job</th><th>State</th><th>Score</th><th>Updated</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div className="job"><JobLink url={p.link}>{p.title}</JobLink></div>
                    <div className="small muted">{p.company}{p.location ? ` · ${p.location}` : ""}{p.remote && !/remote/i.test(p.location ?? "") ? " · remote" : ""} · <span className="mono">{p.ats}</span></div>
                    {p.reason && <div className="small muted" style={{ marginTop: 2 }}>{p.reason}</div>}
                  </td>
                  <td><StateTag state={p.state} /></td>
                  <td className="mono">{p.score ?? "–"}</td>
                  <td className="mono">{when(p.updatedAt)}</td>
                  <td>
                    {!final(p.state) && (
                      <div className="row" style={{ justifyContent: "flex-end" }}>
                        {p.canApply && <button className="btn btn-sm" disabled={act.busy} onClick={() => act.run("queue", { id: p.id, live: false })}>Dry run</button>}
                        {p.canApply && status && !status.dryRun && <button className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => act.run("queue", { id: p.id, live: true })}>Apply</button>}
                        {p.state !== "skipped" && <button className="btn btn-sm" disabled={act.busy} onClick={() => act.run("skip", { id: p.id })}>Skip</button>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
