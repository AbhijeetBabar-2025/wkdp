import { scoped } from "@/lib/session";
import { importableFiles, listResumes } from "@offerward/core/resumes";
import { AnswersBank } from "@/components/AnswersBank";
import { Nav } from "@/components/Nav";
import { ResultForm } from "@/components/ResultForm";
import {
  deleteResumeAction,
  importResumesAction,
  saveProfileAction,
  setDefaultResumeAction,
  uploadResumesAction,
} from "@/app/actions";

export default async function ProfilePage() {
  return scoped(async ({ user }) => {
    const resumes = listResumes();
    const importable = importableFiles();

    return (
      <>
        <Nav user={user} active="/profile" />
        <main className="mx-auto max-w-5xl px-4 py-8">
          <p className="kicker">Your loadout</p>
          <h1 className="mb-8 text-4xl font-bold tracking-tight">PROFILE & RESUMES</h1>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <section className="card p-5">
              <div className="mb-4 flex items-center gap-3">
                {user.picture ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={user.picture} alt="" className="h-14 w-14 border-[3px] border-ink object-cover" />
                ) : (
                  <div className="grid h-14 w-14 place-items-center border-[3px] border-ink bg-mustard text-2xl font-bold">
                    {user.name[0]}
                  </div>
                )}
                <div>
                  <h2 className="text-xl font-bold">{user.name}</h2>
                  <p className="font-mono text-xs text-muted">
                    {user.linkedin_sub ? `LinkedIn ✓ ${user.email ?? ""}` : "Local account (LinkedIn not linked)"}
                  </p>
                </div>
              </div>
              <ResultForm action={saveProfileAction} submitLabel="Save profile" className="flex flex-col gap-4">
                <label>
                  <span className="label">Name</span>
                  <input name="name" defaultValue={user.name} className="input" />
                </label>
                <label>
                  <span className="label">Headline</span>
                  <input name="headline" defaultValue={user.headline ?? ""} placeholder="AI Architect · 8+ yrs" className="input" />
                </label>
                <label>
                  <span className="label">LinkedIn profile PDF</span>
                  <input name="linkedin_pdf" type="file" accept=".pdf" className="input text-sm" />
                  <span className="mt-1 block text-xs text-muted">
                    On LinkedIn: your profile → <b>Resources</b> → <b>Save to PDF</b>. LinkedIn&apos;s API doesn&apos;t share full profiles, so this is the reliable import.
                  </span>
                </label>
                <label>
                  <span className="label">…or paste profile text</span>
                  <textarea name="profile_text" rows={6} defaultValue={user.profile_text ?? ""} className="input text-sm" />
                </label>
              </ResultForm>
            </section>

            <section className="flex flex-col gap-8">
              <div className="card p-5">
                <h2 className="mb-3 text-xl font-bold">📄 Resumes</h2>
                {resumes.length === 0 ? (
                  <p className="mb-4 text-sm text-muted">No resumes yet. The ★ default is what the AI uses.</p>
                ) : (
                  <ul className="mb-5 flex flex-col gap-2">
                    {resumes.map((r) => (
                      <li key={r.id} className={`flex items-center gap-2 border-[3px] border-ink p-2 ${r.is_default ? "bg-gold-soft" : "bg-white"}`}>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold">{r.is_default ? "★ " : ""}{r.filename}</span>
                          <span className="font-mono text-[11px] text-muted">{r.text.length.toLocaleString()} chars</span>
                        </span>
                        {!r.is_default && (
                          <form action={setDefaultResumeAction.bind(null, r.id)}>
                            <button className="btn btn-sm">Make default</button>
                          </form>
                        )}
                        <form action={deleteResumeAction.bind(null, r.id)}>
                          <button className="btn btn-sm btn-danger" aria-label={`Delete ${r.filename}`}>✕</button>
                        </form>
                      </li>
                    ))}
                  </ul>
                )}
                <ResultForm action={uploadResumesAction} submitLabel="Upload" className="flex flex-col gap-3">
                  <label>
                    <span className="label">Upload PDF / DOCX</span>
                    <input name="files" type="file" multiple accept=".pdf,.docx,.txt,.md" className="input text-sm" />
                  </label>
                </ResultForm>
              </div>

              {importable.length > 0 && (
                <div className="card bg-blue-soft p-5">
                  <h2 className="mb-1 text-lg font-bold">📁 Import from your Resumes folder</h2>
                  <p className="mb-3 text-sm text-muted">Files found next to this app. Pick the ones that are actually resumes.</p>
                  <ResultForm action={importResumesAction} submitLabel="Import selected" className="flex flex-col gap-3">
                    <ul className="flex flex-col gap-1">
                      {importable.map((f) => (
                        <li key={f}>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" name="file" value={f} className="h-4 w-4 shrink-0 accent-ink" defaultChecked={/resume|(^|[^a-z])cv([^a-z]|$)/i.test(f) && !/letter|jd|i-20/i.test(f)} />
                            <span className="min-w-0 break-all">{f}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </ResultForm>
                </div>
              )}
            </section>
          </div>
          <AnswersBank />
        </main>
      </>
    );
  });
}
