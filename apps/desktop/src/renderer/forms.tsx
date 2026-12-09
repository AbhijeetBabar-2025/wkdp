import type { FormEvent } from "react";
import { useAction, useRead } from "./bridge";
import type { BankField, Favorite, Prefs } from "./types";
import { Loading, PageHead, Status, usd, when } from "./ui";

/** Form values as a plain object; unticked boxes are simply absent (the core treats absent as off). */
const values = (e: FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;

export function Favorites() {
  const { data, error } = useRead<Favorite[]>("favorites");
  const act = useAction();
  return (
    <>
      <PageHead kicker="Companies you follow" title="Favorites" />
      <form className="card stack" style={{ marginBottom: 18 }} onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const v = values(e);
        const r = await act.run("addFavorite", { company: v.company, careersUrl: v.careers_url });
        if (r.ok) form.reset();
      }}>
        <h2>Follow a company</h2>
        <div className="grid2">
          <label className="field"><span className="label">Company</span><input className="input" name="company" required maxLength={200} placeholder="Acme" /></label>
          <label className="field"><span className="label">Careers page or job board link</span><input className="input" name="careers_url" required type="url" placeholder="https://job-boards.greenhouse.io/acme" /></label>
        </div>
        <div className="row"><button className="btn btn-primary" disabled={act.busy}>Follow company</button><Status result={act.result} /></div>
      </form>
      {!data ? <Loading error={error} /> : data.length === 0 ? <div className="card empty">You don&apos;t follow any companies yet (up to 10).</div> : (
        <div className="card" style={{ padding: 0 }}>
          <table className="list">
            <thead><tr><th>Company</th><th>Board</th><th>Last checked</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {data.map((f) => (
                <tr key={f.id}>
                  <td><div className="job">{f.company}</div>{f.last_error && <div className="small error">{f.last_error}</div>}</td>
                  <td className="mono">{f.ats} · {f.board}</td>
                  <td className="mono">{when(f.last_checked_at)}</td>
                  <td>
                    <div className="row" style={{ justifyContent: "flex-end" }}>
                      <button className="btn btn-sm" onClick={() => act.run("toggleFavorite", { id: f.id, enabled: !f.enabled })}>{f.enabled ? "Pause" : "Resume"}</button>
                      <button className="btn btn-sm btn-danger" onClick={() => act.run("removeFavorite", { id: f.id })}>Unfollow</button>
                    </div>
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

const GROUPS: [string, string][] = [["contact", "Contact"], ["work", "Work"], ["eligibility", "Eligibility"], ["eeo", "Voluntary self-identification"], ["consent", "Consent"]];

export function Answers() {
  const { data, error } = useRead<{ fields: BankField[]; values: Record<string, string> }>("answers");
  const act = useAction();
  if (!data) return <><PageHead kicker="What forms ask" title="Answers bank" /><Loading error={error} /></>;
  return (
    <>
      <PageHead kicker="What forms ask" title="Answers bank" />
      <form className="stack" key={JSON.stringify(data.values)} onSubmit={(e) => { e.preventDefault(); act.run("saveAnswers", values(e)); }}>
        {GROUPS.map(([g, title]) => {
          const fields = data.fields.filter((f) => f.group === g);
          if (!fields.length) return null;
          return (
            <section key={g} className="card stack" aria-label={title}>
              <h2>{title}</h2>
              <div className="grid2">
                {fields.map((f) => (
                  <label key={f.key} className="field">
                    <span className="label">{f.label}{f.essential ? " *" : ""}</span>
                    {f.options ? (
                      <select className="input" name={f.key} defaultValue={data.values[f.key] ?? ""}>
                        <option value="">—</option>
                        {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : (
                      <input className="input" name={f.key} defaultValue={data.values[f.key] ?? ""} maxLength={500} />
                    )}
                  </label>
                ))}
              </div>
            </section>
          );
        })}
        <div className="row"><button className="btn btn-primary" disabled={act.busy}>Save answers</button><Status result={act.result} /><span className="small muted">* needed before the app applies anywhere</span></div>
      </form>
    </>
  );
}

const TEXT_PREFS: [string, string, string][] = [
  ["titles", "Target titles", "AI engineer, forward deployed engineer"],
  ["seniority", "Seniority", "senior, staff, lead"],
  ["keywords", "Must mention one of", "python, llm, rag"],
  ["exclude_keywords", "Never titles with", "intern, sales"],
  ["locations", "Locations", "denver, colorado, united states"],
  ["blocklist", "Never apply to", "Company A, Company B"],
];
const NUM_PREFS: [string, string][] = [["min_score", "Minimum match score"], ["daily_cap", "Max applications per day"], ["per_company_cap", "Max per company per 30 days"], ["site_hourly_cap", "Max per job site per hour"], ["max_age_days", "Ignore postings older than (days)"], ["run_retention_days", "Keep form screenshots and answers for (days)"]];
const BOX_PREFS: [string, string][] = [
  ["remote_ok", "Remote jobs OK anywhere"],
  ["ai_free_text", "AI may write short free-text answers (≤150 words, shown on each card)"],
  ["agent_submit", "On Workable, SmartRecruiters, Recruitee, Workday and iCIMS, the AI agent may submit after the dry-run week (off: it fills the form and leaves it for you)"],
];

export function Preferences() {
  const { data, error } = useRead<Prefs>("prefs");
  const prefs = useAction();
  const sources = useAction();
  const cap = useAction();
  if (!data) return <><PageHead kicker="How it chooses" title="Preferences" /><Loading error={error} /></>;
  const v = data.values;
  const capNum = Number(data.aiCap);
  return (
    <>
      <PageHead kicker="How it chooses" title="Preferences" />
      <div className="stack" key={JSON.stringify(data)}>
        <form className="card stack" aria-label="Matching" onSubmit={(e) => { e.preventDefault(); prefs.run("savePrefs", values(e)); }}>
          <h2>Matching</h2>
          <div className="grid2">
            {TEXT_PREFS.map(([k, label, ph]) => (
              <label key={k} className="field"><span className="label">{label}</span><input className="input" name={k} defaultValue={v[k]} placeholder={ph} maxLength={2000} /></label>
            ))}
            {NUM_PREFS.map(([k, label]) => (
              <label key={k} className="field"><span className="label">{label}</span><input className="input" name={k} type="number" min={data.bounds[k][0]} max={data.bounds[k][1]} defaultValue={v[k]} /></label>
            ))}
          </div>
          {BOX_PREFS.map(([k, label]) => (
            <label key={k} className="check"><input type="checkbox" name={k} defaultChecked={v[k] === "1"} /> {label}</label>
          ))}
          <div className="row"><button className="btn btn-primary" disabled={prefs.busy}>Save preferences</button><Status result={prefs.result} /></div>
        </form>

        <form className="card stack" aria-label="Job sources" onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          sources.run("saveSources", { feeds: data.feeds.filter((f) => fd.get(`feed_${f}`)), discoverCompanies: !!fd.get("discover_companies") });
        }}>
          <h2>Job sources</h2>
          <p className="small muted">Public job feeds, checked every 6 hours.</p>
          <div className="row" style={{ gap: 18 }}>
            {data.feeds.map((f) => <label key={f} className="check"><input type="checkbox" name={`feed_${f}`} defaultChecked={data.enabledFeeds.includes(f)} /> {f}</label>)}
          </div>
          <label className="check"><input type="checkbox" name="discover_companies" defaultChecked={data.discoverCompanies} /> Also watch company job boards found in these feeds</label>
          <div className="row"><button className="btn btn-primary" disabled={sources.busy}>Save sources</button><Status result={sources.result} /></div>
        </form>

        <form className="card stack" aria-label="Monthly AI limit" onSubmit={(e) => { e.preventDefault(); cap.run("saveAiCap", { value: values(e).ai_monthly_cap_usd }); }}>
          <h2>Monthly AI limit</h2>
          <p className="mono">This month: <b>{usd(data.monthSpend)}</b>{data.aiCap ? ` of ${usd(capNum)} limit` : " · no limit"}</p>
          {data.aiCap && data.monthSpend >= capNum && <p role="alert" className="error small">Limit reached: Claude isn&apos;t called until next month or a higher limit. Matching and the apply queue wait; nothing is lost.</p>}
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label className="field"><span className="label">Monthly limit (US$)</span><input className="input" name="ai_monthly_cap_usd" type="number" step="0.01" min="0.01" max="100000" placeholder="No limit" defaultValue={data.aiCap} style={{ width: 170 }} /></label>
            <button className="btn btn-primary" disabled={cap.busy}>Save limit</button><Status result={cap.result} />
          </div>
          <p className="small muted">Estimated from published prices and checked before each Claude call. Local models are never limited.</p>
        </form>
      </div>
    </>
  );
}

