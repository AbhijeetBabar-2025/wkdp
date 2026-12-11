import { useAction, useRead } from "./bridge";
import type { Run, Terms } from "./types";
import { Loading, PageHead, Status, when } from "./ui";

const RESULT: Record<string, [string, string]> = {
  submitted: ["Applied", "green"], dry_run_ok: ["Dry run filled", "gold"], submitting: ["Submitting", "gold"],
  needs_you: ["Needs you", "red"], failed: ["Failed", "red"], check_manually: ["Check manually", "orange"],
};
const VERDICT: Record<string, string> = { submitted: "Confirmed sent", rejected: "Site refused it", unknown: "Couldn't confirm" };

/** Every application run, newest first: what was sent, where, and how it ended. */
export function History() {
  const { data, error } = useRead<Run[]>("history");
  return (
    <>
      <PageHead kicker="Every run" title="History" />
      {!data ? <Loading error={error} /> : data.length === 0 ? (
        <div className="card empty">Nothing has been filled or sent yet. Each application Offerward fills, dry run or live, is listed here.</div>
      ) : (
        <div className="card" style={{ padding: 0 }}>
          <table className="list">
            <thead><tr><th>When</th><th>Job</th><th>Site</th><th>Mode</th><th>Result</th></tr></thead>
            <tbody>
              {data.map((r) => {
                const [label, tone] = RESULT[r.result ?? ""] ?? [r.result ?? "Running", "ghost"];
                return (
                  <tr key={r.id}>
                    <td className="mono">{when(r.startedAt)}</td>
                    <td><div className="job">{r.title}</div><div className="small muted">{r.company}</div></td>
                    <td className="mono">{r.site ?? "–"}</td>
                    <td><span className={`tag ${r.mode === "live" ? "blue" : "ghost"}`}>{r.mode === "live" ? "Live" : "Dry run"}</span></td>
                    <td>
                      <span className={`tag ${tone}`}>{label}</span>
                      {r.verdict && <div className="small muted" style={{ marginTop: 2 }}>{VERDICT[r.verdict] ?? r.verdict}{r.verdictReason ? `: ${r.verdictReason}` : ""}</div>}
                      {r.reason && <div className="small muted" style={{ marginTop: 2 }}>{r.reason}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** The usage notice: shown before anything else until it is accepted. The engine submits nothing until then. */
export function Agreement() {
  const { data, error } = useRead<Terms>("terms");
  const act = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <section className="card stack agreement" aria-label={data.title}>
      <div className="kicker">Read this once</div>
      <h1>{data.title}</h1>
      <ol className="stack" style={{ margin: 0, paddingLeft: 20, gap: 8 }}>
        {data.points.map((p) => <li key={p}>{p}</li>)}
      </ol>
      <p className="small muted" style={{ margin: 0 }}>Until you accept, Offerward still finds and scores jobs, but fills and sends nothing.</p>
      <div className="row">
        <button className="btn btn-primary" disabled={act.busy} onClick={() => act.run("acceptTerms", { version: data.version })}>I understand and accept</button>
        <Status result={act.result} />
      </div>
    </section>
  );
}
