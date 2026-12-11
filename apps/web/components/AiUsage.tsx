import { scoped } from "@/lib/session";
import { aiCap, monthSpend, usageSummary, type UsageRow } from "@offerward/core/usage";
import { saveAiCapAction } from "@/app/engine-actions";
import { ResultForm } from "./ResultForm";
import { tokens, usd } from "@/lib/money";

const PURPOSE: Record<string, string> = {
  agent: "Apply agent",
  write: "Writing (replies, letters, resumes)",
  classify: "Sorting emails and matching jobs",
  judge: "Checks (after Submit, agent progress)",
};

export async function AiUsage() {
  return scoped(() => {
    const { total, byPurpose, byModel } = usageSummary(30);
    const cap = aiCap();
    const spent = monthSpend();
    const rows = (list: UsageRow[], label: (key: string) => string) => (
      <table className="w-full text-sm">
        <tbody>
          {list.map((r) => (
            <tr key={r.key} className="border-b border-line last:border-0">
              <td className="py-1 pr-2">{label(r.key)}</td>
              <td className="py-1 pr-2 text-right font-mono text-xs text-muted">{r.calls} calls</td>
              <td className="py-1 text-right font-mono text-xs">{r.unpriced === r.calls ? "—" : usd(r.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
    return (
      <section className="card p-5 md:col-span-2">
        <h2 className="mb-1 text-xl font-bold">🧾 AI usage (last 30 days)</h2>
        {total.calls === 0 ? (
          <p className="text-sm text-muted">No AI calls in the last 30 days.</p>
        ) : (
          <>
            <p className="mb-4 font-mono text-sm">
              <b className="text-lg">{usd(total.cost)}</b> estimated · {total.calls} calls · {tokens(total.inputTokens + total.cacheReadTokens + total.cacheWriteTokens)} in · {tokens(total.outputTokens)} out
            </p>
            <div className="grid gap-5 md:grid-cols-2">
              <div>
                <span className="label">By use</span>
                {rows(byPurpose, (k) => PURPOSE[k] ?? k)}
              </div>
              <div>
                <span className="label">By model</span>
                {rows(byModel, (k) => k)}
              </div>
            </div>
          </>
        )}
        <div className="mt-5 border-t border-line pt-4">
          <p className="mb-2 font-mono text-sm">
            This month: <b>{usd(spent)}</b>
            {cap === null ? " · no limit" : ` of ${usd(cap)} limit`}
          </p>
          {cap !== null && spent >= cap && (
            <p role="alert" className="mb-2 text-sm font-medium text-red">
              Limit reached: Claude isn&apos;t called until next month or a higher limit. Matching, inbox sync and the apply queue wait; nothing is lost.
            </p>
          )}
          <ResultForm action={saveAiCapAction} submitLabel="Save limit" className="flex flex-wrap items-end gap-3">
            <label>
              <span className="label">Monthly limit (US$)</span>
              <input name="ai_monthly_cap_usd" type="number" step="0.01" min="0.01" max="100000" placeholder="No limit" defaultValue={cap ?? ""} className="input w-40" />
            </label>
          </ResultForm>
          <p className="mt-1 text-xs text-muted">Checked before each Claude call, so the last call can go slightly over. Local models are never limited.</p>
        </div>
        <p className="mt-3 text-xs text-muted">
          Estimates from published prices{total.unpriced ? ` (${total.unpriced} calls on models without a known price are left out)` : ""}. Local models cost nothing here. Your Anthropic bill is the source of truth.
        </p>
      </section>
    );
  });
}
