import Link from "next/link";
import { scoped } from "@/lib/session";
import { listApplications, type Application } from "@offerward/core/applications";
import { displayStatus, STATUSES, STATUS_LABEL } from "@offerward/core/status";
import { getSetting } from "@offerward/core/db";
import { gmailAccount } from "@offerward/core/gmail";
import { reviewQueue } from "@offerward/core/sync";
import { Nav } from "@/components/Nav";
import { AppCard } from "@/components/AppCard";
import { EnginePanel } from "@/components/EnginePanel";
import { SyncButton } from "@/components/SyncButton";
import { paginate } from "@/lib/paginate";
import { addApplicationAction, resolveReviewAction } from "./actions";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "interviewing", label: "Interviewing" },
  { key: "loot", label: "💰 Loot" },
  { key: "graveyard", label: "🪦 Graveyard" },
  { key: "ghosted", label: "👻 Ghosted" },
] as const;

const REVIEW_PAGE_SIZE = 2;

function matches(app: Application, filter: string): boolean {
  const st = displayStatus(app.status, app.last_activity_at);
  switch (filter) {
    case "active":
      return st === "contacted" || st === "applied" || st === "interviewing";
    case "interviewing":
      return st === "interviewing";
    case "loot":
      return st === "offer";
    case "graveyard":
      return st === "rejected";
    case "ghosted":
      return st === "ghosted";
    default:
      return true;
  }
}

