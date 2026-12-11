import { scoped } from "@/lib/session";
import { getPref } from "@offerward/core/engine/prefs";
import { FEEDS, FEED_NAMES, enabledFeeds, feedChecks } from "@offerward/core/discovery/feeds";
import { discoverCompaniesOn, listCompanies } from "@offerward/core/discovery/companies";
import { saveSourcesAction } from "@/app/engine-actions";
import { BuildProfileButton } from "./BuildProfileButton";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");

export async function SourcesForm() {
  return scoped(() => {
    const on = new Set(enabledFeeds());
    const checks = new Map(feedChecks().map((c) => [c.name, c]));
    const companies = listCompanies();
    const failing = companies.filter((c) => c.last_error).length;
    const hasPlan = !!getPref("search_plan");
    return (
      <section className="card p-5 md:col-span-2">
        <h2 className="mb-1 text-xl font-bold">🔭 Job sources</h2>
        <p className="mb-4 text-sm text-muted">Beyond your favorites and alert emails. Jobs on sites without auto-apply are scored and land in <b>Needs me</b> for you to apply yourself.</p>

        <div className="mb-5 flex flex-col gap-2 border-b border-line pb-5">
          <span className="label">Search profile</span>
          <p className="text-sm text-muted">
            {hasPlan ? "Built from your resume: titles are ranked by its wordings and weights." : "Ranks titles by your target titles. Build one from your resume to add wordings, weights and guard words."}{" "}
            Replaces your target titles; adds to excluded words; fills locations only if empty.
          </p>
          <BuildProfileButton />
        </div>

        <form action={saveSourcesAction} className="flex flex-col gap-3">
          <span className="label">Public job feeds (checked every 6 hours)</span>
          <div className="grid gap-3 sm:grid-cols-2">
            {FEED_NAMES.map((n) => {
              const c = checks.get(n);
              return (
                <label key={n} className="flex items-start gap-3">
                  <input type="checkbox" name={`feed_${n}`} defaultChecked={on.has(n)} className="mt-1 h-5 w-5 shrink-0 accent-ink" />
                  <span>
                    <span className="font-bold">{FEEDS[n].label}</span>
                    <span className={`block font-mono text-[11px] ${c?.last_error ? "text-red" : "text-muted"}`}>
                      {c ? (c.last_error ? `Last check failed: ${c.last_error}` : `Last checked ${when(c.last_checked_at)} · ${c.last_added} new`) : "Not checked yet"}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <label className="mt-2 flex items-start gap-3">
            <input type="checkbox" name="discover_companies" defaultChecked={discoverCompaniesOn()} className="mt-1 h-5 w-5 shrink-0 accent-ink" />
            <span>
              <span className="font-bold">Discover companies</span>
              <span className="block text-xs text-muted">Follow the company job boards (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee) that feeds and alerts link to. Up to 10 boards per engine run (every 15 minutes); each board every 12 hours.</span>
              <span className="block font-mono text-[11px] text-muted">{companies.length} boards found{failing ? ` · ${failing} failing` : ""}</span>
            </span>
          </label>
          <button className="btn btn-ink btn-sm w-fit">Save sources</button>
        </form>
      </section>
    );
  });
}
