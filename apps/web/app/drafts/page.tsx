import Link from "next/link";
import { scoped } from "@/lib/session";
import { listDrafts } from "@offerward/core/drafts";
import { Nav } from "@/components/Nav";
import { DraftEditor } from "@/components/DraftEditor";

export default async function DraftsPage() {
  return scoped(async ({ user }) => {
    const pending = listDrafts("pending");
    const history = listDrafts().filter((d) => d.status !== "pending").slice(0, 20);

    return (
      <>
        <Nav user={user} active="/drafts" />
        <main className="mx-auto max-w-4xl px-4 py-8">
          <p className="kicker">Human in the loop</p>
          <h1 className="mb-2 text-4xl font-bold tracking-tight">DRAFTS</h1>
          <p className="mb-8 max-w-2xl text-muted">
            AI-written replies to recruiters and interviewers. Each one is already a Gmail draft in the right thread — edit it here, then
            press Send, or leave it and it stays in Gmail Drafts.
          </p>

          {pending.length === 0 ? (
            <div className="card p-10 text-center">
              <div className="text-4xl">🗂️</div>
              <p className="mt-2 font-bold">No drafts waiting.</p>
              <p className="text-sm text-muted">
                Turn on AI drafts in <Link href="/settings" className="underline">Settings</Link> (or per job) and they&apos;ll show up after the next sync.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-6">
              {pending.map((d) => (
                <section key={d.id} className="card p-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    {d.application_id ? (
                      <Link href={`/applications/${d.application_id}`} className="text-lg font-bold underline-offset-4 hover:underline">
                        {d.company} {d.role ? `— ${d.role}` : ""}
                      </Link>
                    ) : (
                      <span className="text-lg font-bold">Unlinked thread</span>
                    )}
                    <span className="tag bg-pink text-white">Waiting for you</span>
                  </div>
                  <DraftEditor draft={d} />
                </section>
              ))}
            </div>
          )}

          {history.length > 0 && (
            <section className="mt-12">
              <h2 className="mb-3 text-xl font-bold">History</h2>
              <ul className="card divide-y-2 divide-ink">
                {history.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                    <span className={`tag ${d.status === "sent" ? "bg-green-soft" : "bg-ghost-soft"}`}>{d.status}</span>
                    <span className="font-bold">{d.company ?? "—"}</span>
                    <span className="truncate text-muted">{d.subject}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </main>
      </>
    );
  });
}