export default async function Board(props: PageProps<"/">) {
  return scoped(async ({ user }) => {
    const sp = await props.searchParams;
    const filter = typeof sp.f === "string" ? sp.f : "all";
    const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase() : "";

    const apps = listApplications();
    const shown = apps.filter(
      (a) => matches(a, filter) && (!q || `${a.company} ${a.role ?? ""}`.toLowerCase().includes(q)),
    );
    const count = (pred: (s: string) => boolean) => apps.filter((a) => pred(displayStatus(a.status, a.last_activity_at))).length;
    const stats = [
      { label: "Applied", value: count((s) => s !== "contacted"), cls: "bg-green-soft" },
      { label: "Interviews", value: count((s) => s === "interviewing"), cls: "bg-blue-soft" },
      { label: "Offers", value: count((s) => s === "offer"), cls: "bg-gold-soft" },
      { label: "Buried", value: count((s) => s === "rejected"), cls: "bg-red-soft" },
    ];
    const gmail = gmailAccount();
    const lastSync = getSetting("last_sync_at");
    const lastError = getSetting("last_sync_error");
    const review = gmail ? reviewQueue() : [];
    const reviewPage = paginate(review, sp.rp, REVIEW_PAGE_SIZE);
    const reviewHref = (rp: number) => ({
      pathname: "/",
      query: { ...(filter !== "all" && { f: filter }), ...(q && { q }), ...(rp > 1 && { rp }) },
    });

    return (
      <>
        <Nav user={user} active="/" />
        <main className="mx-auto max-w-6xl px-4 py-8">
          <section className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="kicker">Hey {user.name.split(" ")[0]} — here&apos;s the damage</p>
              <h1 className="text-4xl font-bold tracking-tight md:text-5xl">THE BOARD</h1>
            </div>
            <div className="flex flex-col items-start gap-1 sm:items-end">
              <SyncButton disabled={!gmail} />
              <span className="font-mono text-[11px] text-muted">
                {gmail ? `${gmail} · ${lastSync ? `last sync ${new Date(lastSync).toLocaleString()}` : "never synced"}` : <Link href="/settings" className="underline">Connect Gmail to auto-track →</Link>}
              </span>
              {lastError && <span className="max-w-sm font-mono sm:text-right text-[11px] text-red">{lastError}</span>}
            </div>
          </section>

          <section className="mb-8 grid grid-cols-2 gap-4 md:grid-cols-4" aria-label="Stats">
            {stats.map((s) => (
              <div key={s.label} className={`card p-4 ${s.cls}`}>
                <div className="font-mono text-4xl font-bold tabular-nums">{s.value}</div>
                <div className="kicker !text-ink">{s.label}</div>
              </div>
            ))}
          </section>

          <EnginePanel />

          {review.length > 0 && (
            <section className="card mb-8 bg-orange-soft p-4">
              <h2 className="mb-1 text-lg font-bold">🧐 Needs a human ({review.length})</h2>
              <p className="mb-3 text-sm text-muted">Job emails I couldn&apos;t confidently match. Link, create, or dismiss.</p>
              <ul className="flex flex-col gap-3">
                {reviewPage.items.map((e) => (
                  <li key={e.gmail_id} className="border-[3px] border-ink bg-white p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tag bg-white">{e.classification.replace("_", " ")}</span>
                      <span className="font-mono text-[11px] text-muted">{e.from_addr}</span>
                    </div>
                    <p className="mt-1 font-bold">{e.subject}</p>
                    <p className="line-clamp-2 text-sm text-muted">{e.snippet}</p>
                    <form action={resolveReviewAction.bind(null, e.gmail_id)} className="mt-2 flex flex-wrap items-center gap-2">
                      <select name="application_id" className="input !w-auto !py-1 text-sm" defaultValue="new" aria-label="Link to">
                        <option value="new">+ New application…</option>
                        {apps.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.company} — {a.role ?? "?"}
                          </option>
                        ))}
                        <option value="dismiss">Dismiss (not mine)</option>
                      </select>
                      <input name="company" placeholder="Company (for new)" className="input !w-40 !py-1 text-sm" />
                      <input name="role" placeholder="Role" className="input !w-40 !py-1 text-sm" />
                      <button className="btn btn-sm btn-ink">Apply</button>
                    </form>
                  </li>
                ))}
              </ul>
              {reviewPage.pages > 1 && (
                <nav className="mt-3 flex items-center gap-2" aria-label="Needs a human pages">
                  {reviewPage.page > 1 ? (
                    <Link href={reviewHref(reviewPage.page - 1)} scroll={false} className="btn btn-sm">← Prev</Link>
                  ) : (
                    <span className="btn btn-sm opacity-40" aria-disabled="true">← Prev</span>
                  )}
                  <span className="font-mono text-xs">
                    Page {reviewPage.page} of {reviewPage.pages}
                  </span>
                  {reviewPage.page < reviewPage.pages ? (
                    <Link href={reviewHref(reviewPage.page + 1)} scroll={false} className="btn btn-sm">Next →</Link>
                  ) : (
                    <span className="btn btn-sm opacity-40" aria-disabled="true">Next →</span>
                  )}
                </nav>
              )}
            </section>
          )}

          <section className="mb-6 flex flex-wrap items-center gap-2">
            {FILTERS.map((f) => (
              <Link
                key={f.key}
                href={{ pathname: "/", query: { ...(f.key !== "all" && { f: f.key }), ...(q && { q }) } }}
                className={`btn btn-sm ${filter === f.key ? "btn-ink" : ""}`}
              >
                {f.label}
              </Link>
            ))}
            <form className="ml-auto flex gap-2" role="search">
              {filter !== "all" && <input type="hidden" name="f" value={filter} />}
              <input name="q" defaultValue={q} placeholder="Search company or role…" className="input !py-1.5 sm:!w-64" aria-label="Search" />
            </form>
          </section>

          <details className="card mb-8 p-4">
            <summary className="cursor-pointer font-mono text-sm font-bold uppercase">+ Add application manually</summary>
            <form action={addApplicationAction} className="mt-4 grid gap-4 md:grid-cols-2">
              <label>
                <span className="label">Company *</span>
                <input name="company" required className="input" />
              </label>
              <label>
                <span className="label">Role</span>
                <input name="role" className="input" />
              </label>
              <label>
                <span className="label">Job URL</span>
                <input name="url" type="url" className="input" />
              </label>
              <label>
                <span className="label">Status</span>
                <select name="status" defaultValue="applied" className="input">
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="md:col-span-2">
                <span className="label">Job description (enables AI fit / tailor / cover letter)</span>
                <textarea name="jd_text" rows={4} className="input" />
              </label>
              <div className="md:col-span-2">
                <button className="btn btn-primary">Add to board</button>
              </div>
            </form>
          </details>

          {shown.length === 0 ? (
            <div className="card grid place-items-center gap-2 p-12 text-center">
              <div className="text-5xl">{filter === "graveyard" ? "🪦" : filter === "loot" ? "💰" : "📭"}</div>
              <p className="text-lg font-bold">
                {apps.length === 0 ? "No applications yet." : "Nothing here."}
              </p>
              <p className="max-w-md text-sm text-muted">
                {apps.length === 0
                  ? gmail
                    ? "Hit Sync inbox — confirmations show up green, rejections red."
                    : "Connect Gmail in Settings so applications appear automatically, or add one manually above."
                  : "Try a different filter."}
              </p>
            </div>
          ) : (
            <section className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-label="Applications">
              {shown.map((a) => (
                <AppCard key={a.id} app={a} />
              ))}
            </section>
          )}
        </main>
      </>
    );
  });
}
