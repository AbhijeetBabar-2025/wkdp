import { scoped } from "@/lib/session";
import { getPref, NUMERIC_BOUNDS } from "@offerward/core/engine/prefs";
import { savePrefsAction } from "@/app/engine-actions";

export async function PrefsForm() {
  return scoped(() => {
    const text = (k: Parameters<typeof getPref>[0], label: string, placeholder: string) => (
      <label><span className="label">{label}</span><input name={k} defaultValue={getPref(k)} placeholder={placeholder} className="input" /></label>
    );
    const num = (k: keyof typeof NUMERIC_BOUNDS, label: string) => (
      <label><span className="label">{label}</span><input name={k} type="number" min={NUMERIC_BOUNDS[k][0]} max={NUMERIC_BOUNDS[k][1]} defaultValue={getPref(k)} className="input" /></label>
    );
    return (
      <section className="card p-5 md:col-span-2">
        <h2 className="mb-4 text-xl font-bold">🎯 Auto-apply preferences</h2>
        <form action={savePrefsAction} className="grid gap-4 sm:grid-cols-2">
          {text("titles", "Target titles (blank = profile headline)", "AI engineer, forward deployed engineer")}
          {text("seniority", "Seniority", "senior, staff, lead")}
          {text("keywords", "Must mention one of", "python, llm, rag")}
          {text("exclude_keywords", "Never titles with", "intern, sales")}
          {text("locations", "Locations", "denver, colorado, united states")}
          {text("blocklist", "Never apply to", "Company A, Company B")}
          {num("min_score", "Minimum match score")}
          {num("daily_cap", "Max applications per day")}
          {num("per_company_cap", "Max per company per 30 days")}
          {num("site_hourly_cap", "Max per job site per hour")}
          {num("max_age_days", "Ignore postings older than (days)")}
          {num("run_retention_days", "Keep form screenshots and answers for (days)")}
          <label className="flex items-center gap-3"><input type="checkbox" name="remote_ok" defaultChecked={getPref("remote_ok") === "1"} className="h-5 w-5 accent-ink" /> Remote jobs OK anywhere</label>
          <label className="flex items-center gap-3"><input type="checkbox" name="ai_free_text" defaultChecked={getPref("ai_free_text") === "1"} className="h-5 w-5 accent-ink" /> AI may write short free-text answers (≤150 words, shown on each card)</label>
          <label className="flex items-center gap-3 sm:col-span-2"><input type="checkbox" name="agent_submit" defaultChecked={getPref("agent_submit") === "1"} className="h-5 w-5 shrink-0 accent-ink" /> On Workable, SmartRecruiters, Recruitee, Workday and iCIMS, the AI agent may submit after the dry-run week (off: it fills the form and leaves it for you)</label>
          <div className="sm:col-span-2"><button className="btn btn-ink btn-sm">Save preferences</button></div>
        </form>
      </section>
    );
  });
}
