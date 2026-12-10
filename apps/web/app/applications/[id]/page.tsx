import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { notFound } from "next/navigation";
import { scoped } from "@/lib/session";
import { getApplication, listEvents, listNotes } from "@offerward/core/applications";
import { displayStatus, STATUSES, STATUS_LABEL } from "@offerward/core/status";
import { get, getSetting } from "@offerward/core/db";
import { listDrafts } from "@offerward/core/drafts";
import { TOOLS, type ToolKey } from "@offerward/core/tools";
import { Nav } from "@/components/Nav";
import { safeJson } from "@offerward/core/json";
import { safeUrl } from "@offerward/core/safe";
import { runCost } from "@offerward/core/usage";
import { usd } from "@/lib/money";
import { Markdown } from "@/components/Markdown";
import { ToolButton } from "@/components/ToolButton";
import { DraftEditor } from "@/components/DraftEditor";
import {
  addNoteAction,
  deleteApplicationAction,
  deleteNoteAction,
  releaseManualAction,
  setAppAutoReplyAction,
  setStatusAction,
  updateApplicationAction,
} from "@/app/actions";

const EVENT_ICON: Record<string, string> = { email: "✉️", status: "🔁", note: "📝", draft: "✍️", ai: "✨" };

export default async function ApplicationPage(props: PageProps<"/applications/[id]">) {
  return scoped(async ({ user }) => {
    const { id: idParam } = await props.params;
    const id = Number(idParam);
    const app = Number.isInteger(id) ? getApplication(id) : undefined;
    if (!app) notFound();

    const st = displayStatus(app.status, app.last_activity_at);
    const events = listEvents(id);
    const notes = listNotes(id);
    const drafts = listDrafts().filter((d) => d.application_id === id);
    const globalAuto = getSetting("auto_reply") === "1";
    const autoMode = app.auto_reply === null ? "inherit" : app.auto_reply ? "on" : "off";

    return (
      <>
        <Nav user={user} active="" />
        <main className="mx-auto max-w-6xl px-4 py-8">
          <Link href="/" className="kicker hover:text-ink">← Back to board</Link>

          <section className={`card st-${st} st-card mt-3 mb-8 p-6`}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <span className={`tag st-tag st-${st}`}>{STATUS_LABEL[st]}</span>
                <h1 className="mt-2 text-4xl font-bold tracking-tight">{app.company}</h1>
                <p className="text-lg">{app.role || "Role unknown"}</p>
                {safeUrl(app.url) && (
                  <a href={safeUrl(app.url)!} target="_blank" rel="noreferrer" className="font-mono text-xs underline">
                    {app.url}
                  </a>
                )}
              </div>
              <div className="flex flex-col items-end gap-2">
                <span className="kicker !text-ink">Set status</span>
                <div className="flex flex-wrap justify-end gap-2">
                  {STATUSES.map((s) => (
                    <form key={s} action={setStatusAction.bind(null, id, s)}>
                      <button className={`btn btn-sm st-${s} ${app.status === s ? "st-tag" : ""}`} aria-pressed={app.status === s}>
                        {STATUS_LABEL[s]}
                      </button>
                    </form>
                  ))}
                </div>
                {app.status_source === "manual" ? (
                  <form action={releaseManualAction.bind(null, id)} className="flex items-center gap-2 font-mono text-[11px]">
                    ✋ You set this — emails won&apos;t change it.
                    <button className="underline">Let emails update it again</button>
                  </form>
                ) : (
                  <span className="font-mono text-[11px]">✉️ Auto-updated from your inbox</span>
                )}
              </div>
            </div>
          </section>

          <BotSubmission id={id} />

          <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
            <div className="flex flex-col gap-8">
              {/* Recruiter replies — human in the loop */}
              <section className="card p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xl font-bold">✍️ Recruiter replies</h2>
                  <form className="flex items-center gap-2" action={async (fd: FormData) => {
                    "use server";
                    await setAppAutoReplyAction(id, String(fd.get("mode")) as "inherit" | "on" | "off");
                  }}>
                    <label className="font-mono text-xs" htmlFor="mode">AI drafts</label>
                    <select id="mode" name="mode" defaultValue={autoMode} className="input !w-auto !py-1 text-sm">
                      <option value="inherit">Default ({globalAuto ? "on" : "off"})</option>
                      <option value="on">On for this job</option>
                      <option value="off">Off for this job</option>
                    </select>
                    <button className="btn btn-sm">Save</button>
                  </form>
                </div>
                {drafts.length === 0 ? (
                  <p className="text-sm text-muted">
                    When a recruiter or interviewer emails about this job and AI drafts are on, a reply appears here and in your Gmail Drafts. Nothing is sent until you press Send.
                  </p>
                ) : (
                  <div className="flex flex-col gap-6">
                    {drafts.map((d) => (
                      <DraftEditor key={d.id} draft={d} />
                    ))}
                  </div>
                )}
              </section>

              {/* Interview notes */}
              <section className="card p-5">
                <h2 className="mb-4 text-xl font-bold">📝 Interview notes</h2>
                <form action={addNoteAction.bind(null, id)} className="mb-5 grid gap-3 sm:grid-cols-3">
                  <label>
                    <span className="label">Round</span>
                    <input name="round" placeholder="Phone screen" className="input" />
                  </label>
                  <label>
                    <span className="label">When</span>
                    <input name="scheduled_at" type="datetime-local" className="input" />
                  </label>
                  <label>
                    <span className="label">With</span>
                    <input name="interviewer" placeholder="Name, title" className="input" />
                  </label>
                  <label className="sm:col-span-3">
                    <span className="label">Notes</span>
                    <textarea name="notes" rows={3} placeholder="Questions asked, how it went, follow-ups…" className="input" />
                  </label>
                  <div className="sm:col-span-3">
                    <button className="btn btn-primary btn-sm">Add note</button>
                  </div>
                </form>
                {notes.length === 0 ? (
                  <p className="text-sm text-muted">No notes yet.</p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {notes.map((n) => (
                      <li key={n.id} className="border-[3px] border-ink bg-cream p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          {n.round && <span className="tag bg-blue-soft">{n.round}</span>}
                          {n.scheduled_at && <span className="font-mono text-xs">{new Date(n.scheduled_at).toLocaleString()}</span>}
                          {n.interviewer && <span className="text-sm">with {n.interviewer}</span>}
                          <form action={deleteNoteAction.bind(null, id, n.id)} className="ml-auto">
                            <button className="font-mono text-xs underline" aria-label="Delete note">delete</button>
                          </form>
                        </div>
                        {n.notes && <p className="mt-2 text-sm whitespace-pre-wrap">{n.notes}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* ResumeSkills tools */}
              <section className="card p-5">
                <h2 className="mb-1 text-xl font-bold">✨ ResumeSkills</h2>
                <p className="mb-4 text-sm text-muted">{app.jd_text ? "Uses your ★ default resume + this job description." : "Paste the job description in Details to unlock these."}</p>
                <div className="mb-4 flex flex-wrap gap-2">
                  {(Object.keys(TOOLS) as ToolKey[]).map((k) => (
                    <ToolButton key={k} appId={id} tool={k} label={TOOLS[k].label} disabled={!app.jd_text} />
                  ))}
                </div>
                {(Object.keys(TOOLS) as ToolKey[]).map((k) => {
                  const out = app[TOOLS[k].field];
                  return out ? (
                    <details key={k} className="mb-3 border-[3px] border-ink bg-white p-3">
                      <summary className="cursor-pointer font-mono text-sm font-bold uppercase">{TOOLS[k].label}</summary>
                      <div className="mt-3">
                        <Markdown>{out}</Markdown>
                      </div>
                    </details>
                  ) : null;
                })}
              </section>
            </div>

            <aside className="flex flex-col gap-8">
              <section className="card p-5">
                <h2 className="mb-3 text-lg font-bold">Details</h2>
                <form action={updateApplicationAction.bind(null, id)} className="flex flex-col gap-3">
                  <label><span className="label">Company</span><input name="company" defaultValue={app.company} className="input" /></label>
                  <label><span className="label">Role</span><input name="role" defaultValue={app.role ?? ""} className="input" /></label>
                  <label><span className="label">Location</span><input name="location" defaultValue={app.location ?? ""} className="input" /></label>
                  <label><span className="label">Job URL</span><input name="url" type="url" defaultValue={app.url ?? ""} className="input" /></label>
                  <label><span className="label">Job description</span><textarea name="jd_text" rows={6} defaultValue={app.jd_text ?? ""} className="input text-sm" /></label>
                  <button className="btn btn-sm btn-ink">Save details</button>
                </form>
              </section>

              <section className="card p-5">
                <h2 className="mb-3 text-lg font-bold">Timeline</h2>
                <ol className="flex flex-col gap-3 border-l-[3px] border-ink pl-4">
                  {events.map((e) => (
                    <li key={e.id} className="relative">
                      <span className="absolute top-0.5 -left-[27px] grid h-5 w-5 place-items-center border-2 border-ink bg-white text-[10px]">
                        {EVENT_ICON[e.kind] ?? "•"}
                      </span>
                      <div className="font-mono text-[11px] text-muted">{new Date(e.created_at.includes("T") ? e.created_at : e.created_at.replace(" ", "T") + "Z").toLocaleString()}</div>
                      <div className="text-sm font-bold">{e.title}</div>
                      {e.detail && <div className="text-xs text-muted">{e.detail}</div>}
                    </li>
                  ))}
                </ol>
              </section>

              <form action={deleteApplicationAction.bind(null, id)}>
                <button className="btn btn-sm btn-danger w-full">Delete application</button>
              </form>
            </aside>
          </div>
        </main>
      </>
    );
  });
}

type SubmittedField = { label: string; source: string; value: string | string[] };

// Child server components render after the page's scoped() callback has returned, so this one scopes itself.
async function BotSubmission({ id }: { id: number }) {
  return scoped(() => {
    const r = get<{ id: number; fields_json: string | null; screenshot_path: string | null; verdict_by: string | null; verdict_reason: string | null }>(
      "SELECT r.id, r.fields_json, r.screenshot_path, r.verdict_by, r.verdict_reason FROM apply_runs r JOIN applications a ON a.posting_id = r.posting_id WHERE a.id = ? AND r.result = 'submitted' ORDER BY r.id DESC LIMIT 1",
      id,
    );
    if (!r) return null;
    const values = safeJson<{ values?: unknown }>(r.fields_json, {}).values;
    const fields = (Array.isArray(values) ? values : []).filter((f): f is SubmittedField => !!f && typeof f === "object" && typeof (f as SubmittedField).label === "string");
    const show = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v ?? ""));
    const cost = runCost(r.id);
    return (
      <section className="card mb-8 p-5">
        <h2 className="mb-1 text-xl font-bold">🤖 What the bot submitted</h2>
        <p className="mb-3 font-mono text-xs text-muted">
          {r.verdict_by === "ai" ? `Confirmed by the AI check: ${r.verdict_reason ?? ""}` : "Confirmed by the site's own message"}
          {cost ? ` · AI cost for this application: ${cost.unpriced === cost.calls ? "unknown" : usd(cost.cost)}` : ""}
        </p>
        <ul className="mb-3 grid gap-1 text-sm sm:grid-cols-2">
          {fields.map((f, i) => <li key={`${f.label}-${i}`}><b>{f.label}:</b> {show(f.value)} {f.source === "ai_text" || f.source === "cover_letter" ? "✨" : ""}</li>)}
        </ul>
        {r.screenshot_path && fs.existsSync(r.screenshot_path) && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/screenshots/${path.basename(r.screenshot_path)}`} alt="The page after Submit" className="max-h-96 max-w-full border-[3px] border-ink" />
        )}
      </section>
    );
  });
}
