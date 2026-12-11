import { scoped } from "@/lib/session";
import { listRuns } from "@offerward/core/engine/history";
import { Nav } from "@/components/Nav";

const RESULT: Record<string, [string, string]> = {
  submitted: ["Applied", "bg-green-soft"], dry_run_ok: ["Dry run filled", "bg-gold-soft"], submitting: ["Submitting", "bg-gold-soft"],
  needs_you: ["Needs you", "bg-red-soft"], failed: ["Failed", "bg-red-soft"], check_manually: ["Check manually", "bg-orange-soft"],
};
const VERDICT: Record<string, string> = { submitted: "Confirmed sent", rejected: "Site refused it", unknown: "Couldn't confirm" };
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default async function HistoryPage() {
  return scoped(async ({ user }) => {
    const runs = listRuns(200);
    return (
      <>
        <Nav user={user} active="/history" />
        <main className="mx-auto max-w-6xl px-4 py-8">
          <p className="kicker">Every run</p>
          <h1 className="mb-6 text-4xl font-bold tracking-tight">HISTORY</h1>
          {runs.length === 0 ? (
            <p className="card p-5">Nothing has been filled or sent yet. Each application Offerward fills, dry run or live, is listed here.</p>
          ) : (
            <div className="card overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b-[3px] border-ink font-mono text-xs uppercase">
                  <tr><th className="p-3">When</th><th className="p-3">Job</th><th className="p-3">Site</th><th className="p-3">Mode</th><th className="p-3">Result</th></tr>
                </thead>
                <tbody>
                  {runs.map((r) => {
                    const [label, tone] = RESULT[r.result ?? ""] ?? [r.result ?? "Running", ""];
                    return (
                      <tr key={r.id} className="border-b border-ink/20 align-top">
                        <td className="p-3 font-mono text-xs">{when(r.startedAt)}</td>
                        <td className="p-3"><div className="font-bold">{r.title}</div><div className="text-muted">{r.company}</div></td>
                        <td className="p-3 font-mono text-xs">{r.site ?? "–"}</td>
                        <td className="p-3"><span className="tag">{r.mode === "live" ? "Live" : "Dry run"}</span></td>
                        <td className="p-3">
                          <span className={`tag ${tone}`}>{label}</span>
                          {r.verdict && <div className="mt-1 text-xs text-muted">{VERDICT[r.verdict] ?? r.verdict}{r.verdictReason ? `: ${r.verdictReason}` : ""}</div>}
                          {r.reason && <div className="mt-1 text-xs text-muted">{r.reason}</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </main>
      </>
    );
  });
}
